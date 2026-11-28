import { useMemo } from 'react'
import { findVerse } from './bible'
import { CANONICAL_BOOK_ORDER, canonicalBookIndex, hashString } from './graphFactories'
import { getPlacesForVerse } from './places'
import type { JourneyStop } from './journeyStops'

// Pure-SVG visuals for the Journey hub — no canvas, no deps. Everything takes
// computed stops/ids and renders against the app's CSS variables so it follows
// the active theme.

export const KIND_COLORS: Record<string, string> = {
  mark: '#7cc4ff',
  highlight: '#ffd166',
  note: '#c3a6ff',
  prayer: '#ff9fb2',
  photo: '#7ce3c3',
  bookmark: '#ffb380',
}

const KIND_PRIORITY = ['note', 'prayer', 'photo', 'highlight', 'mark', 'bookmark']

function dominantKind(kinds: Set<string>): string {
  for (const k of KIND_PRIORITY) if (kinds.has(k)) return k
  return 'mark'
}

export const kindColor = (kinds: Set<string>) => KIND_COLORS[dominantKind(kinds)] ?? 'var(--accent)'
export const moodColor = (mood: string) => `hsl(${hashString(mood.toLowerCase()) % 360}, 65%, 62%)`

// Smooth path through points via quadratic midpoint joins.
function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return ''
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`
  let d = `M ${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length; i++) {
    const midX = (pts[i - 1].x + pts[i].x) / 2
    const midY = (pts[i - 1].y + pts[i].y) / 2
    d += ` Q ${pts[i - 1].x} ${pts[i - 1].y} ${midX} ${midY}`
  }
  d += ` L ${pts[pts.length - 1].x} ${pts[pts.length - 1].y}`
  return d
}

// ── Trail constellation ────────────────────────────────────────────────────
// The whole journey as one winding constellation — stops in order, one star
// per verse colored by mark kind. Horizontally scrollable once it outgrows
// the card.

export function TrailConstellation({
  stops,
  onOpenVerse,
  animate = false,
}: {
  stops: JourneyStop[]
  onOpenVerse: (verseId: string) => void
  animate?: boolean
}) {
  const W = Math.max(560, stops.length * 52)
  const H = 170
  const pts = useMemo(
    () =>
      stops.map((s, i) => ({
        stop: s,
        x: 30 + i * 50 + (hashString(s.verse.id) % 14) - 7,
        y: H / 2 + Math.sin(i * 0.85) * 34 + ((hashString(s.verse.id) >> 4) % 16) - 8,
      })),
    [stops, H],
  )
  return (
    <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
      {animate && (
        <style>{`@keyframes journeyPop { from { opacity: 0; transform: scale(0.3); } to { opacity: 1; transform: scale(1); } }`}</style>
      )}
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Your journey trail">
        <path d={smoothPath(pts)} fill="none" stroke="var(--accent)" strokeWidth="1.5" opacity="0.35" />
        {pts.map(({ stop, x, y }, i) => (
          <g
            key={`${stop.verse.id}-${i}`}
            style={animate ? { opacity: 0, animation: `journeyPop 0.4s ${i * 0.06}s forwards`, transformOrigin: `${x}px ${y}px` } : undefined}
          >
            {(i === 0 || i === pts.length - 1) && (
              <circle cx={x} cy={y} r={11} fill="none" stroke="var(--accent)" strokeWidth="1" opacity="0.5" />
            )}
            <circle
              cx={x}
              cy={y}
              r={stop.kinds.size > 1 ? 6.5 : 5}
              fill={kindColor(stop.kinds)}
              stroke="var(--bg)"
              strokeWidth="1.5"
              style={{ cursor: 'pointer' }}
              onClick={() => onOpenVerse(stop.verse.id)}
            >
              <title>
                {`${stop.verse.bookName} ${stop.verse.chapter}:${stop.verse.verse} — ${new Date(stop.at).toLocaleDateString()}`}
              </title>
            </circle>
          </g>
        ))}
      </svg>
    </div>
  )
}

// ── Coverage ring ──────────────────────────────────────────────────────────

export function CoverageRing({ touched, total = 66 }: { touched: number; total?: number }) {
  const R = 30
  const C = 2 * Math.PI * R
  const frac = Math.min(touched / total, 1)
  return (
    <svg width="72" height="72" viewBox="0 0 72 72" role="img" aria-label={`${touched} of ${total} books touched`}>
      <circle cx="36" cy="36" r={R} fill="none" stroke="var(--surface)" strokeWidth="8" />
      <circle
        cx="36"
        cy="36"
        r={R}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="8"
        strokeDasharray={`${frac * C} ${C}`}
        strokeLinecap="round"
        transform="rotate(-90 36 36)"
      />
      <text x="36" y="33" textAnchor="middle" fill="var(--text)" fontSize="15" fontWeight="700">
        {touched}
      </text>
      <text x="36" y="47" textAnchor="middle" fill="var(--text)" fontSize="9" opacity="0.7">
        of {total}
      </text>
    </svg>
  )
}

// ── Weekly activity bars ───────────────────────────────────────────────────

export function ActivityBars({ counts }: { counts: number[] }) {
  const W = 150
  const H = 56
  const max = Math.max(...counts, 1)
  const bw = W / counts.length
  return (
    <svg width={W} height={H + 12} viewBox={`0 0 ${W} ${H + 12}`} role="img" aria-label="Stops per week">
      {counts.map((c, i) => {
        const h = Math.max((c / max) * (H - 4), c > 0 ? 4 : 0)
        return (
          <rect
            key={i}
            x={i * bw + 2}
            y={H - h}
            width={bw - 4}
            height={h}
            rx="2"
            fill={i === counts.length - 1 ? 'var(--accent)' : KIND_COLORS.mark}
            opacity={i === counts.length - 1 ? 1 : 0.55}
          />
        )
      })}
      <text x={W / 2} y={H + 10} textAnchor="middle" fill="var(--text)" fontSize="8" opacity="0.6">
        last {counts.length} weeks
      </text>
    </svg>
  )
}

// ── Mood weather ribbon ────────────────────────────────────────────────────

export function MoodRibbon({ stops }: { stops: JourneyStop[] }) {
  const mooded = useMemo(() => stops.filter((s) => s.mood), [stops])
  if (mooded.length === 0) return null
  const W = 560
  const H = 46
  return (
    <div style={{ overflowX: 'auto' }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Mood over your journey">
        {mooded.map((s, i) => {
          const x = 20 + (i / Math.max(mooded.length - 1, 1)) * (W - 40)
          return (
            <g key={`${s.verse.id}-${i}`}>
              <circle cx={x} cy={H / 2} r={7} fill={moodColor(s.mood!)} opacity="0.9">
                <title>{`${s.mood} — ${s.verse.bookName} ${s.verse.chapter}:${s.verse.verse} · ${new Date(s.at).toLocaleDateString()}`}</title>
              </circle>
              <text x={x} y={H / 2 + 3} textAnchor="middle" fontSize="7" fill="var(--bg)" fontWeight="700">
                {s.mood!.slice(0, 1).toUpperCase()}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// ── Geography trail ────────────────────────────────────────────────────────
// Stops that sit near a biblical place, projected onto a simple graticule of
// the ancient world — the walk across the map in share order.

const GEO = { lngMin: 24, lngMax: 60, latMin: 10, latMax: 46 }

export function GeoTrail({ stops, onOpenPlace }: { stops: JourneyStop[]; onOpenPlace: (id: string, name: string) => void }) {
  const points = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; x: number; y: number; at: number; count: number }>()
    const path: { x: number; y: number }[] = []
    for (const s of stops) {
      const p = getPlacesForVerse(s.verse, 1)[0]
      if (!p) continue
      const x = ((p.lng - GEO.lngMin) / (GEO.lngMax - GEO.lngMin)) * 300 + 10
      const y = ((GEO.latMax - p.lat) / (GEO.latMax - GEO.latMin)) * 160 + 10
      path.push({ x, y })
      const e = seen.get(p.id)
      if (e) e.count++
      else seen.set(p.id, { id: p.id, name: p.name, x, y, at: s.at, count: 1 })
    }
    const named = [...seen.values()].sort((a, b) => b.count - a.count).slice(0, 4)
    return { dots: [...seen.values()], path, named }
  }, [stops])

  if (points.dots.length === 0) return null
  return (
    <svg width="100%" viewBox="0 0 320 180" role="img" aria-label="Your stops across the biblical world" style={{ maxWidth: 560, display: 'block' }}>
      {[0.25, 0.5, 0.75].map((f) => (
        <g key={f} stroke="var(--text)" opacity="0.08">
          <line x1={10 + 300 * f} y1="10" x2={10 + 300 * f} y2="170" />
          <line x1="10" y1={10 + 160 * f} x2="310" y2={10 + 160 * f} />
        </g>
      ))}
      <path d={smoothPath(points.path)} fill="none" stroke="var(--accent)" strokeWidth="1" opacity="0.4" />
      {points.dots.map((d) => (
        <circle key={d.id} cx={d.x} cy={d.y} r={Math.min(3 + d.count, 8)} fill={KIND_COLORS.photo} opacity="0.75" style={{ cursor: 'pointer' }} onClick={() => onOpenPlace(d.id, d.name)}>
          <title>{`${d.name} — ${d.count} ${d.count === 1 ? 'stop' : 'stops'}`}</title>
        </circle>
      ))}
      {points.named.map((d) => (
        <text key={d.id} x={d.x + 7} y={d.y - 5} fontSize="8" fill="var(--text)" opacity="0.75" style={{ cursor: 'pointer' }} onClick={() => onOpenPlace(d.id, d.name)}>
          {d.name}
        </text>
      ))}
    </svg>
  )
}

// ── Journey sparkline ──────────────────────────────────────────────────────
// Mini path preview for journey cards: verse ids mapped to canonical position
// so a trail through Genesis→Revelation reads as an arc, a single-book tour
// reads as a tight cluster.

export function JourneySparkline({ verseIds }: { verseIds: string[] }) {
  const pts = useMemo(
    () =>
      verseIds
        .map((id) => findVerse(id))
        .filter((v): v is NonNullable<typeof v> => Boolean(v))
        .map((v, i) => ({
          x: 8 + (i / Math.max(verseIds.length - 1, 1)) * 104,
          y: 20 - (canonicalBookIndex(v.book) / 66) * 14,
        })),
    [verseIds],
  )
  return (
    <svg width="120" height="26" viewBox="0 0 120 26" aria-hidden="true">
      <path d={smoothPath(pts)} fill="none" stroke="var(--accent)" strokeWidth="1.5" opacity="0.8" />
      {pts.length > 0 && <circle cx={pts[pts.length - 1].x} cy={pts[pts.length - 1].y} r="2.5" fill="var(--accent)" />}
    </svg>
  )
}

// ── Calendar heatmap ───────────────────────────────────────────────────────
// GitHub-style: the last ~26 weeks as columns, days as rows, intensity by
// stops that day.

export function CalendarHeatmap({ stops }: { stops: JourneyStop[] }) {
  const weeks = 26
  const cell = 11
  const gap = 2
  const { counts, origin } = useMemo(() => {
    const counts = new Map<number, number>()
    for (const s of stops) {
      const d = new Date(s.at)
      d.setHours(0, 0, 0, 0)
      counts.set(d.getTime(), (counts.get(d.getTime()) ?? 0) + 1)
    }
    // Monday-start grid ending this week.
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const thisWeekStart = today.getTime() - ((today.getDay() + 6) % 7) * 86400000
    return { counts, origin: thisWeekStart - (weeks - 1) * 7 * 86400000 }
  }, [stops])
  const max = Math.max(...counts.values(), 1)
  const cells: { x: number; y: number; c: number; label: string }[] = []
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 7; d++) {
      const t = origin + (w * 7 + d) * 86400000
      if (t > Date.now()) continue
      const c = counts.get(t) ?? 0
      cells.push({ x: w * (cell + gap), y: d * (cell + gap), c, label: new Date(t).toLocaleDateString() })
    }
  }
  const W = weeks * (cell + gap)
  const H = 7 * (cell + gap)
  return (
    <div style={{ overflowX: 'auto', marginTop: '0.5rem' }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Journey activity heatmap">
        {cells.map((c, i) => (
          <rect
            key={i}
            x={c.x}
            y={c.y}
            width={cell}
            height={cell}
            rx={2}
            fill={c.c === 0 ? 'var(--surface)' : 'var(--accent)'}
            opacity={c.c === 0 ? 0.6 : 0.35 + 0.65 * (c.c / max)}
          >
            <title>{`${c.label} — ${c.c} ${c.c === 1 ? 'stop' : 'stops'}`}</title>
          </rect>
        ))}
      </svg>
    </div>
  )
}

// ── Canon atlas ────────────────────────────────────────────────────────────
// All 66 books as a grid — tiles light up by how many stops you've made
// there. Click a lit book to open its first stop.

export function CanonAtlas({ stops, onOpenVerse }: { stops: JourneyStop[]; onOpenVerse: (verseId: string) => void }) {
  const { counts, firstStop, nameOf } = useMemo(() => {
    const counts = new Map<string, number>()
    const firstStop = new Map<string, string>()
    const nameOf = new Map<string, string>()
    for (const s of stops) {
      counts.set(s.verse.book, (counts.get(s.verse.book) ?? 0) + 1)
      if (!firstStop.has(s.verse.book)) firstStop.set(s.verse.book, s.verse.id)
      nameOf.set(s.verse.book, s.verse.bookName)
    }
    return { counts, firstStop, nameOf }
  }, [stops])
  const max = Math.max(...counts.values(), 1)
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(44px, 1fr))', gap: '3px', marginTop: '0.5rem' }}>
      {CANONICAL_BOOK_ORDER.map((book) => {
        const c = counts.get(book) ?? 0
        const first = firstStop.get(book)
        return (
          <button
            key={book}
            type="button"
            className="unstyled"
            disabled={!first}
            title={c > 0 ? `${nameOf.get(book) ?? book} — ${c} ${c === 1 ? 'stop' : 'stops'}` : `${book} — not yet walked`}
            style={{
              padding: '0.3rem 0.1rem',
              fontSize: '0.58rem',
              borderRadius: '0.3rem',
              textAlign: 'center',
              background: c > 0 ? 'var(--accent)' : 'var(--surface)',
              color: c > 0 ? 'var(--bg)' : 'var(--text)',
              opacity: c > 0 ? 0.45 + 0.55 * (c / max) : 0.45,
              cursor: first ? 'pointer' : 'default',
            }}
            onClick={() => first && onOpenVerse(first)}
          >
            {book}
          </button>
        )
      })}
    </div>
  )
}

// ── Generic labeled bars ───────────────────────────────────────────────────

export function BarChart({ counts, labels, color }: { counts: number[]; labels: string[]; color?: string }) {
  const W = 240
  const H = 64
  const max = Math.max(...counts, 1)
  const bw = W / counts.length
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H + 12}`} role="img" aria-label="Activity pattern" style={{ display: 'block' }}>
      {counts.map((c, i) => {
        const h = Math.max((c / max) * (H - 4), c > 0 ? 3 : 0)
        return (
          <g key={i}>
            <rect x={i * bw + 1} y={H - h} width={Math.max(bw - 2, 1)} height={h} rx="1.5" fill={color ?? 'var(--accent)'} opacity={0.75}>
              <title>{`${labels[i] ?? i}: ${c}`}</title>
            </rect>
            {labels[i] && (
              <text x={i * bw + bw / 2} y={H + 10} textAnchor="middle" fontSize="7" fill="var(--text)" opacity="0.6">
                {labels[i]}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

// ── Kind donut ─────────────────────────────────────────────────────────────

export function KindDonut({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts).filter(([, n]) => n > 0)
  const total = entries.reduce((a, [, n]) => a + n, 0)
  if (total === 0) return null
  const R = 26
  const C = 2 * Math.PI * R
  let offset = 0
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
      <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label="Marks by kind">
        {entries.map(([k, n]) => {
          const frac = n / total
          const seg = (
            <circle
              key={k}
              cx="32"
              cy="32"
              r={R}
              fill="none"
              stroke={KIND_COLORS[k] ?? 'var(--accent)'}
              strokeWidth="10"
              strokeDasharray={`${frac * C} ${C}`}
              strokeDashoffset={-offset * C}
              transform="rotate(-90 32 32)"
            />
          )
          offset += frac
          return seg
        })}
        <text x="32" y="36" textAnchor="middle" fill="var(--text)" fontSize="13" fontWeight="700">
          {total}
        </text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
        {entries.map(([k, n]) => (
          <span key={k} style={{ fontSize: '0.68rem', opacity: 0.85, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: KIND_COLORS[k] ?? 'var(--accent)', display: 'inline-block' }} />
            {k} · {n}
          </span>
        ))}
      </div>
    </div>
  )
}
