import { findVerse } from './bible'
import { getPlacesForVerse } from './places'
import { Bookmark, Friend, Highlight, Memory, Note, Verse } from './types'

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

// ── Deeper stats for the hub's visual layers ───────────────────────────────

// Stops per day-of-week (0 = Sunday … 6 = Saturday).
export function dayOfWeekCounts(stops: JourneyStop[]): number[] {
  const counts = new Array(7).fill(0)
  for (const s of stops) counts[new Date(s.at).getDay()]++
  return counts
}

// Stops per hour-of-day (0–23).
export function hourOfDayCounts(stops: JourneyStop[]): number[] {
  const counts = new Array(24).fill(0)
  for (const s of stops) counts[new Date(s.at).getHours()]++
  return counts
}

// Stops per local day, keyed by day-start timestamp — for the heatmap.
export function dailyCounts(stops: JourneyStop[]): Map<number, number> {
  const counts = new Map<number, number>()
  for (const s of stops) {
    const d = dayStart(s.at)
    counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  return counts
}

// Stops per canonical book code — for the atlas.
export function bookStopCounts(stops: JourneyStop[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const s of stops) counts.set(s.verse.book, (counts.get(s.verse.book) ?? 0) + 1)
  return counts
}

// Mark-kind totals across everything saved — for the donut.
export function kindCounts(
  bookmarks: Bookmark[],
  highlights: Highlight[],
  notes: Note[],
  memories: Memory[],
): Record<string, number> {
  const counts: Record<string, number> = { mark: bookmarks.length, highlight: highlights.length, note: notes.length, prayer: 0, photo: 0, bookmark: 0 }
  for (const m of memories) counts[m.type] = (counts[m.type] ?? 0) + 1
  return counts
}

export function tagFrequencies(memories: Memory[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const m of memories) for (const t of m.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count)
}

// ── Milestones ──────────────────────────────────────────────────────────────

export type Milestone = { id: string; label: string; detail: string; earned: boolean }

const GOSPELS = ['Matt', 'Mark', 'Luke', 'John']
const TORAH = ['Gen', 'Exod', 'Lev', 'Num', 'Deut']

export function journeyMilestones(stops: JourneyStop[], memories: Memory[], friends: Friend[]): Milestone[] {
  const books = new Set(stops.map((s) => s.verse.book))
  const streak = journeyDayStreak(stops)
  const hasPhoto = memories.some((m) => m.photoUrl || m.photoThumbUrl)
  const hasShared = memories.some((m) => m.shareLevel === 'friends' || m.shareLevel === 'public')
  return [
    { id: 'first', label: 'First steps', detail: '1+ stops', earned: stops.length > 0 },
    { id: 'ten', label: 'Finding the rhythm', detail: '10 stops', earned: stops.length >= 10 },
    { id: 'fifty', label: 'Seasoned walker', detail: '50 stops', earned: stops.length >= 50 },
    { id: 'hundred', label: 'Century mark', detail: '100 stops', earned: stops.length >= 100 },
    { id: 'books10', label: 'Wide reader', detail: '10 books', earned: books.size >= 10 },
    { id: 'torah', label: 'Through the Torah', detail: 'Gen–Deut', earned: TORAH.every((b) => books.has(b)) },
    { id: 'gospels', label: 'Walked with the Gospels', detail: 'all four', earned: GOSPELS.every((b) => books.has(b)) },
    { id: 'psalms', label: 'Prayed the Psalms', detail: 'a stop in Psalms', earned: books.has('Ps') },
    { id: 'streak7', label: 'Week of faithfulness', detail: '7-day streak', earned: streak >= 7 },
    { id: 'photo', label: 'Captured a moment', detail: 'a photo memory', earned: hasPhoto },
    { id: 'social', label: 'Shared the road', detail: 'friends + shared memory', earned: friends.length > 0 && hasShared },
  ]
}

// ── Narration ────────────────────────────────────────────────────────────────

// A one-paragraph story of the journey: where it began, where it lingered,
// where it is now.
export function narrateJourney(stops: JourneyStop[]): string {
  if (stops.length === 0) return ''
  const first = stops[0]
  const counts = bookStopCounts(stops)
  const deepest = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  const recent = stops[stops.length - 1]
  const parts: string[] = [
    `Your walk began in ${first.verse.bookName} on ${new Date(first.at).toLocaleDateString()}`,
  ]
  if (deepest && deepest[1] > 1 && deepest[0] !== first.verse.book) {
    const bookName = stops.find((s) => s.verse.book === deepest[0])?.verse.bookName ?? deepest[0]
    parts.push(`${bookName} is where you've lingered longest — ${deepest[1]} stops`)
  }
  if (recent.verse.book !== first.verse.book) {
    parts.push(`lately you've been walking in ${recent.verse.bookName}`)
  }
  return `${parts.join('. ')}.`
}

// ── Geography distance ───────────────────────────────────────────────────────

const haversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// Real distance between consecutive stops' places, in order — "your walk
// spans N km of scripture geography".
export function geoDistanceKm(stops: JourneyStop[]): number {
  let total = 0
  let prev: { lat: number; lng: number } | null = null
  for (const s of stops) {
    const p = getPlacesForVerse(s.verse, 1)[0]
    if (!p) continue
    if (prev) total += haversineKm(prev, p)
    prev = p
  }
  return Math.round(total)
}
