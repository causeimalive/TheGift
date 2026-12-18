import { Component, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { GitBranch } from 'lucide-react'
import { findVerse, getAllVerses, searchBible } from './bible'
import { ARCS_CHANGED_EVENT, arcDocAroundVerse, arcDocId, getArc, getArcs, saveArc, type ArcSeed } from './arcs'
import { ArcingTab } from './ArcingTab'
import { importArcIntoSermon } from './arcForge'
import { ALL_VERSIONS_CACHE_KEY, ALL_VERSIONS_CACHE_UPDATED_EVENT, getCachedData } from './indexedStorage'
import { loadVersionCatalog } from './youversion'
import { loadSavedPaths, type SavedPath } from './paths'
import { shareJourneyCard } from './journeyCard'
import { downloadSermon } from './sermonExport'
import {
  INBOX_SERMON_ID,
  SERMONS_CHANGED_EVENT,
  createSermon,
  duplicateSermon,
  loadSeries,
  loadSermons,
  moveStopToSermon,
  persistSeries,
  persistSermons,
  type Sermon,
  type SermonLogAttach,
  type SermonLogEntry,
  type SermonSeries,
} from './sermons'

type SermonTabProps = {
  userId?: string | null
  theme: 'dark' | 'light'
  // Hands the sermon's trail to the Wayfinder — the constellation previews it
  // as a playable journey, so the message's scripture can be walked live.
  onFollowTrail: (name: string, verseIds: string[]) => void
  onSelect?: (verseId: string) => void
  arcSeed?: ArcSeed | null
  onArcSeedConsumed?: () => void
}

const fmtDate = (iso?: string) =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null

// Next occurrence of a weekday (0=Sun) — the default plan start.
const nextDow = (dow: number) => {
  const d = new Date()
  const diff = ((dow - d.getDay() + 7) % 7) || 7
  d.setDate(d.getDate() + diff)
  return d.toISOString().slice(0, 10)
}
const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}
const sortSermons = (a: Sermon, b: Sermon) =>
  (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.createdAt - b.createdAt

const FORGE_SECTIONS = ['Introduction', 'Context', 'Main idea', 'Point 1', 'Point 2', 'Point 3', 'Illustration', 'Application', 'Closing', 'Response']

// The Forge — where scripture is shaped into messages, lessons, and studies.
// A sermon is a named, dated scripture trail with per-stop notes; a series is
// a timeline of sermons — four Sundays, eight weeks, whatever the plan needs.
export default function SermonTab({ userId, onFollowTrail, onSelect, arcSeed = null, onArcSeedConsumed }: SermonTabProps) {
  const [sermons, setSermons] = useState<Sermon[]>(() => loadSermons(userId))
  const [series, setSeries] = useState<SermonSeries[]>(() => loadSeries(userId))
  const [activeId, setActiveId] = useState<string | null>(sermons[0]?.id ?? null)
  const [libraryOpen, setLibraryOpen] = useState(() => sermons.length === 0)
  const [query, setQuery] = useState('')
  const [savedPaths, setSavedPaths] = useState<SavedPath[]>([])
  const [arcDocs, setArcDocs] = useState(() => getArcs(userId))
  const [arcEditorOpen, setArcEditorOpen] = useState(false)
  const [arcEditorId, setArcEditorId] = useState<string | null>(null)
  const [planOpen, setPlanOpen] = useState(false)
  const [planName, setPlanName] = useState('')
  const [planStart, setPlanStart] = useState(nextDow(0))
  const [planWeeks, setPlanWeeks] = useState(4)
  // Right-click on a rail sermon — rename / delete live here.
  const [railCtx, setRailCtx] = useState<{ x: number; y: number; id: string } | null>(null)
  const [stopCtx, setStopCtx] = useState<{ x: number; y: number; index: number } | null>(null)
  const [exportMenu, setExportMenu] = useState<{ x: number; y: number } | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  // One-slot deferred deletion — the doomed card stays in the rail with a
  // countdown inside it; the item only leaves the store when the timer
  // expires, so Undo is a no-op cancel and clicking another card navigates
  // normally while the countdown runs.
  const [undo, setUndo] = useState<{ kind: 'sermon' | 'series'; id: string; title: string; deadline: number } | null>(
    null,
  )
  const undoRef = useRef<typeof undo>(null)
  useEffect(() => {
    undoRef.current = undo
  }, [undo])
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  // Notes & Thoughts open as large windows, not inline columns.
  const [logWin, setLogWin] = useState<'notes' | 'thoughts' | null>(null)
  useEffect(() => {
    if (!railCtx && !stopCtx && !newMenuOpen && !sortMenuOpen) return
    const close = () => {
      setRailCtx(null)
      setStopCtx(null)
      setNewMenuOpen(false)
      setSortMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [railCtx, stopCtx, newMenuOpen, sortMenuOpen])
  useEffect(() => {
    if (!undo) return
    const ms = Math.max(0, undo.deadline - Date.now())
    const t = setTimeout(() => commitDeletion(undo), ms)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo])

  // The deletion actually lands here — reads the store fresh so nothing
  // created during the countdown is lost.
  const commitDeletion = (u: NonNullable<typeof undo>) => {
    setUndo(null)
    undoRef.current = null
    if (u.kind === 'sermon') {
      persistSermons(userId, loadSermons(userId).filter((s) => s.id !== u.id))
    } else {
      persistSeries(userId, loadSeries(userId).filter((x) => x.id !== u.id))
      persistSermons(
        userId,
        loadSermons(userId).map((s) => (s.seriesId === u.id ? { ...s, seriesId: null } : s)),
      )
    }
    reload()
  }

  const reload = () => {
    const loaded = loadSermons(userId)
    setSermons(loaded)
    setSeries(loadSeries(userId))
    setSavedPaths(loadSavedPaths(userId))
    setActiveId((cur) => (cur && loaded.some((s) => s.id === cur) ? cur : cur))
  }
  useEffect(reload, [userId])
  // "Add to sermon" from the Reader/Wayfinder mutates the store — reload so
  // the new stops appear without a remount.
  useEffect(() => {
    window.addEventListener(SERMONS_CHANGED_EVENT, reload)
    return () => window.removeEventListener(SERMONS_CHANGED_EVENT, reload)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])
  useEffect(() => {
    const reloadArcs = () => setArcDocs(getArcs(userId))
    reloadArcs()
    window.addEventListener(ARCS_CHANGED_EVENT, reloadArcs)
    return () => window.removeEventListener(ARCS_CHANGED_EVENT, reloadArcs)
  }, [userId])
  useEffect(() => {
    if (!arcSeed) return
    setArcEditorId(arcSeed.arcId ?? null)
    setArcEditorOpen(true)
  }, [arcSeed])

  const sermon = sermons.find((s) => s.id === activeId) ?? null
  const libraryVisible = libraryOpen
  const results = useMemo(() => (query.trim() ? searchBible(query).slice(0, 8) : []), [query])
  const trailVerses = useMemo(
    () => (sermon ? sermon.stops.map((st) => (st.verseId ? findVerse(st.verseId) ?? null : null)) : []),
    [sermon],
  )
  // Only verse stops can be walked in Wayfinder or drawn on a share card —
  // text-only stops stay in the outline.
  const verseStopIds = useMemo(
    () => (sermon ? sermon.stops.map((st) => st.verseId).filter((v): v is string => Boolean(v)) : []),
    [sermon],
  )
  const grouped = useMemo(() => {
    const bySeries = new Map<string, Sermon[]>()
    const loose: Sermon[] = []
    for (const s of sermons) {
      if (s.seriesId && series.some((x) => x.id === s.seriesId)) {
        const arr = bySeries.get(s.seriesId) ?? []
        arr.push(s)
        bySeries.set(s.seriesId, arr)
      } else {
        loose.push(s)
      }
    }
    bySeries.forEach((arr) => arr.sort(sortSermons))
    loose.sort((a, b) => b.updatedAt - a.updatedAt)
    // "Saved for later" always sits at the top of the loose pile.
    const inboxIdx = loose.findIndex((s) => s.id === INBOX_SERMON_ID)
    if (inboxIdx > 0) loose.unshift(loose.splice(inboxIdx, 1)[0])
    return { bySeries, loose }
  }, [sermons, series])

  const save = (next: Sermon[]) => {
    setSermons(next)
    persistSermons(userId, next)
  }
  const saveSeries = (next: SermonSeries[]) => {
    setSeries(next)
    persistSeries(userId, next)
  }

  const updateActive = (patch: Partial<Sermon>) => {
    if (!sermon) return
    save(sermons.map((s) => (s.id === sermon.id ? { ...s, ...patch, updatedAt: Date.now() } : s)))
  }

  const newSermon = (patch: Partial<Sermon> = {}) => {
    const s = createSermon(userId, patch)
    reload()
    setActiveId(s.id)
    setLibraryOpen(false)
    return s
  }

  // Deleting is never a cliff — the card stays put with its countdown for
  // nine seconds, and the store only loses the item when the timer lands.
  const deleteSermonById = (id: string) => {
    const victim = sermons.find((s) => s.id === id)
    if (!victim) return
    if (undoRef.current) commitDeletion(undoRef.current)
    if (activeId === id) setActiveId(null)
    setUndo({ kind: 'sermon', id, title: victim.title, deadline: Date.now() + 9000 })
  }

  const deleteSeriesById = (sr: SermonSeries) => {
    if (undoRef.current) commitDeletion(undoRef.current)
    setUndo({ kind: 'series', id: sr.id, title: sr.title, deadline: Date.now() + 9000 })
  }

  const commitRename = (id: string, title: string) => {
    setRenamingId(null)
    const next = title.trim()
    if (!next) return
    save(sermons.map((s) => (s.id === id ? { ...s, title: next, updatedAt: Date.now() } : s)))
  }

  // A series plan — name it, pick the first gathering, pick the count; the
  // weekly slots appear dated on the timeline, ready for titles and trails.
  const createPlan = () => {
    const title = planName.trim()
    if (!title) return
    const sr: SermonSeries = { id: `series-${Date.now()}`, title, createdAt: Date.now(), updatedAt: Date.now() }
    const slots: Sermon[] = Array.from({ length: Math.max(1, planWeeks) }, (_, i) => ({
      id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      title: `Week ${i + 1}`,
      date: addDays(planStart, i * 7),
      seriesId: sr.id,
      stops: [],
      notes: [],
      thoughts: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }))
    saveSeries([...series, sr])
    save([...slots, ...sermons])
    setPlanOpen(false)
    setPlanName('')
    setActiveId(slots[0].id)
  }

  const addStop = (verseId: string) => {
    if (!sermon || sermon.stops.some((st) => st.verseId === verseId)) return
    updateActive({ stops: [...sermon.stops, { verseId, addedAt: Date.now() }] })
    setQuery('')
  }
  const moveStop = (i: number, dir: -1 | 1) => {
    if (!sermon) return
    const j = i + dir
    if (j < 0 || j >= sermon.stops.length) return
    const next = [...sermon.stops]
    ;[next[i], next[j]] = [next[j], next[i]]
    updateActive({ stops: next })
  }
  const removeStop = (i: number) => {
    if (!sermon) return
    updateActive({ stops: sermon.stops.filter((_, j) => j !== i) })
  }

  const openStopArc = (i: number) => {
    if (!sermon) return
    const stop = sermon.stops[i]
    const verse = stop?.verseId ? trailVerses[i] ?? findVerse(stop.verseId) : null
    if (!stop?.verseId || !verse) return

    let arcId = stop.arcId
    if (!arcId || !getArc(userId, arcId)) {
      const existing = getArcs(userId).find((arc) => arc.verseIds.includes(stop.verseId!))
      const linkedElsewhere = existing
        ? sermons.some((item) => item.stops.some((candidate) => candidate.arcId === existing.id))
        : false
      const now = new Date().toISOString()
      const newDoc = existing && !linkedElsewhere
        ? existing
        : existing
          ? {
              ...existing,
              id: arcDocId(),
              nodes: existing.nodes.map((node) => ({ ...node })),
              createdAt: now,
              updatedAt: now,
            }
          : arcDocAroundVerse(verse, getAllVerses())
      if (!existing || linkedElsewhere) saveArc(userId, newDoc)
      arcId = newDoc.id
      updateActive({
        stops: sermon.stops.map((st, j) => (j === i ? { ...st, arcId } : st)),
      })
    }
    if (arcId) {
      setArcEditorId(arcId)
      setArcEditorOpen(true)
    }
  }

  const importStopArcOutline = (i: number) => {
    if (!sermon) return
    const sourceStop = sermon.stops[i]
    const arc = sourceStop?.arcId ? getArc(userId, sourceStop.arcId) : null
    if (!sourceStop?.verseId) return
    if (!arc) {
      showArcImportNotice('The linked passage analysis could not be found.')
      return
    }
    const count = importArcIntoSermon(userId, sermon.id, i, arc)
    if (!count) {
      showArcImportNotice('Shape the passage analysis first — indent a phrase, assign a relation, split a phrase, or add an annotation.')
    }
  }

  // Drag & drop reordering — the ↑↓ buttons stay as a keyboard/touch
  // fallback, but grabbing a stop is the primary gesture.
  const dragStopRef = useRef<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const reorderStop = (from: number, to: number) => {
    if (!sermon || from === to) return
    const next = sermon.stops.slice()
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    updateActive({ stops: next })
  }
  // Auto-sort — one tap reorders the trail by outline section (untagged
  // last, ties by time added) or by the time each stop was entered.
  const sortStops = (mode: 'section' | 'time') => {
    if (!sermon) return
    const keyed = sermon.stops.map((st, i) => ({ st, i }))
    keyed.sort(
      mode === 'section'
        ? (a, b) =>
            (a.st.section ?? '￿').localeCompare(b.st.section ?? '￿') ||
            (a.st.addedAt ?? a.i) - (b.st.addedAt ?? b.i) ||
            a.i - b.i
        : (a, b) => (a.st.addedAt ?? a.i) - (b.st.addedAt ?? b.i),
    )
    updateActive({ stops: keyed.map((x) => x.st) })
    setSortMenuOpen(false)
  }
  const setStopNote = (i: number, note: string) => {
    if (!sermon) return
    updateActive({ stops: sermon.stops.map((st, j) => (j === i ? { ...st, note: note || undefined } : st)) })
  }
  const setStopSection = (i: number, section: string) => {
    if (!sermon) return
    updateActive({ stops: sermon.stops.map((st, j) => (j === i ? { ...st, section: section || undefined } : st)) })
  }
  // Text-only stops — a note or thought dropped straight into the trail,
  // no verse attached. The outline carries exposition between scriptures.
  const addTextStop = () => {
    if (!sermon) return
    updateActive({ stops: [...sermon.stops, { text: '', addedAt: Date.now() }] })
    setExpandedNote(sermon.stops.length)
  }
  const insertTextStopAfter = (i: number) => {
    if (!sermon) return
    const next = [...sermon.stops]
    next.splice(i + 1, 0, { text: '', addedAt: Date.now() })
    updateActive({ stops: next })
  }
  const setStopText = (i: number, text: string) => {
    if (!sermon) return
    updateActive({ stops: sermon.stops.map((st, j) => (j === i ? { ...st, text } : st)) })
  }
  // One stop's note editor can expand at a time — a full writing surface
  // with the verse quoted beside it, not just a single-line field.
  const [expandedNote, setExpandedNote] = useState<number | null>(null)
  // navigator.clipboard is missing or denied inside some webviews — the
  // button looked dead. Fall back to the legacy textarea copy and always
  // confirm with a toast so the tap visibly did something.
  const [outlineCopied, setOutlineCopied] = useState(false)
  const [arcImportNotice, setArcImportNotice] = useState<string | null>(null)
  const showArcImportNotice = (message: string) => {
    setArcImportNotice(message)
    window.setTimeout(() => setArcImportNotice((cur) => (cur === message ? null : cur)), 2400)
  }
  const copyOutlineToClipboard = (text: string) => {
    const done = () => {
      setOutlineCopied(true)
      window.setTimeout(() => setOutlineCopied(false), 1800)
    }
    const fallback = () => {
      try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
      } catch {
        /* clipboard truly unavailable — the toast still confirms the tap */
      }
      done()
    }
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done).catch(fallback)
    else fallback()
  }
  const copyTrailOutline = () => {
    if (!sermon) return
    const lines = sermon.stops.map((st, i) => {
      const v = st.verseId ? findVerse(st.verseId) : null
      const head = v ? `${v.bookName} ${v.chapter}:${v.verse}` : 'Note'
      const sect = st.section ? ` [${st.section}]` : ''
      const body = st.note?.trim() || st.text?.trim() || ''
      return `${i + 1}. ${head}${sect}${body ? ` — ${body}` : ''}`
    })
    const text = `${sermon.title || 'Untitled sermon'}${sermon.date ? ` — ${sermon.date}` : ''}\n\n${lines.join('\n')}`
    copyOutlineToClipboard(text)
  }

  // Drag Notes/Thoughts entries straight onto the trail — drop on a stop to
  // carry the entry's text into that stop's note, or drop on the trail list
  // to add the entry's attached verse as a new stop.
  const dragLogRef = useRef<{ field: 'notes' | 'thoughts'; id: string } | null>(null)
  const [logDragging, setLogDragging] = useState(false)
  const logPreview = (e: SermonLogEntry) =>
    e.html ? e.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : e.body
  // Titles + search — the same matcher feeds the rail filter and the log
  // window's search box so hits agree across both surfaces.
  const logEntryMatches = (e: SermonLogEntry, q: string) => {
    if (!q) return true
    const hay = `${e.title ?? ''} ${logPreview(e)} ${e.attach?.label ?? ''}`.toLowerCase()
    return q
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .every((w) => hay.includes(w))
  }
  const [railQ, setRailQ] = useState('')
  const dropLogOnStop = (i: number) => {
    const drag = dragLogRef.current
    if (!sermon || !drag) return
    const entry = sermon[drag.field].find((e) => e.id === drag.id)
    if (!entry) return
    const text = logPreview(entry)
    const st = sermon.stops[i]
    if (!st || !text) return
    setStopNote(i, st.note ? `${st.note} · ${text}` : text)
  }
  const dropLogOnTrail = () => {
    const drag = dragLogRef.current
    if (!sermon || !drag) return
    const entry = sermon[drag.field].find((e) => e.id === drag.id)
    if (!entry) return
    const verseId = entry.verseId ?? (entry.attach?.kind === 'verse' ? entry.attach.id : undefined)
    if (verseId) {
      addStop(verseId)
      // Attach the entry's text as the new stop's note.
      const text = logPreview(entry)
      if (text) setStopNote(sermon.stops.length, text)
    }
  }
  const logDragOver = (e: DragEvent) => {
    if (dragLogRef.current) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    }
  }
  // Inbox workflow — "Saved for later" verses get re-homed into real sermons.
  const sendStopTo = (i: number, toId: string) => {
    if (!sermon || !toId) return
    moveStopToSermon(userId, sermon.id, i, toId)
    reload()
  }
  const seedFromPath = (pathId: string) => {
    const p = savedPaths.find((x) => x.id === pathId)
    if (p && sermon) updateActive({ stops: p.verseIds.map((verseId) => ({ verseId })) })
  }

  // Notes & Thoughts are running logs — each entry lands with its own
  // timestamp so the sermon's thinking keeps its order and history.
  const addLogEntry = (
    field: 'notes' | 'thoughts',
    body: string,
    title?: string,
    attach?: SermonLogAttach,
    html?: boolean,
  ) => {
    const clean = body.trim()
    if (!sermon || !clean) return
    const name = title?.trim()
    updateActive({
      [field]: [
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: name || undefined,
          body: clean,
          createdAt: Date.now(),
          verseId: attach?.kind === 'verse' ? attach.id : undefined,
          attach,
          html: html || undefined,
        },
        ...sermon[field],
      ],
    } as Partial<Sermon>)
  }
  const removeLogEntry = (field: 'notes' | 'thoughts', id: string) => {
    if (!sermon) return
    updateActive({ [field]: sermon[field].filter((e) => e.id !== id) } as Partial<Sermon>)
  }
  // Edit rewrites the entry's title/body in place — attachments and
  // timestamp keep.
  const editLogEntry = (
    field: 'notes' | 'thoughts',
    id: string,
    body: string,
    title?: string,
    html?: boolean,
  ) => {
    const clean = body.trim()
    if (!sermon || !clean) return
    const name = title?.trim()
    updateActive({
      [field]: sermon[field].map((e) =>
        e.id === id ? { ...e, title: name || undefined, body: clean, html: html || undefined } : e,
      ),
    } as Partial<Sermon>)
  }
  // Right-click on a rail card opens the same action menu the log window's
  // entries get — Edit loads it into the modal composer.
  const [noteCtx, setNoteCtx] = useState<{ x: number; y: number; field: 'notes' | 'thoughts'; id: string } | null>(null)
  const [logEdit, setLogEdit] = useState<{ field: 'notes' | 'thoughts'; id: string } | null>(null)
  // Move an entry (with its @ attachments/pills) into the same log of
  // another sermon — lands at the top of that sermon's log.
  const moveLogEntry = (field: 'notes' | 'thoughts', id: string, targetId: string) => {
    if (!sermon || targetId === sermon.id) return
    const entry = sermon[field].find((e) => e.id === id)
    if (!entry) return
    save(
      sermons.map((s) =>
        s.id === sermon.id
          ? { ...s, [field]: s[field].filter((e) => e.id !== id), updatedAt: Date.now() }
          : s.id === targetId
            ? { ...s, [field]: [entry, ...(s[field] ?? [])], updatedAt: Date.now() }
            : s,
      ),
    )
  }

  // @-mentions in the logs — typing @ in a note or thought offers verses,
  // books, versions, sermons, and series to attach.
  const [versionCatalog, setVersionCatalog] = useState<
    { id: number; name: string; abbreviation: string; language_tag?: string }[]
  >([])
  useEffect(() => {
    let cancelled = false
    // Cached catalog entries arrive in two shapes — REST `/bibles` entries
    // carry title/localized_title; SDK BibleVersion entries carry the same
    // but no `name`. Normalize so the picker never filters a whole shape out.
    const apply = (arr: { id: number; name?: string; title?: string; localized_title?: string; abbreviation?: string; language_tag?: string }[]) => {
      if (!cancelled && Array.isArray(arr)) {
        setVersionCatalog(
          arr
            .map((v) => ({ ...v, name: v.name ?? v.localized_title ?? v.title ?? '' }))
            .filter((v) => v && v.id && v.name) as { id: number; name: string; abbreviation: string; language_tag?: string }[],
        )
      }
    }
    void loadVersionCatalog().then(apply).catch(() => {})
    const onUpdated = () => {
      void getCachedData<{ id: number; name?: string; title?: string; localized_title?: string; abbreviation?: string; language_tag?: string }[]>(
        ALL_VERSIONS_CACHE_KEY,
      ).then((arr) => { if (arr?.length) apply(arr) }).catch(() => {})
    }
    window.addEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, onUpdated)
    return () => {
      cancelled = true
      window.removeEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, onUpdated)
    }
  }, [])
  const mentionSources = {
    sermons: sermons.filter((s) => s.id !== INBOX_SERMON_ID).map((s) => ({ id: s.id, name: s.title })),
    series: series.map((s) => ({ id: s.id, name: s.title })),
    // The active sermon's trail stops — "@Stop 2" attaches an entry to that
    // stop's verse so it lands in the trail when clicked.
    stops: (sermon?.stops ?? [])
      .filter((st) => st.verseId)
      .map((st, i) => {
        const v = findVerse(st.verseId!)
        return { id: st.verseId!, name: `Stop ${i + 1}${st.section ? ` · ${st.section}` : ''} — ${v ? `${v.bookName} ${v.chapter}:${v.verse}` : st.verseId}` }
      }),
    books: bookList(),
    versions: versionCatalog
      .slice()
      .sort((a, b) => {
        const ae = (a.language_tag ?? '').toLowerCase().startsWith('en') ? 0 : 1
        const be = (b.language_tag ?? '').toLowerCase().startsWith('en') ? 0 : 1
        return ae - be || a.abbreviation.localeCompare(b.abbreviation)
      })
      .map((v) => ({ id: String(v.id), name: `${v.abbreviation} — ${v.name}` })),
  }
  const handleMentionClick = (attach: SermonLogAttach) => {
    if (attach.kind === 'verse') addStop(attach.id)
    else if (attach.kind === 'sermon') setActiveId(attach.id)
    else if (attach.kind === 'series') {
      const first = sermons.filter((s) => s.seriesId === attach.id).sort(sortSermons)[0]
      if (first) setActiveId(first.id)
    }
  }

  const seriesOf = sermon?.seriesId ? series.find((x) => x.id === sermon.seriesId) : null
  const weekInfo =
    sermon && seriesOf
      ? (() => {
          const mates = sermons.filter((s) => s.seriesId === seriesOf.id).sort(sortSermons)
          const idx = mates.findIndex((s) => s.id === sermon.id)
          return idx >= 0 ? `Week ${idx + 1} of ${mates.length} — ${seriesOf.title}` : null
        })()
      : null

  const sermonRow = (s: Sermon) =>
    undo?.kind === 'sermon' && undo.id === s.id ? (
      <UndoGhost key={s.id} title={undo.title} deadline={undo.deadline} onUndo={() => setUndo(null)} />
    ) : renamingId === s.id ? (
      <div key={s.id} className="forge-item active forge-item-renaming">
        <input
          className="forge-rename"
          defaultValue={s.title}
          autoFocus
          aria-label="Rename sermon"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename(s.id, e.currentTarget.value)
            if (e.key === 'Escape') setRenamingId(null)
          }}
          onBlur={(e) => commitRename(s.id, e.currentTarget.value)}
        />
      </div>
    ) : (
      <div
        key={s.id}
        role="button"
        tabIndex={0}
        className={`forge-item${s.id === activeId ? ' active' : ''}`}
        onClick={() => {
          setActiveId(s.id)
          setLibraryOpen(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            setActiveId(s.id)
            setLibraryOpen(false)
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          setRailCtx({ x: e.clientX, y: e.clientY, id: s.id })
        }}
      >
        <span className="forge-item-title">{s.title}</span>
        <small>
          {fmtDate(s.date) ? `${fmtDate(s.date)} · ` : ''}
          {s.stops.length} {s.stops.length === 1 ? 'stop' : 'stops'}
        </small>
        <button
          type="button"
          className="forge-item-del"
          aria-label={`Delete ${s.title}`}
          title="Delete — undo for 9 seconds"
          onClick={(e) => {
            e.stopPropagation()
            deleteSermonById(s.id)
          }}
        >
          🗑
        </button>
      </div>
    )

  return (
    <div className="forge">
      <div className="forge-head">
        <h2>The Forge</h2>
        <p>Shape scripture into messages — build trails, date them, lay out a season.</p>
        <button
          type="button"
          className="forge-library-toggle"
          aria-expanded={libraryVisible}
          onClick={() => setLibraryOpen((open) => !open)}
        >
          {libraryVisible ? 'Hide library' : 'Library'}
        </button>
      </div>
      <div className="forge-body">
        <aside className={`forge-list${libraryVisible ? ' mobile-open' : ''}`}>
          <div className="forge-list-actions">
            <div className="forge-new-wrap">
              <button
                type="button"
                className="forge-new"
                onClick={(e) => {
                  e.stopPropagation()
                  setNewMenuOpen((o) => !o)
                }}
              >
                + New ▾
              </button>
              {newMenuOpen && (
                <div className="forge-new-menu" onPointerDown={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => {
                      setNewMenuOpen(false)
                      newSermon()
                    }}
                  >
                    <strong>Sermon</strong>
                    <small>One message — one scripture trail with notes</small>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewMenuOpen(false)
                      setPlanOpen(true)
                    }}
                  >
                    <strong>Series</strong>
                    <small>A dated run — lays out 4 Sundays, 8 weeks…</small>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewMenuOpen(false)
                      setArcEditorId(null)
                      setArcEditorOpen(true)
                      setLibraryOpen(false)
                    }}
                  >
                    <strong>Passage study</strong>
                    <small>Analyze structure and annotations without attaching it to a sermon yet</small>
                  </button>
                </div>
              )}
            </div>
          </div>
          {planOpen && (
            <div className="forge-plan">
              <input
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="Series name — “Rooted in Grace”…"
                aria-label="Series name"
              />
              <div className="forge-plan-row">
                <label>
                  First gathering
                  <input type="date" value={planStart} onChange={(e) => setPlanStart(e.target.value)} />
                </label>
                <label>
                  Weeks
                  <input
                    type="number"
                    min={1}
                    max={52}
                    value={planWeeks}
                    onChange={(e) => setPlanWeeks(Math.max(1, Math.min(52, Number(e.target.value) || 1)))}
                  />
                </label>
              </div>
              <button type="button" className="forge-plan-go" disabled={!planName.trim()} onClick={createPlan}>
                Lay out {planWeeks} {planWeeks === 1 ? 'week' : 'weeks'}
              </button>
            </div>
          )}
          {series.map((sr) => (
            <div key={sr.id} className="forge-series">
              {undo?.kind === 'series' && undo.id === sr.id ? (
                <UndoGhost title={undo.title} deadline={undo.deadline} onUndo={() => setUndo(null)} />
              ) : (
              <div className="forge-series-head">
                <span>{sr.title}</span>
                <button
                  type="button"
                  className="forge-series-del"
                  aria-label={`Delete series ${sr.title}`}
                  title="Delete series — its sermons keep their dates (undoable)"
                  onClick={() => deleteSeriesById(sr)}
                >
                  ✕
                </button>
              </div>
              )}
              {(grouped.bySeries.get(sr.id) ?? []).map(sermonRow)}
              <button type="button" className="forge-series-add" onClick={() => newSermon({ seriesId: sr.id })}>
                + Add sermon
              </button>
            </div>
          ))}
          {grouped.loose.length > 0 && <div className="forge-series-head forge-loose-head">Sermons</div>}
          {grouped.loose.map(sermonRow)}
          {sermons.length === 0 && <p className="forge-empty">No sermons yet — strike the first spark.</p>}
          {arcDocs.length > 0 && (
            <div className="forge-arcstudies">
              <div className="forge-series-head forge-loose-head">Passage studies</div>
              {arcDocs.map((arc) => (
                <button
                  key={arc.id}
                  type="button"
                  className="forge-arcstudy"
                  onClick={() => {
                    setArcEditorId(arc.id)
                    setArcEditorOpen(true)
                    setLibraryOpen(false)
                  }}
                >
                  <GitBranch size={13} />
                  <span>
                    <strong>{arc.reference}</strong>
                    <small>{arc.nodes.length} phrases · {arc.translation.toUpperCase()}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </aside>

        <section className="forge-editor">
          {!sermon ? (
            <p className="forge-empty">Create a sermon — or lay out a series — to start forging.</p>
          ) : (
            <>
              <div
                className={`forge-block forge-trailblock${logDragging ? ' logdrop' : ''}`}
                onDragOver={logDragOver}
                onDrop={(e) => {
                  if (!dragLogRef.current) return
                  e.preventDefault()
                  dropLogOnTrail()
                  dragLogRef.current = null
                  setDropAt(null)
                }}
              >
              <div className="forge-meta">
                <div className="forge-meta-top">
                  <input
                    className="forge-title"
                    value={sermon.title}
                    onChange={(e) => updateActive({ title: e.target.value })}
                    placeholder="Sermon title…"
                    aria-label="Sermon title"
                  />
                  <div className="forge-actions">
                    <button
                      type="button"
                      className="forge-act primary"
                      disabled={verseStopIds.length < 2}
                      title={verseStopIds.length < 2 ? 'Add at least two scripture stops to walk the trail' : 'Follow the trail in Wayfinder'}
                      aria-label="Follow the trail in Wayfinder"
                      onClick={() => onFollowTrail(sermon.title, verseStopIds)}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/></svg>
                    </button>
                    <button
                      type="button"
                      className="forge-act"
                      title="Share a card of this trail — image via share sheet or PNG"
                      aria-label="Share trail card"
                      disabled={verseStopIds.length === 0}
                      onClick={() => {
                        void shareJourneyCard({
                          id: sermon.id,
                          name: sermon.title,
                          description: `${verseStopIds.length} stops${sermon.date ? ` · ${sermon.date}` : ''}`,
                          stops: sermon.stops.filter((st) => st.verseId).map((st) => {
                            const v = findVerse(st.verseId!)
                            return {
                              verseId: st.verseId!,
                              label: st.section || (v ? `${v.bookName} ${v.chapter}:${v.verse}` : st.verseId ?? 'Verse'),
                              note: st.note ?? v?.text.slice(0, 90) ?? '',
                            }
                          }),
                        }).catch(() => {})
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
                    </button>
                    <button
                      type="button"
                      className="forge-act"
                      title="Export sermon — print-ready HTML or Markdown"
                      aria-label="Export sermon"
                      onClick={(e) => {
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                        setExportMenu({ x: Math.min(r.left, window.innerWidth - 220), y: r.bottom + 6 })
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    </button>
                    <button
                      type="button"
                      className="forge-act"
                      title="Duplicate this sermon — same trail, notes, and date"
                      aria-label="Duplicate sermon"
                      onClick={() => {
                        const copy = duplicateSermon(userId, sermon.id)
                        reload()
                        if (copy) setActiveId(copy.id)
                      }}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                    </button>
                    <button
                      type="button"
                      className="forge-act danger"
                      title="Delete this sermon"
                      aria-label="Delete sermon"
                      onClick={() => deleteSermonById(sermon.id)}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>
                    </button>
                  </div>
                </div>
                <div className="forge-meta-row">
                  <label className="forge-meta-field">
                    Date
                    <input
                      type="date"
                      value={sermon.date ?? ''}
                      onChange={(e) => updateActive({ date: e.target.value || undefined })}
                    />
                  </label>
                  <label className="forge-meta-field">
                    Series
                    <select
                      value={sermon.seriesId ?? ''}
                      onChange={(e) => updateActive({ seriesId: e.target.value || null })}
                    >
                      <option value="">— none —</option>
                      {series.map((sr) => (
                        <option key={sr.id} value={sr.id}>
                          {sr.title}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {weekInfo && <div className="forge-week">{weekInfo}</div>}
              </div>

                <div className="forge-block-head">
                  <h3>Scripture trail <small className="forge-trail-count">{sermon.stops.length} {sermon.stops.length === 1 ? 'stop' : 'stops'}</small></h3>
                  <span className="forge-head-tools">
                  {savedPaths.length > 0 && (
                    <select
                      className="forge-seed"
                      value=""
                      onChange={(e) => e.target.value && seedFromPath(e.target.value)}
                      aria-label="Seed trail from a saved path"
                    >
                      <option value="">Seed from saved path…</option>
                      {savedPaths.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.verseIds.length})
                        </option>
                      ))}
                    </select>
                  )}
                  {sermon.stops.length > 1 && (
                    <span className="forge-sortwrap" onPointerDown={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="forge-act"
                        title="Auto-sort the trail"
                        aria-label="Auto-sort the trail"
                        aria-expanded={sortMenuOpen}
                        onClick={(e) => {
                          e.stopPropagation()
                          setSortMenuOpen((o) => !o)
                        }}
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5h10"/><path d="M11 9h7"/><path d="M11 13h4"/><path d="M3 17l3 3 3-3"/><path d="M6 18V4"/></svg>
                      </button>
                      {sortMenuOpen && (
                        <div className="forge-sortmenu">
                          <button type="button" onClick={() => sortStops('section')}>
                            <strong>By section</strong>
                            <small>Group the outline — Intro, Points, Application…</small>
                          </button>
                          <button type="button" onClick={() => sortStops('time')}>
                            <strong>By time entered</strong>
                            <small>Restore the order stops were added</small>
                          </button>
                        </div>
                      )}
                    </span>
                  )}
                  <button
                    type="button"
                    className="forge-act"
                    title="Copy the trail as a numbered outline"
                    aria-label="Copy the trail as a numbered outline"
                    disabled={sermon.stops.length === 0}
                    onClick={copyTrailOutline}
                  >
                    {outlineCopied ? (
                      <span style={{ fontSize: '0.8rem', fontWeight: 800 }}>✓</span>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
                    )}
                  </button>
                  </span>
                </div>
                <div className="forge-addbar">
                  <input
                    className="forge-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Add a stop — search a reference or phrase…"
                    aria-label="Search scripture to add to the trail"
                  />
                  <button
                    type="button"
                    className="forge-addnote"
                    title="Add a free-standing note or thought to the trail — no verse needed"
                    onClick={addTextStop}
                  >
                    ✎ Note
                  </button>
                </div>
                {results.length > 0 && (
                  <div className="forge-results">
                    {results.map(({ verse }) => (
                      <button key={verse.id} type="button" className="forge-result" onClick={() => addStop(verse.id)}>
                        <span>
                          {verse.bookName} {verse.chapter}:{verse.verse}
                        </span>
                        <small>{verse.text.slice(0, 72)}…</small>
                      </button>
                    ))}
                  </div>
                )}
                {trailVerses.length > 0 && (
                  <ol
                    className="forge-trail"
                    onDragOver={logDragOver}
                    onDrop={(e) => {
                      if (!dragLogRef.current) return
                      e.preventDefault()
                      dropLogOnTrail()
                      dragLogRef.current = null
                      setDropAt(null)
                    }}
                  >
                    {sermon.stops.map((st, i) => {
                      const v = trailVerses[i]
                      // A caption breaks the trail into outline sections —
                      // tag stops "Introduction", "Point 2"… and the trail
                      // reads like the message's shape.
                      const showCap = st.section !== sermon.stops[i - 1]?.section && st.section
                      return (
                        <li
                          key={`${st.verseId ?? 'note'}-${i}`}
                          className={`forge-stop${showCap ? ' section-start' : ''}${dropAt === i ? ' drop-hint' : ''}`}
                          draggable
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setStopCtx({ x: e.clientX, y: e.clientY, index: i })
                          }}
                          onDragStart={(e) => {
                            dragStopRef.current = i
                            e.dataTransfer.effectAllowed = 'move'
                            e.dataTransfer.setData('text/plain', st.verseId ?? '')
                          }}
                          onDragOver={(e) => {
                            e.preventDefault()
                            setDropAt(i)
                          }}
                          onDragLeave={() => setDropAt((prev) => (prev === i ? null : prev))}
                          onDrop={(e) => {
                            e.preventDefault()
                            if (dragLogRef.current) dropLogOnStop(i)
                            else if (dragStopRef.current !== null) reorderStop(dragStopRef.current, i)
                            dragStopRef.current = null
                            dragLogRef.current = null
                            setDropAt(null)
                          }}
                          onDragEnd={() => {
                            dragStopRef.current = null
                            setDropAt(null)
                          }}
                        >
                          {showCap && <div className="forge-section-cap">{st.section}</div>}
                          <div className="forge-stop-main">
                            <span className="forge-stop-grip" title="Drag to reorder" aria-hidden>
                              ⋮⋮
                            </span>
                            {st.verseId ? (
                              <button
                                type="button"
                                className="forge-stop-label"
                                title={v?.text}
                                onClick={() => v && onSelect?.(v.id)}
                              >
                                <span className="forge-stop-num">{i + 1}</span>
                                {v ? `${v.bookName} ${v.chapter}:${v.verse}` : st.verseId}
                              </button>
                            ) : (
                              <span className="forge-stop-label forge-stop-textlabel">
                                <span className="forge-stop-num">{i + 1}</span> ✎ Note
                              </span>
                            )}
                            <span className="forge-stop-actions">
                              {st.verseId && (
                                <button
                                  type="button"
                                  aria-label={st.arcId ? 'Open linked passage analysis' : 'Analyze passage logic'}
                                  title={st.arcId ? 'Open linked passage analysis' : 'Analyze passage logic'}
                                  className={`forge-arc-btn${st.arcId ? ' on' : ''}`}
                                  onClick={() => openStopArc(i)}
                                >
                                  <GitBranch size={13} /> <span>Analyze</span>
                                </button>
                              )}
                              {st.verseId && st.arcId && (
                                <button
                                  type="button"
                                  aria-label="Insert or refresh the linked arc in the sermon outline"
                                  title="Insert or refresh the linked arc in the sermon outline"
                                  className="forge-arcimport-btn"
                                  onClick={() => importStopArcOutline(i)}
                                >
                                  <span>Use in outline</span>
                                </button>
                              )}
                              {st.verseId && (
                                <button
                                  type="button"
                                  aria-label={expandedNote === i ? 'Collapse note editor' : 'Open the full note editor'}
                                  title={expandedNote === i ? 'Collapse note editor' : 'Full note editor'}
                                  className={expandedNote === i ? 'on' : undefined}
                                  onClick={() => setExpandedNote((cur) => (cur === i ? null : i))}
                                >
                                  {expandedNote === i ? '▾' : '✎'}
                                </button>
                              )}
                              <button type="button" aria-label="Move stop up" disabled={i === 0} onClick={() => moveStop(i, -1)}>↑</button>
                              <button type="button" aria-label="Move stop down" disabled={i === sermon.stops.length - 1} onClick={() => moveStop(i, 1)}>↓</button>
                              <button type="button" aria-label="Remove stop" onClick={() => removeStop(i)}>✕</button>
                            </span>
                          </div>
                          {st.verseId ? (
                            <>
                              <div className="forge-stop-row">
                                <input
                                  className="forge-stop-section"
                                  list="forge-section-tags"
                                  value={st.section ?? ''}
                                  onChange={(e) => setStopSection(i, e.target.value)}
                                  placeholder="Section…"
                                  aria-label={`Section for stop ${i + 1}`}
                                />
                                {sermon.id === INBOX_SERMON_ID && sermons.filter((s) => s.id !== INBOX_SERMON_ID).length > 0 && (
                                  <select
                                    className="forge-move-to"
                                    value=""
                                    aria-label={`Move ${v ? `${v.bookName} ${v.chapter}:${v.verse}` : 'stop'} to a sermon`}
                                    onChange={(e) => e.target.value && sendStopTo(i, e.target.value)}
                                  >
                                    <option value="" disabled>Move to…</option>
                                    {sermons
                                      .filter((s) => s.id !== INBOX_SERMON_ID)
                                      .map((s) => (
                                        <option key={s.id} value={s.id}>{s.title}</option>
                                      ))}
                                  </select>
                                )}
                              </div>
                              {expandedNote === i ? (
                                <div className="forge-stop-noteedit">
                                  {v && <blockquote className="forge-stop-quote">{v.text}</blockquote>}
                                  <textarea
                                    className="forge-stop-notearea"
                                    value={st.note ?? ''}
                                    rows={5}
                                    onChange={(e) => setStopNote(i, e.target.value)}
                                    placeholder="Write the full note for this stop — exposition, cross-references, transitions, illustrations…"
                                    aria-label={`Full note for stop ${i + 1}`}
                                  />
                                </div>
                              ) : (
                                <input
                                  className="forge-stop-note"
                                  value={st.note ?? ''}
                                  onChange={(e) => setStopNote(i, e.target.value)}
                                  placeholder="Point this stop carries — exposition, transition, illustration…"
                                  aria-label={`Note for stop ${i + 1}`}
                                />
                              )}
                            </>
                          ) : (
                            <>
                              <div className="forge-stop-row">
                                <input
                                  className="forge-stop-section"
                                  list="forge-section-tags"
                                  value={st.section ?? ''}
                                  onChange={(e) => setStopSection(i, e.target.value)}
                                  placeholder="Section…"
                                  aria-label={`Section for note ${i + 1}`}
                                />
                              </div>
                              <textarea
                                className="forge-stop-textarea"
                                value={st.text ?? ''}
                                rows={3}
                                onChange={(e) => setStopText(i, e.target.value)}
                                placeholder="A free-standing note or thought in the trail — exposition, a prayer, a transition…"
                                aria-label={`Text for note stop ${i + 1}`}
                              />
                            </>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                )}
                {/* Common outline tags — free text still allowed. */}
                <datalist id="forge-section-tags">
                  <option value="Introduction" />
                  <option value="Context" />
                  <option value="Main idea" />
                  <option value="Point 1" />
                  <option value="Point 2" />
                  <option value="Point 3" />
                  <option value="Illustration" />
                  <option value="Application" />
                  <option value="Closing" />
                  <option value="Response" />
                </datalist>
                {sermon.stops.length === 0 && <p className="forge-empty">No stops yet — search above, tap ✎ Note for a free-standing entry, seed a saved path, or right-click a verse anywhere in the app and choose “Add to sermon”.</p>}
              </div>

            </>
          )}
        </section>
        {sermon && (
          <aside className="forge-notesrail" aria-label="Notes and thoughts">
            <div className="forge-notesrail-cap">
              <span>Notes &amp; Thoughts</span>
              <small>drag an entry onto the trail — a stop gets its text, the list gets its verse</small>
            </div>
            <input
              className="forge-notesrail-search"
              type="search"
              value={railQ}
              onChange={(e) => setRailQ(e.target.value)}
              placeholder="Search notes &amp; thoughts…"
              aria-label="Search notes and thoughts"
            />
            {(['notes', 'thoughts'] as const).map((field) => {
              const entries = sermon[field].filter((e) => logEntryMatches(e, railQ))
              return (
                <div key={field} className="forge-notesrail-group">
                  <div className="forge-notesrail-head">
                    <span>{field === 'notes' ? '📝 Notes' : '💭 Thoughts'}</span>
                    <button type="button" onClick={() => setLogWin(field)} title={`Open the ${field} editor`}>
                      + Add {field === 'notes' ? 'note' : 'thought'}
                    </button>
                  </div>
                  <div className="forge-notesrail-list">
                    {entries.length === 0 && (
                      <p className="forge-empty">
                        {sermon[field].length === 0
                          ? `No ${field} yet — add one to drag it into the outline.`
                          : 'Nothing matches that search.'}
                      </p>
                    )}
                    {entries.map((entry) => {
                      const pill = entry.attach
                        ? `${MENTION_TAG[entry.attach.kind]}: ${entry.attach.label}`
                        : null
                      return (
                        <div
                          key={entry.id}
                          className="forge-note-card"
                          draggable
                          title="Drag onto a trail stop or the trail list"
                          onDragStart={(e) => {
                            dragLogRef.current = { field, id: entry.id }
                            setLogDragging(true)
                            e.dataTransfer.effectAllowed = 'copy'
                            e.dataTransfer.setData('text/plain', logPreview(entry))
                          }}
                          onDragEnd={() => {
                            dragLogRef.current = null
                            setLogDragging(false)
                            setDropAt(null)
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setNoteCtx({ x: e.clientX, y: e.clientY, field, id: entry.id })
                          }}
                        >
                          {pill && <span className="forge-note-pill">{pill}</span>}
                          {entry.title && <strong className="forge-note-title">{entry.title}</strong>}
                          <p>{logPreview(entry)}</p>
                          <time>{fmtLog(entry.createdAt)}</time>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </aside>
        )}
      </div>
      {arcEditorOpen && (
        <div className="forge-arc-modal" role="dialog" aria-modal="true" aria-label="Passage study">
          <div className="forge-arc-backdrop" />
          <div className="forge-arc-dialog" onPointerDown={(e) => e.stopPropagation()}>
            <ArcingTab
              userId={userId}
              seed={arcSeed}
              activeArcId={arcEditorId}
              embedded
              onSeedConsumed={() => onArcSeedConsumed?.()}
              onSelectVerse={(id) => {
                setArcEditorOpen(false)
                onSelect?.(id)
              }}
              onUseInForge={() => setArcEditorOpen(false)}
              onClose={() => setArcEditorOpen(false)}
            />
          </div>
        </div>
      )}
      {outlineCopied &&
        createPortal(<div className="yv-copied-toast">Outline copied to clipboard</div>, document.body)}
      {arcImportNotice &&
        createPortal(<div className="yv-copied-toast">{arcImportNotice}</div>, document.body)}
      {exportMenu && sermon && (
        <>
          <div className="forge-log-move-backdrop" onPointerDown={() => setExportMenu(null)} />
          <div className="wf-ctx-menu" style={{ top: exportMenu.y, left: exportMenu.x }} role="menu" onPointerDown={(e) => e.stopPropagation()}>
            <div className="wf-ctx-ref">Export “{sermon.title || 'Untitled sermon'}”</div>
            <button
              type="button"
              onClick={() => {
                downloadSermon(sermon, series, 'html')
                setExportMenu(null)
              }}
            >
              Print-ready HTML <small>open → Ctrl+P → PDF</small>
            </button>
            <button
              type="button"
              onClick={() => {
                downloadSermon(sermon, series, 'md')
                setExportMenu(null)
              }}
            >
              Markdown <small>.md — Obsidian, Docs, editors</small>
            </button>
          </div>
        </>
      )}
      {railCtx &&
        (() => {
          const s = sermons.find((x) => x.id === railCtx.id)
          if (!s) return null
          return (
            <div
              className="wf-ctx-menu"
              style={{ top: railCtx.y, left: railCtx.x }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="wf-ctx-ref">{s.title}</div>
              <button
                type="button"
                onClick={() => {
                  setActiveId(s.id)
                  setRailCtx(null)
                }}
              >
                Open sermon
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenamingId(s.id)
                  setActiveId(s.id)
                  setRailCtx(null)
                }}
              >
                Rename
              </button>
              <button
                type="button"
                onClick={() => {
                  duplicateSermon(userId, s.id)
                  reload()
                  setRailCtx(null)
                }}
              >
                Duplicate
              </button>
              <div className="wf-ctx-ref">Export</div>
              <button
                type="button"
                onClick={() => {
                  downloadSermon(s, series, 'html')
                  setRailCtx(null)
                }}
              >
                Download HTML
              </button>
              <button
                type="button"
                onClick={() => {
                  downloadSermon(s, series, 'md')
                  setRailCtx(null)
                }}
              >
                Download Markdown
              </button>
              <button
                type="button"
                className="wf-ctx-danger"
                onClick={() => {
                  deleteSermonById(s.id)
                  setRailCtx(null)
                }}
              >
                Delete
              </button>
            </div>
          )
        })()}
      {stopCtx && sermon?.stops[stopCtx.index] &&
        (() => {
          const i = stopCtx.index
          const st = sermon.stops[i]
          const v = st.verseId ? trailVerses[i] ?? findVerse(st.verseId) : null
          const isVerse = Boolean(st.verseId)
          const title = v ? `${v.bookName} ${v.chapter}:${v.verse}` : st.section || 'Text note'
          const targets = sermons.filter((s) => s.id !== sermon.id)
          const mx = Math.min(stopCtx.x, window.innerWidth - 250)
          const my = Math.min(stopCtx.y, window.innerHeight - 360)
          const close = () => setStopCtx(null)
          return (
            <>
              <div className="forge-log-move-backdrop" onPointerDown={close} />
              <div
                className="wf-ctx-menu forge-stop-ctx"
                style={{ top: Math.max(8, my), left: Math.max(8, mx) }}
                role="menu"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <div className="wf-ctx-ref">Stop {i + 1} · {title}</div>
                {v && (
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      onSelect?.(v.id)
                    }}
                  >
                    Open verse
                  </button>
                )}
                {isVerse && (
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      openStopArc(i)
                    }}
                  >
                    {st.arcId ? 'Open passage analysis' : 'Analyze passage'}
                    <small>Trace the clause logic for this stop</small>
                  </button>
                )}
                {isVerse && st.arcId && (
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      importStopArcOutline(i)
                    }}
                  >
                    Insert or refresh arc outline
                    <small>Turn root propositions into sermon points and nest their support</small>
                  </button>
                )}
                {isVerse && (
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedNote((cur) => (cur === i ? null : i))
                      close()
                    }}
                  >
                    {expandedNote === i ? 'Collapse full note editor' : 'Open full note editor'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    insertTextStopAfter(i)
                    close()
                  }}
                >
                  Insert text note after
                </button>
                <div className="wf-ctx-ref">Section</div>
                {FORGE_SECTIONS.map((section) => (
                  <button
                    key={section}
                    type="button"
                    className={st.section === section ? 'forge-ctx-active' : undefined}
                    onClick={() => {
                      setStopSection(i, section)
                      close()
                    }}
                  >
                    {section}
                  </button>
                ))}
                {st.section && (
                  <button
                    type="button"
                    onClick={() => {
                      setStopSection(i, '')
                      close()
                    }}
                  >
                    Clear section
                  </button>
                )}
                <div className="wf-ctx-ref">Arrange</div>
                <button
                  type="button"
                  disabled={i === 0}
                  onClick={() => {
                    moveStop(i, -1)
                    close()
                  }}
                >
                  Move up
                </button>
                <button
                  type="button"
                  disabled={i === sermon.stops.length - 1}
                  onClick={() => {
                    moveStop(i, 1)
                    close()
                  }}
                >
                  Move down
                </button>
                {targets.length > 0 && (
                  <>
                    <div className="wf-ctx-ref">Move to…</div>
                    {targets.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        onClick={() => {
                          sendStopTo(i, target.id)
                          close()
                        }}
                      >
                        → {target.title}
                      </button>
                    ))}
                  </>
                )}
                <button
                  type="button"
                  className="wf-ctx-danger"
                  onClick={() => {
                    removeStop(i)
                    close()
                  }}
                >
                  Remove stop
                </button>
              </div>
            </>
          )
        })()}
      {noteCtx &&
        (() => {
          const entry = sermon?.[noteCtx.field].find((x) => x.id === noteCtx.id)
          if (!entry || !sermon) return null
          const targets = sermons.filter((s) => s.id !== sermon.id)
          const mx = Math.min(noteCtx.x, window.innerWidth - 210)
          const my = Math.min(noteCtx.y, window.innerHeight - 230)
          const copyText = () => {
            const text = logPreview(entry)
            void navigator.clipboard?.writeText(text).catch(() => {})
          }
          return (
            <>
              <div className="forge-log-move-backdrop" onPointerDown={() => setNoteCtx(null)} />
              <div className="wf-ctx-menu" style={{ top: my, left: mx }} role="menu" onPointerDown={(e) => e.stopPropagation()}>
                <div className="wf-ctx-ref">
                  {noteCtx.field === 'notes' ? '📝 note' : '💭 thought'}
                  {entry.title ? ` · ${entry.title}` : ''} · {fmtLog(entry.createdAt)}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLogEdit({ field: noteCtx.field, id: noteCtx.id })
                    setLogWin(noteCtx.field)
                    setNoteCtx(null)
                  }}
                >
                  ✎ Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNoteCtx(null)
                    copyText()
                  }}
                >
                  ⧉ Copy text
                </button>
                {targets.length > 0 && (
                  <>
                    <div className="wf-ctx-ref">Move to…</div>
                    {targets.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          moveLogEntry(noteCtx.field, noteCtx.id, t.id)
                          setNoteCtx(null)
                        }}
                      >
                        → {t.title}
                      </button>
                    ))}
                  </>
                )}
                <button
                  type="button"
                  className="wf-ctx-danger"
                  onClick={() => {
                    removeLogEntry(noteCtx.field, noteCtx.id)
                    setNoteCtx(null)
                  }}
                >
                  ✕ Delete
                </button>
              </div>
            </>
          )
        })()}
      {logWin && sermon &&
        createPortal(
        <div className="logwin-backdrop" onPointerDown={() => setLogWin(null)}>
          <div className="logwin" onPointerDown={(e) => e.stopPropagation()}>
            <div className="logwin-head">
              <strong>{logWin === 'notes' ? '📝 Notes' : '💭 Thoughts'}</strong>
              <small>
                {logWin === 'notes'
                  ? 'The working outline — exposition, transitions, application'
                  : 'The upstream scratchpad — raw ideas, questions, connections'}
              </small>
              <button type="button" className="logwin-close" aria-label="Close" onClick={() => setLogWin(null)}>
                ✕
              </button>
            </div>
            <LogBoundary>
            <SermonLog
              key={logWin}
              entries={Array.isArray(sermon[logWin]) ? sermon[logWin] : []}
              placeholder={
                logWin === 'notes'
                  ? 'Outline beat — type @ to attach a verse, stop, book, version, sermon or series…'
                  : 'What is this passage stirring? Type @ to attach…'
              }
              addLabel={logWin === 'notes' ? 'Log note' : 'Log thought'}
              onAdd={(b, t, v, h) => addLogEntry(logWin, b, t, v, h)}
              onRemove={(id) => removeLogEntry(logWin, id)}
              onVerseClick={addStop}
              moveTargets={sermons.filter((s) => s.id !== sermon.id).map((s) => ({ id: s.id, name: s.title }))}
              onMove={(id, target) => moveLogEntry(logWin, id, target)}
              onEdit={(id, body, t, h) => editLogEntry(logWin, id, body, t, h)}
              editId={logEdit?.field === logWin ? logEdit.id : undefined}
              mentions={mentionSources}
              onMentionClick={handleMentionClick}
              large
            />
            </LogBoundary>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}

const fmtLog = (at: number) => {
  const d = new Date(at)
  return Number.isFinite(+d)
    ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : ''
}

/** Contained failure — a bad entry should dim the window, not blank the app. */
class LogBoundary extends Component<
  { children: ReactNode },
  { err: string | null }
> {
  state = { err: null as string | null }
  static getDerivedStateFromError(e: unknown) {
    return { err: e instanceof Error ? e.message : String(e) }
  }
  render() {
    if (this.state.err) {
      return (
        <div className="logwin-error">
          <strong>This log hit a rendering error.</strong>
          <small>{this.state.err}</small>
          <small>Your entries are safe — report this message.</small>
        </div>
      )
    }
    return this.props.children
  }
}

// Canonical book list for @mentions — built lazily once verses are loaded.
let bookListCache: { id: string; name: string }[] | null = null
const bookList = () => {
  if (bookListCache) return bookListCache
  const vs = getAllVerses()
  if (!vs.length) return []
  const seen = new Map<string, string>()
  for (const v of vs) if (!seen.has(v.book)) seen.set(v.book, v.bookName)
  bookListCache = [...seen.entries()].map(([id, name]) => ({ id, name }))
  return bookListCache
}

const MENTION_TAG: Record<SermonLogAttach['kind'], string> = {
  sermon: 'Sermon',
  series: 'Series',
  book: 'Book',
  version: 'Version',
  verse: 'Verse',
}

/** The nine-second undo window — a ghost card in the rail where the deleted
 *  item lived, with a live countdown bar. Undo restores it; the bar
 *  draining means it's gone. */
function UndoGhost({ title, deadline, onUndo }: { title: string; deadline: number; onUndo: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(t)
  }, [])
  const left = Math.max(0, deadline - now)
  const secs = Math.ceil(left / 1000)
  return (
    <div className="forge-undo-ghost" role="status">
      <div className="forge-undo-row">
        <span className="forge-undo-text">Deleting “{title}”</span>
        <button type="button" className="forge-undo-btn" onClick={onUndo}>
          Undo {secs}s
        </button>
      </div>
      <div className="forge-undo-bar">
        <i style={{ width: `${(left / 9000) * 100}%` }} />
      </div>
    </div>
  )
}

/** A running timestamped log — Notes and Thoughts both use it. Entries are
 *  individual records: newest on top, each deletable on its own. */
function SermonLog({
  entries,
  placeholder,
  addLabel,
  onAdd,
  onRemove,
  onVerseClick,
  moveTargets,
  onMove,
  mentions,
  onMentionClick,
  onEdit,
  editId,
  large,
}: {
  entries: SermonLogEntry[]
  placeholder: string
  addLabel: string
  onAdd: (body: string, title: string | undefined, attach?: SermonLogAttach, html?: boolean) => void
  onRemove: (id: string) => void
  onVerseClick?: (verseId: string) => void
  moveTargets?: { id: string; name: string }[]
  onMove?: (id: string, targetSermonId: string) => void
  mentions?: {
    sermons: { id: string; name: string }[]
    series: { id: string; name: string }[]
    stops: { id: string; name: string }[]
    books: { id: string; name: string }[]
    versions: { id: string; name: string }[]
  }
  onMentionClick?: (attach: SermonLogAttach) => void
  onEdit?: (id: string, body: string, title: string | undefined, html?: boolean) => void
  /** Pre-loads this entry into the composer for editing when the log mounts. */
  editId?: string
  large?: boolean
}) {
  const [draft, setDraft] = useState('')
  const [titleDraft, setTitleDraft] = useState('')
  const [logQ, setLogQ] = useState('')
  const [attach, setAttach] = useState<SermonLogAttach | null>(null)
  const [moveOpenId, setMoveOpenId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [ctx, setCtx] = useState<{ x: number; y: number; id: string } | null>(null)
  const plainText = (e: SermonLogEntry) =>
    e.html ? e.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : e.body
  // Search matches title + body + attach label — every word must hit.
  const shown = useMemo(() => {
    const q = logQ.trim().toLowerCase()
    if (!q) return entries
    const words = q.split(/\s+/).filter(Boolean)
    return entries.filter((e) => {
      const hay = `${e.title ?? ''} ${plainText(e)} ${e.attach?.label ?? ''}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }, [entries, logQ])
  // The @ token is the text after the last '@' at the end of the draft —
  // while it's live, suggestions list matching sermons, series, books,
  // versions, and verses.
  const mentionQ = useMemo(() => {
    const m = /(?:^|\s)@([^\s@][^@]*)$/.exec(draft)
    return m ? m[1] : null
  }, [draft])
  const suggestions = useMemo(() => {
    if (mentionQ === null) return []
    const q = mentionQ.trim().toLowerCase()
    const out: SermonLogAttach[] = []
    const push = (kind: SermonLogAttach['kind'], items: { id: string; name: string }[], cap: number) => {
      let n = 0
      for (const it of items) {
        if (n >= cap) break
        if (!q || it.name.toLowerCase().includes(q)) {
          out.push({ kind, id: it.id, label: it.name })
          n++
        }
      }
    }
    push('sermon', mentions?.sermons ?? [], 3)
    push('series', mentions?.series ?? [], 3)
    // Trail stops first among verse suggestions — they're the most likely
    // target inside this sermon.
    push('verse', mentions?.stops ?? [], 3)
    push('book', mentions?.books ?? [], 4)
    push('version', mentions?.versions ?? [], 4)
    try {
      for (const r of searchBible(mentionQ).slice(0, 4)) {
        out.push({
          kind: 'verse',
          id: r.verse.id,
          label: `${r.verse.bookName} ${r.verse.chapter}:${r.verse.verse}`,
        })
      }
    } catch {
      // A pathological query shouldn't take the compose box down with it.
    }
    return out.slice(0, 10)
  }, [mentionQ, mentions])
  // Keyboard navigation — ↓↑ moves the selection, Tab/Enter picks it.
  const [selIdx, setSelIdx] = useState(0)
  useEffect(() => setSelIdx(0), [mentionQ])
  const mentionListRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    mentionListRef.current
      ?.querySelector('.forge-mention-sel')
      ?.scrollIntoView({ block: 'nearest' })
  }, [selIdx, suggestions])
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
  const pickMention = (pick: SermonLogAttach, withVerseText = false) => {
    // The @token becomes an inline pill — a clickable chip inside the note
    // text itself. Several mentions → several pills in the entry.
    const pill =
      `<span class="mention-pill" data-kind="${pick.kind}" data-id="${esc(pick.id)}" ` +
      `contenteditable="false" title="${esc(pick.label)}">✦ ${esc(pick.label)}</span>&nbsp;`
    // Verse picks can auto-fill the scripture text after the pill.
    let extra = ''
    if (withVerseText && pick.kind === 'verse') {
      const v = findVerse(pick.id)
      if (v?.text) extra = `— “${esc(v.text)}” `
    }
    const ed = edRef.current
    if (ed) {
      ed.innerHTML = (ed.innerHTML ?? '').replace(/(?:^|>|\s)@[^\s@<][^@<]*$/, (m) =>
        m.startsWith('@') ? pill + extra : m[0] + pill + extra,
      )
      setDraft(ed.textContent ?? '')
      ed.focus()
      const sel = window.getSelection()
      sel?.selectAllChildren(ed)
      sel?.collapseToEnd()
    } else {
      const v = withVerseText && pick.kind === 'verse' ? findVerse(pick.id) : undefined
      const textExtra = v?.text ? ` — “${v.text}”` : ''
      setDraft((d) =>
        d.replace(/(?:^|\s)@[^\s@][^@]*$/, (m) => (m.startsWith('@') ? pick.label + textExtra : m[0] + pick.label + textExtra)),
      )
    }
  }
  // The composer is rich text — toolbar commands act on the live selection.
  const edRef = useRef<HTMLDivElement>(null)
  const fmt = (cmd: string, value?: string) => {
    edRef.current?.focus()
    document.execCommand(cmd, false, value)
    edRef.current?.focus()
  }
  const submit = () => {
    const ed = edRef.current
    const html = ed?.innerHTML ?? draft
    if (!draft.trim()) return
    const title = titleDraft.trim() || undefined
    if (editingId) onEdit?.(editingId, html, title, true)
    else onAdd(html, title, attach ?? undefined, true)
    if (ed) ed.innerHTML = ''
    setDraft('')
    setTitleDraft('')
    setAttach(null)
    setEditingId(null)
  }
  // Edit pulls an existing entry back into the composer — Save overwrites it
  // in place instead of logging a new one.
  const startEdit = (e: SermonLogEntry) => {
    if (!onEdit) return
    setEditingId(e.id)
    setTitleDraft(e.title ?? '')
    const ed = edRef.current
    if (ed) {
      ed.innerHTML = e.html ? e.body : esc(e.body)
      setDraft(ed.textContent ?? '')
      ed.focus()
      const sel = window.getSelection()
      sel?.selectAllChildren(ed)
      sel?.collapseToEnd()
    } else {
      setDraft(e.body.replace(/<[^>]+>/g, ' '))
    }
    setAttach(e.attach ?? null)
  }
  const cancelEdit = () => {
    setEditingId(null)
    const ed = edRef.current
    if (ed) ed.innerHTML = ''
    setDraft('')
    setTitleDraft('')
    setAttach(null)
  }
  useEffect(() => {
    if (!editId) return
    const e = entries.find((x) => x.id === editId)
    if (e) startEdit(e)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId])
  return (
    <div className={`forge-log${large ? ' large' : ''}`}>
      <div className="forge-log-searchrow">
        <input
          type="search"
          className="forge-log-search"
          value={logQ}
          onChange={(ev) => setLogQ(ev.target.value)}
          placeholder="Search titles and text…"
          aria-label="Search this log"
        />
        {logQ.trim() && (
          <span className="forge-log-searchcount">
            {shown.length} of {entries.length}
          </span>
        )}
      </div>
      <div className="forge-log-list">
      {shown.map((e) => {
        // @-attached chips — verse chips drop into the trail, sermon/series
        // chips navigate, book/version chips are references.
        const legacyVerse = e.verseId ? findVerse(e.verseId) : undefined
        const chip: SermonLogAttach | null = e.attach
          ? { ...e.attach }
          : e.verseId && legacyVerse
            ? { kind: 'verse', id: e.verseId, label: `${legacyVerse.bookName} ${legacyVerse.chapter}:${legacyVerse.verse}` }
            : null
        const chipTarget =
          chip?.kind === 'verse' ? () => onVerseClick?.(chip.id) : chip ? () => onMentionClick?.(chip) : undefined
        const chipTag = chip ? ((MENTION_TAG as Record<string, string>)[chip.kind] ?? chip.kind).toLowerCase() : ''
        const chipTitle =
          chip?.kind === 'verse'
            ? 'Drop into the scripture trail'
            : chip?.kind === 'sermon' || chip?.kind === 'series'
              ? `Open ${chipTag}`
              : `Attached ${chipTag}`
        const stamp = new Date(e.createdAt)
        return (
          <div
            key={e.id}
            className="forge-log-entry"
            onContextMenu={(ev) => {
              ev.preventDefault()
              setCtx({ x: ev.clientX, y: ev.clientY, id: e.id })
            }}
          >
            {e.title && <div className="forge-log-title">{e.title}</div>}
            <div className="forge-log-head">
              <time dateTime={Number.isFinite(+stamp) ? stamp.toISOString() : undefined}>{fmtLog(e.createdAt)}</time>
              {chip && (
                <button
                  type="button"
                  className={`forge-log-verse kind-${chip.kind}`}
                  title={chipTitle}
                  onClick={chipTarget}
                >
                  ✦ {chip.label}
                </button>
              )}
              {onMove && (moveTargets?.length ?? 0) > 0 && (
                <span className="forge-log-move-wrap">
                  <button
                    type="button"
                    className={`forge-log-move-btn${moveOpenId === e.id ? ' open' : ''}`}
                    title="Move this entry (with its attachments) to another sermon's log"
                    aria-label="Move entry to another sermon"
                    aria-expanded={moveOpenId === e.id}
                    onClick={() => setMoveOpenId((o) => (o === e.id ? null : e.id))}
                  >
                    ⇄ move
                  </button>
                  {moveOpenId === e.id && (
                    <>
                      <div className="forge-log-move-backdrop" onClick={() => setMoveOpenId(null)} />
                      <div className="forge-log-move-menu" role="menu" aria-label="Move to sermon">
                        <span className="forge-log-move-cap">Move to sermon</span>
                        {moveTargets!.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoveOpenId(null)
                              onMove(e.id, t.id)
                            }}
                          >
                            {t.name}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </span>
              )}
              <button
                type="button"
                className="forge-log-del"
                aria-label="Delete entry"
                title="Delete entry"
                onClick={() => onRemove(e.id)}
              >
                ✕
              </button>
            </div>
            {e.html ? (
              <div
                className="forge-log-body rich"
                dangerouslySetInnerHTML={{ __html: e.body }}
                onClick={(ev) => {
                  // Inline mention pills — verse pills drop into the trail,
                  // sermon/series pills navigate.
                  const p = (ev.target as HTMLElement).closest('.mention-pill') as HTMLElement | null
                  const id = p?.dataset.id
                  const kind = p?.dataset.kind as SermonLogAttach['kind'] | undefined
                  if (!p || !id || !kind) return
                  if (kind === 'verse') onVerseClick?.(id)
                  else onMentionClick?.({ kind, id, label: p.textContent?.replace(/^✦\s*/, '') ?? id })
                }}
              />
            ) : (
              <p className="forge-log-body">{e.body}</p>
            )}
          </div>
        )
      })}
      {shown.length === 0 && (
        <p className="forge-log-empty">
          {entries.length === 0 ? 'No entries yet — each one lands with a timestamp.' : 'No entries match that search.'}
        </p>
      )}
      </div>
      <div className="forge-log-new">
        <input
          className="forge-log-titleinput"
          type="text"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          placeholder="Title (optional)"
          aria-label="Entry title"
        />
        <div className="forge-log-toolbar" role="toolbar" aria-label="Text formatting">
          <button type="button" title="Bold" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('bold')}><b>B</b></button>
          <button type="button" title="Italic" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('italic')}><i>I</i></button>
          <button type="button" title="Underline" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('underline')}><u>U</u></button>
          <button type="button" title="Strikethrough" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('strikeThrough')}><s>S</s></button>
          <button type="button" title="Subscript" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('subscript')}>x₂</button>
          <button type="button" title="Superscript" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('superscript')}>x²</button>
          <span className="forge-log-sep" />
          <select
            className="forge-log-font"
            title="Font"
            aria-label="Font"
            defaultValue=""
            onMouseDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              if (e.target.value) fmt('fontName', e.target.value)
              e.target.value = ''
            }}
          >
            <option value="" disabled>Font</option>
            <option value="inherit">Default</option>
            <option value="Georgia, 'Times New Roman', serif">Serif</option>
            <option value="'Segoe UI', system-ui, sans-serif">Sans</option>
            <option value="'Courier New', monospace">Mono</option>
          </select>
          <button type="button" title="Heading" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('formatBlock', 'h3')}>H</button>
          <button type="button" title="Quote" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('formatBlock', 'blockquote')}>❝</button>
          <button type="button" title="Bullet list" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('insertUnorderedList')}>•</button>
          <button type="button" title="Numbered list" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('insertOrderedList')}>1.</button>
          <button type="button" title="Divider line" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('insertHorizontalRule')}>―</button>
          <span className="forge-log-sep" />
          <button type="button" title="Align left" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('justifyLeft')}>⇤</button>
          <button type="button" title="Align center" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('justifyCenter')}>↔</button>
          <button type="button" title="Align right" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('justifyRight')}>⇥</button>
          <button type="button" title="Indent" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('indent')}>→|</button>
          <button type="button" title="Outdent" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('outdent')}>←|</button>
          <span className="forge-log-sep" />
          <button type="button" title="Bigger text" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('fontSize', '5')}>A▲</button>
          <button type="button" title="Smaller text" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('fontSize', '2')}>A▼</button>
          <button type="button" title="Amber text" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#e8a23d')}><span style={{ color: '#e8a23d' }}>A</span></button>
          <button type="button" title="Ember-red text" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#ff7a7a')}><span style={{ color: '#ff7a7a' }}>A</span></button>
          <button type="button" title="Sky-blue text" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#8cb8ff')}><span style={{ color: '#8cb8ff' }}>A</span></button>
          <button type="button" title="Sage text" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('foreColor', '#9dc98a')}><span style={{ color: '#9dc98a' }}>A</span></button>
          <button type="button" title="Highlight" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('hiliteColor', '#5a4a1f')}><span style={{ background: '#5a4a1f', padding: '0 0.2rem', borderRadius: '0.2rem' }}>A</span></button>
          <button type="button" title="Clear formatting" onMouseDown={(e) => e.preventDefault()} onClick={() => fmt('removeFormat')}>⌫</button>
        </div>
        <div
          ref={edRef}
          className="forge-log-input"
          contentEditable
          role="textbox"
          aria-multiline="true"
          data-placeholder={placeholder}
          onInput={(e) => setDraft(e.currentTarget.textContent ?? '')}
          onKeyDown={(e) => {
            if (mentionQ !== null && suggestions.length > 0) {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSelIdx((i) => (i + 1) % suggestions.length)
                return
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSelIdx((i) => (i - 1 + suggestions.length) % suggestions.length)
                return
              }
              if (e.key === 'Tab' || e.key === 'Enter') {
                e.preventDefault()
                pickMention(suggestions[Math.min(selIdx, suggestions.length - 1)])
                return
              }
            }
            if (e.key === 'Escape' && mentionQ !== null) {
              const ed = edRef.current
              if (ed) {
                ed.textContent = (ed.textContent ?? '').replace(/(?:^|\s)@[^\s@][^@]*$/, '')
                setDraft(ed.textContent ?? '')
              }
            } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              submit()
            }
          }}
        />
        {suggestions.length > 0 && (
          <div className="forge-log-mentions" ref={mentionListRef}>
            {suggestions.map((s, i) => (
              <div key={`${s.kind}-${s.id}`} className={`forge-mention-row${i === selIdx ? ' forge-mention-sel' : ''}`}>
                <button
                  type="button"
                  onMouseEnter={() => setSelIdx(i)}
                  onClick={() => pickMention(s)}
                >
                  <span className="forge-mention-tag">{MENTION_TAG[s.kind]}</span>
                  {s.label}
                </button>
                {s.kind === 'verse' && (
                  <button
                    type="button"
                    className="forge-mention-addtext"
                    title="Attach the pill AND insert the verse text into this entry"
                    onClick={() => pickMention(s, true)}
                  >
                    + text
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="forge-log-compose">
          {editingId && (
            <span className="forge-log-editing">
              ✎ editing entry
              <button type="button" onClick={cancelEdit}>
                cancel
              </button>
            </span>
          )}
          {attach ? (
            <span className="forge-log-attach">
              ✦ {attach.label}
              <button type="button" aria-label="Detach" onClick={() => setAttach(null)}>
                ✕
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="forge-log-attachbtn"
              title="Attach a verse, book, version, sermon or series — or just type @"
              onClick={() => setDraft((d) => `${d}${d && !d.endsWith(' ') && !d.endsWith('\n') ? ' ' : ''}@`)}
            >
              ✦ attach
            </button>
          )}
          <button
            type="button"
            className="forge-log-add"
            disabled={!draft.trim()}
            title={draft.trim() ? (editingId ? 'Save the edited entry (Ctrl/Cmd+Enter)' : 'Add to the log (Ctrl/Cmd+Enter)') : 'Write something first'}
            onClick={submit}
          >
            {editingId ? '✓ Save' : `+ ${addLabel}`}
          </button>
        </div>
      </div>
      {ctx &&
        (() => {
          const entry = entries.find((x) => x.id === ctx.id)
          if (!entry) return null
          const mx = Math.min(ctx.x, window.innerWidth - 200)
          const my = Math.min(ctx.y, window.innerHeight - 200)
          const copyText = () => {
            const text = entry.html ? entry.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : entry.body
            void navigator.clipboard?.writeText(text).catch(() => {})
          }
          return (
            <>
              <div className="forge-log-move-backdrop" onPointerDown={() => setCtx(null)} />
              <div className="wf-ctx-menu" style={{ top: my, left: mx }} role="menu" onPointerDown={(e) => e.stopPropagation()}>
                <div className="wf-ctx-ref">{entry.title ? `${entry.title} · ` : ''}{fmtLog(entry.createdAt)}</div>
                {onEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setCtx(null)
                      startEdit(entry)
                    }}
                  >
                    ✎ Edit
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCtx(null)
                    copyText()
                  }}
                >
                  ⧉ Copy text
                </button>
                {onMove && (moveTargets?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCtx(null)
                      setMoveOpenId(entry.id)
                    }}
                  >
                    ⇄ Move to sermon…
                  </button>
                )}
                <button
                  type="button"
                  className="wf-ctx-danger"
                  onClick={() => {
                    setCtx(null)
                    onRemove(entry.id)
                  }}
                >
                  ✕ Delete
                </button>
              </div>
            </>
          )
        })()}
    </div>
  )
}
