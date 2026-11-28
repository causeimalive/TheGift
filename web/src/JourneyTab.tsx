import { useMemo, useState, type CSSProperties } from 'react'
import { findVerse, getAllVerses } from './bible'
import { getAllCharacters } from './characters'
import { GUIDED_JOURNEYS } from './guidedJourneys'
import {
  bookStopCounts,
  computeJourneyStops,
  dayOfWeekCounts,
  geoDistanceKm,
  hourOfDayCounts,
  journeyDayStreak,
  journeyMilestones,
  journeyWeeklyCounts,
  kindCounts,
  narrateJourney,
  onThisDayItems,
  tagFrequencies,
  type JourneyStop,
} from './journeyStops'
import {
  ActivityBars,
  BarChart,
  CalendarHeatmap,
  CanonAtlas,
  CoverageRing,
  GeoTrail,
  JourneySparkline,
  KindDonut,
  MoodRibbon,
  TrailConstellation,
  KIND_COLORS,
} from './journeyVisuals'
import { loadSavedPaths } from './paths'
import { getPlacesForVerse } from './places'
import { Bookmark, Friend, Highlight, Memory, Note, PublicMemory, ShareLevel } from './types'

// The Journey hub — one home for every trail the app can walk: the user's own
// marks, friends' shared journeys, saved paths, guided journeys, and biblical
// figures. Everything here points onward into the Wayfinder (playback), the
// Reader (the verse itself), or the Map (the place).

export type JourneyLaunch = { id: string; name: string; verseIds: string[] }

type JourneyTabProps = {
  memories: Memory[]
  bookmarks: Bookmark[]
  highlights: Highlight[]
  notes: Note[]
  friends: Friend[]
  friendMemories: PublicMemory[]
  userId?: string | null
  onPlayJourney: (launch: JourneyLaunch) => void
  onOpenVerse: (verseId: string) => void
  onOpenPlaceOnMap: (placeId: string, placeName?: string) => void
  onOpenCharacter: (characterId: string) => void
  onDeleteMemory: (id: string) => void
}

const KIND_LABELS: Record<string, string> = {
  mark: 'Mark',
  highlight: 'Highlight',
  note: 'Note',
  prayer: 'Prayer',
  photo: 'Photo',
  bookmark: 'Bookmark',
}

const SHARE_LEVEL_LABELS: Record<ShareLevel, string> = {
  private: 'Private',
  friends: 'Friends',
  public: 'Public',
}

const KIND_ORDER = ['note', 'prayer', 'photo', 'highlight', 'mark', 'bookmark']

function sortedKinds(kinds: Set<string>): string[] {
  return [...kinds].sort((a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b))
}

function monthKey(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function relDays(at: number): string {
  const days = Math.floor((Date.now() - at) / 86400000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return `${days} days ago`
}

const SEC: CSSProperties = { padding: '1rem' }
const H3: CSSProperties = { margin: 0 }
const SUB: CSSProperties = { fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }
const GRID2: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '0.75rem', alignItems: 'start' }
const NAV_TARGETS = [
  { id: 'journey-trail', label: 'Trail' },
  { id: 'journey-canon', label: 'Canon' },
  { id: 'journey-world', label: 'World' },
  { id: 'journey-timeline', label: 'Timeline' },
  { id: 'journey-community', label: 'Community' },
  { id: 'journey-moments', label: 'Moments' },
]

export default function JourneyTab({
  memories,
  bookmarks,
  highlights,
  notes,
  friends,
  friendMemories,
  userId,
  onPlayJourney,
  onOpenVerse,
  onOpenPlaceOnMap,
  onOpenCharacter,
  onDeleteMemory,
}: JourneyTabProps) {
  const stops = useMemo(
    () => computeJourneyStops(bookmarks, highlights, notes, memories),
    [bookmarks, highlights, notes, memories],
  )

  const stats = useMemo(() => {
    const books = new Set(stops.map((s) => s.verse.book))
    return {
      stops: stops.length,
      books: books.size,
      memories: memories.length,
      first: stops[0]?.at,
      last: stops[stops.length - 1]?.at,
      streak: journeyDayStreak(stops),
      weekly: journeyWeeklyCounts(stops),
    }
  }, [stops, memories])

  const lastStop = stops.length > 0 ? stops[stops.length - 1] : null
  const hasGeo = useMemo(() => stops.some((s) => getPlacesForVerse(s.verse, 1).length > 0), [stops])
  const hasMood = useMemo(() => stops.some((s) => s.mood), [stops])
  const [replayKey, setReplayKey] = useState(0)

  const narration = useMemo(() => narrateJourney(stops), [stops])
  const distanceKm = useMemo(() => (hasGeo ? geoDistanceKm(stops) : 0), [stops, hasGeo])
  const milestones = useMemo(() => journeyMilestones(stops, memories, friends), [stops, memories, friends])
  const earnedCount = milestones.filter((m) => m.earned).length
  const dow = useMemo(() => dayOfWeekCounts(stops), [stops])
  const hod = useMemo(() => hourOfDayCounts(stops), [stops])
  const kinds = useMemo(() => kindCounts(bookmarks, highlights, notes, memories), [bookmarks, highlights, notes, memories])
  const topTags = useMemo(() => tagFrequencies(memories).slice(0, 18), [memories])
  const deepestBook = useMemo(() => [...bookStopCounts(stops).entries()].sort((a, b) => b[1] - a[1])[0], [stops])

  // Suggested next stop: the verse after your last one in canonical order.
  const nextStop = useMemo(() => {
    if (!lastStop) return null
    const all = getAllVerses()
    const idx = all.findIndex((v) => v.id === lastStop.verse.id)
    return idx >= 0 && idx < all.length - 1 ? all[idx + 1] : null
  }, [lastStop])

  const onThisDay = useMemo(
    () => onThisDayItems(bookmarks, highlights, notes, memories),
    [bookmarks, highlights, notes, memories],
  )

  // Stop timeline, newest month first; stops within a month chronological.
  const timeline = useMemo(() => {
    const groups = new Map<string, JourneyStop[]>()
    for (const s of stops) {
      const key = monthKey(s.at)
      const list = groups.get(key) ?? []
      list.push(s)
      groups.set(key, list)
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [stops])

  const savedJourneys = useMemo(() => loadSavedPaths(userId), [userId])

  // One trail per friend who has shared stops — ordered by share date so the
  // playback follows their story in time order.
  const friendJourneys = useMemo(() => {
    const byFriend = new Map<string, PublicMemory[]>()
    for (const m of friendMemories) {
      const list = byFriend.get(m.ownerUserId) ?? []
      list.push(m)
      byFriend.set(m.ownerUserId, list)
    }
    return [...byFriend.entries()].map(([ownerUserId, items]) => {
      const friend = friends.find((f) => f.userId === ownerUserId)
      const ordered = items
        .slice()
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      return {
        friend,
        ownerUserId,
        name: friend?.displayName || friend?.userId || ownerUserId,
        verseIds: ordered.map((m) => m.verseId),
        count: ordered.length,
      }
    })
  }, [friendMemories, friends])

  const bookCount = (verseIds: string[]) => new Set(verseIds.map((v) => v.split('.')[0])).size
  const guided = useMemo(() => {
    const arcs = GUIDED_JOURNEYS.filter((j) => bookCount(j.stops.map((s) => s.verseId)) > 1)
    const tours = GUIDED_JOURNEYS.filter((j) => bookCount(j.stops.map((s) => s.verseId)) === 1)
    return { arcs, tours }
  }, [])

  const characters = useMemo(() => getAllCharacters(), [])

  const photoMemories = useMemo(() => memories.filter((m) => m.photoThumbUrl || m.photoUrl), [memories])
  const memoriesByNewest = useMemo(
    () =>
      memories
        .slice()
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [memories],
  )

  const refOf = (verseId: string) => {
    const v = findVerse(verseId)
    return v ? `${v.bookName} ${v.chapter}:${v.verse}` : verseId
  }

  const walkMine = () =>
    onPlayJourney({ id: 'my-journey', name: 'My Journey', verseIds: stops.map((s) => s.verse.id) })

  return (
    <div
      className="journey-hub"
      style={{ display: 'flex', flexDirection: 'column', gap: '1rem', padding: '1rem', maxWidth: 1240, margin: '0 auto', width: '100%', overflowY: 'auto' }}
    >
      {/* ── Section nav ─────────────────────────────────────────────────── */}
      {stops.length > 0 && (
        <nav style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', position: 'sticky', top: 0, zIndex: 5, background: 'var(--bg)', padding: '0.2rem 0' }}>
          {NAV_TARGETS.map((t) => (
            <button
              key={t.id}
              type="button"
              className="secondary"
              style={{ padding: '0.3rem 0.8rem', fontSize: '0.78rem' }}
              onClick={() => document.getElementById(t.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              {t.label}
            </button>
          ))}
        </nav>
      )}
      {/* ── Hero: continue your walk ────────────────────────────────────── */}
      <section className="bubble-card" style={{ ...SEC, background: 'linear-gradient(135deg, var(--surface), transparent)' }}>
        {lastStop ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={SUB}>Where you left off · {relDays(lastStop.at)}</div>
              <button
                type="button"
                className="unstyled"
                style={{ color: 'var(--text)', fontSize: '1.15rem', fontWeight: 700, textAlign: 'left', marginTop: '0.25rem' }}
                onClick={() => onOpenVerse(lastStop.verse.id)}
              >
                {lastStop.verse.bookName} {lastStop.verse.chapter}:{lastStop.verse.verse}
              </button>
              <p style={{ margin: '0.35rem 0 0', fontSize: '0.88rem', opacity: 0.8, fontStyle: 'italic' }}>
                “{lastStop.verse.text.length > 140 ? `${lastStop.verse.text.slice(0, 140)}…` : lastStop.verse.text}”
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', alignItems: 'stretch' }}>
              <button type="button" className="primary" onClick={walkMine}>
                Walk my journey
              </button>
              <small style={{ opacity: 0.7, textAlign: 'center' }}>
                {stats.stops} {stats.stops === 1 ? 'stop' : 'stops'} · {stats.books} {stats.books === 1 ? 'book' : 'books'}
              </small>
            </div>
          </div>
        ) : (
          <div>
            <h3 style={H3}>Your journey starts here</h3>
            <p style={{ opacity: 0.8, fontSize: '0.9rem', margin: '0.5rem 0 0' }}>
              Save a verse in the Reader — a bookmark, highlight, note, or memory — and it becomes
              the first star on your trail.
            </p>
          </div>
        )}
        {lastStop && narration && (
          <p style={{ margin: '0.75rem 0 0', fontSize: '0.85rem', opacity: 0.75, fontStyle: 'italic', borderTop: '1px solid var(--surface)', paddingTop: '0.6rem' }}>
            {narration}
          </p>
        )}
      </section>

      {/* ── Stats strip ─────────────────────────────────────────────────── */}
      {stops.length > 0 && (
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
          <div className="bubble-card" style={{ ...SEC, display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <CoverageRing touched={stats.books} />
            <div>
              <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>Books walked</div>
              <small style={{ opacity: 0.7 }}>of the 66-book canon</small>
            </div>
          </div>
          <div className="bubble-card" style={SEC}>
            <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{stats.streak}</div>
            <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>day streak</div>
            <small style={{ opacity: 0.7 }}>days with a mark</small>
          </div>
          <div className="bubble-card" style={SEC}>
            <ActivityBars counts={stats.weekly} />
          </div>
          <div className="bubble-card" style={SEC}>
            <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{stats.memories}</div>
            <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>memories kept</div>
            <small style={{ opacity: 0.7 }}>
              {stats.first && stats.last ? `${new Date(stats.first).toLocaleDateString()} → ${new Date(stats.last).toLocaleDateString()}` : ''}
            </small>
          </div>
        </section>
      )}

      {/* ── Trail constellation ─────────────────────────────────────────── */}
      {stops.length > 0 && (
        <section id="journey-trail" className="bubble-card" style={SEC}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <div>
              <h3 style={H3}>Your trail</h3>
              <small style={{ opacity: 0.7 }}>Every star is a stop — click one to open it in the Reader.</small>
            </div>
            <button type="button" className="secondary" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }} onClick={() => setReplayKey((k) => k + 1)}>
              Replay
            </button>
          </div>
          <TrailConstellation key={replayKey} stops={stops} onOpenVerse={onOpenVerse} animate={replayKey > 0} />
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
            {Object.entries(KIND_COLORS).map(([k, c]) => (
              <span key={k} style={{ fontSize: '0.7rem', opacity: 0.75, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: c, display: 'inline-block' }} />
                {KIND_LABELS[k] ?? k}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* ── Canon atlas + activity heatmap ──────────────────────────────── */}
      {stops.length > 0 && (
        <div style={GRID2}>
          <section id="journey-canon" className="bubble-card" style={SEC}>
            <h3 style={H3}>The canon</h3>
            <small style={{ opacity: 0.7 }}>
              {stats.books} of 66 books walked{deepestBook ? ` — deepest in ${stops.find((s) => s.verse.book === deepestBook[0])?.verse.bookName ?? deepestBook[0]} (${deepestBook[1]} ${deepestBook[1] === 1 ? 'stop' : 'stops'})` : ''}. Click a lit book to revisit it.
            </small>
            <CanonAtlas stops={stops} onOpenVerse={onOpenVerse} />
          </section>
          <section className="bubble-card" style={SEC}>
            <h3 style={H3}>Faithfulness</h3>
            <small style={{ opacity: 0.7 }}>Your last six months of marks, day by day.</small>
            <CalendarHeatmap stops={stops} />
          </section>
        </div>
      )}

      {/* ── Geography + mood weather ────────────────────────────────────── */}
      {(hasGeo || hasMood) && (
        <section id="journey-world" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.75rem' }}>
          {hasGeo && (
            <div className="bubble-card" style={SEC}>
              <h3 style={H3}>Across the map</h3>
              <small style={{ opacity: 0.7 }}>Where your stops happened</small>
              <div style={{ marginTop: '0.5rem' }}>
                <GeoTrail stops={stops} onOpenPlace={(id, name) => onOpenPlaceOnMap(id, name)} />
              </div>
            </div>
          )}
          {hasMood && (
            <div className="bubble-card" style={SEC}>
              <h3 style={H3}>Mood weather</h3>
              <small style={{ opacity: 0.7 }}>How the journey has felt, in order</small>
              <MoodRibbon stops={stops} />
            </div>
          )}
        </section>
      )}

      {/* ── Rhythm + marks by kind + distance ────────────────────────────── */}
      {stops.length > 0 && (
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
          <div className="bubble-card" style={SEC}>
            <h3 style={H3}>Rhythm</h3>
            <small style={{ opacity: 0.7 }}>Days of the week</small>
            <BarChart counts={dow} labels={['S', 'M', 'T', 'W', 'T', 'F', 'S']} />
            <small style={{ opacity: 0.7 }}>Hours of the day</small>
            <BarChart
              counts={[
                hod.slice(0, 6).reduce((a, b) => a + b, 0),
                hod.slice(6, 12).reduce((a, b) => a + b, 0),
                hod.slice(12, 18).reduce((a, b) => a + b, 0),
                hod.slice(18, 24).reduce((a, b) => a + b, 0),
              ]}
              labels={['Night', 'Morning', 'Afternoon', 'Evening']}
              color={KIND_COLORS.note}
            />
          </div>
          <div className="bubble-card" style={SEC}>
            <h3 style={H3}>Marks by kind</h3>
            <div style={{ marginTop: '0.5rem' }}>
              <KindDonut counts={kinds} />
            </div>
          </div>
          {distanceKm > 0 && (
            <div className="bubble-card" style={SEC}>
              <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{distanceKm.toLocaleString()} km</div>
              <div style={{ fontSize: '0.8rem', fontWeight: 600 }}>walked through scripture</div>
              <small style={{ opacity: 0.7 }}>real distance between your stops' places</small>
            </div>
          )}
        </section>
      )}

      {/* ── Milestones / On this day / Themes / Next step ────────────────── */}
      {(stops.length > 0 || onThisDay.length > 0 || topTags.length > 0) && (
        <div style={GRID2}>
          {stops.length > 0 && (
            <section className="bubble-card" style={SEC}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <h3 style={H3}>Milestones</h3>
                <small style={{ opacity: 0.7 }}>{earnedCount} of {milestones.length}</small>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.5rem' }}>
                {milestones.map((m) => (
                  <span
                    key={m.id}
                    title={m.earned ? `${m.label} — earned` : `${m.label} — ${m.detail}`}
                    style={{
                      fontSize: '0.78rem',
                      padding: '0.35rem 0.7rem',
                      borderRadius: '0.6rem',
                      background: m.earned ? 'var(--accent)' : 'var(--surface)',
                      color: m.earned ? 'var(--bg)' : 'var(--text)',
                      opacity: m.earned ? 1 : 0.5,
                    }}
                  >
                    {m.label}
                  </span>
                ))}
              </div>
            </section>
          )}
          {onThisDay.length > 0 && (
            <section className="bubble-card" style={SEC}>
              <h3 style={H3}>On this day</h3>
              <div className="bubble-list" style={{ marginTop: '0.5rem' }}>
                {onThisDay.map((item, i) => (
                  <button
                    key={`${item.verseId}-${i}`}
                    type="button"
                    className="bubble-list-item"
                    style={{ textAlign: 'left' }}
                    onClick={() => onOpenVerse(item.verseId)}
                  >
                    <span>{refOf(item.verseId)}</span>
                    <small>
                      {KIND_LABELS[item.kind] ?? item.kind} · {item.yearsAgo} {item.yearsAgo === 1 ? 'year' : 'years'} ago today
                    </small>
                  </button>
                ))}
              </div>
            </section>
          )}
          {nextStop && (
            <section className="bubble-card" style={{ ...SEC, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <div style={SUB}>Next step</div>
                <span style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                  {nextStop.bookName} {nextStop.chapter}:{nextStop.verse}
                </span>
                <small style={{ display: 'block', opacity: 0.7 }}>continues right where {lastStop?.verse.bookName} left off</small>
              </div>
              <button type="button" className="primary" onClick={() => onOpenVerse(nextStop.id)}>
                Read it now
              </button>
            </section>
          )}
          {topTags.length > 0 && (
            <section className="bubble-card" style={SEC}>
              <h3 style={H3}>Themes</h3>
              <small style={{ opacity: 0.7 }}>Tags from your memories, sized by how often they come up</small>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.6rem', alignItems: 'baseline' }}>
                {topTags.map(({ tag, count }) => {
                  const max = topTags[0].count
                  return (
                    <span
                      key={tag}
                      style={{
                        fontSize: `${0.75 + (count / max) * 0.65}rem`,
                        color: 'var(--accent)',
                        opacity: 0.55 + 0.45 * (count / max),
                      }}
                    >
                      {tag}
                    </span>
                  )
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ── Timeline + friends ──────────────────────────────────────────── */}
      <div style={GRID2}>
      {timeline.length > 0 && (
        <section id="journey-timeline" className="bubble-card" style={{ ...SEC, maxHeight: 520, overflowY: 'auto' }}>
          <h3 style={H3}>Timeline</h3>
          {timeline.map(([key, group]) => (
            <div key={key} style={{ marginTop: '1rem' }}>
              <div style={SUB}>{monthLabel(key)}</div>
              {group.map((stop) => {
                const places = getPlacesForVerse(stop.verse, 1)
                return (
                  <div
                    key={`${stop.verse.id}-${stop.at}`}
                    className="bubble-list-item"
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginTop: '0.4rem', cursor: 'default' }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <button
                        type="button"
                        className="unstyled"
                        style={{ color: 'var(--text)', fontSize: '0.9rem', textAlign: 'left' }}
                        title="Open in the Reader"
                        onClick={() => onOpenVerse(stop.verse.id)}
                      >
                        {stop.verse.bookName} {stop.verse.chapter}:{stop.verse.verse}
                      </button>
                      <small style={{ display: 'block', opacity: 0.7 }}>
                        {new Date(stop.at).toLocaleDateString()}
                        {stop.mood ? ` · ${stop.mood}` : ''}
                      </small>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
                      {sortedKinds(stop.kinds).map((k) => (
                        <span
                          key={k}
                          style={{ fontSize: '0.7rem', padding: '0.1rem 0.4rem', borderRadius: '0.5rem', background: 'var(--surface)', color: 'var(--accent)' }}
                        >
                          {KIND_LABELS[k] ?? k}
                        </span>
                      ))}
                      {places[0] && (
                        <button
                          type="button"
                          className="secondary"
                          style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem' }}
                          title={`See ${places[0].name} on the map`}
                          onClick={() => onOpenPlaceOnMap(places[0].id, places[0].name)}
                        >
                          Map
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ))}
        </section>
      )}

      {/* ── Friends' journeys ────────────────────────────────────────────── */}
      <section id="journey-community" className="bubble-card" style={SEC}>
        <h3 style={H3}>Friends' journeys</h3>
        {friendJourneys.length === 0 ? (
          <p style={{ opacity: 0.8, fontSize: '0.9rem' }}>
            {friends.length === 0
              ? 'No friends yet — add friends from the Wayfinder dock to see their trails here.'
              : 'No shared stops from friends yet — memories shared at "Friends" or "Public" level appear here.'}
          </p>
        ) : (
          <div className="bubble-list" style={{ marginTop: '0.5rem' }}>
            {friendJourneys.map((j) => (
              <button
                key={j.ownerUserId}
                type="button"
                className="bubble-list-item"
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', textAlign: 'left' }}
                onClick={() =>
                  onPlayJourney({ id: `friend-${j.ownerUserId}`, name: `${j.name}'s journey`, verseIds: j.verseIds })
                }
              >
                <div style={{ minWidth: 0 }}>
                  <span style={{ fontSize: '0.9rem' }}>{j.name}</span>
                  <small style={{ display: 'block', opacity: 0.7 }}>
                    {j.count} shared {j.count === 1 ? 'stop' : 'stops'} — walk their trail
                  </small>
                </div>
                <JourneySparkline verseIds={j.verseIds} />
              </button>
            ))}
          </div>
        )}
      </section>
      </div>

      {/* ── Biblical journeys + captured moments ─────────────────────────── */}
      <div style={GRID2}>
      <section className="bubble-card" style={{ ...SEC, maxHeight: 560, overflowY: 'auto' }}>
        <h3 style={H3}>Biblical journeys</h3>

        {characters.length > 0 && (
          <>
            <div style={{ ...SUB, marginTop: '0.75rem' }}>People — follow their path</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.4rem' }}>
              {characters.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="secondary"
                  style={{ padding: '0.35rem 0.7rem', fontSize: '0.85rem' }}
                  title={`${c.summary}`}
                  onClick={() => onOpenCharacter(c.id)}
                >
                  {c.name}
                  <small style={{ opacity: 0.7 }}> · {c.era}</small>
                </button>
              ))}
            </div>
          </>
        )}

        <div style={{ ...SUB, marginTop: '0.75rem' }}>Story arcs — threads across the canon</div>
        <div className="bubble-list" style={{ marginTop: '0.4rem' }}>
          {guided.arcs.map((j) => (
            <button
              key={j.id}
              type="button"
              className="bubble-list-item"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', textAlign: 'left' }}
              onClick={() => onPlayJourney({ id: j.id, name: j.name, verseIds: j.stops.map((s) => s.verseId) })}
            >
              <div style={{ minWidth: 0 }}>
                <span>{j.name}</span>
                <small style={{ display: 'block', opacity: 0.7 }}>{j.stops.length} stops · {bookCount(j.stops.map((s) => s.verseId))} books — {j.description}</small>
              </div>
              <JourneySparkline verseIds={j.stops.map((s) => s.verseId)} />
            </button>
          ))}
        </div>
        <div style={{ ...SUB, marginTop: '0.75rem' }}>Book tours — inside one book</div>
        <div className="bubble-list" style={{ marginTop: '0.4rem' }}>
          {guided.tours.map((j) => (
            <button
              key={j.id}
              type="button"
              className="bubble-list-item"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', textAlign: 'left' }}
              onClick={() => onPlayJourney({ id: j.id, name: j.name, verseIds: j.stops.map((s) => s.verseId) })}
            >
              <div style={{ minWidth: 0 }}>
                <span>{j.name}</span>
                <small style={{ display: 'block', opacity: 0.7 }}>{j.stops.length} stops — {j.description}</small>
              </div>
              <JourneySparkline verseIds={j.stops.map((s) => s.verseId)} />
            </button>
          ))}
        </div>

        {savedJourneys.length > 0 && (
          <>
            <div style={{ ...SUB, marginTop: '0.75rem' }}>My saved paths</div>
            <div className="bubble-list" style={{ marginTop: '0.4rem' }}>
              {savedJourneys.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="bubble-list-item"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', textAlign: 'left' }}
                  onClick={() => onPlayJourney({ id: `path-${p.id}`, name: p.name, verseIds: p.verseIds })}
                >
                  <div style={{ minWidth: 0 }}>
                    <span>{p.name}</span>
                    <small style={{ display: 'block', opacity: 0.7 }}>{p.verseIds.length} stops — your path</small>
                  </div>
                  <JourneySparkline verseIds={p.verseIds} />
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {/* ── Photo gallery ────────────────────────────────────────────────── */}
      {photoMemories.length > 0 && (
        <section id="journey-moments" className="bubble-card" style={SEC}>
          <h3 style={H3}>Captured moments</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '0.5rem', marginTop: '0.5rem' }}>
            {photoMemories.map((m) => (
              <button
                key={m.id}
                type="button"
                className="unstyled"
                style={{ position: 'relative', padding: 0, borderRadius: '0.5rem', overflow: 'hidden', aspectRatio: '1', cursor: 'pointer' }}
                title={refOf(m.verseId)}
                onClick={() => onOpenVerse(m.verseId)}
              >
                <img
                  src={m.photoThumbUrl ?? m.photoUrl}
                  alt={m.body ?? ''}
                  loading="lazy"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
                <span
                  style={{
                    position: 'absolute', left: 0, right: 0, bottom: 0, padding: '0.2rem 0.4rem',
                    fontSize: '0.65rem', color: '#fff', textAlign: 'left',
                    background: 'linear-gradient(transparent, rgba(0,0,0,0.65))',
                  }}
                >
                  {refOf(m.verseId)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      </div>

      {/* ── Memories ─────────────────────────────────────────────────────── */}
      <section className="bubble-card" style={SEC}>
        <h3 style={H3}>Memories</h3>
        {memoriesByNewest.length === 0 ? (
          <p style={{ opacity: 0.8, fontSize: '0.9rem' }}>
            No memories yet — create one from a verse in the Wayfinder (My Journey → Add memory).
          </p>
        ) : (
          <div className="bubble-list" style={{ marginTop: '0.5rem', maxHeight: 420, overflowY: 'auto' }}>
            {memoriesByNewest.map((m) => (
              <div key={m.id} className="bubble-list-item" style={{ display: 'flex', gap: '0.6rem', cursor: 'default' }}>
                {m.photoThumbUrl && (
                  <img
                    src={m.photoThumbUrl}
                    alt=""
                    loading="lazy"
                    style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: '0.5rem', flexShrink: 0 }}
                  />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <button
                    type="button"
                    className="unstyled"
                    style={{ color: 'var(--text)', fontSize: '0.9rem', textAlign: 'left' }}
                    title="Open in the Reader"
                    onClick={() => onOpenVerse(m.verseId)}
                  >
                    {refOf(m.verseId)}
                  </button>
                  <small style={{ display: 'block', opacity: 0.7 }}>
                    {new Date(m.createdAt).toLocaleDateString()} · {KIND_LABELS[m.type] ?? m.type} · {SHARE_LEVEL_LABELS[m.shareLevel ?? 'private']}
                    {m.mood ? ` · ${m.mood}` : ''}
                  </small>
                  {m.body && <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', opacity: 0.9 }}>{m.body}</p>}
                  {(m.tags ?? []).length > 0 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: '0.25rem' }}>
                      {(m.tags ?? []).map((tag) => (
                        <span key={tag} style={{ fontSize: '0.75rem', padding: '0.1rem 0.35rem', borderRadius: '0.5rem', background: 'var(--surface)', color: 'var(--accent)' }}>{tag}</span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="secondary"
                  style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem', alignSelf: 'flex-start', flexShrink: 0 }}
                  onClick={() => onDeleteMemory(m.id)}
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
