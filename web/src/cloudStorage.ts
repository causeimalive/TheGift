import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { db } from './firebase'
import { Bookmark, Comment, Friend, Highlight, Memory, Note, PublicMemory, Reaction, RecentSearch } from './types'
// Type-only imports — erased at compile time, so these create no runtime
// cycle with sermons.ts/paths.ts (which call back into this module).
import type { Sermon, SermonSeries } from './sermons'
import type { SavedPath } from './paths'
import type { ArcDoc } from './arcs'

// READ side of cloud sync. Every WRITE goes through syncOutbox.ts — queued,
// retried, never silently dropped.

async function getCollection<T>(userId: string, name: string): Promise<T[]> {
  const snap = await getDocs(collection(db, 'users', userId, name))
  return snap.docs.map((d) => d.data() as T)
}

type UserProfileDoc = {
  id: string
  pinnedVersionIds: number[]
}

const USER_PROFILE_COLLECTION = 'profile'
const USER_PROFILE_DOC_ID = 'settings'

export async function getUserPinnedVersionIds(userId: string): Promise<number[] | null> {
  const snap = await getDoc(doc(db, 'users', userId, USER_PROFILE_COLLECTION, USER_PROFILE_DOC_ID))
  if (!snap.exists()) return null
  const data = snap.data() as Partial<UserProfileDoc> | undefined
  const ids = Array.from(new Set((data?.pinnedVersionIds ?? []).map((item) => Number(item)).filter((item) => Number.isFinite(item))))
  return ids
}

export function getUserBookmarks(userId: string): Promise<Bookmark[]> {
  return getCollection<Bookmark>(userId, 'bookmarks')
}

export function getUserHighlights(userId: string): Promise<Highlight[]> {
  return getCollection<Highlight>(userId, 'highlights')
}

export function getUserNotes(userId: string): Promise<Note[]> {
  return getCollection<Note>(userId, 'notes')
}

export function getUserRecentSearches(userId: string): Promise<RecentSearch[]> {
  return getCollection<RecentSearch>(userId, 'recentSearches')
}

export function getUserMemories(userId: string): Promise<Memory[]> {
  return getCollection<Memory>(userId, 'memories')
}

export function getUserSermons(userId: string): Promise<Sermon[]> {
  return getCollection<Sermon>(userId, 'sermons')
}

export function getUserSermonSeries(userId: string): Promise<SermonSeries[]> {
  return getCollection<SermonSeries>(userId, 'sermonSeries')
}

export function getUserSavedPaths(userId: string): Promise<SavedPath[]> {
  return getCollection<SavedPath>(userId, 'savedPaths')
}

export function getUserArcs(userId: string): Promise<ArcDoc[]> {
  return getCollection<ArcDoc>(userId, 'arcs')
}

// Every doc shared to this viewer — their own shared memories plus anything a
// friend wrote with them in the audience. Firestore rules mirror this check,
// so the query is provable: every returned doc passes `uid in audience`.
// (Docs shared 'public' are also world-readable by rule, but no surface shows
// a strangers feed — the friends feed is this query filtered by owner.)
export async function getSharedMemories(viewerUserId: string): Promise<PublicMemory[]> {
  const snap = await getDocs(
    query(collection(db, 'publicMemories'), where('audience', 'array-contains', viewerUserId)),
  )
  return snap.docs.map((d) => d.data() as PublicMemory)
}

export function getUserFriends(userId: string): Promise<Friend[]> {
  return getCollection<Friend>(userId, 'friends')
}

// Deletion tombstones — one doc per deleted item, keyed `<store>:<itemId>`.
// They let sync distinguish "absent because deleted" from "absent because
// never uploaded", so a stale local copy on another device can't resurrect
// something the user deliberately removed.
export type CloudTombstone = {
  id: string
  store: string
  itemId: string
  deletedAt: string
}

export function getUserTombstones(userId: string): Promise<CloudTombstone[]> {
  return getCollection<CloudTombstone>(userId, 'tombstones')
}

export function getMemoryComments(memoryId: string): Promise<Comment[]> {
  return new Promise(async (resolve, reject) => {
    try {
      const snap = await getDocs(collection(db, 'publicMemories', memoryId, 'comments'))
      resolve(snap.docs.map((d) => d.data() as Comment))
    } catch (e) {
      reject(e)
    }
  })
}

export function getMemoryReactions(memoryId: string): Promise<Reaction[]> {
  return new Promise(async (resolve, reject) => {
    try {
      const snap = await getDocs(collection(db, 'publicMemories', memoryId, 'reactions'))
      resolve(snap.docs.map((d) => d.data() as Reaction))
    } catch (e) {
      reject(e)
    }
  })
}
