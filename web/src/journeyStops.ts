import { findVerse } from './bible'
import { Bookmark, Highlight, Memory, Note, Verse } from './types'

export type JourneyStop = {
  verse: Verse
  at: number
  kinds: Set<string>
  mood?: string
}

// Unified waypoint projection: every mark, highlight, note, and memory the
// user has saved becomes a stop on their journey. One stop per verse
// (deduped), sorted by earliest activity. Shared by the Wayfinder (waypoint
// ring, journey path, timeline scrubber) and the Journey hub tab.
export function computeJourneyStops(
  bookmarks: Bookmark[],
  highlights: Highlight[],
  notes: Note[],
  memories: Memory[],
): JourneyStop[] {
  type WaypointInfo = { at: number; kinds: Set<string>; mood?: string }
  const byVerse = new Map<string, WaypointInfo>()
  const add = (verseId: string | undefined, kind: string, at?: string) => {
    if (!verseId) return
    const t = at ? new Date(at).getTime() : Number.NaN
    const stamp = Number.isFinite(t) ? t : Date.now()
    const entry = byVerse.get(verseId) ?? { at: stamp, kinds: new Set<string>() }
    entry.kinds.add(kind)
    if (stamp < entry.at) entry.at = stamp
    byVerse.set(verseId, entry)
  }
  for (const b of bookmarks) add(b.verseId, 'mark', b.createdAt)
  for (const h of highlights) add(h.verseId, 'highlight', h.createdAt ?? h.updatedAt)
  for (const n of notes) add(n.verseId, 'note', n.updatedAt)
  for (const m of memories) {
    add(m.verseId, m.type, m.createdAt)
    const entry = m.verseId ? byVerse.get(m.verseId) : undefined
    if (entry && m.mood) entry.mood = m.mood
  }
  return [...byVerse.entries()]
    .map(([verseId, info]) => ({ verse: findVerse(verseId), info }))
    .filter((e): e is { verse: Verse; info: WaypointInfo } => Boolean(e.verse))
    .sort((a, b) => a.info.at - b.info.at)
    .map((e) => ({ verse: e.verse, at: e.info.at, kinds: e.info.kinds, mood: e.info.mood }))
}
