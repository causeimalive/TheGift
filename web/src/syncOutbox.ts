import { collection, deleteDoc, doc, getDocs, setDoc } from 'firebase/firestore'
import { deleteObject, ref } from 'firebase/storage'
import { auth, db, storage } from './firebase'

// Durable outbox for cloud writes. Call sites stay fire-and-forget — but a
// failed write is queued and retried instead of silently dropped, so a flaky
// connection can't lose marks/notes/memories. Ops persist in localStorage and
// flush in FIFO order; pending ops on the same doc collapse (last write wins).
//
// Ops carry their target uid inside the path, so a write queued while signed
// out flushes on the next sign-in. If the account changed in between the old
// uid's ops are denied and get dead-lettered after MAX_ATTEMPTS.
//
// Completion is tracked by op id, never by queue position: an op that is
// in-flight over the network can be superseded in the queue by a newer edit
// without the newer edit being accidentally discarded when the older write
// resolves. Ops that exhaust their retries (or overflow the queue) move to a
// persisted dead-letter list rather than vanishing — they can be re-queued
// with retryDeadOps() and are surfaced through outboxStatus().

export type OutboxOp =
  | { kind: 'set'; path: string[]; data: Record<string, unknown> }
  | { kind: 'delete'; path: string[] }
  | { kind: 'clear'; path: string[] } // delete every doc in a collection path
  | { kind: 'deleteStorage'; paths: string[] }

type QueuedOp = OutboxOp & { id: string; attempts: number; enqueuedAt: string }
export type DeadLetterOp = QueuedOp & { deadAt: string; reason: string }

const OUTBOX_KEY = 'bible.syncOutbox'
const DEAD_KEY = 'bible.syncOutbox.dead'
export const OUTBOX_CHANGED_EVENT = 'bible.syncOutboxChanged'
const MAX_ATTEMPTS = 12
const MAX_QUEUE = 500
const MAX_DEAD = 100

let queue: QueuedOp[] = load<QueuedOp[]>(OUTBOX_KEY, [])
let deadLetters: DeadLetterOp[] = load<DeadLetterOp[]>(DEAD_KEY, [])
let flushing = false
let retryTimer: ReturnType<typeof setTimeout> | null = null

function load<T>(key: string, fallback: T): T {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || 'null')
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function persist() {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(queue))
  } catch {
    // localStorage full/blocked — queue degrades to in-memory for the session.
  }
}

function persistDead() {
  try {
    localStorage.setItem(DEAD_KEY, JSON.stringify(deadLetters))
  } catch {
    // Same degradation as the main queue.
  }
}

function notify() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OUTBOX_CHANGED_EVENT))
  }
}

export function outboxSize(): number {
  return queue.length
}

export function outboxStatus(): { pending: number; dead: number; flushing: boolean } {
  return { pending: queue.length, dead: deadLetters.length, flushing }
}

export function deadLetterOps(): DeadLetterOp[] {
  return [...deadLetters]
}

function deadLetter(op: QueuedOp, reason: string) {
  deadLetters.push({ ...op, deadAt: new Date().toISOString(), reason })
  if (deadLetters.length > MAX_DEAD) deadLetters.splice(0, deadLetters.length - MAX_DEAD)
  persistDead()
}

// Re-queue dead-lettered ops for another round of delivery attempts. Used when
// the user signs back into the account the ops were written for, or after a
// transient server-side failure clears.
export function retryDeadOps(ids?: string[]) {
  const wanted = ids ? new Set(ids) : null
  const reviving = deadLetters.filter((op) => !wanted || wanted.has(op.id))
  if (!reviving.length) return 0
  deadLetters = wanted ? deadLetters.filter((op) => !wanted.has(op.id)) : []
  persistDead()
  for (const op of reviving) {
    queue.push({ ...op, attempts: 0, id: crypto.randomUUID(), enqueuedAt: new Date().toISOString() })
  }
  persist()
  notify()
  scheduleFlush(0)
  return reviving.length
}

export function discardDeadOps(ids?: string[]) {
  if (!ids) {
    deadLetters = []
  } else {
    const drop = new Set(ids)
    deadLetters = deadLetters.filter((op) => !drop.has(op.id))
  }
  persistDead()
  notify()
}

function removeById(id: string) {
  const before = queue.length
  queue = queue.filter((q) => q.id !== id)
  return queue.length !== before
}

export function enqueue(op: OutboxOp) {
  if (op.kind === 'set' || op.kind === 'delete') {
    const key = op.path.join('/')
    queue = queue.filter(
      (q) => q.kind === 'clear' || q.kind === 'deleteStorage' || q.path.join('/') !== key,
    )
  }
  // A clear invalidates any not-yet-applied writes inside that collection —
  // they would be wiped moments later anyway.
  if (op.kind === 'clear') {
    const prefix = op.path.join('/') + '/'
    queue = queue.filter((q) => {
      if (q.kind !== 'set' && q.kind !== 'delete') return true
      const key = q.path.join('/')
      return !key.startsWith(prefix)
    })
  }
  queue.push({ ...op, id: crypto.randomUUID(), attempts: 0, enqueuedAt: new Date().toISOString() })
  if (queue.length > MAX_QUEUE) {
    const overflow = queue.splice(0, queue.length - MAX_QUEUE)
    for (const op of overflow) deadLetter(op, 'queue-overflow')
  }
  persist()
  notify()
  scheduleFlush(0)
}

// Convenience wrappers for the app's write shapes. Payloads arrive as typed
// app objects and are stored loosely — Firestore serializes them as-is.

export function pushUserDoc<T extends { id: string }>(uid: string, coll: string, item: T) {
  enqueue({ kind: 'set', path: ['users', uid, coll, item.id], data: item as Record<string, unknown> })
}

export function pullUserDoc(uid: string, coll: string, id: string) {
  enqueue({ kind: 'delete', path: ['users', uid, coll, id] })
}

export function clearUserColl(uid: string, coll: string) {
  enqueue({ kind: 'clear', path: ['users', uid, coll] })
}

export function pushDoc(path: string[], data: object) {
  enqueue({ kind: 'set', path, data: data as Record<string, unknown> })
}

export function pullDoc(path: string[]) {
  enqueue({ kind: 'delete', path })
}

export function pullStoragePaths(paths: string[]) {
  enqueue({ kind: 'deleteStorage', paths })
}

// Enqueue a deletion tombstone for stores whose deletes are diff-driven
// (sermons/paths/arcs) and therefore can't route through storage.ts's
// recordTombstone. Enqueue this BEFORE the matching delete op so FIFO flush
// order lands the tombstone first.
export function pushTombstone(uid: string, store: string, itemId: string) {
  const id = `${store}:${itemId}`
  pushDoc(['users', uid, 'tombstones', id], { id, store, itemId, deletedAt: new Date().toISOString() })
}

function scheduleFlush(delayMs: number) {
  if (retryTimer) return
  retryTimer = setTimeout(() => {
    retryTimer = null
    void flushOutbox()
  }, delayMs)
}

async function applyOp(op: QueuedOp): Promise<void> {
  switch (op.kind) {
    case 'set':
      await setDoc(doc(db, op.path.join('/')), op.data)
      return
    case 'delete':
      await deleteDoc(doc(db, op.path.join('/')))
      return
    case 'clear': {
      const snap = await getDocs(collection(db, op.path.join('/')))
      await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)))
      return
    }
    case 'deleteStorage':
      await Promise.all(
        op.paths.map((p) =>
          deleteObject(ref(storage, p)).catch((e) => {
            // Already gone is success for a delete.
            if (e?.code !== 'storage/object-not-found') throw e
          }),
        ),
      )
      return
  }
}

export async function flushOutbox(): Promise<void> {
  if (flushing || !queue.length) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    scheduleFlush(60_000)
    return
  }
  if (!auth.currentUser) {
    scheduleFlush(60_000)
    return
  }
  flushing = true
  notify()
  try {
    while (queue.length) {
      // Capture the op object itself — the queue can be mutated by enqueue()
      // while this write is in flight, so position-based removal is unsafe.
      const op = queue[0]
      try {
        await applyOp(op)
        removeById(op.id)
        persist()
        notify()
      } catch (e) {
        op.attempts += 1
        if (op.attempts >= MAX_ATTEMPTS) {
          console.warn('Dead-lettering cloud sync op after repeated failures', op, e)
          removeById(op.id)
          deadLetter(op, `failed-${MAX_ATTEMPTS}-attempts`)
          persistDead()
        } else {
          persist()
        }
        notify()
        scheduleFlush(Math.min(2 ** op.attempts * 1000, 5 * 60_000))
        break
      }
    }
  } finally {
    flushing = false
    notify()
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => scheduleFlush(0))
}
