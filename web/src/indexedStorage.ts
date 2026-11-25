import { Bookmark, Highlight, Note } from './types'

interface RecentSearch {
  id: string
  query: string
  verseId: string
  reference: string
  createdAt: string
}

const DB_NAME = 'rooted-bible-study'
const DB_VERSION = 3

const STORE_NOTES = 'notes'
const STORE_BOOKMARKS = 'bookmarks'
const STORE_HIGHLIGHTS = 'highlights'
const STORE_RECENT = 'recentSearches'
const STORE_DATA_CACHE = 'dataCache'
// Bump to force a one-time refetch of every cached payload — entries under an
// older version are simply never read again.
export const DATA_CACHE_VERSION = '20261125a'

// Shared key for the cached YouVersion version catalog. Lives here (not in
// YouVersionReaderTab) so SermonTab/Wayfinder can read it without importing
// the YouVersion SDK module graph — that import chain was a crash risk at
// module load. Namespaced by DATA_CACHE_VERSION: an unversioned @2 snapshot
// previously survived every cache bump and could serve stale versions forever.
export const ALL_VERSIONS_CACHE_KEY = `youversion-all-bible-versions@3-${DATA_CACHE_VERSION}`
// The pre-namespace catalog key — kept only as a last-ditch fallback when the
// live fetch fails, so pickers degrade to stale data rather than empty.
export const LEGACY_VERSIONS_CACHE_KEY = 'youversion-all-bible-versions@2'
// Dispatched whenever the cached catalog is updated so components that read
// it once at mount (settings count, Wayfinder sky) can refresh without
// re-fetching.
export const ALL_VERSIONS_CACHE_UPDATED_EVENT = 'youversion-all-bible-versions-updated'

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (e) {
      dbPromise = null
      reject(e)
      return
    }
    // A pending upgrade can queue an open forever (another tab or a stale
    // WebView connection holds the DB) — never let it stall the boot.
    const timer = setTimeout(() => { dbPromise = null; reject(new Error('IndexedDB open timed out')) }, 2000)
    // Clear the cached promise on failure — otherwise one transient IndexedDB
    // error poisons every later call for the rest of the session.
    request.onerror = () => { clearTimeout(timer); dbPromise = null; reject(request.error) }
    request.onsuccess = () => { clearTimeout(timer); resolve(request.result) }
    // Another open tab/window holding an older DB version pauses this open
    // indefinitely — fall back to an unversioned open so data still loads.
    request.onblocked = () => {
      try {
        const fallback = indexedDB.open(DB_NAME)
        fallback.onsuccess = () => { clearTimeout(timer); resolve(fallback.result) }
        // If the fallback also queues behind the upgrade, the timer wins.
      } catch { /* timer wins */ }
    }
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result
      if (!db.objectStoreNames.contains(STORE_NOTES)) db.createObjectStore(STORE_NOTES, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) db.createObjectStore(STORE_BOOKMARKS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(STORE_HIGHLIGHTS)) db.createObjectStore(STORE_HIGHLIGHTS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(STORE_RECENT)) db.createObjectStore(STORE_RECENT, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(STORE_DATA_CACHE)) db.createObjectStore(STORE_DATA_CACHE, { keyPath: 'key' })
    }
  })
  return dbPromise
}

function isAvailable(): boolean {
  return typeof indexedDB !== 'undefined'
}

async function getAll<T>(storeName: string): Promise<T[]> {
  if (!isAvailable()) return []
  try {
    const db = await openDB()
    return await new Promise<T[]>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly')
      const store = transaction.objectStore(storeName)
      const request = store.getAll()
      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve((request.result as T[]) ?? [])
    })
  } catch {
    return []
  }
}

async function put<T extends { id: string }>(storeName: string, item: T): Promise<T> {
  if (!isAvailable()) return item
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite')
    const store = transaction.objectStore(storeName)
    const request = store.put(item)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(item)
  })
}

async function remove(storeName: string, id: string): Promise<void> {
  if (!isAvailable()) return
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite')
    const store = transaction.objectStore(storeName)
    const request = store.delete(id)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve()
  })
}

async function clearStore(storeName: string): Promise<void> {
  if (!isAvailable()) return
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite')
    const store = transaction.objectStore(storeName)
    const request = store.clear()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve()
  })
}

export async function getNotesDB(): Promise<Note[]> {
  const notes = await getAll<Note>(STORE_NOTES)
  return notes.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
}

export async function saveNoteDB(note: Note): Promise<Note> {
  return put(STORE_NOTES, note)
}

export async function deleteNoteDB(id: string): Promise<void> {
  return remove(STORE_NOTES, id)
}

export async function getBookmarksDB(): Promise<Bookmark[]> {
  const bookmarks = await getAll<Bookmark>(STORE_BOOKMARKS)
  return bookmarks.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

export async function saveBookmarkDB(bookmark: Bookmark): Promise<Bookmark> {
  return put(STORE_BOOKMARKS, bookmark)
}

export async function deleteBookmarkDB(id: string): Promise<void> {
  return remove(STORE_BOOKMARKS, id)
}

export async function getHighlightsDB(): Promise<Highlight[]> {
  const highlights = await getAll<Highlight>(STORE_HIGHLIGHTS)
  return highlights.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

export async function saveHighlightDB(highlight: Highlight): Promise<Highlight> {
  return put(STORE_HIGHLIGHTS, highlight)
}

export async function deleteHighlightDB(id: string): Promise<void> {
  return remove(STORE_HIGHLIGHTS, id)
}

export async function getRecentSearchesDB(): Promise<RecentSearch[]> {
  const searches = await getAll<RecentSearch>(STORE_RECENT)
  return searches.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

export async function saveRecentSearchDB(search: RecentSearch): Promise<RecentSearch> {
  return put(STORE_RECENT, search)
}

export async function clearRecentSearchesDB(): Promise<void> {
  return clearStore(STORE_RECENT)
}

export interface DataCacheEntry<T = unknown> {
  key: string
  data: T
  cachedAt: string
}

export async function getCachedData<T = unknown>(key: string): Promise<T | null> {
  if (!isAvailable()) return null
  // The cache is an optimisation, never a hard dependency — a wedged
  // IndexedDB must fall through to the network instead of starving data loads.
  let db: IDBDatabase
  try {
    db = await openDB()
  } catch {
    return null
  }
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(STORE_DATA_CACHE, 'readonly')
      const store = transaction.objectStore(STORE_DATA_CACHE)
      const request = store.get(key)
      request.onerror = () => resolve(null)
      request.onsuccess = () => {
        const result = request.result as DataCacheEntry<T> | undefined
        resolve(result?.data ?? null)
      }
    } catch {
      resolve(null)
    }
  })
}

export async function setCachedData<T = unknown>(key: string, data: T): Promise<void> {
  if (!isAvailable()) return
  const entry: DataCacheEntry<T> = { key, data, cachedAt: new Date().toISOString() }
  await put(STORE_DATA_CACHE, entry as unknown as { id: string })
}

export async function clearDataCache(): Promise<void> {
  return clearStore(STORE_DATA_CACHE)
}

/** Remove one cached payload (e.g. after a shape validation failure). */
export async function deleteCachedData(key: string): Promise<void> {
  if (!isAvailable()) return
  try {
    const db = await openDB()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_DATA_CACHE, 'readwrite')
      const req = tx.objectStore(STORE_DATA_CACHE).delete(key)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    })
  } catch {
    /* best effort */
  }
}

export async function fetchCachedJson<T = unknown>(url: string, key: string): Promise<T> {
  const cacheKey = `${key}@${DATA_CACHE_VERSION}`
  const cached = await getCachedData<T>(cacheKey)
  if (cached !== null) return cached
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.statusText}`)
  const data = (await response.json()) as T
  void setCachedData(cacheKey, data).catch(() => {})
  return data
}

export async function fetchCachedText(url: string, key: string): Promise<string> {
  const cacheKey = `${key}@${DATA_CACHE_VERSION}`
  const cached = await getCachedData<string>(cacheKey)
  if (cached !== null) return cached
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Failed to fetch ${url}: ${response.statusText}`)
  const data = await response.text()
  void setCachedData(cacheKey, data).catch(() => {})
  return data
}
