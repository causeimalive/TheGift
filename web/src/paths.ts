import { auth } from './firebase'
import { pullUserDoc, pushTombstone, pushUserDoc } from './syncOutbox'

// Saved dust paths — user-authored trails through scripture, persisted
// locally per user. Each becomes a playable journey in the Wayfinder and a
// seed for sermon trails in the Forge.
export type SavedPath = { id: string; name: string; verseIds: string[] }

const savedPathsKey = (userId: string | null | undefined) =>
  `abide-wayfinder-paths-${userId ?? 'anonymous'}`

export function loadSavedPaths(userId: string | null | undefined): SavedPath[] {
  try {
    const raw = window.localStorage.getItem(savedPathsKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p: unknown): p is SavedPath =>
        typeof p === 'object' && p !== null &&
        typeof (p as { id?: unknown }).id === 'string' &&
        typeof (p as { name?: unknown }).name === 'string' &&
        Array.isArray((p as { verseIds?: unknown }).verseIds),
    )
  } catch {
    return []
  }
}

export function persistSavedPaths(userId: string | null | undefined, paths: SavedPath[]): void {
  const prev = loadSavedPaths(userId)
  try {
    window.localStorage.setItem(savedPathsKey(userId), JSON.stringify(paths))
  } catch {
    // Storage can be unavailable (private mode) — paths become session-only.
  }
  // Cloud backup under the Firebase-auth uid — the same canonical id
  // syncUserData uses. No session → no-op; the next sign-in merge carries
  // local work up.
  const uid = auth.currentUser?.uid
  if (!uid) return
  const prevById = new Map(prev.map((p) => [p.id, p]))
  const nextIds = new Set(paths.map((p) => p.id))
  for (const p of paths) {
    const old = prevById.get(p.id)
    if (!old || old.name !== p.name || old.verseIds.join(',') !== p.verseIds.join(',')) {
      pushUserDoc(uid, 'savedPaths', p)
    }
  }
  for (const p of prev) {
    if (!nextIds.has(p.id)) { pushTombstone(uid, 'savedPaths', p.id); pullUserDoc(uid, 'savedPaths', p.id) }
  }
}
