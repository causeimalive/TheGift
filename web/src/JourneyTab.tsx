import { useMemo } from 'react'
import { findVerse } from './bible'
import { getAllCharacters } from './characters'
import { GUIDED_JOURNEYS } from './guidedJourneys'
import { computeJourneyStops, type JourneyStop } from './journeyStops'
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
    }
  }, [stops, memories])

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

  return (
    <div
      className="journey-hub"
      style={{ display: 'flex', flexDirection: 'column', gap: '1rem', padding: '1rem', maxWidth: 860, margin: '0 auto', width: '100%', overflowY: 'auto' }}
    >
      {/* ── Your journey ─────────────────────────────────────────────── */}
      <section className="bubble-card" style={{ padding: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '0.5rem' }}>
          <h3 style={{ margin: 0 }}>Your journey</h3>
          <small style={{ opacity: 0.7 }}>
            {stats.stops} {stats.stops === 1 ? 'stop' : 'stops'} · {stats.books} {stats.books === 1 ? 'book' : 'books'} · {stats.memories} {stats.memories === 1 ? 'memory' : 'memories'}
            {stats.first && stats.last
              ? ` · ${new Date(stats.first).toLocaleDateString()} → ${new Date(stats.last).toLocaleDateString()}`
              : ''}
          </small>
        </div>
        {stops.length === 0 ? (
          <p style={{ opacity: 0.8, fontSize: '0.9rem' }}>
            Your journey starts with your first mark — save a verse in the Reader and it becomes a
            stop on your trail.
          </p>
        ) : (
          <button
            type="button"
            className="primary"
            style={{ marginTop: '0.75rem' }}
            onClick={() =>
              onPlayJourney({
                id: 'my-journey',
                name: 'My Journey',
                verseIds: stops.map((s) => s.verse.id),
              })
            }
          >
            Walk my journey in the Wayfinder
          </button>
        )}

        {timeline.map(([key, group]) => (
          <div key={key} style={{ marginTop: '1rem' }}>
            <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6 }}>
              {monthLabel(key)}
            </div>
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

      {/* ── Friends' journeys ────────────────────────────────────────── */}
      <section className="bubble-card" style={{ padding: '1rem' }}>
        <h3 style={{ margin: 0 }}>Friends' journeys</h3>
        {friendJourneys.length === 0 ? (
          <p style={{ opacity: 0.8, fontSize: '0.9rem' }}>
            {friends.length === 0
              ? 'No friends yet — add friends from the Wayfinder dock to see their trails here.'
              : 'No shared stops from friends yet — memories shared at "Friends" or "Public" level appear here.'}
          </p>
        ) : (
          <div className="bubble-list" style={{ marginTop: '0.5rem' }}>
            {friendJourneys.map((j) => (
              <div key={j.ownerUserId} className="bubble-list-item" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'default' }}>
                <div>
                  <span style={{ fontSize: '0.9rem' }}>{j.name}</span>
                  <small style={{ display: 'block', opacity: 0.7 }}>{j.count} shared {j.count === 1 ? 'stop' : 'stops'}</small>
                </div>
                <button
                  type="button"
                  className="secondary"
                  style={{ padding: '0.3rem 0.7rem', fontSize: '0.8rem' }}
                  onClick={() =>
                    onPlayJourney({ id: `friend-${j.ownerUserId}`, name: `${j.name}'s journey`, verseIds: j.verseIds })
                  }
                >
                  Walk their trail
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ── Biblical journeys ────────────────────────────────────────── */}
      <section className="bubble-card" style={{ padding: '1rem' }}>
        <h3 style={{ margin: 0 }}>Biblical journeys</h3>

        {characters.length > 0 && (
          <>
            <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6, marginTop: '0.75rem' }}>
              People — follow their path
            </div>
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

        <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6, marginTop: '0.75rem' }}>
          Story arcs — threads across the canon
        </div>
        <div className="bubble-list" style={{ marginTop: '0.4rem' }}>
          {guided.arcs.map((j) => (
            <button
              key={j.id}
              type="button"
              className="bubble-list-item"
              style={{ textAlign: 'left' }}
              onClick={() => onPlayJourney({ id: j.id, name: j.name, verseIds: j.stops.map((s) => s.verseId) })}
            >
              <span>{j.name}</span>
              <small>{j.stops.length} stops · {bookCount(j.stops.map((s) => s.verseId))} books — {j.description}</small>
            </button>
          ))}
        </div>
        <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6, marginTop: '0.75rem' }}>
          Book tours — inside one book
        </div>
        <div className="bubble-list" style={{ marginTop: '0.4rem' }}>
          {guided.tours.map((j) => (
            <button
              key={j.id}
              type="button"
              className="bubble-list-item"
              style={{ textAlign: 'left' }}
              onClick={() => onPlayJourney({ id: j.id, name: j.name, verseIds: j.stops.map((s) => s.verseId) })}
            >
              <span>{j.name}</span>
              <small>{j.stops.length} stops — {j.description}</small>
            </button>
          ))}
        </div>

        {savedJourneys.length > 0 && (
          <>
            <div style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.6, marginTop: '0.75rem' }}>
              My saved paths
            </div>
            <div className="bubble-list" style={{ marginTop: '0.4rem' }}>
              {savedJourneys.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="bubble-list-item"
                  style={{ textAlign: 'left' }}
                  onClick={() => onPlayJourney({ id: `path-${p.id}`, name: p.name, verseIds: p.verseIds })}
                >
                  <span>{p.name}</span>
                  <small>{p.verseIds.length} stops — your path</small>
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {/* ── Memories ─────────────────────────────────────────────────── */}
      <section className="bubble-card" style={{ padding: '1rem' }}>
        <h3 style={{ margin: 0 }}>Memories</h3>
        {memoriesByNewest.length === 0 ? (
          <p style={{ opacity: 0.8, fontSize: '0.9rem' }}>
            No memories yet — create one from a verse in the Wayfinder (My Journey → Add memory).
          </p>
        ) : (
          <div className="bubble-list" style={{ marginTop: '0.5rem' }}>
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
