import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetLocalStorage } from './testSetup'

const setDocMock = vi.fn()
const deleteDocMock = vi.fn()
const getDocsMock = vi.fn()

vi.mock('firebase/firestore', () => ({
  setDoc: (...args: unknown[]) => setDocMock(...args),
  deleteDoc: (...args: unknown[]) => deleteDocMock(...args),
  getDocs: (...args: unknown[]) => getDocsMock(...args),
  collection: vi.fn(() => ({})),
  doc: vi.fn((...args: unknown[]) => ({ path: args.slice(1).join('/') })),
}))

vi.mock('firebase/storage', () => ({
  deleteObject: vi.fn(() => Promise.resolve()),
  ref: vi.fn(() => ({})),
}))

vi.mock('./firebase', () => ({
  auth: { currentUser: { uid: 'u1' } },
  db: {},
  storage: {},
}))

function deferred<T = void>() {
  let resolve!: (v: T | PromiseLike<T>) => void
  let reject!: (e?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function loadOutbox() {
  vi.resetModules()
  return await import('./syncOutbox')
}

describe('syncOutbox', () => {
  beforeEach(() => {
    resetLocalStorage()
    vi.useFakeTimers()
    setDocMock.mockReset().mockResolvedValue(undefined)
    deleteDocMock.mockReset().mockResolvedValue(undefined)
    getDocsMock.mockReset().mockResolvedValue({ docs: [] })
  })

  it('dedupes pending writes to the same doc, keeping the newest', async () => {
    const outbox = await loadOutbox()
    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'old' })
    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'new' })
    expect(outbox.outboxSize()).toBe(1)
    await outbox.flushOutbox()
    expect(setDocMock).toHaveBeenCalledTimes(1)
    expect((setDocMock.mock.calls[0][1] as { body: string }).body).toBe('new')
    expect(outbox.outboxSize()).toBe(0)
  })

  it('survives the in-flight race: a write superseded mid-flight does not discard the newer edit', async () => {
    const outbox = await loadOutbox()
    const gate = deferred()
    setDocMock.mockImplementationOnce(() => gate.promise)

    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'v1' })
    const flushing = outbox.flushOutbox()
    // setDoc for v1 is now in-flight over the network.
    await Promise.resolve()
    expect(setDocMock).toHaveBeenCalledTimes(1)

    // The user edits again while the first write is still in flight. Dedupe
    // removes the in-flight op's queue entry, replacing it with v2.
    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'v2' })
    expect(outbox.outboxSize()).toBe(1)

    // v1 resolves. Completion must remove by op id — v2 must NOT be discarded.
    gate.resolve()
    await flushing

    expect(setDocMock).toHaveBeenCalledTimes(2)
    expect((setDocMock.mock.calls[1][1] as { body: string }).body).toBe('v2')
    expect(outbox.outboxSize()).toBe(0)
  })

  it('clear invalidates pending writes inside that collection', async () => {
    const outbox = await loadOutbox()
    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'x' })
    outbox.pushUserDoc('u1', 'marks', { id: 'm1', color: 'y' })
    outbox.clearUserColl('u1', 'notes')
    // The pending note write is gone; the unrelated marks write survives.
    expect(outbox.outboxSize()).toBe(2)
    await outbox.flushOutbox()
    expect(setDocMock).toHaveBeenCalledTimes(1)
    expect((setDocMock.mock.calls[0][1] as { id: string }).id).toBe('m1')
    expect(getDocsMock).toHaveBeenCalledTimes(1)
  })

  it('dead-letters ops that exhaust retries and can re-queue them', async () => {
    const outbox = await loadOutbox()
    setDocMock.mockRejectedValue(new Error('permission-denied'))
    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'x' })

    for (let i = 0; i < 12; i++) {
      await outbox.flushOutbox()
    }
    expect(outbox.outboxSize()).toBe(0)
    expect(outbox.deadLetterOps()).toHaveLength(1)
    expect(outbox.deadLetterOps()[0].reason).toContain('failed-12-attempts')

    // Recovery: server heals, user retries, write lands.
    setDocMock.mockReset().mockResolvedValue(undefined)
    expect(outbox.retryDeadOps()).toBe(1)
    expect(outbox.deadLetterOps()).toHaveLength(0)
    await outbox.flushOutbox()
    expect(setDocMock).toHaveBeenCalledTimes(1)
    expect(outbox.outboxSize()).toBe(0)
  })

  it('overflow moves excess ops to the dead-letter list instead of dropping them', async () => {
    const outbox = await loadOutbox()
    for (let i = 0; i < 505; i++) {
      outbox.pushUserDoc('u1', 'notes', { id: `n${i}`, body: 'x' })
    }
    expect(outbox.outboxSize()).toBe(500)
    expect(outbox.deadLetterOps()).toHaveLength(5)
    expect(outbox.deadLetterOps()[0].reason).toBe('queue-overflow')
  })

  it('outboxStatus reports pending and dead counts', async () => {
    const outbox = await loadOutbox()
    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'x' })
    const status = outbox.outboxStatus()
    expect(status.pending).toBe(1)
    expect(status.dead).toBe(0)
    await outbox.flushOutbox()
    expect(outbox.outboxStatus().pending).toBe(0)
  })

  it('persists the queue to localStorage so writes survive restarts', async () => {
    const outbox = await loadOutbox()
    outbox.pushUserDoc('u1', 'notes', { id: 'n1', body: 'x' })
    const raw = JSON.parse(localStorage.getItem('bible.syncOutbox') || '[]')
    expect(raw).toHaveLength(1)
    expect(raw[0].path).toEqual(['users', 'u1', 'notes', 'n1'])
  })

  it('pushTombstone enqueues before the delete so FIFO lands it first', async () => {
    const outbox = await loadOutbox()
    outbox.pushTombstone('u1', 'sermons', 's1')
    outbox.pullUserDoc('u1', 'sermons', 's1')
    await outbox.flushOutbox()
    expect(setDocMock).toHaveBeenCalledTimes(1)
    expect((setDocMock.mock.calls[0][1] as { store: string }).store).toBe('sermons')
    expect(deleteDocMock).toHaveBeenCalledTimes(1)
  })
})
