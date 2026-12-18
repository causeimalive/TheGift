import { Bookmark, Friend, Highlight, Memory, Note, RecentSearch, Verse } from './types'
import { findVerse, getAllVerses } from './bible'
import {
  ApiClient,
  BibleClient,
  HighlightsClient,
  YouVersionPlatformConfiguration,
} from '@youversion/platform-core'
import {
  clearRecentSearchesDB,
  deleteBookmarkDB,
  deleteHighlightDB,
  deleteNoteDB,
  getBookmarksDB,
  getHighlightsDB,
  getNotesDB,
  getRecentSearchesDB,
  saveBookmarkDB,
  saveHighlightDB,
  saveNoteDB,
  saveRecentSearchDB,
} from './indexedStorage'
import {
  getUserArcs,
  getUserBookmarks,
  getUserFriends,
  getUserHighlights,
  getUserMemories,
  getUserNotes,
  getUserPinnedVersionIds,
  getUserRecentSearches,
  getUserSavedPaths,
  getUserSermonSeries,
  getUserSermons,
  getUserTombstones,
  type CloudTombstone,
} from './cloudStorage'
import {
  clearUserColl,
  flushOutbox,
  pullDoc,
  pullStoragePaths,
  pullUserDoc,
  pushDoc,
  pushUserDoc,
} from './syncOutbox'
import { memoryPhotoPaths } from './photoStorage'
import { auth } from './firebase'
import {
  loadSermons,
  loadSeries,
  persistSermons,
  persistSeries,
  SERMONS_CHANGED_EVENT,
  type Sermon,
  type SermonSeries,
} from './sermons'
import { loadSavedPaths, persistSavedPaths, type SavedPath } from './paths'
import {
  ARCS_CHANGED_EVENT,
  getArcs as loadArcs,
  persistArcs,
  type ArcDoc,
} from './arcs'

import { getPinnedVersionIds, setPinnedVersionIds } from './userProfile'
import { osisToUsfm } from './usfm'

function normalizePassageId(passageId: string): string {
  const parts = passageId.split('.')
  if (!parts[0]) return passageId
  parts[0] = osisToUsfm(parts[0])
  return parts.join('.')
}

const NOTES_KEY = 'bible.notes'
const BOOKMARKS_KEY = 'bible.bookmarks'
const HIGHLIGHTS_KEY = 'bible.highlights'
const MEMORIES_KEY = 'bible.memories'
const FRIENDS_KEY = 'bible.friends'
const USER_KEY = 'bible.user'
const RECENT_SEARCHES_KEY = 'bible.recentSearches'
const TOMBSTONES_KEY = 'bible.tombstones'
const KNOWN_ACCOUNTS_KEY = 'bible.knownAccounts'
const MAX_RECENT_SEARCHES = 25

// User-authored stores are scoped per account so one user's notes/marks can
// never be merged into another account's cloud backup on a shared device.
// Signed-out use lives in the `.anon` scope; signing in switches the active
// scope to `.u.<uid>`. The unscoped legacy keys are migrated into the anon
// scope once, and anon data is imported into an account only when that
// account is already known on this device or is the first account ever to
// sign in here — a never-before-seen account starts clean.
const SCOPED_BASE_KEYS = new Set([
  NOTES_KEY,
  BOOKMARKS_KEY,
  HIGHLIGHTS_KEY,
  MEMORIES_KEY,
  FRIENDS_KEY,
  RECENT_SEARCHES_KEY,
  TOMBSTONES_KEY,
])

// Tombstones record deletions so sync can tell "absent because deleted" from
// "absent because never uploaded" — without them a stale copy on another
// device silently resurrects anything the user removes. The registry is
// scoped per account like every other user store; cloud copies live in
// users/{uid}/tombstones and the two are union-merged on every sync.
export function tombstoneId(store: string, itemId: string): string {
  return `${store}:${itemId}`
}

export function getTombstones(): CloudTombstone[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(scopedKey(TOMBSTONES_KEY)) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function setTombstones(tombstones: CloudTombstone[]) {
  try {
    localStorage.setItem(scopedKey(TOMBSTONES_KEY), JSON.stringify(tombstones))
  } catch {
    // In-memory only this session if storage is unavailable.
  }
}

// Record a deletion locally AND enqueue the cloud tombstone. Callers should
// invoke this immediately BEFORE the delete op itself, so FIFO flush order
// lands the tombstone first — a landed-delete/landing-tombstone ordering
// inversion is the one sequence that opens a resurrection window.
export function recordTombstone(store: string, itemId: string) {
  const tombstone: CloudTombstone = {
    id: tombstoneId(store, itemId),
    store,
    itemId,
    deletedAt: new Date().toISOString(),
  }
  const existing = getTombstones()
  if (!existing.some((t) => t.id === tombstone.id)) {
    setTombstones([...existing, tombstone])
  }
  if (currentUserId) {
    pushDoc(['users', currentUserId, 'tombstones', tombstone.id], tombstone)
  }
}

function tombstoneTimestamp(t: CloudTombstone): number {
  const stamp = new Date(t.deletedAt).getTime()
  return Number.isFinite(stamp) ? stamp : 0
}

// Drop any item shadowed by a tombstone. An item strictly NEWER than its
// tombstone survives — that's the edit-after-delete conflict resolution.
function filterTombstoned<T extends { id: string; createdAt?: string | number; updatedAt?: string | number }>(
  store: string,
  items: T[],
  tombstones: Map<string, CloudTombstone>,
): T[] {
  return items.filter((item) => {
    const tombstone = tombstones.get(tombstoneId(store, item.id))
    if (!tombstone) return true
    return itemTimestamp(item) > tombstoneTimestamp(tombstone)
  })
}

function scopedKey(key: string): string {
  if (!SCOPED_BASE_KEYS.has(key)) return key
  return currentUserId && currentUserId !== 'anonymous' ? `${key}.u.${currentUserId}` : `${key}.anon`
}

function getKnownAccounts(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KNOWN_ACCOUNTS_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function rememberAccount(uid: string) {
  const known = getKnownAccounts()
  if (!known.includes(uid)) {
    known.push(uid)
    try {
      localStorage.setItem(KNOWN_ACCOUNTS_KEY, JSON.stringify(known))
    } catch {
      // Non-critical — worst case the anon import rule is stricter next time.
    }
  }
}

// Move pre-scoping legacy data into the anonymous scope exactly once. The
// first account to sign in afterwards imports it — which is the correct
// owner on the single-user devices this data was created on.
function migrateLegacyScopedKeys() {
  for (const base of SCOPED_BASE_KEYS) {
    try {
      const legacy = localStorage.getItem(base)
      if (legacy === null) continue
      const anonKey = `${base}.anon`
      const existing = localStorage.getItem(anonKey)
      if (existing === null) {
        localStorage.setItem(anonKey, legacy)
      } else {
        const a = JSON.parse(legacy)
        const b = JSON.parse(existing)
        if (Array.isArray(a) && Array.isArray(b) && a.length) {
          localStorage.setItem(anonKey, JSON.stringify(mergeById(b, a)))
        }
      }
      localStorage.removeItem(base)
    } catch {
      // A malformed legacy value should not block app startup.
    }
  }
}

// Fold signed-out data into the account's scope, then clear the anon scope so
// no other account on this device can inherit it. Only runs for the first
// account ever seen here or an account that has signed in here before.
function importAnonymousIntoAccount(uid: string) {
  for (const base of SCOPED_BASE_KEYS) {
    try {
      const raw = localStorage.getItem(`${base}.anon`)
      if (!raw) continue
      const anonItems = JSON.parse(raw)
      if (!Array.isArray(anonItems) || !anonItems.length) {
        localStorage.removeItem(`${base}.anon`)
        continue
      }
      const accountKey = `${base}.u.${uid}`
      const existingRaw = localStorage.getItem(accountKey)
      const existing = existingRaw ? JSON.parse(existingRaw) : []
      const merged = mergeById(Array.isArray(existing) ? existing : [], anonItems)
      localStorage.setItem(accountKey, JSON.stringify(merged))
      localStorage.removeItem(`${base}.anon`)
    } catch {
      // A malformed anon value is dropped rather than blocking sign-in.
      localStorage.removeItem(`${base}.anon`)
    }
  }
}

let currentUserId: string | null = null

export function getCurrentUserId(): string | null {
  return currentUserId
}

// Exposes the live YouVersion OAuth access token so it can be sent to the
// mintYouVersionFirebaseToken Cloud Function, which verifies it against
// YouVersion's API before bridging the sign-in into a real Firebase Auth
// session (see youversionFirebaseBridge.ts).
export function getYouVersionAccessToken(): string | null {
  return YouVersionPlatformConfiguration.accessToken ?? null
}

function itemTimestamp(item: { createdAt?: string | number; updatedAt?: string | number }): number {
  const stamp = new Date(item.updatedAt || item.createdAt || 0).getTime()
  return Number.isFinite(stamp) ? stamp : 0
}

function mergeById<T extends { id: string; createdAt?: string | number; updatedAt?: string | number }>(
  local: T[],
  cloud: T[],
): T[] {
  const map = new Map<string, T>()
  for (const item of cloud) {
    map.set(item.id, item)
  }
  for (const item of local) {
    const existing = map.get(item.id)
    if (!existing || itemTimestamp(item) > itemTimestamp(existing)) {
      map.set(item.id, item)
    }
  }
  return Array.from(map.values())
}

function canonicalVersionKey(versionId?: string, versionAbbreviation?: string): string {
  const abbr = versionAbbreviation?.trim().toLowerCase()
  if (abbr) return abbr
  const id = versionId?.trim().toLowerCase() ?? ''
  if (id === '-1' || id === 'kjv') return 'kjv'
  if (id === '-2' || id === 'nlt') return 'nlt'
  return id
}

function recentSearchKey(search: Pick<RecentSearch, 'verseId' | 'versionId' | 'versionAbbreviation'>): string {
  return `${search.verseId}:${canonicalVersionKey(search.versionId, search.versionAbbreviation)}`
}

function normalizeRecentSearches(searches: RecentSearch[]): RecentSearch[] {
  const seen = new Set<string>()
  const unique: RecentSearch[] = []
  const sorted = [...searches].sort((a, b) => itemTimestamp(b) - itemTimestamp(a))
  for (const search of sorted) {
    const key = recentSearchKey(search)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(search)
  }
  return unique.slice(0, MAX_RECENT_SEARCHES)
}

function bookmarkKey(bookmark: Pick<Bookmark, 'verseId' | 'versionId' | 'versionAbbreviation'>): string {
  return `${bookmark.verseId}:${canonicalVersionKey(bookmark.versionId, bookmark.versionAbbreviation)}`
}

function normalizeBookmarks(bookmarks: Bookmark[]): Bookmark[] {
  const seen = new Set<string>()
  const unique: Bookmark[] = []
  const sorted = [...bookmarks].sort((a, b) => itemTimestamp(b) - itemTimestamp(a))
  for (const bm of sorted) {
    const key = bookmarkKey(bm)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(bm)
  }
  return unique
}

function highlightKey(highlight: Pick<Highlight, 'verseId' | 'versionId' | 'versionAbbreviation'>): string {
  return `${highlight.verseId}:${canonicalVersionKey(highlight.versionId, highlight.versionAbbreviation)}`
}

export function normalizeHighlights(highlights: Highlight[]): Highlight[] {
  const seen = new Set<string>()
  const unique: Highlight[] = []
  const sorted = [...highlights].sort((a, b) => itemTimestamp(b) - itemTimestamp(a))
  for (const h of sorted) {
    const key = highlightKey(h)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(h)
  }
  return unique
}

// Multiple auth paths (firebase auth-state, YouVersion id effect, manual
// sync button) can fire syncUserData for the same user simultaneously —
// collapse concurrent runs into one instead of doubling the cloud reads.
const inflightSyncs = new Map<string, Promise<void>>()

export function syncUserData(userId: string): Promise<void> {
  const existing = inflightSyncs.get(userId)
  if (existing) return existing
  const promise = syncUserDataImpl(userId).finally(() => {
    if (inflightSyncs.get(userId) === promise) inflightSyncs.delete(userId)
  })
  inflightSyncs.set(userId, promise)
  return promise
}

async function syncUserDataImpl(userId: string) {
  // Firestore's rules key every user doc on request.auth.uid — which is the
  // Firebase session uid, not the bare YouVersion id callers pass around
  // (the bridge mints `yv_{id}`). Writing under the bare id was silently
  // denied: data looked backed-up but never left the browser, and new
  // sessions found an empty tree. Resolve the canonical uid here so every
  // call site converges on the tree the rules actually accept.
  const uid = auth.currentUser?.uid ?? userId
  currentUserId = uid
  // Fold signed-out work into the account — but only for the first account
  // ever used on this device or one that has signed in here before. A
  // never-before-seen account on a shared device must not inherit (or re-export)
  // another person's local data.
  let importAnon = false
  if (uid !== 'anonymous') {
    const known = getKnownAccounts()
    importAnon = !known.length || known.includes(uid)
    if (importAnon) {
      importAnonymousIntoAccount(uid)
    }
    rememberAccount(uid)
  }
  let cloudBookmarks: Bookmark[] = []
  let cloudFriends: Friend[] = []
  let cloudHighlights: Highlight[] = []
  let cloudNotes: Note[] = []
  let cloudRecent: RecentSearch[] = []
  let cloudMemories: Memory[] = []
  let cloudSermons: Sermon[] = []
  let cloudSeries: SermonSeries[] = []
  let cloudPaths: SavedPath[] = []
  let cloudArcs: ArcDoc[] = []
  let cloudPinnedVersionIds: number[] | null = null
  let cloudTombstones: CloudTombstone[] = []
  try {
    ;[
      cloudBookmarks,
      cloudFriends,
      cloudHighlights,
      cloudNotes,
      cloudRecent,
      cloudMemories,
      cloudSermons,
      cloudSeries,
      cloudPaths,
      cloudArcs,
      cloudPinnedVersionIds,
      cloudTombstones,
    ] = await Promise.all([
      getUserBookmarks(uid),
      getUserFriends(uid),
      getUserHighlights(uid),
      getUserNotes(uid),
      getUserRecentSearches(uid),
      getUserMemories(uid),
      getUserSermons(uid),
      getUserSermonSeries(uid),
      getUserSavedPaths(uid),
      getUserArcs(uid),
      getUserPinnedVersionIds(uid),
      getUserTombstones(uid),
    ])
  } catch (e) {
    // If cloud access is not permitted, fall back to local-only sync.
    console.warn('Cloud pull failed — staying local for this sync', e)
  }

  // Union the local and cloud tombstone registries (newest deletedAt wins per
  // item) and persist the merged view — it filters every store below, so a
  // deletion made on any device is honored here even when the stale local
  // copy is still present.
  const tombstoneMap = new Map<string, CloudTombstone>()
  for (const t of [...getTombstones(), ...cloudTombstones]) {
    const existing = tombstoneMap.get(t.id)
    if (!existing || tombstoneTimestamp(t) > tombstoneTimestamp(existing)) {
      tombstoneMap.set(t.id, t)
    }
  }
  setTombstones(Array.from(tombstoneMap.values()))

  const mergedBookmarks = filterTombstoned('bookmarks', normalizeBookmarks(
    mergeById(get<Bookmark>(BOOKMARKS_KEY), cloudBookmarks),
  ), tombstoneMap)
  const mergedFriends = filterTombstoned('friends', mergeById(getFriends(), cloudFriends), tombstoneMap)
  const mergedHighlights = filterTombstoned('highlights', normalizeHighlights(
    mergeById(get<Highlight>(HIGHLIGHTS_KEY), cloudHighlights),
  ), tombstoneMap)
  const mergedNotes = filterTombstoned('notes', mergeById(getNotes(), cloudNotes), tombstoneMap).sort(
    (a, b) => itemTimestamp(b) - itemTimestamp(a),
  )
  const mergedRecent = filterTombstoned('recentSearches', normalizeRecentSearches(
    mergeById(get<RecentSearch>(RECENT_SEARCHES_KEY), cloudRecent),
  ), tombstoneMap)
  const mergedMemories = filterTombstoned('memories', mergeById(getMemories(), cloudMemories), tombstoneMap).sort(
    (a, b) => itemTimestamp(b) - itemTimestamp(a),
  )
  // Sermon/series/path/arc stores are keyed per login id. The signed-out
  // 'anonymous' bucket is folded in only under the same import rule as the
  // scoped stores above — and crucially the merged result is written back
  // ONLY under the account's own key. Writing it back into the anonymous
  // bucket (the old behavior) meant any other account signing in on this
  // device would inherit the first account's sermons.
  const foldAnonStores = importAnon && userId !== 'anonymous'
  const localSermons = mergeById(loadSermons(userId), foldAnonStores ? loadSermons('anonymous') : [])
  const mergedSermons = filterTombstoned('sermons', mergeById(localSermons, cloudSermons), tombstoneMap)
  const localSeries = mergeById(loadSeries(userId), foldAnonStores ? loadSeries('anonymous') : [])
  const mergedSeries = filterTombstoned('sermonSeries', mergeById(localSeries, cloudSeries), tombstoneMap)
  const localPaths = mergeById(loadSavedPaths(userId), foldAnonStores ? loadSavedPaths('anonymous') : [])
  const mergedPaths = filterTombstoned('savedPaths', mergeById(localPaths, cloudPaths), tombstoneMap)
  const localArcs = mergeById(loadArcs(userId), foldAnonStores ? loadArcs('anonymous') : [])
  const mergedArcs = filterTombstoned('arcs', mergeById(localArcs, cloudArcs), tombstoneMap)

  set(BOOKMARKS_KEY, mergedBookmarks)
  set(FRIENDS_KEY, mergedFriends)
  set(HIGHLIGHTS_KEY, mergedHighlights)
  set(NOTES_KEY, mergedNotes)
  set(RECENT_SEARCHES_KEY, mergedRecent)
  set(MEMORIES_KEY, mergedMemories)
  // persist* writes local AND pushes the diff to the cloud under the authed
  // uid — the merge+push-back for these stores rides along for free. The
  // merged data is written ONLY under the account's own key; the anonymous
  // buckets are cleared directly (not via persist*, which would enqueue
  // cloud deletes for the very docs we just merged in).
  persistSermons(userId, mergedSermons)
  persistSeries(userId, mergedSeries)
  persistSavedPaths(userId, mergedPaths)
  persistArcs(userId, mergedArcs)
  if (foldAnonStores) {
    try {
      localStorage.removeItem('abide-sermons-anonymous')
      localStorage.removeItem('abide-sermon-series-anonymous')
      localStorage.removeItem('abide-wayfinder-paths-anonymous')
      localStorage.removeItem('abide-arcs-anonymous')
    } catch {
      // Non-critical — worst case the anon data is imported again next sign-in.
    }
  }

  const localPinnedVersionIds = getPinnedVersionIds(userId)
  const mergedPinnedVersionIds = Array.from(
    new Set([...localPinnedVersionIds, ...(cloudPinnedVersionIds ?? [])]),
  )
  if (mergedPinnedVersionIds.length || cloudPinnedVersionIds !== null || localPinnedVersionIds.length) {
    setPinnedVersionIds(userId, mergedPinnedVersionIds)
  }

  // Merge push-back goes through the outbox so a mid-sync failure retries
  // instead of vanishing — and shared memories re-publish their read
  // audience (backfills the field on older docs, picks up friend changes).
  // Incremental: only items the merge actually changed (local newer than the
  // cloud copy, or missing there) get pushed — re-uploading every record on
  // every sign-in was the dominant Firestore write cost.
  const pushChanged = <T extends { id: string; createdAt?: string | number; updatedAt?: string | number }>(
    coll: string,
    merged: T[],
    cloud: T[],
  ) => {
    const cloudById = new Map(cloud.map((item) => [item.id, item]))
    for (const item of merged) {
      const cloudItem = cloudById.get(item.id)
      if (cloudItem && itemTimestamp(item) <= itemTimestamp(cloudItem)) continue
      pushUserDoc(uid, coll, item)
    }
  }
  pushChanged('bookmarks', mergedBookmarks, cloudBookmarks)
  pushChanged('friends', mergedFriends, cloudFriends)
  pushChanged('highlights', mergedHighlights, cloudHighlights)
  pushChanged('notes', mergedNotes, cloudNotes)
  pushChanged('recentSearches', mergedRecent, cloudRecent)
  pushChanged('memories', mergedMemories, cloudMemories)
  reshareMemories(uid, mergedMemories)
  void flushOutbox()

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('bible-study-storage-hydrated'))
    // Sermon/path/arc lists reload on this, not on the hydrated event.
    window.dispatchEvent(new CustomEvent(SERMONS_CHANGED_EVENT))
    window.dispatchEvent(new CustomEvent(ARCS_CHANGED_EVENT))
  }
}

export function importYouVersionHighlights(
  items: { verseId: string; color?: string }[],
  versionId: string,
  versionAbbreviation: string,
) {
  const existing = getHighlights()
  const additions: Highlight[] = []
  for (const item of items) {
    if (existing.some((h) => h.verseId === item.verseId && h.versionId === versionId)) continue
    const color = item.color ? (item.color.startsWith('#') ? item.color : `#${item.color}`) : '#F5E98A'
    const highlight: Highlight = {
      id: crypto.randomUUID(),
      verseId: item.verseId,
      createdAt: new Date().toISOString(),
      versionId,
      versionAbbreviation,
      color,
    }
    additions.push(highlight)
  }
  if (!additions.length) return
  const next = normalizeHighlights([...additions, ...existing])
  set(HIGHLIGHTS_KEY, next)
  for (const highlight of additions) {
    void saveHighlightDB(highlight).catch(() => {})
    if (currentUserId) pushUserDoc(currentUserId, 'highlights', highlight)
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('bible-study-storage-hydrated'))
  }
}

export async function importAllYouVersionHighlights(
  versionId: number,
  onProgress?: (done: number, total: number, current: string) => void,
  bookIds?: string[],
  onlySavedChapters?: boolean,
): Promise<number> {
  const all = getAllVerses()
  if (!all.length) throw new Error('Bible data is not loaded yet')

  const appKey = YouVersionPlatformConfiguration.appKey
  if (!appKey) throw new Error('YouVersion app key is not configured')

  const lat = YouVersionPlatformConfiguration.accessToken
  if (!lat) throw new Error('YouVersion token is missing. Please sign in again.')

  const apiClient = new ApiClient({
    appKey,
    apiHost: 'rootedinchrist.faith/api/youversion',
    installationId: YouVersionPlatformConfiguration.installationId,
    timeout: 15000,
  })
  const bibleClient = new BibleClient(apiClient)
  const highlightsClient = new HighlightsClient(apiClient)

  const verseByRef = new Map<string, Verse>()
  const usfmToCode: Record<string, string> = {}
  for (const v of all) {
    const usfm = osisToUsfm(v.book)
    if (!usfmToCode[usfm]) usfmToCode[usfm] = v.book
    verseByRef.set(`${v.book}:${v.chapter}:${v.verse}`, v)
  }

  const bookCodeById: Record<string, string> = { ...usfmToCode }
  const localToYouVersionId: Record<string, string> = {}
  for (const v of all) {
    localToYouVersionId[v.book] = osisToUsfm(v.book)
  }

  const chapterInfos: { bookId: string; passageId: string }[] = []

  if (onlySavedChapters) {
    const saved = new Set<string>()
    for (const b of getBookmarks()) {
      const verse = findVerse(b.verseId)
      if (!verse) continue
      const youVersionBookId = localToYouVersionId[verse.book]
      if (!youVersionBookId) continue
      saved.add(`${youVersionBookId}.${verse.chapter}`)
    }
    for (const passageId of saved) {
      const parts = passageId.split('.')
      const bookId = parts[0]
      if (!bookId) continue
      chapterInfos.push({ bookId, passageId })
    }
  } else if (bookIds?.length) {
    for (const bookId of bookIds) {
      const chapters = await bibleClient.getChapters(versionId, bookId)
      for (const chapter of chapters.data) {
        chapterInfos.push({ bookId, passageId: chapter.passage_id })
      }
    }
  } else {
    const books = await bibleClient.getBooks(versionId)
    for (const book of books.data) {
      const code = usfmToCode[book.id.toUpperCase()] ?? book.id
      bookCodeById[book.id.toUpperCase()] = code
    }
    for (const book of books.data) {
      const chapters = await bibleClient.getChapters(versionId, book.id)
      for (const chapter of chapters.data) {
        chapterInfos.push({ bookId: book.id, passageId: chapter.passage_id })
      }
    }
  }

  const REQUEST_DELAY_MS = 1200
  const MAX_RETRIES = 2
  const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
  let done = 0
  let imported = 0
  for (const info of chapterInfos) {
    let retries = 0
    let items: { verseId: string; color?: string }[] = []
    while (retries <= MAX_RETRIES) {
      try {
        const { data } = await highlightsClient.getHighlights(
          { version_id: versionId, passage_id: normalizePassageId(info.passageId) },
          lat,
        )
        for (const h of data) {
          const parts = h.passage_id.split('.')
          const bookId = parts[0]
          const chapter = Number(parts[1])
          const versePart = parts[2]
          if (!bookId || !Number.isFinite(chapter) || !versePart) continue
          const localBookCode = bookCodeById[bookId.toUpperCase()] ?? bookId.toUpperCase()
          const [firstStr, lastStr] = versePart.split('-')
          const first = Number(firstStr)
          const last = lastStr ? Number(lastStr) : first
          if (!Number.isFinite(first)) continue
          const end = Number.isFinite(last) ? last : first
          for (let v = first; v <= end; v++) {
            const match = verseByRef.get(`${localBookCode}:${chapter}:${v}`)
            if (match) items.push({ verseId: match.id, color: h.color })
          }
        }
        break
      } catch (error: any) {
        const status = error?.status ?? error?.response?.status
        if (status === 429) {
          const retryAfter = Number(error?.headers?.['retry-after'] ?? error?.response?.headers?.['retry-after'] ?? 60)
          onProgress?.(done, chapterInfos.length, `throttled - waiting ${retryAfter}s`)
          await delay(retryAfter * 1000)
          retries++
          continue
        }
        console.warn('YouVersion highlights fetch failed for', info.passageId, error)
        break
      }
    }
    done++
    onProgress?.(done, chapterInfos.length, info.passageId)
    if (items.length) {
      importYouVersionHighlights(items, String(versionId), 'YouVersion')
      imported += items.length
    }
    if (done < chapterInfos.length) {
      await delay(REQUEST_DELAY_MS)
    }
  }
  return imported
}

export function clearCurrentUser() {
  currentUserId = null
}

let indexedDBHydrated = false

async function hydrateFromIndexedDB() {
  if (indexedDBHydrated) return
  indexedDBHydrated = true
  try {
    const needsNotes = localStorage.getItem(scopedKey(NOTES_KEY)) === null
    const needsBookmarks = localStorage.getItem(scopedKey(BOOKMARKS_KEY)) === null
    const needsHighlights = localStorage.getItem(scopedKey(HIGHLIGHTS_KEY)) === null
    const needsRecentSearches = localStorage.getItem(scopedKey(RECENT_SEARCHES_KEY)) === null
    const [notes, bookmarks, highlights, recent] = await Promise.all([
      getNotesDB(),
      getBookmarksDB(),
      getHighlightsDB(),
      getRecentSearchesDB(),
    ])
    if (needsNotes && notes.length) localStorage.setItem(scopedKey(NOTES_KEY), JSON.stringify(notes))
    if (needsBookmarks && bookmarks.length) localStorage.setItem(scopedKey(BOOKMARKS_KEY), JSON.stringify(normalizeBookmarks(bookmarks)))
    if (needsHighlights && highlights.length) localStorage.setItem(scopedKey(HIGHLIGHTS_KEY), JSON.stringify(normalizeHighlights(highlights)))
    if (needsRecentSearches && recent.length) localStorage.setItem(scopedKey(RECENT_SEARCHES_KEY), JSON.stringify(normalizeRecentSearches(recent)))
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('bible-study-storage-hydrated'))
    }
  } catch {
    // IndexedDB is optional; localStorage remains authoritative.
  }
}

void hydrateFromIndexedDB()

export interface User {
  id: string
  name: string
  email: string
}

export function getUser(): User | null {
  const raw = localStorage.getItem(USER_KEY)
  return raw ? JSON.parse(raw) : null
}

export function setUser(user: User) {
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function clearUser() {
  localStorage.removeItem(USER_KEY)
}

migrateLegacyScopedKeys()

function get<T>(key: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(scopedKey(key)) || '[]')
  } catch {
    return []
  }
}

function set<T>(key: string, value: T[]) {
  localStorage.setItem(scopedKey(key), JSON.stringify(value))
}

export function getNotes(): Note[] {
  return get<Note>(NOTES_KEY)
}

const DEFAULT_MARK_COLOR = '#F5E98A'

// Bookmarks and highlights are unified into a single "saved mark" backed by
// the highlight store — highlights are what sync to the YouVersion account.
// Legacy local/cloud bookmark rows are converted on first read so nothing is
// lost; BOOKMARKS_KEY is emptied afterwards so this runs once per batch.
function migrateLegacyBookmarks() {
  const legacy = get<Bookmark>(BOOKMARKS_KEY)
  if (!legacy.length) return
  const additions = legacy.map(
    (b): Highlight => ({
      id: b.id,
      verseId: b.verseId,
      label: b.label,
      createdAt: b.createdAt,
      versionId: b.versionId,
      versionAbbreviation: b.versionAbbreviation,
      color: b.color ?? DEFAULT_MARK_COLOR,
    }),
  )
  setHighlights(normalizeHighlights([...additions, ...getHighlights()]))
  for (const highlight of additions) {
    void saveHighlightDB(highlight).catch(() => {})
    if (currentUserId) pushUserDoc(currentUserId, 'highlights', highlight)
  }
  set(BOOKMARKS_KEY, [])
}

export function getBookmarks(): Bookmark[] {
  migrateLegacyBookmarks()
  // Unified marks: bookmarks are a read view over the highlight store so all
  // existing consumers show every saved verse.
  return getHighlights().map((h) => ({
    id: h.id,
    verseId: h.verseId,
    label: h.label ?? h.versionAbbreviation ?? 'Saved',
    createdAt: h.createdAt,
    versionId: h.versionId,
    versionAbbreviation: h.versionAbbreviation,
    color: h.color,
  }))
}

export function setHighlights(value: Highlight[]) {
  set(HIGHLIGHTS_KEY, normalizeHighlights(value))
}

export function getHighlights(): Highlight[] {
  return normalizeHighlights(get<Highlight>(HIGHLIGHTS_KEY))
}

function getYouVersionHighlightsClient(): HighlightsClient | null {
  const appKey = YouVersionPlatformConfiguration.appKey
  if (!appKey || !YouVersionPlatformConfiguration.accessToken) return null
  return new HighlightsClient(
    new ApiClient({
      appKey,
      apiHost: 'rootedinchrist.faith/api/youversion',
      installationId: YouVersionPlatformConfiguration.installationId,
      timeout: 15000,
    }),
  )
}

// Best-effort push of a saved mark to the user's YouVersion account. Silently
// no-ops when signed out, when the version isn't a YouVersion one, or when the
// write_highlights scope hasn't been granted — the local mark always stands.
export function pushHighlightToYouVersion(highlight: Highlight) {
  const client = getYouVersionHighlightsClient()
  const versionId = Number(highlight.versionId)
  if (!client || !Number.isFinite(versionId) || versionId <= 0) return
  const passageId = normalizePassageId(highlight.verseId)
  const color = (highlight.color || DEFAULT_MARK_COLOR).replace(/^#/, '')
  void client.createHighlight({ version_id: versionId, passage_id: passageId, color }).catch(() => {})
}

export function removeHighlightFromYouVersion(highlight: Highlight) {
  const client = getYouVersionHighlightsClient()
  const versionId = Number(highlight.versionId)
  if (!client || !Number.isFinite(versionId) || versionId <= 0) return
  const passageId = normalizePassageId(highlight.verseId)
  void client.deleteHighlight(passageId, { version_id: versionId }).catch(() => {})
}

export function saveHighlight(highlight: Highlight): Highlight {
  const highlights = getHighlights()
  const next = [highlight, ...highlights.filter((h) => h.id !== highlight.id)]
  setHighlights(next)
  void saveHighlightDB(highlight).catch(() => {})
  if (currentUserId) pushUserDoc(currentUserId, 'highlights', highlight)
  pushHighlightToYouVersion(highlight)
  return highlight
}

export function deleteHighlight(id: string) {
  const removed = getHighlights().find((h) => h.id === id)
  setHighlights(getHighlights().filter((h) => h.id !== id))
  void deleteHighlightDB(id).catch(() => {})
  recordTombstone('highlights', id)
  if (currentUserId) pullUserDoc(currentUserId, 'highlights', id)
  if (removed) removeHighlightFromYouVersion(removed)
}

export function clearHighlights() {
  // Per-item delete keeps the DB/cloud/YouVersion cleanup identical to
  // single deletes — a bulk key wipe would leave remote rows orphaned.
  getHighlights().forEach((h) => deleteHighlight(h.id))
}

// ── Wayfinder pins ────────────────────────────────────────────────────────
// Scene markers pinned inside the constellation — deliberately separate
// from bookmarks/marks: a pin is a Wayfinder anchor, not a saved mark, so
// it doesn't join the mark trail or sync to YouVersion.
const PINS_KEY = 'abide-wayfinder-pins'

export interface WayfinderPin {
  id: string
  verseId: string
  createdAt: string
}

export function getPins(): WayfinderPin[] {
  return get<WayfinderPin>(PINS_KEY)
}

export function togglePin(verseId: string): boolean {
  const pins = getPins()
  const existing = pins.find((p) => p.verseId === verseId)
  if (existing) {
    set(PINS_KEY, pins.filter((p) => p.id !== existing.id))
    return false
  }
  set(PINS_KEY, [...pins, { id: crypto.randomUUID(), verseId, createdAt: new Date().toISOString() }])
  return true
}

export function removePin(verseId: string) {
  set(PINS_KEY, getPins().filter((p) => p.verseId !== verseId))
}

export function clearPins() {
  set(PINS_KEY, [])
}

export function isHighlighted(verseId: string, versionId?: string, versionAbbreviation?: string): { id: string; color: string } | undefined {
  const key = `${verseId}:${canonicalVersionKey(versionId, versionAbbreviation)}`
  return getHighlights().find((h) => highlightKey(h) === key)
}

export function toggleHighlight(
  verseId: string,
  versionId?: string,
  versionAbbreviation?: string,
  color?: string,
): boolean {
  const highlights = getHighlights()
  const incomingKey = `${verseId}:${canonicalVersionKey(versionId, versionAbbreviation)}`
  const exists = highlights.find((h) => highlightKey(h) === incomingKey)
  const existingColor = exists?.color
  if (exists) {
    deleteHighlight(exists.id)
  }
  if (!color || (existingColor && color === existingColor)) {
    return false
  }
  const h: Highlight = {
    id: crypto.randomUUID(),
    verseId,
    createdAt: new Date().toISOString(),
    versionId,
    versionAbbreviation,
    color,
  }
  saveHighlight(h)
  return true
}

export function saveNote(verseId: string, body: string): Note {
  const notes = getNotes()
  const existing = notes.find((n) => n.verseId === verseId)
  const id = existing ? existing.id : crypto.randomUUID()
  const note: Note = { id, verseId, body, updatedAt: new Date().toISOString() }
  const next = [note, ...notes.filter((n) => n.verseId !== verseId)]
  set(NOTES_KEY, next)
  void saveNoteDB(note).catch(() => {})
  if (currentUserId) pushUserDoc(currentUserId, 'notes', note)
  return note
}

export function deleteNote(id: string) {
  set(NOTES_KEY, getNotes().filter((n) => n.id !== id))
  void deleteNoteDB(id).catch(() => {})
  recordTombstone('notes', id)
  if (currentUserId) pullUserDoc(currentUserId, 'notes', id)
}

export function toggleBookmark(verseId: string, versionId?: string, versionAbbreviation?: string): boolean {
  // Unified marks: a bookmark toggle is a highlight toggle — removes the mark
  // regardless of colour, saves with the default colour when absent.
  const existing = isHighlighted(verseId, versionId, versionAbbreviation)
  if (existing) {
    deleteHighlight(existing.id)
    return false
  }
  return toggleHighlight(verseId, versionId, versionAbbreviation, DEFAULT_MARK_COLOR)
}

export function isBookmarked(verseId: string, versionId?: string, versionAbbreviation?: string): boolean {
  return Boolean(isHighlighted(verseId, versionId, versionAbbreviation))
}

export function getRecentSearches(): RecentSearch[] {
  return normalizeRecentSearches(get<RecentSearch>(RECENT_SEARCHES_KEY))
}

export function addRecentSearch(entry: { query: string; verseId: string; reference: string; versionId?: string; versionAbbreviation?: string }) {
  const query = entry.query?.trim()
  if (!query || !entry.verseId) return
  const recent: RecentSearch = {
    id: crypto.randomUUID(),
    query,
    verseId: entry.verseId,
    reference: entry.reference,
    createdAt: new Date().toISOString(),
    versionId: entry.versionId,
    versionAbbreviation: entry.versionAbbreviation,
  }
  const existing = getRecentSearches()
  const key = recentSearchKey(recent)
  const next = [recent, ...existing.filter((item) => recentSearchKey(item) !== key)].slice(0, MAX_RECENT_SEARCHES)
  set(RECENT_SEARCHES_KEY, next)
  void saveRecentSearchDB(recent).catch(() => {})
  if (currentUserId) pushUserDoc(currentUserId, 'recentSearches', recent)
}

export function clearRecentSearches() {
  localStorage.removeItem(scopedKey(RECENT_SEARCHES_KEY))
  void clearRecentSearchesDB().catch(() => {})
  if (currentUserId) clearUserColl(currentUserId, 'recentSearches')
}

export function getMemories(): Memory[] {
  return get<Memory>(MEMORIES_KEY)
}

// Shared memories carry their read audience (owner + current friends) on the
// doc — the rules grant reads by `uid in audience`. Re-published on every
// write, on friends-list changes, and on sync, so the audience catches adds,
// removals, and backfills onto docs written before the field existed.
function reshareMemories(uid: string, memories: Memory[]) {
  const audience = [
    uid,
    ...getFriends().map((f) => f.userId).filter((id) => id !== uid),
  ]
  for (const m of memories) {
    if (m.shareLevel === 'private') continue
    pushDoc(['publicMemories', m.id], { ...m, ownerUserId: uid, audience })
  }
}

export function saveMemory(memory: Memory): Memory[] {
  const memories = getMemories()
  const existing = memories.find((m) => m.id === memory.id)
  const next = existing
    ? memories.map((m) => (m.id === memory.id ? { ...memory, updatedAt: new Date().toISOString() } : m))
    : [memory, ...memories]
  set(MEMORIES_KEY, next)
  if (currentUserId) {
    // Private memories back up to the account too — shareLevel only decides
    // whether a copy also lands in the shared feed.
    pushUserDoc(currentUserId, 'memories', memory)
    if (memory.shareLevel === 'private') {
      pullDoc(['publicMemories', memory.id])
    } else {
      reshareMemories(currentUserId, [memory])
    }
  }
  return next
}

export function deleteMemory(id: string): Memory[] {
  const removed = getMemories().find((m) => m.id === id)
  const next = getMemories().filter((m) => m.id !== id)
  set(MEMORIES_KEY, next)
  recordTombstone('memories', id)
  if (currentUserId) {
    pullUserDoc(currentUserId, 'memories', id)
    pullDoc(['publicMemories', id])
    if (removed?.photoUrl) pullStoragePaths(memoryPhotoPaths(currentUserId, id))
  }
  return next
}

export function getFriends(): Friend[] {
  return get<Friend>(FRIENDS_KEY)
}

export function saveFriend(friend: Friend): Friend[] {
  const friends = getFriends()
  const existing = friends.find((f) => f.id === friend.id)
  const next = existing
    ? friends.map((f) => (f.id === friend.id ? friend : f))
    : [friend, ...friends]
  set(FRIENDS_KEY, next)
  if (currentUserId) {
    pushUserDoc(currentUserId, 'friends', friend)
    // The new friend gains read access to already-shared memories.
    reshareMemories(currentUserId, getMemories())
  }
  return next
}

export function deleteFriend(id: string): Friend[] {
  const next = getFriends().filter((f) => f.id !== id)
  set(FRIENDS_KEY, next)
  recordTombstone('friends', id)
  if (currentUserId) {
    pullUserDoc(currentUserId, 'friends', id)
    // Dropping a friend revokes them — re-publish shared memories minus them.
    reshareMemories(currentUserId, getMemories())
  }
  return next
}
