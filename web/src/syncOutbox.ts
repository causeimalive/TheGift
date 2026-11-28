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
// uid's ops are denied and get dropped after MAX_ATTEMPTS.

export type OutboxOp =
  | { kind: 'set'; path: string[]; data: Record<string, unknown> }
  | { kind: 'delete'; path: string[] }
  | { kind: 'clear'; path: string[] } // delete every doc in a collection path
  | { kind: 'deleteStorage'; paths: string[] }

type QueuedOp = OutboxOp & { id: string; attempts: number; enqueuedAt: string }

const OUTBOX_KEY = 'bible.syncOutbox'
const MAX_ATTEMPTS = 12
const MAX_QUEUE = 500

let queue: QueuedOp[] = load()
let flushing = false
let retryTimer: ReturnType<typeof setTimeout> | null = null

function load(): QueuedOp[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function persist() {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(queue))
  } catch {
    // localStorage full/blocked — queue degrades to in-memory for the session.
  }
}

export function outboxSize(): number {
  return queue.length
}

export function enqueue(op: OutboxOp) {
  if (op.kind === 'set' || op.kind === 'delete') {
    const key = op.path.join('/')
    queue = queue.filter(
      (q) => q.kind === 'clear' || q.kind === 'deleteStorage' || q.path.join('/') !== key,
    )
  }
  queue.push({ ...op, id: crypto.randomUUID(), attempts: 0, enqueuedAt: new Date().toISOString() })
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE)
  persist()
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
  try {
    while (queue.length) {
      const op = queue[0]
      try {
        await applyOp(op)
        queue.shift()
        persist()
      } catch (e) {
        op.attempts += 1
        if (op.attempts >= MAX_ATTEMPTS) {
          console.warn('Dropping cloud sync op after repeated failures', op, e)
          queue.shift()
        }
        persist()
        scheduleFlush(Math.min(2 ** op.attempts * 1000, 5 * 60_000))
        break
      }
    }
  } finally {
    flushing = false
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => scheduleFlush(0))
}
