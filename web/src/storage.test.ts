import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetLocalStorage } from './testSetup'

vi.mock('firebase/firestore', () => ({
  setDoc: vi.fn(() => Promise.resolve()),
  deleteDoc: vi.fn(() => Promise.resolve()),
  getDocs: vi.fn(() => Promise.resolve({ docs: [] })),
  collection: vi.fn(() => ({})),
  doc: vi.fn(() => ({})),
}))
vi.mock('firebase/storage', () => ({
  deleteObject: vi.fn(() => Promise.resolve()),
  ref: vi.fn(() => ({})),
}))
const authState = vi.hoisted(() => ({ currentUser: { uid: 'u1' } as { uid: string } | null }))
vi.mock('./firebase', () => ({
  auth: { get currentUser() { return authState.currentUser }, onAuthStateChanged: vi.fn() },
  db: {},
  storage: {},
}))
vi.mock('./bible', () => ({
  findVerse: vi.fn(() => null),
  getAllVerses: vi.fn(() => []),
}))
vi.mock('@youversion/platform-core', () => ({
  ApiClient: vi.fn(),
  BibleClient: vi.fn(),
  HighlightsClient: vi.fn(),
  YouVersionPlatformConfiguration: { accessToken: null },
}))
vi.mock('./indexedStorage', () => ({
  clearRecentSearchesDB: vi.fn(),
  deleteBookmarkDB: vi.fn(),
  deleteHighlightDB: vi.fn(),
  deleteNoteDB: vi.fn(),
  getBookmarksDB: vi.fn(async () => []),
  getHighlightsDB: vi.fn(async () => []),
  getNotesDB: vi.fn(async () => []),
  getRecentSearchesDB: vi.fn(async () => []),
  saveBookmarkDB: vi.fn(),
  saveHighlightDB: vi.fn(),
  saveNoteDB: vi.fn(),
  saveRecentSearchDB: vi.fn(),
}))
vi.mock('./cloudStorage', () => ({
  getUserArcs: vi.fn(async () => []),
  getUserBookmarks: vi.fn(async () => []),
  getUserFriends: vi.fn(async () => []),
  getUserHighlights: vi.fn(async () => []),
  getUserMemories: vi.fn(async () => []),
  getUserNotes: vi.fn(async () => []),
  getUserPinnedVersionIds: vi.fn(async () => []),
  getUserRecentSearches: vi.fn(async () => []),
  getUserSavedPaths: vi.fn(async () => []),
  getUserSermonSeries: vi.fn(async () => []),
  getUserSermons: vi.fn(async () => []),
  getUserTombstones: vi.fn(async () => []),
}))
vi.mock('./photoStorage', () => ({
  memoryPhotoPaths: vi.fn(() => []),
}))
vi.mock('./sermons', () => ({
  loadSermons: vi.fn(() => []),
  loadSeries: vi.fn(() => []),
  persistSermons: vi.fn(),
  persistSeries: vi.fn(),
  SERMONS_CHANGED_EVENT: 'sermons-changed',
}))
vi.mock('./paths', () => ({
  loadSavedPaths: vi.fn(() => []),
  persistSavedPaths: vi.fn(),
}))
vi.mock('./arcs', () => ({
  getArcs: vi.fn(() => []),
  persistArcs: vi.fn(),
  ARCS_CHANGED_EVENT: 'arcs-changed',
}))
vi.mock('./userProfile', () => ({
  getPinnedVersionIds: vi.fn(() => []),
  setPinnedVersionIds: vi.fn(),
}))
vi.mock('./usfm', () => ({
  osisToUsfm: vi.fn((x: string) => x),
}))

async function loadStorage() {
  vi.resetModules()
  return await import('./storage')
}

function note(id: string, updatedAt: string) {
  return { id, verseId: 'GEN.1.1', body: `note-${id}`, createdAt: updatedAt, updatedAt }
}

describe('storage — account scoping & migration', () => {
  beforeEach(() => {
    resetLocalStorage()
    vi.useFakeTimers()
  })

  it('migrates legacy unscoped keys into the anonymous scope and removes the legacy key', async () => {
    localStorage.setItem('bible.notes', JSON.stringify([note('n1', '2026-01-01')]))
    const storage = await loadStorage()
    expect(localStorage.getItem('bible.notes')).toBeNull()
    const anon = JSON.parse(localStorage.getItem('bible.notes.anon') || '[]')
    expect(anon).toHaveLength(1)
    expect(anon[0].id).toBe('n1')
    // And the notes are still readable while signed out.
    expect(storage.getNotes().map((n) => n.id)).toContain('n1')
  })

  it('merges legacy data with existing anon data rather than overwriting', async () => {
    localStorage.setItem('bible.notes', JSON.stringify([note('legacy', '2026-01-01')]))
    localStorage.setItem('bible.notes.anon', JSON.stringify([note('anon', '2026-01-02')]))
    await loadStorage()
    const anon = JSON.parse(localStorage.getItem('bible.notes.anon') || '[]')
    expect(anon.map((n: { id: string }) => n.id).sort()).toEqual(['anon', 'legacy'])
    expect(localStorage.getItem('bible.notes')).toBeNull()
  })

  it('first account on the device imports anonymous data into its own scope', async () => {
    localStorage.setItem('bible.notes', JSON.stringify([note('n1', '2026-01-01')]))
    const storage = await loadStorage()
    await storage.syncUserData('u1')
    expect(localStorage.getItem('bible.notes.anon')).toBeNull()
    const scoped = JSON.parse(localStorage.getItem('bible.notes.u.u1') || '[]')
    expect(scoped.map((n: { id: string }) => n.id)).toContain('n1')
  })

  it('a never-before-seen second account does NOT inherit anonymous data', async () => {
    const storage = await loadStorage()
    // userA signs in and creates data in its scope.
    await storage.syncUserData('u1')
    localStorage.setItem('bible.notes.u.u1', JSON.stringify([note('a-note', '2026-01-01')]))
    // Fresh anonymous data exists (someone used the device signed out).
    localStorage.setItem('bible.notes.anon', JSON.stringify([note('anon-note', '2026-01-01')]))
    // A brand-new account signs in — it must not absorb the anon data.
    vi.resetModules()
    authState.currentUser = { uid: 'userB' }
    const storage2 = await import('./storage')
    await storage2.syncUserData('userB')
    authState.currentUser = { uid: 'u1' }
    const scopedB = JSON.parse(localStorage.getItem('bible.notes.u.userB') || '[]')
    expect(scopedB.map((n: { id: string }) => n.id)).not.toContain('anon-note')
    // userA's data stays untouched in its own scope.
    const scopedA = JSON.parse(localStorage.getItem('bible.notes.u.u1') || '[]')
    expect(scopedA.map((n: { id: string }) => n.id)).toContain('a-note')
  })

  it('a returning account still imports anonymous data', async () => {
    localStorage.setItem('bible.knownAccounts', JSON.stringify(['u1']))
    localStorage.setItem('bible.notes.anon', JSON.stringify([note('anon-note', '2026-01-01')]))
    const storage = await loadStorage()
    await storage.syncUserData('u1')
    const scoped = JSON.parse(localStorage.getItem('bible.notes.u.u1') || '[]')
    expect(scoped.map((n: { id: string }) => n.id)).toContain('anon-note')
    expect(localStorage.getItem('bible.notes.anon')).toBeNull()
  })

  it('remembers accounts it has seen', async () => {
    const storage = await loadStorage()
    await storage.syncUserData('u1')
    const known = JSON.parse(localStorage.getItem('bible.knownAccounts') || '[]')
    expect(known).toContain('u1')
  })
})

describe('storage — tombstones', () => {
  beforeEach(() => {
    resetLocalStorage()
    vi.useRealTimers()
  })

  it('sync filters tombstoned items out of the merged store (no resurrection)', async () => {
    const storage = await loadStorage()
    // First sign-in establishes the account scope.
    await storage.syncUserData('u1')
    // A stale local copy of the note is still present in the account store,
    // and a tombstone says it was deleted later on another device.
    localStorage.setItem(
      'bible.notes.u.u1',
      JSON.stringify([note('n1', '2026-01-01T00:00:00Z')]),
    )
    localStorage.setItem(
      'bible.tombstones.u.u1',
      JSON.stringify([
        { id: 'notes:n1', store: 'notes', itemId: 'n1', deletedAt: '2026-06-01T00:00:00Z' },
      ]),
    )
    vi.resetModules()
    const storage2 = await import('./storage')
    await storage2.syncUserData('u1')
    const merged = JSON.parse(localStorage.getItem('bible.notes.u.u1') || '[]')
    expect(merged).toHaveLength(0)
  })

  it('items edited strictly after the tombstone survive sync (edit-after-delete)', async () => {
    const storage = await loadStorage()
    await storage.syncUserData('u1')
    localStorage.setItem(
      'bible.notes.u.u1',
      JSON.stringify([note('n1', '2026-07-01T00:00:00Z')]),
    )
    localStorage.setItem(
      'bible.tombstones.u.u1',
      JSON.stringify([
        { id: 'notes:n1', store: 'notes', itemId: 'n1', deletedAt: '2026-06-01T00:00:00Z' },
      ]),
    )
    vi.resetModules()
    const storage2 = await import('./storage')
    await storage2.syncUserData('u1')
    const merged = JSON.parse(localStorage.getItem('bible.notes.u.u1') || '[]')
    expect(merged).toHaveLength(1)
  })

  it('recordTombstone persists a tombstone that filters the item', async () => {
    vi.setSystemTime(new Date('2026-08-01T00:00:00Z'))
    localStorage.setItem(
      'bible.notes.anon',
      JSON.stringify([note('n1', '2026-01-01T00:00:00Z')]),
    )
    const storage = await loadStorage()
    expect(storage.getNotes()).toHaveLength(1)
    storage.recordTombstone('notes', 'n1')
    const tombstones = JSON.parse(localStorage.getItem('bible.tombstones.anon') || '[]')
    expect(tombstones.some((t: { itemId: string }) => t.itemId === 'n1')).toBe(true)
  })
})
