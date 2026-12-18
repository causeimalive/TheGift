import { auth } from './firebase'
import { pullUserDoc, pushTombstone, pushUserDoc } from './syncOutbox'

// Sermons — messages forged in the Forge. Each sermon carries an ordered
// scripture trail (the same verse-id sequence the Wayfinder draws as dust),
// so a sermon can be walked through the constellation exactly like a guided
// journey. Sermons can be dated and grouped into a Series — a multi-week
// plan ("four Sundays in March") that builds out on a timeline.
//
// The same store serves preachers and study groups alike — a "sermon" is
// just a named trail with notes; a series is a named set of dated trails.
export type SermonStop = {
  verseId?: string
  /** Passage-logic arc attached to this scripture stop. */
  arcId?: string
  /** Marks generated text stops imported from an arc so a later import can
   *  replace them with the arc's current structure instead of duplicating them. */
  arcImportId?: string
  /** Text-only stops — a free-standing note or thought that lives in the
   *  trail between verses, carrying exposition, transitions, prayers… */
  text?: string
  note?: string
  /** Free-text outline tag — "Introduction", "Point 1", "Application"… —
   *  so the scripture trail doubles as the sermon's shape. */
  section?: string
  /** When the stop was dropped into the trail — powers "sort by time". */
  addedAt?: number
}

/** One timestamped line in a sermon's Notes or Thoughts log — entries are
 *  appended over the life of the sermon, never merged into one blob. */
/** An @-mention attachment on a log entry — verse chips drop into the
 *  trail, sermon chips jump to that sermon, the rest are references. */
export type SermonLogAttach = {
  kind: 'verse' | 'book' | 'version' | 'sermon' | 'series'
  id: string
  label: string
}

export type SermonLogEntry = {
  id: string
  /** Optional headline — makes entries scannable and searchable. */
  title?: string
  body: string
  createdAt: number
  /** Optional verse this entry is about — clicking it drops the verse
   *  into the sermon's scripture trail. */
  verseId?: string
  attach?: SermonLogAttach
  /** Body is sanitized rich text (the composer writes HTML) — render with
   *  the markup, not as a plain string. */
  html?: boolean
}

export type Sermon = {
  id: string
  title: string
  /** ISO date (yyyy-mm-dd) — the Sunday it's preached or the day a group meets. */
  date?: string
  seriesId?: string | null
  stops: SermonStop[]
  /** Working notes — outline, transitions, application. A running log. */
  notes: SermonLogEntry[]
  /** The upstream scratchpad — raw ideas, questions, connections. A
   *  separate log; each entry saves on its own. */
  thoughts: SermonLogEntry[]
  createdAt: number
  updatedAt: number
}

export type SermonSeries = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
}

// Fired after a sermon changes outside the Forge (Reader/Wayfinder "Add to
// sermon") so the tab reloads and shows the new stop.
export const SERMONS_CHANGED_EVENT = 'abide-sermons-changed'

/** The catch-all "Save for later" trail — verses added before they have a
 *  home. It's a real sermon record so every existing tool works on it; the
 *  Forge pins it to the top and lets its stops move into real sermons. */
export const INBOX_SERMON_ID = 'sermon-inbox'
export const INBOX_SERMON_TITLE = 'Saved for later'

/** Lazily create the inbox sermon and return it. */
export function ensureInbox(userId: string | null | undefined): Sermon {
  const list = loadSermons(userId)
  const found = list.find((s) => s.id === INBOX_SERMON_ID)
  if (found) return found
  const inbox: Sermon = {
    id: INBOX_SERMON_ID,
    title: INBOX_SERMON_TITLE,
    stops: [],
    notes: [],
    thoughts: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  persistSermons(userId, [inbox, ...list])
  return inbox
}

/** Replace a sermon in-place and persist (title/date/stops/notes edits). */
export function updateSermon(
  userId: string | null | undefined,
  patch: Sermon,
): void {
  persistSermons(
    userId,
    loadSermons(userId).map((s) => (s.id === patch.id ? { ...patch, updatedAt: Date.now() } : s)),
  )
  try {
    window.dispatchEvent(new CustomEvent(SERMONS_CHANGED_EVENT))
  } catch {
    /* non-DOM environment */
  }
}

/** Copy a sermon — same trail, notes, and date — under a new id. */
export function duplicateSermon(
  userId: string | null | undefined,
  sermonId: string,
): Sermon | null {
  const src = loadSermons(userId).find((s) => s.id === sermonId)
  if (!src) return null
  return createSermon(userId, {
    title: `${src.title} (copy)`,
    date: src.date,
    seriesId: src.seriesId,
    stops: src.stops.map((st) => ({ ...st })),
    notes: src.notes.map((e) => ({ ...e })),
    thoughts: src.thoughts.map((e) => ({ ...e })),
  })
}

/** Move the stop at `fromIndex` from one sermon to the end of another —
 *  how "Save for later" verses find their real home. */
export function moveStopToSermon(
  userId: string | null | undefined,
  fromSermonId: string,
  fromIndex: number,
  toSermonId: string,
): void {
  const list = loadSermons(userId)
  const from = list.find((s) => s.id === fromSermonId)
  const to = list.find((s) => s.id === toSermonId)
  const stop = from?.stops[fromIndex]
  if (!from || !to || !stop) return
  from.stops = from.stops.filter((_, i) => i !== fromIndex)
  from.updatedAt = Date.now()
  const dup = stop.verseId ? to.stops.some((st) => st.verseId === stop.verseId) : false
  if (!dup) {
    to.stops = [...to.stops, { ...stop }]
    to.updatedAt = Date.now()
  }
  persistSermons(userId, list)
  try {
    window.dispatchEvent(new CustomEvent(SERMONS_CHANGED_EVENT))
  } catch {
    /* non-DOM environment */
  }
}

// Migration: notes/thoughts began as plain strings — an existing blob
// becomes a single legacy log entry so nothing is lost.
const toLog = (v: unknown, createdAt?: unknown): SermonLogEntry[] => {
  const at = typeof createdAt === 'number' ? createdAt : Date.now()
  if (Array.isArray(v)) {
    return (v as SermonLogEntry[])
      .filter((e) => e && typeof e.id === 'string' && typeof e.body === 'string')
      .map((e) => ({
        ...e,
        // Coerce bad stamps — an entry stored mid-iteration can carry a
        // missing/NaN createdAt, and new Date(x).toISOString() throws on it.
        createdAt:
          typeof e.createdAt === 'number' && Number.isFinite(e.createdAt) && e.createdAt > 0
            ? e.createdAt
            : at,
        attach:
          e.attach && typeof e.attach === 'object' && typeof e.attach.id === 'string'
            ? e.attach
            : undefined,
      }))
  }
  if (typeof v === 'string' && v.trim()) {
    return [{ id: `log-legacy-${at}`, body: v, createdAt: at }]
  }
  return []
}

const sermonsKey = (userId: string | null | undefined) =>
  `abide-sermons-${userId ?? 'anonymous'}`
const seriesKey = (userId: string | null | undefined) =>
  `abide-sermon-series-${userId ?? 'anonymous'}`

// Cloud backup — every persist diffs against the previous list and writes
// changed docs / deletes removed ones under the Firebase-auth uid (the same
// canonical id syncUserData reads and writes). Without a session it no-ops,
// and the next sign-in merge carries the local work up.
function pushSermonDiff(prev: Sermon[], next: Sermon[]) {
  const uid = auth.currentUser?.uid
  if (!uid) return
  const prevById = new Map(prev.map((s) => [s.id, s]))
  const nextIds = new Set(next.map((s) => s.id))
  for (const s of next) {
    const p = prevById.get(s.id)
    if (!p || p.updatedAt !== s.updatedAt) pushUserDoc(uid, 'sermons', s)
  }
  for (const s of prev) {
    if (!nextIds.has(s.id)) { pushTombstone(uid, 'sermons', s.id); pullUserDoc(uid, 'sermons', s.id) }
  }
}

function pushSeriesDiff(prev: SermonSeries[], next: SermonSeries[]) {
  const uid = auth.currentUser?.uid
  if (!uid) return
  const prevById = new Map(prev.map((s) => [s.id, s]))
  const nextIds = new Set(next.map((s) => s.id))
  for (const s of next) {
    const p = prevById.get(s.id)
    if (!p || p.updatedAt !== s.updatedAt) pushUserDoc(uid, 'sermonSeries', s)
  }
  for (const s of prev) {
    if (!nextIds.has(s.id)) { pushTombstone(uid, 'sermonSeries', s.id); pullUserDoc(uid, 'sermonSeries', s.id) }
  }
}

export function loadSermons(userId: string | null | undefined): Sermon[] {
  try {
    const raw = window.localStorage.getItem(sermonsKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (s: unknown): s is Record<string, unknown> =>
          typeof s === 'object' && s !== null &&
          typeof (s as { id?: unknown }).id === 'string' &&
          typeof (s as { title?: unknown }).title === 'string',
      )
      .map((s) => ({
        id: s.id as string,
        title: s.title as string,
        date: typeof s.date === 'string' ? s.date : undefined,
        seriesId: typeof s.seriesId === 'string' ? s.seriesId : null,
        // Migration: the original model stored a bare verseIds array; notes
        // per stop arrive as SermonStop objects.
        stops: Array.isArray(s.stops)
          ? (s.stops as SermonStop[]).filter((st) => st && (typeof st.verseId === 'string' || typeof st.text === 'string'))
          : Array.isArray(s.verseIds)
            ? (s.verseIds as string[]).map((verseId) => ({ verseId }))
            : [],
        notes: toLog(s.notes, s.createdAt),
        thoughts: toLog(s.thoughts, s.createdAt),
        createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : Date.now(),
      }))
  } catch {
    return []
  }
}

// Debounced cloud push — typing fires persistSermons per keystroke, but the
// cloud diff is batched trailing-edge. localStorage is still written
// synchronously so nothing is lost if the tab closes mid-debounce; pending
// pushes flush on page hide/unload into the persistent outbox.
const SERMON_SYNC_DEBOUNCE_MS = 1500

type SyncState<T extends { id: string; updatedAt: number }> = {
  timer: number | null
  baseline: T[]
  latest: T[]
  push: (prev: T[], next: T[]) => void
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const syncStates = new Map<string, SyncState<any>>()

function flushSyncPush(key: string) {
  const state = syncStates.get(key)
  if (!state) return
  if (state.timer != null) {
    window.clearTimeout(state.timer)
    state.timer = null
  }
  state.push(state.baseline, state.latest)
  state.baseline = state.latest
}

function scheduleSyncPush<T extends { id: string; updatedAt: number }>(
  key: string,
  baseline: T[],
  latest: T[],
  push: (prev: T[], next: T[]) => void,
) {
  let state = syncStates.get(key)
  if (!state) {
    state = { timer: null, baseline, latest, push }
    syncStates.set(key, state)
  }
  state.latest = latest
  if (state.timer == null && typeof window !== 'undefined') {
    state.timer = window.setTimeout(() => flushSyncPush(key), SERMON_SYNC_DEBOUNCE_MS)
  }
}

if (typeof window !== 'undefined') {
  const flushAll = () => {
    for (const key of [...syncStates.keys()]) flushSyncPush(key)
  }
  window.addEventListener('beforeunload', flushAll)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll()
  })
}

export function persistSermons(userId: string | null | undefined, sermons: Sermon[]): void {
  try {
    window.localStorage.setItem(sermonsKey(userId), JSON.stringify(sermons))
  } catch {
    // Storage can be unavailable (private mode) — sermons become session-only.
  }
  // Diff baseline comes from the sync state when warm — re-parsing every
  // keystroke just to diff is wasted work once the first persist ran.
  const key = sermonsKey(userId)
  const baseline = syncStates.get(key)?.baseline ?? loadSermons(userId)
  scheduleSyncPush<Sermon>(key, baseline, sermons, pushSermonDiff)
}

export function loadSeries(userId: string | null | undefined): SermonSeries[] {
  try {
    const raw = window.localStorage.getItem(seriesKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (s: unknown): s is SermonSeries =>
        typeof s === 'object' && s !== null &&
        typeof (s as { id?: unknown }).id === 'string' &&
        typeof (s as { title?: unknown }).title === 'string',
    )
  } catch {
    return []
  }
}

export function persistSeries(userId: string | null | undefined, series: SermonSeries[]): void {
  try {
    window.localStorage.setItem(seriesKey(userId), JSON.stringify(series))
  } catch {
    // Storage can be unavailable (private mode).
  }
  const key = seriesKey(userId)
  const baseline = syncStates.get(key)?.baseline ?? loadSeries(userId)
  scheduleSyncPush<SermonSeries>(key, baseline, series, pushSeriesDiff)
}

/** Append a verse to a sermon's trail — used by "Add to sermon" anywhere in
 *  the app. Returns the updated sermon (or null if it isn't found). */
export function addStopToSermon(
  userId: string | null | undefined,
  sermonId: string,
  verseId: string,
): Sermon | null {
  const list = loadSermons(userId)
  const sermon = list.find((s) => s.id === sermonId)
  if (!sermon) return null
  if (!sermon.stops.some((st) => st.verseId === verseId)) {
    sermon.stops = [...sermon.stops, { verseId, addedAt: Date.now() }]
    sermon.updatedAt = Date.now()
    persistSermons(userId, list)
    try {
      window.dispatchEvent(new CustomEvent(SERMONS_CHANGED_EVENT))
    } catch {
      /* non-DOM environment */
    }
  }
  return sermon
}

/** Create a blank sermon and persist it. */
export function createSermon(
  userId: string | null | undefined,
  patch: Partial<Sermon> = {},
): Sermon {
  const sermon: Sermon = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: 'Untitled sermon',
    stops: [],
    notes: [],
    thoughts: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...patch,
  }
  persistSermons(userId, [sermon, ...loadSermons(userId)])
  try {
    window.dispatchEvent(new CustomEvent(SERMONS_CHANGED_EVENT))
  } catch {
    /* non-DOM environment */
  }
  return sermon
}
