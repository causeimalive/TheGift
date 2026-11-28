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

const DAY_MS = 86400000
const dayStart = (t: number) => {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

// Consecutive-day streak of journey activity, ending today (or yesterday —
// you don't lose a streak for not having marked yet this morning).
export function journeyDayStreak(stops: JourneyStop[]): number {
  const days = new Set(stops.map((s) => dayStart(s.at)))
  if (days.size === 0) return 0
  let cursor = dayStart(Date.now())
  if (!days.has(cursor)) {
    cursor -= DAY_MS
    if (!days.has(cursor)) return 0
  }
  let streak = 0
  while (days.has(cursor)) {
    streak++
    cursor -= DAY_MS
  }
  return streak
}

// Stops per calendar week, oldest → newest, for the last `weeks` weeks.
export function journeyWeeklyCounts(stops: JourneyStop[], weeks = 8): number[] {
  const counts = new Array(weeks).fill(0)
  const thisWeekStart = dayStart(Date.now()) - new Date().getDay() * DAY_MS
  for (const s of stops) {
    const idx = Math.floor((thisWeekStart - dayStart(s.at)) / (7 * DAY_MS))
    const slot = weeks - 1 - idx
    if (slot >= 0 && slot < weeks) counts[slot]++
  }
  return counts
}

export type OnThisDayItem = { verseId: string; kind: string; yearsAgo: number; at: number }

// Marks made on this calendar date in earlier years — the "on this day" hook.
export function onThisDayItems(
  bookmarks: Bookmark[],
  highlights: Highlight[],
  notes: Note[],
  memories: Memory[],
): OnThisDayItem[] {
  const now = new Date()
  const items: OnThisDayItem[] = []
  const push = (verseId: string | undefined, kind: string, at: string | undefined) => {
    if (!verseId || !at) return
    const d = new Date(at)
    if (!Number.isFinite(d.getTime())) return
    if (d.getMonth() === now.getMonth() && d.getDate() === now.getDate() && d.getFullYear() < now.getFullYear()) {
      items.push({ verseId, kind, yearsAgo: now.getFullYear() - d.getFullYear(), at: d.getTime() })
    }
  }
  for (const b of bookmarks) push(b.verseId, 'mark', b.createdAt)
  for (const h of highlights) push(h.verseId, 'highlight', h.createdAt ?? h.updatedAt)
  for (const n of notes) push(n.verseId, 'note', n.updatedAt)
  for (const m of memories) push(m.verseId, m.type, m.createdAt)
  return items.sort((a, b) => a.at - b.at)
}
