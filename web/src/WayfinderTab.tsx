import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { getAllCharacters, getCharacter, getCharacterPath, getCharactersForVerse, type CharacterPathStop } from './characters'
import { getAllPlaces, getPlace, getPlacesForVerse, getPassagesForPlace, formatPassage, searchPlaces } from './places'
import { getCuratedCrossReferences } from './openbibleCrossReferences'
import { GUIDED_JOURNEYS, type GuidedJourney, type GuidedJourneyStop } from './guidedJourneys'
import { loadSavedPaths, persistSavedPaths } from './paths'
import { shareJourneyCard } from './journeyCard'
import { findVerse, getAllVerses, getYvToLocalMap, searchBible } from './bible'
import { fetchYouVersionVotd, fetchYouVersionImage, fetchYouVersionPassage, loadVersionCatalog } from './youversion'
import { fetchNltPassage } from './nlt'
import { ALL_VERSIONS_CACHE_KEY, ALL_VERSIONS_CACHE_UPDATED_EVENT, getCachedData } from './indexedStorage'
import { fetchWikiSummary, useWikiSummary } from './wikipedia'
import { EXCLUDED_VERSION_IDS, WORKING_VERSION_IDS } from './workingVersionIds'
import { API_BIBLE_VERSIONS, BIBLE_API_COM_VERSIONS, EXTRA_VERSIONS, LOCAL_KJV_VERSION, LOCAL_NLT_VERSION, canonVersionAbbr } from './apiBibleVersions'
import { fetchApiBibleVerse } from './apiBible'
import { fetchBibleApiPassage } from './bibleApiFallback'
import {
  getPinnedVersionIds,
  setPinnedVersionIds,
  getReadVersionIds,
  getVersionBrowseLanguagePreference,
  resolveVersionBrowseLanguagePreference,
  VERSION_BROWSE_LANGUAGE_CHANGED_EVENT,
  VERSION_PINNED_CHANGED_EVENT,
  VERSION_READ_CHANGED_EVENT,
} from './userProfile'
import { getVersionMeta } from './versionMeta'
import type { BibleVersion } from '@youversion/platform-core'
import { canonicalBookIndex } from './graphFactories'
import type { NetworkEdge, NetworkNode } from './NetworkThreeScene'
import { useI18n } from './i18n'
import { Bookmark, Character, Comment, Friend, GraphAnalysisSummary, Highlight, Memory, MemoryType, Note, PassageMatch, Place, PublicMemory, Reaction, ReactionType, ShareLevel, Verse } from './types'
import { SCENE_PALETTE, type RgbTuple } from './relationshipGraph/palette'
import {
  getMemoryComments,
  getMemoryReactions,
  getSharedMemories,
} from './cloudStorage'
import { pullDoc, pushDoc } from './syncOutbox'
import { uploadMemoryPhoto } from './photoStorage'
import { getCurrentUserId, getPins, togglePin, removePin, clearPins, type WayfinderPin } from './storage'

type WayfinderTabProps = {
  memories: Memory[]
  bookmarks: Bookmark[]
  highlights: Highlight[]
  notes: Note[]
  friends: Friend[]
  selectedVerse?: Verse
  onSelect: (verseId: string) => void
  onOpenInReader: (verseId: string, versionId?: string, versionAbbreviation?: string) => void
  readerVersion: { id: number; name: string; abbreviation: string } | null
  onVersionChange: (version: { id: number; name: string; abbreviation: string }) => void
  userId?: string | null
  onOpenPlaceOnMap?: (placeId: string, placeName?: string) => void
  onSaveMemory: (memory: Memory) => void
  onDeleteMemory: (id: string) => void
  onSaveFriend: (friend: Friend) => void
  onDeleteFriend: (id: string) => void
  // A trail handed in from the Forge — merged into the journey list and
  // previewed on arrival, so a sermon's scripture can be walked live.
  externalJourney?: { id: string; name: string; verseIds: string[] } | null
  // Right-click → Add to sermon — the picker modal opens upstream in App.
  onAddToSermon?: (verseId: string) => void
  // Header search while the constellation is up — the app hands the hit
  // verse down and the tab dives to its star (keyed by ts so repeats fire).
  navTarget?: { verseId?: string; personId?: string; ts: number } | null
  // Right-click → Bookmark — toggles the saved mark upstream in App.
  onToggleBookmark?: (verseId: string) => void
  // Trails menu → remove every mark (bookmark, highlight, note, memory)
  // attached to a verse.
  onRemoveMarks?: (verseId: string) => void
  theme: 'dark' | 'light'
}

const NetworkThreeScene = lazy(() => import('./NetworkThreeScene'))

// The cross's default pin slots — KJV crowns, then NLT, NIV, TPT. User pins
// rank ahead in pin order.
const VERSION_PIN_DEFAULTS = [-1, -2, 111, 1849]

// Shared empty edge set — the constellation and the journey trail both render
// without relationship edges, so keep one stable array for the memoized scene.
const EMPTY_EDGES: NetworkEdge[] = []

// Field-by-field node equality for the identity cache — verse compares on
// id+text (a translation swap must produce a new object), tint compares
// element-wise. Everything else is a primitive.
const sameTintTuple = (a?: [number, number, number], b?: [number, number, number]) =>
  a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2])
const sameNetworkNode = (a: NetworkNode, b: NetworkNode) =>
  a.kind === b.kind &&
  a.label === b.label &&
  a.labelSub === b.labelSub &&
  a.detail === b.detail &&
  a.x === b.x &&
  a.y === b.y &&
  a.z === b.z &&
  a.size === b.size &&
  (a.verse?.id ?? null) === (b.verse?.id ?? null) &&
  (a.verse?.text ?? null) === (b.verse?.text ?? null) &&
  a.kindLabel === b.kindLabel &&
  !!a.muted === !!b.muted &&
  !!a.hidden === !!b.hidden &&
  !!a.noFit === !!b.noFit &&
  a.wikiId === b.wikiId &&
  !!a.uniformLabel === !!b.uniformLabel &&
  a.glowScale === b.glowScale &&
  a.score === b.score &&
  a.tier === b.tier &&
  a.jumpVerseId === b.jumpVerseId &&
  a.parentId === b.parentId &&
  a.bookId === b.bookId &&
  a.bookName === b.bookName &&
  a.chapterNumber === b.chapterNumber &&
  sameTintTuple(a.tint, b.tint)

// Per-level default views, captured with the 📸 chip and baked in here.
// dir = captured (camera − target) normalized — the angle the view is
// approached from. targetOffset = captured target − field focus — the pan.
// distScale = captured distance ÷ auto-fit distance — how tight the frame.
const LEVEL_VIEW_TUNE: Record<
  string,
  { distScale?: number; targetOffset?: { x: number; y: number; z: number }; dir?: { x: number; y: number; z: number } }
> = {
  books: {
    distScale: 0.5913,
    targetOffset: { x: 7.08, y: 8.05, z: 2.17 },
    dir: { x: 0.02607, y: -0.02278, z: 0.99934 },
  },
  chapters: {
    // Framed slightly beyond auto-fit (1.15) — at fit distance the outer
    // ring's chapter glows kissed the viewport edge.
    distScale: 1.1485,
    targetOffset: { x: 0.84, y: 3.69, z: -0.22 },
    dir: { x: 0, y: 0, z: 1 },
  },
}

// The user's marks rendered as a guided journey — plays through the real
// constellation like the curated tours.
const MARKS_JOURNEY_ID = 'marks-journey'

// Translation families — linked by a faint edge in the version field so
// related stars read as connected.
const VERSION_PAIRS: [number, number][] = [
  [100, 2692],  // NASB 1995 ↔ NASB 2020
  [111, 113],   // NIV11 ↔ NIVUK
  [1209, 1207], // WMB ↔ WMBBE
]

// Sample-verse (John 3:16) text per version, fetched lazily for version cards.
const versionSampleCache = new Map<number, Promise<string | null>>()

function stripVerseHtml(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

function fetchVersionSample(versionId: number): Promise<string | null> {
  let cached = versionSampleCache.get(versionId)
  if (!cached) {
    cached = (async () => {
      try {
        if (versionId === -1) {
          // Local KJV — if bible.json is still loading, don't cache a
          // permanent miss; let the next card retry.
          const text = findVerse('John.3.16')?.text ?? null
          if (!text) versionSampleCache.delete(versionId)
          return text
        }
        if (versionId === -2) {
          // NLT streams from API.Bible now (api.nlt.to dies 2027-01-01);
          // fall back to Tyndale's chapter HTML while it still lives —
          // there each verse sits in a `v="N"` span.
          const html = await fetchApiBibleVerse(LOCAL_NLT_VERSION.apiBibleId, 'JHN.3.16').catch(() => null)
          if (html) return stripVerseHtml(html) || null
          const passage = await fetchNltPassage('John', 3)
          const m = passage.content.match(/v="16">([\s\S]*?)(?=<span class="yv-v |$)/)
          return m ? stripVerseHtml(m[1]) : null
        }
        // API.Bible extras (NIV, CSB, NKJV, …) — sample verse depends on
        // canon: OT-only texts (JPS) get Genesis 1:1, everything else John
        // 3:16.
        const apiBibleEntry = API_BIBLE_VERSIONS.find((v) => v.id === versionId)
        if (apiBibleEntry) {
          const verseId = apiBibleEntry.canon === 'ot' ? 'GEN.1.1' : 'JHN.3.16'
          const html = await fetchApiBibleVerse(apiBibleEntry.apiBibleId, verseId)
          return html ? stripVerseHtml(html) || null : null
        }
        // bible-api.com extras (BBE, YLT, OEB) — chapter fetch + verse pull.
        const bibleApiComEntry = BIBLE_API_COM_VERSIONS.find((v) => v.id === versionId)
        if (bibleApiComEntry) {
          const passage = await fetchBibleApiPassage(bibleApiComEntry, { bookId: 'Joh', chapter: 3 })
          const m = passage?.content.match(/v="16">([\s\S]*?)(?=<div class="yv-v|$)/)
          return m ? stripVerseHtml(m[1]).replace(/^\d+\s*/, '') : null
        }
        const passage = await fetchYouVersionPassage(versionId, 'JHN.3.16', { format: 'html', includeHeadings: false, includeNotes: false })
        return stripVerseHtml(passage.content) || null
      } catch {
        return null
      }
    })()
    versionSampleCache.set(versionId, cached)
    // Cache successes only — a transient miss (offline, rate limit, corpus
    // still loading) retries on the next open instead of sticking forever.
    void cached.then((t) => {
      if (!t) versionSampleCache.delete(versionId)
    })
  }
  return cached
}

/** undefined = loading, null = unavailable. */
function useVersionSample(versionId: number | null): string | null | undefined {
  const [text, setText] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (versionId == null) {
      setText(undefined)
      return
    }
    let live = true
    setText(undefined)
    fetchVersionSample(versionId).then((t) => {
      if (live) setText(t)
    })
    return () => {
      live = false
    }
  }, [versionId])
  return text
}

type VersionLike = { id: number; name: string; abbreviation?: string }

function VersionSampleBlock({ version }: { version: VersionLike }) {
  const sample = useVersionSample(version.id)
  const ref = API_BIBLE_VERSIONS.find((v) => v.id === version.id)?.canon === 'ot' ? 'Genesis 1:1' : 'John 3:16'
  return (
    <div className="ver-sample">
      <div className="ver-sample-ref">{ref}</div>
      <div className="ver-sample-text">
        {sample === undefined ? '…' : sample ? `“${sample}”` : 'Sample unavailable'}
      </div>
    </div>
  )
}

function VersionCardExtra({
  version,
  comparing,
  pinned,
  onTogglePin,
  onRead,
  onStartCompare,
  onCancelCompare,
}: {
  version: VersionLike & { language_tag?: string }
  comparing: boolean
  pinned: boolean
  onTogglePin: () => void
  onRead: () => void
  onStartCompare: () => void
  onCancelCompare: () => void
}) {
  const meta = getVersionMeta(version)
  const profile = [
    meta?.year,
    meta?.philosophy,
    meta?.family,
    version.language_tag ? version.language_tag.toUpperCase() : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="ver-extra">
      {profile && <div className="ver-profile">{profile}</div>}
      <VersionSampleBlock version={version} />
      <div className="ver-card-actions">
        <button
          type="button"
          className="ver-action-btn"
          title="Open the Reader in this translation"
          onClick={(e) => {
            e.stopPropagation()
            onRead()
          }}
        >
          📖 Read
        </button>
        <button
          type="button"
          className={`ver-action-btn${pinned ? ' pinned' : ''}`}
          title={pinned ? 'Unpin — removes this translation from the curated cross' : 'Pin — keeps this translation on the curated cross'}
          onClick={(e) => {
            e.stopPropagation()
            onTogglePin()
          }}
        >
          {pinned ? '📌 Pinned' : '📌 Pin'}
        </button>
        <button
          type="button"
          className="ver-action-btn"
          title="Compare this translation against another star"
          onClick={(e) => {
            e.stopPropagation()
            comparing ? onCancelCompare() : onStartCompare()
          }}
        >
          {comparing ? '✕ Cancel' : '⇄ Compare'}
        </button>
      </div>
      {comparing && <div className="ver-compare-hint">tap another version star to compare</div>}
    </div>
  )
}

function VersionCompareBlock({ base, peer, onDone }: { base: VersionLike; peer: VersionLike; onDone: () => void }) {
  const a = useVersionSample(base.id)
  const b = useVersionSample(peer.id)
  return (
    <div className="ver-extra ver-compare">
      <div className="ver-sample-ref">John 3:16 — compared</div>
      <div className="ver-compare-cols">
        <div className="ver-compare-col">
          <div className="ver-compare-abbr">{base.abbreviation || base.name}</div>
          <div className="ver-sample-text">{a === undefined ? '…' : a ? `“${a}”` : 'Unavailable'}</div>
        </div>
        <div className="ver-compare-col">
          <div className="ver-compare-abbr">{peer.abbreviation || peer.name}</div>
          <div className="ver-sample-text">{b === undefined ? '…' : b ? `“${b}”` : 'Unavailable'}</div>
        </div>
      </div>
      <button
        type="button"
        className="ver-compare-btn"
        onClick={(e) => {
          e.stopPropagation()
          onDone()
        }}
      >
        Done comparing
      </button>
    </div>
  )
}

// A live map for place cards — OpenStreetMap tiles around the town's
// coordinates (the same tiles the place embers and the offline fallback
// map use) that can be dragged, pinched, and wheel-zoomed in place.
// Neighboring places ride along as dots for context. "Open on map" still
// gives the full map; this answers "where is this?" without leaving the
// constellation.
const PEEK_MAP_ZOOM = 11
const PEEK_TILE = 256
function placeWorldPx(lat: number, lng: number, zoom: number) {
  const scale = Math.pow(2, zoom) * PEEK_TILE
  const siny = Math.sin((lat * Math.PI) / 180)
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * scale,
  }
}

function PlacePeekMap({ place, theme, onOpen }: { place: Place; theme: 'dark' | 'light'; onOpen?: () => void }) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [hostW, setHostW] = useState(0)
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => setHostW(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const W = Math.max(180, Math.floor(hostW))
  const H = Math.max(110, Math.round(W / 2))

  // View state in world pixels — the map is alive: drag pans, wheel/pinch
  // zooms, and the whole thing recenters to its town with the ⊙ button.
  const home = useMemo(() => placeWorldPx(place.lat, place.lng, PEEK_MAP_ZOOM), [place])
  const [center, setCenter] = useState(home)
  const [zoom, setZoom] = useState(1) // display scale vs. the z11 tile grid
  useEffect(() => {
    setCenter(placeWorldPx(place.lat, place.lng, PEEK_MAP_ZOOM))
    setZoom(1)
  }, [place])
  const centerRef = useRef(center)
  const zoomRef = useRef(zoom)
  centerRef.current = center
  zoomRef.current = zoom

  const gestureRef = useRef<{ pointers: Map<number, { x: number; y: number }>; center: { x: number; y: number }; zoom: number; dist: number; focus: { x: number; y: number }; moved: number }>({
    pointers: new Map(),
    center: { x: 0, y: 0 },
    zoom: 1,
    dist: 0,
    focus: { x: 0, y: 0 },
    moved: 0,
  })

  const zoomAt = (px: number, py: number, factor: number) => {
    const rect = hostRef.current?.getBoundingClientRect()
    if (!rect) return
    const lx = px - rect.left
    const ly = py - rect.top
    const next = Math.min(4, Math.max(0.6, zoomRef.current * factor))
    const c = centerRef.current
    // The world point under the cursor stays under the cursor.
    const wx = c.x + (lx - rect.width / 2) / zoomRef.current
    const wy = c.y + (ly - rect.height / 2) / zoomRef.current
    setZoom(next)
    setCenter({ x: wx - (lx - rect.width / 2) / next, y: wy - (ly - rect.height / 2) / next })
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    const g = gestureRef.current
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    g.moved = 0
    if (g.pointers.size === 1) {
      g.center = { ...centerRef.current }
      g.zoom = zoomRef.current
    } else if (g.pointers.size === 2) {
      const [a, b] = [...g.pointers.values()]
      g.dist = Math.hypot(a.x - b.x, a.y - b.y)
      g.zoom = zoomRef.current
      g.center = { ...centerRef.current }
      const rect = hostRef.current?.getBoundingClientRect()
      if (rect) {
        const mx = (a.x + b.x) / 2 - rect.left
        const my = (a.y + b.y) / 2 - rect.top
        g.focus = {
          x: g.center.x + (mx - rect.width / 2) / g.zoom,
          y: g.center.y + (my - rect.height / 2) / g.zoom,
        }
      }
    }
    hostRef.current?.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (!g.pointers.has(e.pointerId)) return
    const prev = g.pointers.get(e.pointerId)!
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    g.moved += Math.abs(dx) + Math.abs(dy)
    g.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (g.pointers.size === 1) {
      setCenter((c) => ({ x: c.x - dx / zoomRef.current, y: c.y - dy / zoomRef.current }))
    } else if (g.pointers.size === 2 && g.dist > 0) {
      const [a, b] = [...g.pointers.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      const next = Math.min(4, Math.max(0.6, g.zoom * (dist / g.dist)))
      const rect = hostRef.current?.getBoundingClientRect()
      if (!rect) return
      const mx = (a.x + b.x) / 2 - rect.left
      const my = (a.y + b.y) / 2 - rect.top
      setZoom(next)
      setCenter({ x: g.focus.x - (mx - rect.width / 2) / next, y: g.focus.y - (my - rect.height / 2) / next })
    }
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    const wasTap = g.pointers.size === 1 && g.moved < 8
    g.pointers.delete(e.pointerId)
    if (hostRef.current?.hasPointerCapture(e.pointerId)) hostRef.current.releasePointerCapture(e.pointerId)
    if (g.pointers.size === 1) {
      g.center = { ...centerRef.current }
      g.zoom = zoomRef.current
    }
    // A clean tap (not a pan or pinch) opens the place on the full map.
    if (wasTap && g.pointers.size === 0) onOpen?.()
  }

  const { tiles, nearby, homePx } = useMemo(() => {
    const z = zoom
    const left = center.x - W / 2 / z
    const top = center.y - H / 2 / z
    const tiles: { key: string; x: number; y: number; src: string }[] = []
    for (let ty = Math.floor(top / PEEK_TILE); ty <= Math.floor((top + H / z) / PEEK_TILE); ty++) {
      for (let tx = Math.floor(left / PEEK_TILE); tx <= Math.floor((left + W / z) / PEEK_TILE); tx++) {
        tiles.push({
          key: `${tx}-${ty}`,
          x: tx * PEEK_TILE,
          y: ty * PEEK_TILE,
          src: `https://tile.openstreetmap.org/${PEEK_MAP_ZOOM}/${tx}/${ty}.png`,
        })
      }
    }
    // Neighboring places dotted into the same world space — biblical
    // context that pans and zooms with the map.
    const nearby = getAllPlaces()
      .filter((p) => p.id !== place.id)
      .map((p) => {
        const w = placeWorldPx(p.lat, p.lng, PEEK_MAP_ZOOM)
        return { id: p.id, name: p.name, x: w.x, y: w.y }
      })
      .filter((p) => p.x >= left - 8 && p.x <= left + W / z + 8 && p.y >= top - 8 && p.y <= top + H / z + 8)
    return { tiles, nearby, homePx: home }
  }, [center, zoom, W, H, place, home])

  const layerTransform = `translate(${W / 2 - center.x * zoom}px, ${H / 2 - center.y * zoom}px) scale(${zoom})`
  const offHome = Math.hypot(center.x - home.x, center.y - home.y) * zoom > 24 || Math.abs(zoom - 1) > 0.01

  if (!hostW) return <div ref={hostRef} style={{ marginTop: '0.5rem', height: 110 }} />
  const dark = theme === 'dark'
  const accent = dark ? 'rgb(246, 214, 120)' : 'rgb(140, 95, 20)'
  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={`Map around ${place.name} — tap to open the map, drag to pan, scroll to zoom`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={(e) => {
        e.stopPropagation()
        zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.18 : 1 / 1.18)
      }}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'relative',
        width: '100%',
        height: H,
        marginTop: '0.5rem',
        borderRadius: '0.5rem',
        overflow: 'hidden',
        border: `1px solid ${dark ? 'rgba(160, 210, 200, 0.35)' : 'rgba(60, 110, 100, 0.3)'}`,
        background: dark ? 'rgba(20, 30, 34, 0.85)' : 'rgba(240, 235, 218, 0.92)',
        touchAction: 'none',
        cursor: 'grab',
      }}
    >
      {/* World layer — everything below lives in z11 world pixels so the
          markers and tiles transform together. */}
      <div style={{ position: 'absolute', left: 0, top: 0, transform: layerTransform, transformOrigin: '0 0' }}>
        {tiles.map((t) => (
          <img
            key={t.key}
            src={t.src}
            alt=""
            loading="lazy"
            draggable={false}
            style={{
              position: 'absolute',
              left: t.x,
              top: t.y,
              width: PEEK_TILE,
              height: PEEK_TILE,
              // Tint tiles toward the scene palette — parchment in light,
              // deep slate in dark — so the crop reads as the app's atlas,
              // not a pasted web map.
              filter: dark ? 'brightness(0.6) saturate(0.55) sepia(0.3)' : 'sepia(0.32) saturate(0.8) brightness(1.04)',
            }}
          />
        ))}
        {nearby.map((p) => (
          <span
            key={p.id}
            title={p.name}
            style={{
              position: 'absolute',
              left: p.x,
              top: p.y,
              width: 5,
              height: 5,
              transform: 'translate(-50%, -50%)',
              borderRadius: '50%',
              background: dark ? 'rgba(200, 190, 150, 0.6)' : 'rgba(90, 70, 35, 0.55)',
            }}
          />
        ))}
        {/* The focused town's pin — in world space so it tracks the pan. */}
        <span
          style={{
            position: 'absolute',
            left: homePx.x,
            top: homePx.y,
            width: 16,
            height: 16,
            transform: 'translate(-50%, -50%)',
            borderRadius: '50%',
            border: `2px solid ${accent}`,
            opacity: 0.45,
          }}
        />
        <span
          style={{
            position: 'absolute',
            left: homePx.x,
            top: homePx.y,
            width: 9,
            height: 9,
            transform: 'translate(-50%, -50%)',
            borderRadius: '50%',
            background: accent,
            border: '1.5px solid rgba(255,255,255,0.85)',
            boxShadow: `0 0 8px ${accent}`,
          }}
        />
      </div>
      {/* Screen-space furniture — doesn't pan with the map. */}
      <span
        style={{
          position: 'absolute',
          left: '50%',
          top: 6,
          transform: 'translateX(-50%)',
          fontSize: '0.65rem',
          fontWeight: 700,
          letterSpacing: '0.05em',
          color: accent,
          textShadow: dark ? '0 1px 3px rgba(0,0,0,0.9)' : '0 1px 2px rgba(255,250,240,0.9)',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
        }}
      >
        {place.name}
      </span>
      {offHome && (
        <button
          type="button"
          title="Recenter"
          onClick={(e) => {
            e.stopPropagation()
            setCenter(placeWorldPx(place.lat, place.lng, PEEK_MAP_ZOOM))
            setZoom(1)
          }}
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            right: 4,
            top: 4,
            width: 20,
            height: 20,
            borderRadius: '50%',
            border: `1px solid ${dark ? 'rgba(255,224,160,0.5)' : 'rgba(140,95,20,0.45)'}`,
            background: dark ? 'rgba(24, 28, 44, 0.85)' : 'rgba(255, 250, 242, 0.92)',
            color: accent,
            fontSize: '0.7rem',
            lineHeight: 1,
            cursor: 'pointer',
            padding: 0,
          }}
        >
          ⊙
        </button>
      )}
      <span
        style={{
          position: 'absolute',
          right: 3,
          bottom: 2,
          fontSize: '7px',
          lineHeight: 1,
          color: dark ? 'rgba(255,255,255,0.45)' : 'rgba(60,40,15,0.5)',
          pointerEvents: 'none',
        }}
      >
        © OpenStreetMap
      </span>
    </div>
  )
}

// Speaks the card's verse via the device voice — per-verse audio that needs
// no licensing or network beyond the text already on screen.
function SpeakButton({ text, label }: { text: string; label: string }) {
  const [speaking, setSpeaking] = useState(false)
  useEffect(() => () => window.speechSynthesis?.cancel(), [])
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    const synth = window.speechSynthesis
    if (!synth) return
    if (speaking) {
      synth.cancel()
      setSpeaking(false)
      return
    }
    const u = new SpeechSynthesisUtterance(`${label}. ${text}`)
    u.onend = u.onerror = () => setSpeaking(false)
    synth.cancel()
    synth.speak(u)
    setSpeaking(true)
  }
  return (
    <button type="button" className="star-card-read" onClick={toggle}>
      {speaking ? 'Stop' : 'Listen'}
    </button>
  )
}

function verseForPassage(passage: PassageMatch | undefined): Verse | undefined {
  if (!passage) return undefined
  const book = passage.book
  const chapter = passage.startChapter
  const verse = passage.startVerse ?? 1
  return (
    findVerse(`${book}.${chapter}.${verse}`) ??
    findVerse(`${book.toUpperCase()}.${chapter}.${verse}`) ??
    findVerse(`${book.toLowerCase()}.${chapter}.${verse}`)
  )
}

function findFirstVerse(stop: CharacterPathStop): Verse | undefined {
  return verseForPassage(stop.event.passages[0])
}

// A character's story path — summary, player controls, and the stop
// timeline. Rendered both in the wayfinder-detail panel and, when a person
// ember's story is opened from its star card, inside that card.
function CharacterStoryBody({
  character,
  stops,
  activeStopIndex,
  isPlaying,
  onPrev,
  onTogglePlay,
  onNext,
  onStopIndex,
  onOpenVerse,
}: {
  character: Character
  stops: CharacterPathStop[]
  activeStopIndex: number
  isPlaying: boolean
  onPrev: () => void
  onTogglePlay: () => void
  onNext: () => void
  onStopIndex: (i: number) => void
  onOpenVerse: (verseId: string) => void
}) {
  const activeStop = stops[activeStopIndex]
  const activeStopVerse = activeStop ? findFirstVerse(activeStop) : undefined
  return (
    <>
      {character.summary && (
        <p style={{ margin: '0.5rem 0 0', fontSize: '0.92rem', lineHeight: 1.5 }}>{character.summary}</p>
      )}

      <div
        className="wayfinder-player"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.45rem',
          alignItems: 'center',
          marginBottom: '0.65rem',
          marginTop: '0.5rem',
          padding: '0.5rem',
          background: 'var(--surface)',
          borderRadius: '0.5rem',
        }}
      >
        <button type="button" className="secondary" onClick={onPrev}>
          Previous
        </button>
        <button type="button" className="primary" onClick={onTogglePlay}>
          {isPlaying ? 'Pause' : 'Play'}
        </button>
        <button type="button" className="secondary" onClick={onNext}>
          Next
        </button>
        <span style={{ marginLeft: 'auto', fontSize: '0.9rem', opacity: 0.8 }}>
          {activeStopIndex + 1} / {stops.length}
        </span>
      </div>

      {activeStop && (
        <div className="bubble-card" style={{ marginBottom: '1rem', background: 'var(--bg)' }}>
          <h4 style={{ margin: 0 }}>{activeStop.event.label}</h4>
          <small style={{ display: 'block', opacity: 0.8, marginTop: 2 }}>
            {activeStop.event.approxDate ? `· ${activeStop.event.approxDate} ` : ''}
            {activeStop.place ? `· ${activeStop.place.name} ` : ''}
          </small>
          {activeStop.event.passages.length > 0 && (
            <span className="yv-stop-passages">
              {activeStop.event.passages.map((p, i) => {
                const pv = verseForPassage(p)
                return pv ? (
                  <button
                    key={i}
                    type="button"
                    className="yv-stop-passage-chip"
                    title="Show this verse in the constellation"
                    onClick={(e) => { e.stopPropagation(); onOpenVerse(pv.id) }}
                  >
                    {formatPassage(p)}
                  </button>
                ) : (
                  <span key={i} className="yv-stop-passage-chip is-static">· {formatPassage(p)}</span>
                )
              })}
            </span>
          )}
          {activeStopVerse && (
            <p style={{ margin: '0.5rem 0 0', fontSize: '0.9rem', opacity: 0.9 }}>{activeStopVerse.text.slice(0, 180)}…</p>
          )}
        </div>
      )}

      <div className="wayfinder-timeline" style={{ position: 'relative', paddingLeft: '1.25rem' }}>
        <div
          className="wayfinder-timeline-line"
          style={{
            position: 'absolute',
            left: 7,
            top: 12,
            bottom: 12,
            width: 2,
            background: 'var(--muted)',
            borderRadius: 1,
          }}
        />
        {stops.map((stop, index) => {
          const isActive = index === activeStopIndex
          const verse = findFirstVerse(stop)
          return (
            <div
              key={index}
              className="wayfinder-stop"
              onClick={() => onStopIndex(index)}
              style={{ position: 'relative', paddingBottom: '1rem', cursor: 'pointer', opacity: isActive ? 1 : 0.7 }}
            >
              <div
                className="wayfinder-stop-marker"
                style={{
                  position: 'absolute',
                  left: '-1.25rem',
                  top: 6,
                  width: 12,
                  height: 12,
                  borderRadius: '50%',
                  background: isActive ? 'var(--accent)' : 'var(--muted)',
                  border: '2px solid var(--bg)',
                }}
              />
              <div className="wayfinder-stop-body" style={{ paddingLeft: '0.5rem' }}>
                <strong style={{ fontSize: '1.05rem', color: isActive ? 'var(--accent)' : 'var(--text)' }}>{stop.event.label}</strong>
                <small style={{ display: 'block', opacity: 0.8, marginTop: 2 }}>
                  {stop.event.approxDate ? `· ${stop.event.approxDate} ` : ''}
                  {stop.place ? `· ${stop.place.name} ` : ''}
                </small>
                {stop.event.passages.length > 0 && (
                  <span className="yv-stop-passages">
                    {stop.event.passages.map((p, i) => {
                      const pv = verseForPassage(p)
                      return pv ? (
                        <button
                          key={i}
                          type="button"
                          className="yv-stop-passage-chip"
                          title="Show this verse in the constellation"
                          onClick={(e) => { e.stopPropagation(); onOpenVerse(pv.id) }}
                        >
                          {formatPassage(p)}
                        </button>
                      ) : (
                        <span key={i} className="yv-stop-passage-chip is-static">· {formatPassage(p)}</span>
                      )
                    })}
                  </span>
                )}
                {verse && (
                  <p style={{ margin: '0.35rem 0 0', fontSize: '0.9rem', opacity: 0.9 }}>{verse.text.slice(0, 180)}…</p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

// A search-picked person's story uses the same docked star-card surface the
// constellation uses — one card style everywhere instead of a bespoke panel.
function PersonDockCard({
  character,
  stops,
  activeStopIndex,
  isPlaying,
  theme,
  onPrev,
  onTogglePlay,
  onNext,
  onStopIndex,
  onOpenVerse,
  onClose,
}: {
  character: Character
  stops: CharacterPathStop[]
  activeStopIndex: number
  isPlaying: boolean
  theme: 'dark' | 'light'
  onPrev: () => void
  onTogglePlay: () => void
  onNext: () => void
  onStopIndex: (i: number) => void
  onOpenVerse: (verseId: string) => void
  onClose: () => void
}) {
  const { data } = useWikiSummary(character.id, character.name)
  const [r, g, b] = SCENE_PALETTE[theme].nodeColors.person
  const accent = `rgb(${r}, ${g}, ${b})`
  return (
    // Rendered inside the scene's right-side card stack (dockExtra) —
    // under any open cards, matching their glass and width.
    <div className={`star-card star-card--person ${theme}`} style={{ borderColor: accent }}>
      <button type="button" className="star-card-close" aria-label="Close" onClick={onClose}>
        ×
      </button>
      <div className="star-card-kind" style={{ color: accent }}>Person</div>
      {data?.thumbnailUrl && <img src={data.thumbnailUrl} alt={character.name} loading="lazy" className="star-card-thumb" />}
      <div className="star-card-title">{character.name}</div>
      <div className="star-card-detail">{character.era}{character.approxDateRange ? ` · ${character.approxDateRange}` : ''}</div>
      <div onClick={(e) => e.stopPropagation()}>
        <CharacterStoryBody
          character={character}
          stops={stops}
          activeStopIndex={activeStopIndex}
          isPlaying={isPlaying}
          onPrev={onPrev}
          onTogglePlay={onTogglePlay}
          onNext={onNext}
          onStopIndex={onStopIndex}
          onOpenVerse={onOpenVerse}
        />
      </div>
    </div>
  )
}

const MEMORY_TYPE_LABELS: Record<MemoryType, string> = {
  note: 'Note',
  prayer: 'Prayer',
  highlight: 'Highlight',
  photo: 'Photo',
  bookmark: 'Bookmark',
}

const SHARE_LEVEL_LABELS: Record<Memory['shareLevel'], string> = {
  private: 'Private',
  friends: 'Friends',
  public: 'Public',
}

// The browse position lives in component state, which is destroyed when the
// Wayfinder tab unmounts (e.g. a place ember routing the user to the map).
// Persisting it lets a round-trip land the user back at the same star.
type BrowseTrailEntry = {
  label: string
  versionLevel: boolean
  book: string | null
  chapter: number | null
  selectedId: string | null
}

type BrowsePosition = {
  versionLevel: boolean
  book: string | null
  chapter: number | null
  selectedId: string | null
  trail: BrowseTrailEntry[]
  visited?: string[]
  path?: string[]
  ember?: { kind: 'per' | 'plc'; id: string } | null
}

const browsePositionKey = (userId: string | null | undefined) =>
  `abide-wayfinder-browse-${userId ?? 'anonymous'}`

// Personal-trail marker glyphs per mark kind — a stop's dot tells you WHAT was
// left there before you ever hover its tag.
const MARK_GLYPHS: Record<string, string> = {
  mark: '✦',
  highlight: '▣',
  note: '✎',
  memory: '❖',
  praise: '✺',
  prayer: '🕊',
  gratitude: '❋',
  insight: '✧',
}
const markGlyph = (kinds: Set<string>) => {
  const first = [...kinds][0]
  const g = MARK_GLYPHS[first] ?? '✧'
  return kinds.size > 1 ? `${g}⁺` : g
}
const markTag = (kinds: Set<string>, at: number) =>
  `${[...kinds].map((k) => k.charAt(0).toUpperCase() + k.slice(1)).join(' · ')} · ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`

// Any verse-id sequence becomes a playable journey — saved paths, sermon
// trails from the Forge, anything with a name and stops.
const journeyFromVerseIds = (id: string, name: string, description: string, verseIds: string[]): GuidedJourney => ({
  id,
  name,
  description,
  stops: verseIds
    .map((vid) => {
      const v = findVerse(vid)
      return v
        ? { verseId: vid, label: `${v.bookName} ${v.chapter}:${v.verse}`, note: v.text.length > 140 ? `${v.text.slice(0, 140)}…` : v.text }
        : null
    })
    .filter((s): s is GuidedJourneyStop => !!s),
})

// Canon genre bands by canonical book index (0 = Genesis … 65 = Revelation).
// The whole-Bible level tints each book star by its band and floats a section
// label at the band's centroid, so the map reads as regions, not just rings.
const BOOK_GENRES: { name: string; from: number; to: number; tint: { dark: RgbTuple; light: RgbTuple } }[] = [
  { name: 'Torah', from: 0, to: 4, tint: { dark: [246, 214, 120], light: [140, 95, 20] } },
  { name: 'History', from: 5, to: 16, tint: { dark: [208, 168, 96], light: [120, 85, 35] } },
  { name: 'Wisdom', from: 17, to: 21, tint: { dark: [184, 200, 150], light: [95, 110, 60] } },
  { name: 'Major Prophets', from: 22, to: 26, tint: { dark: [228, 168, 110], light: [140, 90, 40] } },
  { name: 'Minor Prophets', from: 27, to: 38, tint: { dark: [168, 148, 112], light: [100, 80, 55] } },
  { name: 'Gospels', from: 39, to: 42, tint: { dark: [252, 232, 160], light: [155, 110, 15] } },
  { name: 'Acts', from: 43, to: 43, tint: { dark: [148, 208, 196], light: [35, 110, 100] } },
  { name: "Paul's Letters", from: 44, to: 56, tint: { dark: [200, 170, 215], light: [110, 80, 135] } },
  { name: 'Letters', from: 57, to: 64, tint: { dark: [160, 185, 215], light: [70, 95, 140] } },
  { name: 'Prophecy', from: 65, to: 65, tint: { dark: [232, 138, 116], light: [160, 70, 50] } },
]

function loadBrowsePosition(userId: string | null | undefined): BrowsePosition | null {
  try {
    const raw = window.sessionStorage.getItem(browsePositionKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const trail = Array.isArray(parsed.trail)
      ? parsed.trail.filter(
          (e: unknown): e is BrowseTrailEntry =>
            typeof e === 'object' && e !== null && typeof (e as BrowseTrailEntry).versionLevel === 'boolean',
        )
      : []
    return {
      versionLevel: parsed.versionLevel === true,
      book: typeof parsed.book === 'string' ? parsed.book : null,
      chapter: typeof parsed.chapter === 'number' && Number.isFinite(parsed.chapter) ? parsed.chapter : null,
      selectedId: typeof parsed.selectedId === 'string' ? parsed.selectedId : null,
      trail,
      visited: Array.isArray(parsed.visited) ? parsed.visited.filter((v: unknown): v is string => typeof v === 'string') : [],
      path: Array.isArray(parsed.path) ? parsed.path.filter((v: unknown): v is string => typeof v === 'string') : [],
      ember:
        typeof parsed.ember === 'object' && parsed.ember !== null && typeof parsed.ember.id === 'string' && (parsed.ember.kind === 'per' || parsed.ember.kind === 'plc')
          ? { kind: parsed.ember.kind, id: parsed.ember.id }
          : null,
    }
  } catch {
    return null
  }
}

function saveBrowsePosition(userId: string | null | undefined, position: BrowsePosition): void {
  try {
    window.sessionStorage.setItem(browsePositionKey(userId), JSON.stringify(position))
  } catch {
    // sessionStorage can throw in private mode — position persistence is best-effort
  }
}

// Shareable constellation positions: ?wayfinder=Ps (book), Ps.23 (chapter),
// or Ps.23.1 (a selected verse). Deep links seed the initial browse state;
// an effect keeps the URL in sync so the current spot is always shareable.
let bookIdByLower: Map<string, string> | null = null
function canonBookId(book: string): string | null {
  if (!bookIdByLower) {
    bookIdByLower = new Map(getAllVerses().map((v) => [v.book.toLowerCase(), v.book]))
  }
  return bookIdByLower.get(book.toLowerCase()) ?? null
}

function parseWayfinderDeepLink(): { book: string; chapter: number | null; verseId: string | null } | null {
  try {
    const raw = new URLSearchParams(window.location.search).get('wayfinder')
    if (!raw) return null
    const m = /^([A-Za-z0-9]+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(raw.trim())
    if (!m) return null
    const book = canonBookId(m[1])
    if (!book) return null
    const chapter = m[2] ? Number(m[2]) : null
    const verseId = m[3] && chapter !== null ? `${book}.${chapter}.${m[3]}` : null
    return { book, chapter, verseId }
  } catch {
    return null
  }
}

export default function WayfinderTab({ memories, bookmarks, highlights, notes, friends, selectedVerse, onSelect, onOpenInReader, readerVersion, onVersionChange, userId, onOpenPlaceOnMap, onSaveMemory, onDeleteMemory, onSaveFriend, onDeleteFriend, externalJourney, onAddToSermon, navTarget, onToggleBookmark, onRemoveMarks, theme }: WayfinderTabProps) {
  const { t, language } = useI18n()
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // When a story is opened from a person ember's card it renders inside that
  // card instead of the wayfinder-detail panel — this flag marks the source.
  const [storyViaCard, setStoryViaCard] = useState(false)
  const [showMemoryForm, setShowMemoryForm] = useState(false)
  const [memoryType, setMemoryType] = useState<MemoryType>('note')
  const [memoryBody, setMemoryBody] = useState('')
  const [memoryTags, setMemoryTags] = useState('')
  const [memoryMood, setMemoryMood] = useState('')
  const [memoryColor, setMemoryColor] = useState('')
  const [memoryShareLevel, setMemoryShareLevel] = useState<Memory['shareLevel']>('private')
  const [memoryPhoto, setMemoryPhoto] = useState<File | null>(null)
  const [memoryPhotoBusy, setMemoryPhotoBusy] = useState(false)
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null)
  const [filterType, setFilterType] = useState<MemoryType | 'all'>('all')
  const [filterTag, setFilterTag] = useState('')
  const [filterMood, setFilterMood] = useState('')
  const [filterBook, setFilterBook] = useState('')
  const [filterFrom, setFilterFrom] = useState('')
  const [filterTo, setFilterTo] = useState('')
  const [filterShareLevel, setFilterShareLevel] = useState<ShareLevel | 'all'>('all')
  const [friendUserId, setFriendUserId] = useState('')
  const [friendDisplayName, setFriendDisplayName] = useState('')
  const [friendMemories, setFriendMemories] = useState<PublicMemory[]>([])
  const [selectedPublicMemory, setSelectedPublicMemory] = useState<PublicMemory | null>(null)
  const [comments, setComments] = useState<Comment[]>([])
  const [reactions, setReactions] = useState<Reaction[]>([])
  const [commentBody, setCommentBody] = useState('')
  const [graphAnalysis, setGraphAnalysis] = useState<GraphAnalysisSummary | null>(null)
  const [graphAnalysisLoaded, setGraphAnalysisLoaded] = useState(false)
  const [openSection, setOpenSection] = useState<'people' | 'journey' | 'guided' | 'friends' | 'public' | 'insights' | null>('people')
  // Hidden by default — the constellation is the main event; the panel
  // slides in from the edge tab or the ☰ HUD button when needed.
  const [dockOpen, setDockOpen] = useState(false)

  const allCharacters = useMemo(() => getAllCharacters().sort((a, b) => a.name.localeCompare(b.name)), [])
  const filteredCharacters = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allCharacters.slice(0, 80)
    return allCharacters
      .filter((c) => c.name.toLowerCase().includes(q) || c.aliases?.some((a) => a.toLowerCase().includes(q)))
      .slice(0, 80)
  }, [allCharacters, query])
  // Warp search — beyond people, the same box finds places and verses and
  // flies the constellation to wherever they live.
  const searchPlaceResults = useMemo(
    () => (query.trim().length >= 2 ? searchPlaces(query.trim(), 6) : []),
    [query],
  )
  const searchVerseResults = useMemo(
    () => (query.trim().length >= 3 ? searchBible(query.trim()).slice(0, 6) : []),
    [query],
  )

  const selectedCharacter = useMemo(() => (selectedId ? getCharacter(selectedId) ?? null : null), [selectedId])
  const stops = useMemo<CharacterPathStop[]>(() => (selectedCharacter ? getCharacterPath(selectedCharacter) : []), [selectedCharacter])

  const [activeStopIndex, setActiveStopIndex] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const intervalRef = useRef<number | null>(null)

  useEffect(() => {
    setActiveStopIndex(0)
    setIsPlaying(false)
  }, [selectedId])

  useEffect(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    if (!isPlaying || !stops.length) return
    if (activeStopIndex >= stops.length - 1) {
      setIsPlaying(false)
      return
    }
    intervalRef.current = window.setInterval(() => {
      setActiveStopIndex((prev) => {
        if (prev >= stops.length - 1) return prev
        return prev + 1
      })
    }, 2000)
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
  }, [isPlaying, activeStopIndex, stops])

  useEffect(() => {
    if (!dockOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDockOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dockOpen])

  useEffect(() => {
    if (!friends.length) {
      setFriendMemories([])
      return
    }
    const friendIds = new Set(friends.map((f) => f.userId))
    const uid = getCurrentUserId()
    if (!uid) {
      setFriendMemories([])
      return
    }
    getSharedMemories(uid)
      .then((memories) => setFriendMemories(memories.filter((m) => friendIds.has(m.ownerUserId))))
      .catch(() => setFriendMemories([]))
  }, [friends])

  useEffect(() => {
    if (!selectedPublicMemory) {
      setComments([])
      setReactions([])
      setCommentBody('')
      return
    }
    const memoryId = selectedPublicMemory.id
    getMemoryComments(memoryId)
      .then(setComments)
      .catch(() => setComments([]))
    getMemoryReactions(memoryId)
      .then(setReactions)
      .catch(() => setReactions([]))
  }, [selectedPublicMemory])

  // Today's verse-of-the-day suggestion — app-key only, no user auth needed.
  const [votd, setVotd] = useState<{ verse: Verse; imageUrl?: string } | null>(null)
  useEffect(() => {
    let cancelled = false
    fetchYouVersionVotd()
      .then(async (d) => {
        // Ranges (e.g. ISA.43.18-19) resolve to their first verse.
        const first = d.passage_id.split('-')[0]
        const parts = first.split('.')
        const map = getYvToLocalMap()
        const localId = `${map[parts[0]] ?? parts[0]}.${parts[1]}.${parts[2]}`
        const verse = findVerse(localId) ?? findVerse(first)
        let imageUrl: string | undefined
        if (d.image_id) {
          imageUrl = await fetchYouVersionImage(d.image_id)
            .then((img) => img.image_url)
            .catch(() => undefined)
        }
        if (!cancelled && verse) setVotd({ verse, imageUrl })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch('/api/graph/analyze')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`Graph analysis failed: ${res.status}`))))
      .then((summary: GraphAnalysisSummary) => {
        if (!cancelled) {
          setGraphAnalysis(summary)
          setGraphAnalysisLoaded(true)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGraphAnalysis(null)
          setGraphAnalysisLoaded(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const currentUserId = getCurrentUserId()

  // Unified waypoint projection: every mark, highlight, note, and memory the
  // user has saved becomes a stop on their journey. One stop per verse
  // (deduped), sorted by earliest activity — this same list feeds the 3D
  // waypoint ring, the journey path, and the timeline scrubber.
  const journeyStops = useMemo(() => {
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
  }, [bookmarks, highlights, notes, memories])


  // ── Browse mode: version → book → chapter → verse drill-down ────────────
  // When no journey is running the user can navigate the whole Bible inside
  // the 3D map: a constellation of the current level, tapping (or flying the
  // camera into) a star drills down, breadcrumbs bounce back up.
  const savedBrowse = useMemo(() => loadBrowsePosition(userId), [userId])
  const deepLink = useMemo(() => parseWayfinderDeepLink(), [])
  const [browseVersionLevel, setBrowseVersionLevel] = useState(deepLink ? false : (savedBrowse?.versionLevel ?? true))
  const [browseBook, setBrowseBook] = useState<string | null>(deepLink?.book ?? savedBrowse?.book ?? null)
  const [browseChapter, setBrowseChapter] = useState<number | null>(deepLink ? deepLink.chapter : (savedBrowse?.chapter ?? null))
  const [browseSelectedId, setBrowseSelectedId] = useState<string | null>(deepLink?.verseId ? `browse-v-${deepLink.verseId}` : (savedBrowse?.selectedId ?? null))
  // A story opened from a person ember renders inside that ember's star card
  // rather than the wayfinder-detail panel.
  const storyInCard = storyViaCard && selectedId !== null
  // The story belongs to its ember's card — when the browse selection moves
  // off that ember, the story closes with it instead of surfacing as a panel.
  // The owner is either the satellite or the constellation sun — a 1-tap
  // drill or an Enter ▸ never leaves the selection elsewhere.
  useEffect(() => {
    if (!storyViaCard || !selectedId) return
    if (browseSelectedId !== `browse-sat-per-${selectedId}` && browseSelectedId !== `ember-sun-per-${selectedId}`) {
      setSelectedId(null)
      setStoryViaCard(false)
    }
  }, [browseSelectedId, selectedId, storyViaCard])
  // The Index — one cascade sheet (Translation | Book | Chapter | Verse)
  // that replaces per-level dropdowns. Every crumb opens it focused at its
  // column; picking drills live behind the sheet.
  const [indexOpen, setIndexOpen] = useState<'version' | 'book' | 'chapter' | null>(null)
  const [indexBook, setIndexBook] = useState<string | null>(null)
  const [indexChapter, setIndexChapter] = useState<number | null>(null)
  const openIndex = (col: 'version' | 'book' | 'chapter') => {
    if (indexOpen) {
      setIndexOpen(null)
      return
    }
    setIndexBook(browseBook)
    setIndexChapter(browseChapter)
    setIndexOpen(col)
  }
  useEffect(() => {
    if (!indexOpen) return
    const close = () => setIndexOpen(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [indexOpen])
  const [versionQuery, setVersionQuery] = useState('')
  const [browseVersions, setBrowseVersions] = useState<{ id: number; name: string; abbreviation: string; language_tag?: string }[]>([])

  // The user's curated set: pinned translations + preferred browse language.
  // These (plus probe-verified versions) are the bright primary stars; the
  // rest of the catalog stays hidden until the camera dives into the field.
  const [pinnedIds, setPinnedIds] = useState<number[]>(() => getPinnedVersionIds(userId))
  // Translations the user has actually read in — their cross stars glow
  // warm while unread ones stay cool sepia.
  const [readVersionIds, setReadVersionIds] = useState<number[]>(() => getReadVersionIds(userId))
  const [browseLangPref, setBrowseLangPref] = useState(() => getVersionBrowseLanguagePreference(userId))
  // Escape hatch from the curated sky — the All chip floods the field with
  // the full catalog until toggled back.
  const [showAllVersions, setShowAllVersions] = useState(false)
  // Version-id of the star the user armed "Compare translations" from; the
  // next version star they tap becomes the compare peer.
  const [compareBaseId, setCompareBaseId] = useState<number | null>(null)
  // Translation-family arcs in the version field — user-toggleable.
  const [showPairLinks, setShowPairLinks] = useState(() => {
    try {
      return localStorage.getItem('wayfinder:pairLinks') !== '0'
    } catch {
      return true
    }
  })
  useEffect(() => {
    setPinnedIds(getPinnedVersionIds(userId))
    setReadVersionIds(getReadVersionIds(userId))
    setBrowseLangPref(getVersionBrowseLanguagePreference(userId))
  }, [userId])
  useEffect(() => {
    const syncPins = () => setPinnedIds(getPinnedVersionIds(userId))
    const syncLang = () => setBrowseLangPref(getVersionBrowseLanguagePreference(userId))
    const syncRead = () => setReadVersionIds(getReadVersionIds(userId))
    window.addEventListener(VERSION_PINNED_CHANGED_EVENT, syncPins)
    window.addEventListener(VERSION_BROWSE_LANGUAGE_CHANGED_EVENT, syncLang)
    window.addEventListener(VERSION_READ_CHANGED_EVENT, syncRead)
    return () => {
      window.removeEventListener(VERSION_PINNED_CHANGED_EVENT, syncPins)
      window.removeEventListener(VERSION_BROWSE_LANGUAGE_CHANGED_EVENT, syncLang)
      window.removeEventListener(VERSION_READ_CHANGED_EVENT, syncRead)
    }
  }, [userId])

  const browseBooks = useMemo(() => {
    const map = new Map<string, { id: string; name: string; chapters: Map<number, Verse[]> }>()
    for (const v of getAllVerses()) {
      if (!map.has(v.book)) map.set(v.book, { id: v.book, name: v.bookName, chapters: new Map() })
      const book = map.get(v.book)!
      if (!book.chapters.has(v.chapter)) book.chapters.set(v.chapter, [])
      book.chapters.get(v.chapter)!.push(v)
    }
    return [...map.values()]
      .map((b) => ({
        ...b,
        chapters: new Map(
          [...b.chapters.entries()]
            .sort((a, c) => a[0] - c[0])
            .map(([n, vs]) => [n, [...vs].sort((x, y) => x.verse - y.verse)] as [number, Verse[]]),
        ),
      }))
      .sort((a, b) => canonicalBookIndex(a.id) - canonicalBookIndex(b.id))
  }, [])

  const verseById = useMemo(() => new Map(getAllVerses().map((v) => [v.id, v])), [])
  // "John.3.16"-style lookup — character events carry PassageMatches (book
  // *name* + chapter + verse), this resolves them to real verse objects.
  const verseByRef = useMemo(() => new Map(getAllVerses().map((v) => [`${v.bookName}.${v.chapter}.${v.verse}`, v])), [])
  // Read-progress tinting — verses carrying any user mark (memory, bookmark,
  // highlight, note) or visited in this session glow warm; unvisited verses
  // cool to dusk so the field reads as a personal progress map.
  const markedVerseIds = useMemo(() => {
    const s = new Set<string>()
    memories?.forEach((m) => s.add(m.verseId))
    bookmarks?.forEach((b) => s.add(b.verseId))
    highlights?.forEach((h) => s.add(h.verseId))
    notes?.forEach((n) => s.add(n.verseId))
    return s
  }, [memories, bookmarks, highlights, notes])
  // Session footsteps — the chronological trail through visited verse stars,
  // drawn as dust in the constellation. Session-scoped: it survives tab
  // switches via sessionStorage and clears when the session ends.
  const [visitedSet, setVisitedSet] = useState<Set<string>>(() => new Set(savedBrowse?.visited ?? []))
  const [visitOrder, setVisitOrder] = useState<string[]>(savedBrowse?.visited ?? [])
  // Visit wall-clock times — footsteps interleave with marks & pins in the
  // unified trail list's Recent sort. Restored-from-save visits have no
  // stamp; they fall back to sequence order (reads as oldest).
  const visitTimesRef = useRef(new Map<string, number>())
  // Unified session path — every hop through the constellation: versions
  // (ver:id), books (book:id), chapters (ch:book.n), verses (v:id), and
  // embers (ember:id). Each level draws its own span of this one trail.
  const [pathOrder, setPathOrder] = useState<string[]>(savedBrowse?.path ?? [])
  const pathPush = useCallback((entry: string) => {
    setPathOrder((prev) => {
      if (prev[prev.length - 1] === entry) return prev
      const next = [...prev, entry]
      return next.length > 80 ? next.slice(next.length - 80) : next
    })
  }, [])
  // Trail visibility toggles — the session dust and the personal marks trail
  // are independently hideable from the footsteps menu.
  const [showSessionTrail, setShowSessionTrail] = useState(true)
  const [showMarksTrail, setShowMarksTrail] = useState(true)
  const [trailMenuOpen, setTrailMenuOpen] = useState(false)
  // Unified trail list sort — footsteps, marks, and pins share one list.
  const [trailSort, setTrailSort] = useState<'recent' | 'scripture' | 'kind'>('recent')
  // Click outside (or Esc) dismisses the trails menu — the wrap stops
  // pointerdown propagation so menu + toggle clicks never reach here.
  useEffect(() => {
    if (!trailMenuOpen) return
    const close = () => setTrailMenuOpen(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [trailMenuOpen])
  // Wayfinder pins — local scene markers, deliberately separate from the
  // saved-marks store so pinning never touches bookmarks or the mark trail.
  const [pins, setPins] = useState<WayfinderPin[]>(getPins)
  const [showPins, setShowPins] = useState(true)
  // Tap behavior: default is two-tap (first tap focuses the star and opens
  // its card, second tap drills in). The toggle flips it so a single tap
  // dives straight through — the "zoom past the star" feel.
  const [tapDrills, setTapDrills] = useState(() => {
    try {
      return window.localStorage.getItem('abide-wf-tap-drills') === '1'
    } catch {
      return false
    }
  })
  const toggleTapDrills = () => {
    setTapDrills((v) => {
      try {
        window.localStorage.setItem('abide-wf-tap-drills', v ? '0' : '1')
      } catch {}
      return !v
    })
  }
  const [pathNameOpen, setPathNameOpen] = useState(false)
  const [pathName, setPathName] = useState('')
  // Right-click menu on the constellation — actions for whatever star is
  // under the cursor: verse stops get sermon/reader actions, books &
  // chapters get drill-ins, ember satellites get select/copy.
  const [ctxMenu, setCtxMenu] = useState<{
    x: number
    y: number
    nodeId: string
    label: string
    verseId: string | null
  } | null>(null)
  const ctxDownRef = useRef({ x: 0, y: 0 })
  const sceneDivRef = useRef<HTMLDivElement>(null)
  // Native listeners — drei Html portals (ember dots, avatars, star labels)
  // live in R3F's own React root, so React's delegated onContextMenu on this
  // div never fires for them. A DOM-level listener catches every real
  // contextmenu that bubbles through the scene, portals included.
  useEffect(() => {
    const el = sceneDivRef.current
    if (!el) return
    const onDown = (e: PointerEvent) => {
      if (e.button === 2) ctxDownRef.current = { x: e.clientX, y: e.clientY }
    }
    const onCtx = (e: MouseEvent) => {
      e.preventDefault()
      // Right-drag orbits/pans — only a stationary right-click opens the menu.
      const d = ctxDownRef.current
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return
      // Direct hit first (portal elements carry data-wf-node), hover second.
      const hitId =
        (e.target as HTMLElement | null)?.closest?.('[data-wf-node]')?.getAttribute('data-wf-node') ??
        browseLiveRef.current.hoverId
      const node = hitId ? browseLiveRef.current.nodes.find((n) => n.id === hitId) : null
      if (!node || !hitId) return
      const verseId =
        node.verse?.id ??
        node.jumpVerseId ??
        (hitId.startsWith('browse-v-')
          ? hitId.slice('browse-v-'.length)
          : hitId.startsWith('browse-sat-ref-')
            ? hitId.slice('browse-sat-ref-'.length)
            : null)
      const v = verseId ? findVerse(verseId) : undefined
      setCtxMenu({
        x: e.clientX,
        y: e.clientY,
        nodeId: hitId,
        verseId: v ? verseId : null,
        label: node.label ?? (v ? `${v.bookName} ${v.chapter}:${v.verse}` : hitId),
      })
    }
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('contextmenu', onCtx)
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('contextmenu', onCtx)
    }
  }, [])
  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [ctxMenu])
  const removeVisit = (vid: string) => {
    setVisitOrder((prev) => prev.filter((v) => v !== vid))
    setVisitedSet((prev) => {
      if (!prev.has(vid)) return prev
      const s = new Set(prev)
      s.delete(vid)
      return s
    })
  }
  const clearSessionTrail = () => {
    setVisitOrder([])
    setPathOrder([])
    setVisitedSet(new Set())
    setBrowseTrail([])
    saveBrowsePosition(userId, {
      versionLevel: browseVersionLevel,
      book: browseBook,
      chapter: browseChapter,
      selectedId: browseSelectedId?.startsWith('browse-sat-') ? null : browseSelectedId,
      trail: [],
      visited: [],
      path: [],
      ember: emberDrill,
    })
  }

  // Guided-journey state is hoisted above the layout memo — a journey
  // preview mutes the stars it doesn't touch and reframes the camera.
  const [activeJourneyId, setActiveJourneyId] = useState<string | null>(null)
  const [guidedIndex, setGuidedIndex] = useState(0)
  const [guidedPlaying, setGuidedPlaying] = useState(false)
  const [guidedStarted, setGuidedStarted] = useState(false)

  // Saved paths — user-authored dust trails through scripture (sermon
  // building, study plans). Persisted locally per user; each becomes a full
  // journey with the same preview/player/trail machinery as the curated ones.
  const [savedPaths, setSavedPaths] = useState(() => loadSavedPaths(userId))
  useEffect(() => setSavedPaths(loadSavedPaths(userId)), [userId])
  const savedJourneys = useMemo<GuidedJourney[]>(
    () =>
      savedPaths
        .map((p) => journeyFromVerseIds(`path-${p.id}`, p.name, 'Your saved path', p.verseIds))
        .filter((j) => j.stops.length > 0),
    [savedPaths],
  )
  // A trail handed in from the Forge becomes a first-class journey — same
  // preview, dust, waypoints, and player as everything else.
  const externalJ = useMemo(
    () =>
      externalJourney && externalJourney.verseIds.length > 0
        ? journeyFromVerseIds(externalJourney.id, externalJourney.name, 'Sermon trail — from the Forge', externalJourney.verseIds)
        : null,
    [externalJourney],
  )
  // The user's own marks as a playable journey — same preview/dust/player
  // machinery as the curated tours, so it flies through the real
  // constellation instead of a detached waypoint ring.
  const marksJourney = useMemo(
    () =>
      journeyStops.length > 0
        ? journeyFromVerseIds(MARKS_JOURNEY_ID, 'My Journey', 'Your marks through scripture', journeyStops.map((s) => s.verse.id))
        : null,
    [journeyStops],
  )
  const allJourneys = useMemo(
    () => [...GUIDED_JOURNEYS, ...savedJourneys, ...(marksJourney ? [marksJourney] : []), ...(externalJ ? [externalJ] : [])],
    [savedJourneys, marksJourney, externalJ],
  )
  // A fresh trail arriving from the Forge opens in preview immediately.
  useEffect(() => {
    if (externalJ) previewJourney(externalJ.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalJ])
  const activeJourney = useMemo(() => allJourneys.find((j) => j.id === activeJourneyId) ?? null, [allJourneys, activeJourneyId])
  const savePath = (name: string) => {
    const trimmed = name.trim()
    if (!trimmed || visitOrder.length < 2) return
    const next = [
      ...savedPaths.filter((p) => p.name !== trimmed),
      // Saved paths carry verses only — ember stops are wayfinder-side
      // context, not scripture stops.
      { id: `${Date.now()}`, name: trimmed, verseIds: visitOrder.filter((v) => !v.startsWith('ember:')) },
    ]
    setSavedPaths(next)
    persistSavedPaths(userId, next)
  }
  const deleteSavedJourney = (journeyId: string) => {
    const pid = journeyId.slice('path-'.length)
    const next = savedPaths.filter((p) => p.id !== pid)
    setSavedPaths(next)
    persistSavedPaths(userId, next)
    if (activeJourneyId === journeyId) endJourney()
  }

  // Every hop through the constellation joins the unified path — the
  // version used, the book entered, the chapter opened, the verse or ember
  // inspected. Consecutive repeats don't re-record.
  useEffect(() => {
    const id = readerVersion?.id
    if (id != null) pathPush(`ver:${id}`)
  }, [readerVersion?.id, pathPush])
  useEffect(() => {
    if (browseBook) pathPush(`book:${browseBook}`)
  }, [browseBook, pathPush])
  useEffect(() => {
    if (browseBook && browseChapter != null) pathPush(`ch:${browseBook}.${browseChapter}`)
  }, [browseBook, browseChapter, pathPush])

  useEffect(() => {
    if (browseSelectedId?.startsWith('browse-v-')) {
      const vid = browseSelectedId.slice('browse-v-'.length)
      pathPush(`v:${vid}`)
      visitTimesRef.current.set(vid, Date.now())
      setVisitedSet((prev) => (prev.has(vid) ? prev : new Set(prev).add(vid)))
      setVisitOrder((prev) => {
        const next = prev.filter((v) => v !== vid)
        next.push(vid)
        return next.length > 60 ? next.slice(next.length - 60) : next
      })
    } else if (browseSelectedId?.startsWith('ember-v-')) {
      // Story stops inside an ember constellation count as verse visits —
      // they join the trail the same as a chapter-field verse tap.
      const vid = browseSelectedId.slice('ember-v-'.length)
      pathPush(`v:${vid}`)
      visitTimesRef.current.set(vid, Date.now())
      setVisitedSet((prev) => (prev.has(vid) ? prev : new Set(prev).add(vid)))
      setVisitOrder((prev) => {
        const next = prev.filter((v) => v !== vid)
        next.push(vid)
        return next.length > 60 ? next.slice(next.length - 60) : next
      })
    } else if (browseSelectedId?.startsWith('browse-sat-') || browseSelectedId?.startsWith('ember-sun-')) {
      // Ember visits join the session trail — inspecting a person, place, or
      // linked verse is part of the path you walked, marked with a ✦.
      const key = `ember:${browseSelectedId}`
      pathPush(key)
      visitTimesRef.current.set(key, Date.now())
      setVisitOrder((prev) => {
        const next = prev.filter((v) => v !== key)
        next.push(key)
        return next.length > 60 ? next.slice(next.length - 60) : next
      })
    }
  }, [browseSelectedId, pathPush])
  // Prefetch the selected verse's ember data — wiki summaries/portraits warm
  // in the shared cache, so hovering a person or place ember is instant.
  useEffect(() => {
    const vid = browseSelectedId?.startsWith('browse-v-')
      ? browseSelectedId.slice('browse-v-'.length)
      : browseSelectedId?.startsWith('browse-sat-')
        ? emberParentRef.current?.slice('browse-v-'.length)
        : null
    if (!vid) return
    const v = verseById.get(vid)
    if (!v) return
    getCharactersForVerse(v, 3).forEach((c) => { void fetchWikiSummary(c.id, c.name) })
    getPlacesForVerse(v, 2).forEach((p) => { void fetchWikiSummary(undefined, p.name) })
  }, [browseSelectedId, verseById])

  // Position cache — every star's last-known position at its own level,
  // recorded every layout. Feeds the faint ghost dust and the deep trail
  // spans that sit behind the current plane.
  const posCacheRef = useRef(new Map<string, { x: number; y: number; z: number }>())
  // A drilled-into ember: a person or place star opens its own
  // constellation of the verses that mention it.
  // Restored along with the book/chapter it lives in — a map/reader round-trip
  // reopens the same ember constellation rather than landing back at its chapter.
  const [emberDrill, setEmberDrill] = useState<{ kind: 'per' | 'plc'; id: string } | null>(
    savedBrowse?.book != null && savedBrowse?.chapter != null ? (savedBrowse.ember ?? null) : null,
  )
  // Ordered story stops for the open ember constellation — the ring the
  // story stepper walks without leaving the field.
  const emberStoryStops = useMemo(() => {
    if (!emberDrill) return [] as string[]
    if (emberDrill.kind === 'per') {
      const char = getCharacter(emberDrill.id)
      if (!char) return []
      const ids: string[] = []
      for (const stop of getCharacterPath(char)) {
        const p = stop.event.passages[0]
        if (!p) continue
        const v = verseByRef.get(`${p.book}.${p.startChapter}.${p.startVerse ?? 1}`)
        if (v && !ids.includes(v.id)) ids.push(v.id)
      }
      return ids
    }
    const place = getPlace(emberDrill.id)
    return place ? getPassagesForPlace(place, getAllVerses(), 18).map((v) => v.id) : []
  }, [emberDrill, verseByRef])
  // Navigating to a different book/chapter anywhere (search, trails, rail)
  // closes an open ember constellation — it belongs to its parent chapter.
  // Mount is skipped so a restored emberDrill survives the first pass.
  const emberClearMounted = useRef(false)
  useEffect(() => {
    if (!emberClearMounted.current) {
      emberClearMounted.current = true
      return
    }
    setEmberDrill(null)
  }, [browseBook, browseChapter])
  // Remembers which verse owns the current ember ring — a `browse-sat-*`
  // selection doesn't name its parent, so the ring would otherwise vanish
  // the moment an ember was tapped.
  const emberParentRef = useRef<string | null>(null)
  if (browseSelectedId?.startsWith('browse-v-')) emberParentRef.current = browseSelectedId
  else if (!browseSelectedId?.startsWith('browse-sat-')) emberParentRef.current = null

  const browseVerses = useMemo(() => {
    if (!browseBook || browseChapter === null) return [] as Verse[]
    return browseBooks.find((b) => b.id === browseBook)?.chapters.get(browseChapter) ?? []
  }, [browseBook, browseChapter, browseBooks])

  // Versions in the sky: only the user's browse language, their pins, and
  // the active translation — everything else is reached through the search
  // dropdown (picking one makes it active, which lands it in the sky too).
  const resolvedBrowseLanguage = resolveVersionBrowseLanguagePreference(browseLangPref, language)
  const displayBrowseVersions = useMemo(() => {
    const list = browseVersions.length
      ? browseVersions
      : readerVersion
        ? [{ ...readerVersion, language_tag: undefined as string | undefined }]
        : []
    const pinned = new Set(pinnedIds)
    // Pin slots 1,2,3 default to KJV, NIV, TPT — user pins rank ahead in
    // pin order, then unpinned defaults backfill the top slots. The active
    // version no longer rotates itself to the crown.
    const pinOrder = [...pinnedIds, ...VERSION_PIN_DEFAULTS.filter((id) => !pinned.has(id))]
    const rankOf = new Map(pinOrder.map((id, i) => [id, i]))
    return list.map((v) => {
      const tag = (v.language_tag ?? '').toLowerCase().trim()
      const base = tag.split('-')[0]
      const langMatch = !resolvedBrowseLanguage || (!!tag && (tag === resolvedBrowseLanguage || base === resolvedBrowseLanguage))
      const pinnedOrActive = pinned.has(v.id) || v.id === readerVersion?.id
      // Probe-verified translations stay in the sky too — they're the ones
      // guaranteed to open into books.
      return { ...v, pinned: pinned.has(v.id), pinRank: rankOf.get(v.id) ?? Number.MAX_SAFE_INTEGER, shown: pinnedOrActive || langMatch || WORKING_VERSION_IDS.includes(v.id) }
    })
  }, [browseVersions, readerVersion, pinnedIds, resolvedBrowseLanguage])

  // Selection only matters to the layout at the verse level (satellite
  // embers). Everywhere else a tap must not rebuild the whole field.
  const emberSelectionDep = browseChapter !== null ? browseSelectedId : null

  // Node object identity cache — a selection rebuild makes a new ARRAY
  // (satellites spawn/despawn), but identical objects keep labels mounted,
  // keep the camera's selectedNode dep stable, and keep the instanced pick
  // mesh from re-uploading 150 matrices on every tap.
  const browseNodeCacheRef = useRef(new Map<string, NetworkNode>())



  // Constellation browse layout — four zoom levels of scattered stars:
  // versions → books (OT/NT as two galactic regions) → chapters → verses.
  // Positions use a deterministic hash so the field is stable across renders.
  // `rings` are the guide circles drawn under the field — one per ordinal
  // ring so the canonical ordering is visible at a glance.
  const browseLayout = useMemo<{ nodes: NetworkNode[]; rings: { x: number; y: number; z: number; r: number }[]; beams: { a: [number, number, number]; b: [number, number, number] }[]; sunId: string | null }>(() => {
    const rings: { x: number; y: number; z: number; r: number }[] = []
    const beams: { a: [number, number, number]; b: [number, number, number] }[] = []
    const rand = (seed: number) => {
      const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
      return x - Math.floor(x)
    }
    // Concentric ordinal rings — order you can learn inside a starfield.
    // Every ring starts its sequence at 12 o'clock and fills clockwise with
    // fixed angular slots: earlier items sit nearer the top of nearer rings,
    // and a partially-filled outer ring visibly ends the sequence. Light
    // jitter keeps the constellation feel.
    const orderedRings = (n: number, cx: number, cy: number, cz: number, rIn: number, step: number, spacing: number, flatten: number, seed: number) => {
      const START = Math.PI / 2
      const pts: { x: number; y: number; z: number }[] = []
      const radii: number[] = []
      const ringInfo: { r: number; cap: number; count: number }[] = []
      let i = 0
      let k = 0
      while (i < n) {
        const r = rIn + k * step
        radii.push(r)
        const cap = Math.max(6, Math.floor((2 * Math.PI * r) / spacing))
        const count = Math.min(cap, n - i)
        ringInfo.push({ r, cap, count })
        for (let j = 0; j < count; j++) {
          const th = START - (j / cap) * Math.PI * 2 + (rand(seed + i * 7.3 + 1) - 0.5) * 0.16
          const rr = r + (rand(seed + i * 13.1) - 0.5) * step * 0.3
          pts.push({
            x: cx + Math.cos(th) * rr,
            y: cy + Math.sin(th) * rr,
            z: cz + (rand(seed + i * 3.7 + 2) - 0.5) * step * flatten,
          })
          i++
        }
        k++
      }
      return { pts, radii, ringInfo }
    }
    const nodes: NetworkNode[] = []
    // The level's sun anchors the end of the sky-trail arc each hop draws.
    let sunId: string | null = null
    const push = (id: string, kind: NetworkNode['kind'], label: string, detail: string, x: number, y: number, z: number, size: number, verse?: Verse, kindLabel?: string, muted?: boolean, hidden?: boolean, wikiId?: string, parentId?: string) => {
      nodes.push({ id, kind, label, detail, x, y, z, size, verse, kindLabel, muted, hidden, wikiId, parentId })
    }
    // Read-progress: marked or session-visited stars glow warm, unvisited
    // verses cool — the map shows where you've been in the Word.
    const selVerseForTint = emberSelectionDep?.startsWith('browse-v-') ? emberSelectionDep.slice('browse-v-'.length) : null
    const isVisited = (id: string) => markedVerseIds.has(id) || visitedSet.has(id) || id === selVerseForTint
    const warmTint: RgbTuple = theme === 'light' ? [135, 80, 15] : [255, 208, 110]
    const coolTint: RgbTuple = theme === 'light' ? [105, 95, 78] : [168, 158, 140]

    if (!browseBook && browseVersionLevel) {
      // Level 0 — the user's translations. The curated set renders as a
      // Latin cross: the top of the vertical beam is the pinned/active
      // version, the stem fills downward, and the arms cross a third down.
      // The All toggle is too large for a cross — it keeps ordinal rings.
      const shown = showAllVersions ? displayBrowseVersions : displayBrowseVersions.filter((v) => v.shown)
      const ordered = shown.length ? [...shown].sort((a, b) => a.pinRank - b.pinRank) : displayBrowseVersions
      const useCross = !showAllVersions && ordered.length >= 8 && ordered.length <= 60
      const lay = useCross
        ? (() => {
            const s = 18
            const n = ordered.length
            // Arm points must be EVEN — they alternate left/right from the
            // stem, so an odd count leaves one arm a star short (30 stars
            // gave 5 left / 4 right, with WMBBE stranded at the left tip).
            const nH = 2 * Math.max(2, Math.round(n * 0.15))
            const nV = n - nH
            const vSpan = (nV - 1) * s
            const yTop = 50 + vSpan / 2
            const iX = Math.max(1, Math.floor(nV / 3))
            const yCross = yTop - iX * s
            const pts: { x: number; y: number; z: number }[] = []
            for (let i = 0; i < nV; i++) pts.push({ x: 50, y: yTop - i * s, z: 30 })
            for (let j = 0; j < nH; j++) {
              const side = j % 2 === 0 ? -1 : 1
              const k = Math.floor(j / 2) + 1
              pts.push({ x: 50 + side * k * s, y: yCross, z: 30 })
            }
            // No jitter at all — every star lands exactly on the beam/arm so
            // the cross stays geometrically straight under any projection.
            // Faint spacer below the stem: the fit view frames the field's
            // bounding box, so extending it downward lifts the cross's base
            // clear of the version rail at the bottom of the screen.
            nodes.push({ id: 'browse-pad', kind: 'related', label: '', detail: '', x: 50, y: 50 - vSpan / 2 - 26, z: 30, size: 1, muted: true, tier: 'soft' })
            // Structural silhouette — faint beams tracing the stem and arms
            // so the field reads as one cross, drawn a touch past the end
            // stars. Geometry here stays identical; this only underlays it.
            const pad = s * 0.9
            const yStemTop = yTop + pad
            const yStemBot = yTop - (nV - 1) * s - pad
            const armL = 50 - Math.ceil(nH / 2) * s - pad
            const armR = 50 + Math.ceil(nH / 2) * s + pad
            beams.push({ a: [50, yStemTop, 28], b: [50, yStemBot, 28] })
            beams.push({ a: [armL, yCross, 28], b: [armR, yCross, 28] })
            return { pts, radii: [] as number[] }
          })()
        : orderedRings(Math.max(ordered.length, 1), 50, 50, 30, 26, 15, 15, 0.55, 59)
      rings.push(...lay.radii.map((r) => ({ x: 50, y: 50, z: 30, r })))
      // Every version star reads uniformly: the abbreviation on top, the full
      // translation name on a second line — the whole identity is readable
      // without selecting it. The name also stays on `detail` so cards show it.
      const vq = versionQuery.trim().toLowerCase()
      const readSet = new Set(readVersionIds)
      ordered.forEach((v, i) => {
        const p = lay.pts[i]
        push(`browse-ver-${v.id}`, 'theme', v.abbreviation, v.name, p.x, p.y, p.z, 104, undefined, 'Translation')
        const node = nodes[nodes.length - 1]
        // Fixed-size pill under every version star keeps the cross uniform.
        node.uniformLabel = true
        if (v.name && v.name !== v.abbreviation) node.labelSub = v.name
        node.glowScale = 1.4
        // Read-progress tinting: versions the user has opened glow warm,
        // unread ones stay cooler sepia. The ACTIVE version blazes —
        // highlighted so it's findable at a glance.
        node.tint = readSet.has(v.id) ? warmTint : coolTint
        if (v.id === readerVersion?.id) {
          node.glowScale = 2.8
          node.tint = theme === 'dark' ? [255, 214, 110] : [150, 96, 18]
        }
        if (vq) {
          const hit = v.name.toLowerCase().includes(vq) || v.abbreviation.toLowerCase().includes(vq)
          if (!hit) node.muted = true
          else node.glowScale = 2.0
        }
      })
    } else if (!browseBook) {
      // Level 1 — books: Old Testament rings left, New Testament rings right.
      // Canonical order winds outward: Genesis starts the OT's inner ring,
      // Matthew starts the NT's — Malachi and Revelation close the last rings.
      // During a journey preview every star outside the journey's scope dims,
      // so the prefab'd trail reads as the map's subject.
      const previewBooks = activeJourney && !guidedStarted ? new Set(activeJourney.stops.map((s) => s.verseId.split('.')[0])) : null
      push('browse-region-ot', 'theme', 'OLD TESTAMENT', '39 books', -35, 132, 12, 40, undefined, 'Section', previewBooks ? true : undefined)
      push('browse-region-nt', 'theme', 'NEW TESTAMENT', '27 books', 145, 118, 14, 40, undefined, 'Section', previewBooks ? true : undefined)
      const ot = orderedRings(39, -25, 50, 30, 26, 15, 15, 0.5, 11)
      const nt = orderedRings(27, 135, 50, 30, 22, 15, 15, 0.5, 23)
      rings.push(
        ...ot.radii.map((r) => ({ x: -25, y: 50, z: 30, r })),
        ...nt.radii.map((r) => ({ x: 135, y: 50, z: 30, r })),
      )
      // Genre bands: books keep canonical ring order (genres are contiguous
      // arcs of it), each tinted by band and sized by chapter count — Psalms
      // dwarfs Jude at a glance. A section label floats at each band's
      // centroid, in the empty interior of its arc.
      const maxCh = Math.max(1, ...browseBooks.map((b) => b.chapters.size))
      const bandAcc = new Map<string, { x: number; y: number; n: number }>()
      browseBooks.forEach((b, i) => {
        const p = i >= 39 ? nt.pts[i - 39] : ot.pts[i]
        const genre = BOOK_GENRES.find((g) => i >= g.from && i <= g.to) ?? BOOK_GENRES[BOOK_GENRES.length - 1]
        const acc = bandAcc.get(genre.name) ?? { x: 0, y: 0, n: 0 }
        acc.x += p.x
        acc.y += p.y
        acc.n += 1
        bandAcc.set(genre.name, acc)
        const size = 46 + 64 * Math.sqrt(b.chapters.size / maxCh)
        const marks = [...b.chapters.values()].reduce((n, vs) => n + vs.filter((v) => markedVerseIds.has(v.id)).length, 0)
        push(`browse-book-${b.id}`, 'book', b.name, `${b.chapters.size} chapters · ${genre.name}${marks ? ` · ${marks} marks` : ''}`, p.x, p.y, p.z, size, undefined, 'Book')
        nodes[nodes.length - 1].tint = genre.tint[theme]
        if (marks) nodes[nodes.length - 1].glowScale = 1.3
        if (previewBooks && !previewBooks.has(b.id)) nodes[nodes.length - 1].muted = true
      })
      bandAcc.forEach((acc, name) => {
        push(`browse-genre-${name.toLowerCase().replace(/\W+/g, '-')}`, 'theme', name.toUpperCase(), 'Genre', acc.x / acc.n, acc.y / acc.n, 8, 20, undefined, 'Section', true)
      })
    } else if (browseChapter === null) {
      // Level 2 — the book as sun, chapters spiraling out in chapter order.
      const book = browseBooks.find((b) => b.id === browseBook)
      if (book) {
        sunId = `browse-sun-${book.id}`
        // During a journey preview, chapters the route doesn't touch dim to
        // whispers — the stops read as the bright thread through the book.
        const previewChs = activeJourney && !guidedStarted ? new Set(activeJourney.stops.map((s) => s.verseId.split('.').slice(0, 2).join('.'))) : null
        // Pinned verses stay visible without drilling — a pin ember orbits
        // the chapter star that holds it until the verse is unpinned.
        const pinsByChapter = new Map<number, Verse[]>()
        if (showPins) pins.forEach((b) => {
          const v = verseById.get(b.verseId)
          if (!v || v.book !== book.id) return
          const arr = pinsByChapter.get(v.chapter) ?? []
          if (arr.length < 8) arr.push(v)
          pinsByChapter.set(v.chapter, arr)
        })
        push(`browse-sun-${book.id}`, 'book', book.name, `${book.chapters.size} chapters`, 50, 50, 30, 150, undefined, 'Book')
        const chs = [...book.chapters.entries()]
        // Ordinal rings: chapter 1 starts the inner ring, later chapters fill
        // outward — the inner radius keeps them clear of the book-sun's glow.
        const chLayout = orderedRings(chs.length, 50, 50, 30, 30, 16, 15, 0.5, 31)
        rings.push(...chLayout.radii.map((r) => ({ x: 50, y: 50, z: 30, r })))
        chs.forEach(([ch, verses], i) => {
          const p = chLayout.pts[i]
          const visitedCount = verses.filter((v) => isVisited(v.id)).length
          push(`browse-ch-${book.id}-${ch}`, 'chapter', `${book.name} ${ch}`, `${verses.length} verses${visitedCount ? ` · ${visitedCount} visited` : ''}`, p.x, p.y, p.z, 46, undefined, 'Chapter')
          if (visitedCount) {
            nodes[nodes.length - 1].tint = warmTint
            nodes[nodes.length - 1].glowScale = 1.3
          }
          if (previewChs && !previewChs.has(`${book.id}.${ch}`)) nodes[nodes.length - 1].muted = true
          const pins = pinsByChapter.get(ch)
          pins?.forEach((pv, pi) => {
            const th = (pi / pins.length) * Math.PI * 2 - Math.PI / 2
            // Orbit 11 clears the chapter star's glow + pick proxy, z+4
            // lifts the pin above the ring plane like verse satellites.
            push(`browse-pin-${pv.id}`, 'related', `${pv.chapter}:${pv.verse}`, `Pinned — ${pv.bookName} ${pv.chapter}:${pv.verse}`, p.x + Math.cos(th) * 11, p.y + Math.sin(th) * 11, p.z + 4, 16, pv, 'Pinned')
            const pin = nodes[nodes.length - 1]
            pin.parentId = `browse-ch-${book.id}-${ch}`
            pin.tint = warmTint
            pin.glowScale = 1.5
          })
        })
      }
    } else if (emberDrill) {
      // Ember level — a person/place star expanded into its own
      // constellation: the ember as sun, ringed by the verses of its story.
      const char = emberDrill.kind === 'per' ? getCharacter(emberDrill.id) : undefined
      const place = emberDrill.kind === 'plc' ? getPlace(emberDrill.id) : undefined
      const book = browseBooks.find((b) => b.id === browseBook)
      const parentName = book ? `${book.name} ${browseChapter}` : 'chapter'
      push('ember-back', 'theme', `‹ ${parentName}`, 'Back to chapter', 50, 104, 30, 40, undefined, 'Chapter')
      if (char) {
        sunId = `ember-sun-per-${char.id}`
        push(`ember-sun-per-${char.id}`, 'person', char.name, `${char.era}${char.approxDateRange ? ` · ${char.approxDateRange}` : ''}`, 50, 50, 30, 150, undefined, 'Person', undefined, undefined, char.id)
        const stops: { v: Verse; tag: string }[] = []
        for (const stop of getCharacterPath(char)) {
          const p = stop.event.passages[0]
          if (!p) continue
          const v = verseByRef.get(`${p.book}.${p.startChapter}.${p.startVerse ?? 1}`)
          if (v && !stops.some((s) => s.v.id === v.id)) stops.push({ v, tag: stop.event.label })
        }
        const lay = orderedRings(stops.length, 50, 50, 30, 34, 17, 15, 0.5, 71)
        rings.push(...lay.radii.map((r) => ({ x: 50, y: 50, z: 30, r })))
        stops.forEach((s, i) => {
          const p = lay.pts[i]
          push(`ember-v-${s.v.id}`, 'stop', `${s.v.bookName} ${s.v.chapter}:${s.v.verse}`, `${s.tag} — ${s.v.text}`, p.x, p.y, p.z, 40, s.v, 'Story stop')
          nodes[nodes.length - 1].tint = isVisited(s.v.id) ? warmTint : coolTint
        })
      } else if (place) {
        sunId = `ember-sun-plc-${place.id}`
        push(`ember-sun-plc-${place.id}`, 'place', place.name, place.region ? `${place.region} · Place` : 'Place', 50, 50, 30, 150, undefined, 'Place')
        const vss = getPassagesForPlace(place, getAllVerses(), 18)
        const lay = orderedRings(vss.length, 50, 50, 30, 34, 17, 15, 0.5, 73)
        rings.push(...lay.radii.map((r) => ({ x: 50, y: 50, z: 30, r })))
        vss.forEach((v, i) => {
          const p = lay.pts[i]
          push(`ember-v-${v.id}`, 'stop', `${v.bookName} ${v.chapter}:${v.verse}`, v.text, p.x, p.y, p.z, 40, v, 'Verse')
          nodes[nodes.length - 1].tint = isVisited(v.id) ? warmTint : coolTint
        })
      }
    } else {
      // Level 3 — the chapter as sun, verses spiraling out in verse order.
      const book = browseBooks.find((b) => b.id === browseBook)
      sunId = `browse-cc-${browseBook}-${browseChapter}`
      push(
        `browse-cc-${browseBook}-${browseChapter}`,
        'chapter',
        book ? `${book.name} ${browseChapter}` : `Chapter ${browseChapter}`,
        `${browseVerses.length} verses`,
        50, 50, 30, 110, undefined, 'Chapter',
      )
      const vLayout = orderedRings(browseVerses.length, 50, 50, 30, 22, 13, 13, 0.5, 47)
      rings.push(...vLayout.radii.map((r) => ({ x: 50, y: 50, z: 30, r })))
      // Preview at verse level: verses the route doesn't touch dim — the
      // stops alone carry the glow.
      const previewVerses = activeJourney && !guidedStarted ? new Set(activeJourney.stops.map((s) => s.verseId)) : null
      // Pinned verses keep a permanent gold card here — without the marker
      // the pin was invisible at this level and "disappeared" the moment the
      // selection moved on.
      const pinnedVerseIds = showPins ? new Set(pins.map((b) => b.verseId)) : new Set<string>()
      browseVerses.forEach((v, i) => {
        const p = vLayout.pts[i]
        const pinned = pinnedVerseIds.has(v.id)
        push(`browse-v-${v.id}`, 'stop', `${pinned ? '📌 ' : ''}${v.bookName} ${v.chapter}:${v.verse}`, v.text, p.x, p.y, p.z, 36, v, pinned ? 'Pinned' : 'Verse')
        nodes[nodes.length - 1].tint = isVisited(v.id) || pinned ? warmTint : coolTint
        if (isVisited(v.id)) nodes[nodes.length - 1].glowScale = 1.35
        if (pinned) nodes[nodes.length - 1].glowScale = 1.55
        if (previewVerses && !previewVerses.has(v.id)) nodes[nodes.length - 1].muted = true
      })
      // Chapter hop stars in the ring's open slots — "previous" sits one slot
      // before verse 1, "next" fills the first empty slot after the last
      // verse, exactly where the sequence would continue.
      const inner = vLayout.ringInfo[0]
      const lastRing = vLayout.ringInfo[vLayout.ringInfo.length - 1]
      const chsForNav = book ? [...book.chapters.keys()] : []
      const chIdx = browseChapter !== null ? chsForNav.indexOf(browseChapter) : -1
      const START = Math.PI / 2
      if (inner && chIdx > 0) {
        const th = START + (1 / inner.cap) * Math.PI * 2
        push(`browse-chnav-${chsForNav[chIdx - 1]}`, 'theme', `‹ Ch ${chsForNav[chIdx - 1]}`, 'Previous chapter', 50 + Math.cos(th) * inner.r, 50 + Math.sin(th) * inner.r, 30, 40, undefined, 'Chapter')
      }
      if (lastRing && chIdx >= 0 && chIdx < chsForNav.length - 1) {
        const full = lastRing.count >= lastRing.cap
        const navR = full ? lastRing.r + 13 : lastRing.r
        const navSlot = full ? 0 : lastRing.count
        const th = START - (navSlot / lastRing.cap) * Math.PI * 2
        push(`browse-chnav-${chsForNav[chIdx + 1]}`, 'theme', `Ch ${chsForNav[chIdx + 1]} ›`, 'Next chapter', 50 + Math.cos(th) * navR, 50 + Math.sin(th) * navR, 30, 40, undefined, 'Chapter')
      }

      // Satellite embers: when a verse is selected, a small ring of tiny
      // muted stars orbits it — people, places, and vote-ranked connected
      // verses. Cross-references are followable (dive or Enter ▸ jumps you
      // to that book/chapter/verse anywhere in the Bible). The ring also
      // stays alive while one of its embers is selected — otherwise tapping
      // an ember deleted the ring it belonged to mid-tap.
      const selIdx = browseVerses.findIndex((v) => `browse-v-${v.id}` === (emberSelectionDep?.startsWith('browse-sat-') ? emberParentRef.current : emberSelectionDep))
      if (selIdx >= 0) {
        const sv = browseVerses[selIdx]
        const sp = vLayout.pts[selIdx]
        const sats: { id: string; kind: NetworkNode['kind']; label: string; detail: string; kindLabel: string; wikiId?: string }[] = []
        getCharactersForVerse(sv, 3).forEach((c) =>
          sats.push({ id: `browse-sat-per-${c.id}`, kind: 'person', label: c.name, detail: `${c.era}${c.approxDateRange ? ` · ${c.approxDateRange}` : ''}`, kindLabel: 'Person', wikiId: c.id }),
        )
        getPlacesForVerse(sv, 2).forEach((p) =>
          sats.push({ id: `browse-sat-plc-${p.id}`, kind: 'place', label: p.name, detail: p.region ? `${p.region} · Place` : 'Place', kindLabel: 'Place' }),
        )
        getCuratedCrossReferences(sv.id).forEach((r) => {
          const tv = verseById.get(r.verse)
          if (tv) sats.push({ id: `browse-sat-ref-${tv.id}`, kind: 'related', label: `${tv.bookName} ${tv.chapter}:${tv.verse}`, detail: tv.text, kindLabel: 'Linked verse' })
        })
        const shown = sats.slice(0, 9)
        shown.forEach((s, i) => {
          const th = (i / shown.length) * Math.PI * 2 - Math.PI / 2
          // Radius 11.5 clears the parent verse's pick proxy and glow, and
          // z+5 lifts embers above the verse plane so the parent star can
          // never swallow their taps or wash out their portrait.
          push(s.id, s.kind, s.label, s.detail, sp.x + Math.cos(th) * 11.5, sp.y + Math.sin(th) * 11.5, sp.z + 5, 26, undefined, s.kindLabel, true, undefined, s.wikiId, `browse-v-${sv.id}`)
        })
      }
    }

    // Substitute identical previous objects — the array itself must change
    // (ember ring spawns), but node objects that didn't change keep their
    // identity so labels, the pick mesh, and the camera flight don't churn.
    const cache = browseNodeCacheRef.current
    const stableNodes = nodes.map((n) => {
      const prev = cache.get(n.id)
      const keep = prev && sameNetworkNode(prev, n) ? prev : n
      cache.set(n.id, keep)
      return keep
    })
    if (cache.size > stableNodes.length + 64) {
      const live = new Set(stableNodes.map((n) => n.id))
      for (const key of cache.keys()) if (!live.has(key)) cache.delete(key)
    }
    return { nodes: stableNodes, rings, beams, sunId }
    // Selection only affects the verse-level satellite embers — gating the
    // dep keeps taps at other levels from rebuilding a 1.5k-node layout.
  }, [browseVersionLevel, browseBook, browseChapter, browseBooks, browseVerses, displayBrowseVersions, showAllVersions, emberSelectionDep, verseById, theme, markedVerseIds, visitedSet, activeJourney, guidedStarted, versionQuery, readVersionIds, emberDrill, readerVersion?.id, pins, showPins])
  const browseNodes = browseLayout.nodes
  const browseRings = browseLayout.rings
  const browseBeams = browseLayout.beams


  // Version list: prefer the reader's warmed IndexedDB cache, fall back to a
  // live fetch. Known-broken version ids are filtered out.
  const applyVersionCatalog = useCallback((
    items: {
      id?: number | string
      name?: string
      title?: string
      localized_title?: string
      abbreviation?: string
      localized_abbreviation?: string
      language_tag?: string | null
    }[],
  ) => {
    const seen = new Set<number>()
    // Same translation appearing under two ids (a YouVersion duplicate or a
    // synthetic extra) mustn't paint two stars — collapse on canonical
    // abbreviation (NIV11 = NIV, enggnv = GNV, …), first-in wins. Scoped to
    // language: the wildcard catalog carries a Thai "KJV" (175) and a Luo
    // "NLT" (2652) — those are different bibles, not the English KJV/NLT,
    // and must not crowd the real ones out of the sky.
    const seenAbbr = new Set<string>()
    const dedupeKey = (abbr: string, tag?: string | null) =>
      `${(tag ?? '').toLowerCase().split('-')[0]}:${canonVersionAbbr(abbr)}`
    const list = items
      .map((v) => ({
        id: Number(v.id),
        // Catalog entries carry title/localized_title — never a `name`
        // field, so without these fallbacks every star was labeled by
        // its abbreviation.
        name: String(v.name ?? v.localized_title ?? v.title ?? v.abbreviation ?? ''),
        // Uppercased so catalog drift ("kjv" vs "KJV") can't produce
        // differently-cased star labels or break the dedupe below.
        abbreviation: String(v.abbreviation ?? v.localized_abbreviation ?? v.name ?? '').toUpperCase(),
        language_tag: v.language_tag ? String(v.language_tag) : undefined,
      }))
      .filter((v) => Number.isFinite(v.id) && v.id !== 0 && v.abbreviation && !EXCLUDED_VERSION_IDS.includes(v.id))
      .filter((v) => !seen.has(v.id) && seen.add(v.id))
      .filter((v) => !seenAbbr.has(dedupeKey(v.abbreviation, v.language_tag)) && seenAbbr.add(dedupeKey(v.abbreviation, v.language_tag)))
    // Synthetic entries aren't in the YouVersion catalog but belong in the
    // sky too: bundled KJV, streamed NLT, and the API.Bible / bible-api.com
    // extras (NIV, CSB, NKJV, …). YouVersion entries populated seenAbbr
    // first, so they win abbreviation ties (they support highlights/sync);
    // a synthetic stand-in for an excluded/broken YouVersion entry still
    // appears since those never reach the list.
    for (const extra of [LOCAL_KJV_VERSION, LOCAL_NLT_VERSION, ...EXTRA_VERSIONS]) {
      if (seen.has(extra.id)) continue
      const abbr = String(extra.abbreviation ?? '').toUpperCase()
      const key = dedupeKey(abbr, extra.language_tag)
      if (!abbr || seenAbbr.has(key)) continue
      seenAbbr.add(key)
      list.push({
        id: extra.id,
        name: String(extra.localized_title ?? extra.title),
        abbreviation: abbr,
        language_tag: extra.language_tag ?? undefined,
      })
    }
    list.sort((a, b) => a.abbreviation.localeCompare(b.abbreviation))
    if (list.length) setBrowseVersions(list)
  }, [])
  useEffect(() => {
    if (browseVersions.length) return
    let cancelled = false
    loadVersionCatalog()
      .then((items) => { if (!cancelled) applyVersionCatalog(items) })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [browseVersions.length, applyVersionCatalog])
  // When another surface (e.g. the reader) completes a catalog fetch it
  // refreshes the shared cache — re-read so the sky picks it up live.
  useEffect(() => {
    const onUpdated = () => {
      getCachedData<BibleVersion[]>(ALL_VERSIONS_CACHE_KEY)
        .then((cached) => { if (cached?.length) applyVersionCatalog(cached) })
        .catch(() => {})
    }
    window.addEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(ALL_VERSIONS_CACHE_UPDATED_EVENT, onUpdated)
  }, [applyVersionCatalog])

  const filteredBrowseVersions = useMemo(() => {
    // English first — it's the default reading language; other languages
    // follow beneath it instead of drowning it out.
    const enFirst = (list: typeof displayBrowseVersions) =>
      [...list].sort((a, b) => {
        const ae = (a.language_tag ?? '').toLowerCase().startsWith('en') ? 0 : 1
        const be = (b.language_tag ?? '').toLowerCase().startsWith('en') ? 0 : 1
        return ae - be || a.abbreviation.localeCompare(b.abbreviation)
      })
    const q = versionQuery.trim().toLowerCase()
    if (!q) return enFirst(displayBrowseVersions).slice(0, 80)
    return enFirst(
      displayBrowseVersions.filter(
        (v) => v.abbreviation.toLowerCase().includes(q) || v.name.toLowerCase().includes(q),
      ),
    ).slice(0, 100)
  }, [displayBrowseVersions, versionQuery])

  // Where a journey stop anchors at the current level — its book star at the
  // Bible map, its chapter star inside a book, its verse star inside a
  // chapter. Null when the level can't host it (versions level, or a chapter
  // star outside the open book).
  const journeyAnchorId = (verseId: string): string | null => {
    if (browseVersionLevel) return null
    const [b, ch] = verseId.split('.')
    if (!browseBook) return `browse-book-${b}`
    if (browseChapter === null) return b === browseBook ? `browse-ch-${b}-${ch}` : null
    return `browse-v-${verseId}`
  }

  // The map's resting position: the constellation field (or the journey ring
  // while a journey is running — waypoints orbit around y≈34). During a
  // journey preview the focus is the journey's own centroid, so the camera
  // frames only the scope the tour actually covers.
  const graphFocus = useMemo(() => {
    if (activeJourney && !guidedStarted && !browseVersionLevel) {
      const ids = new Set(activeJourney.stops.map((s) => journeyAnchorId(s.verseId)).filter((x): x is string => !!x))
      let cx = 0
      let cy = 0
      let cz = 0
      let n = 0
      browseNodes.forEach((nd) => {
        if (ids.has(nd.id)) {
          cx += nd.x
          cy += nd.y
          cz += nd.z
          n++
        }
      })
      if (n) return { x: cx / n, y: cy / n, z: cz / n }
    }
    return { x: 50, y: 50, z: 30 }
  }, [activeJourney, guidedStarted, browseVersionLevel, browseBook, browseChapter, browseNodes])

  // Camera fit is scoped to the journey's anchor stars during preview —
  // the camera zooms in only as far as the route actually spans.
  const previewFitIds = useMemo(
    () =>
      activeJourney && !guidedStarted && !browseVersionLevel
        ? [...new Set(activeJourney.stops.map((s) => journeyAnchorId(s.verseId)).filter((x): x is string => !!x))]
        : undefined,
    [activeJourney, guidedStarted, browseVersionLevel, browseBook, browseChapter],
  )

  // Return trail: following a satellite ember (linked verse, map place)
  // pushes the current constellation spot so a Return chip can restore the
  // exact level + selection — the camera then flies back to the same star.
  const [browseTrail, setBrowseTrail] = useState<BrowseTrailEntry[]>(savedBrowse?.trail ?? [])
  useEffect(() => {
    // A satellite ember selection is transient — persist its parent verse so a
    // map round-trip restores the verse constellation with its ember ring,
    // not a dangling ember id whose parent the layout can't rediscover.
    const persistSelected = browseSelectedId?.startsWith('browse-sat-')
      ? emberParentRef.current
      : browseSelectedId
    saveBrowsePosition(userId, {
      versionLevel: browseVersionLevel,
      book: browseBook,
      chapter: browseChapter,
      selectedId: persistSelected,
      trail: browseTrail,
      visited: visitOrder,
      path: pathOrder,
      ember: emberDrill,
    })
  }, [userId, browseVersionLevel, browseBook, browseChapter, browseSelectedId, browseTrail, visitOrder, pathOrder, emberDrill])

  // Keep the URL's ?wayfinder= param tracking the live position so any spot in
  // the constellation is shareable — book, chapter, or a selected verse.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const selVerse = browseSelectedId?.startsWith('browse-v-')
        ? verseById.get(browseSelectedId.slice('browse-v-'.length)) ?? null
        : null
      if (!browseBook) {
        params.delete('wayfinder')
      } else if (selVerse) {
        params.set('wayfinder', selVerse.id)
      } else {
        params.set('wayfinder', browseChapter !== null ? `${browseBook}.${browseChapter}` : browseBook)
      }
      const qs = params.toString()
      const next = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
      if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(null, '', next)
      }
    } catch {
      // history API can fail in odd embed contexts — sharing is best-effort
    }
  }, [browseVersionLevel, browseBook, browseChapter, browseSelectedId, verseById])
  const browseTrailLabel = () => {
    const selVerse = browseSelectedId?.startsWith('browse-v-') ? verseById.get(browseSelectedId.slice('browse-v-'.length)) : null
    if (selVerse) return `${selVerse.bookName} ${selVerse.chapter}:${selVerse.verse}`
    // A selected star names the stop before the level does — a picked book
    // reads "Haggai", not "Versions".
    const sel = browseSelectedId ?? ''
    if (sel.startsWith('browse-book-')) {
      const b = browseBooks.find((x) => x.id === sel.slice('browse-book-'.length))
      if (b) return b.name
    }
    if (sel.startsWith('browse-ch-')) {
      const rest = sel.slice('browse-ch-'.length)
      const li = rest.lastIndexOf('-')
      const b = browseBooks.find((x) => x.id === rest.slice(0, li))
      if (b) return `${b.name} ${rest.slice(li + 1)}`
    }
    if (sel.startsWith('browse-chnav-')) {
      const b = browseBooks.find((x) => x.id === browseBook)
      if (b) return `${b.name} ${sel.slice('browse-chnav-'.length)}`
    }
    if (sel.startsWith('browse-sat-')) {
      const n = browseLiveRef.current.nodes.find((x) => x.id === sel)
      if (n?.label) return n.label
    }
    if (sel.startsWith('browse-ver-')) {
      const v = displayBrowseVersions.find((x) => x.id === Number(sel.slice('browse-ver-'.length)))
      if (v) return v.name
    }
    const book = browseBook ? browseBooks.find((b) => b.id === browseBook) : null
    if (book && browseChapter !== null) return `${book.name} ${browseChapter}`
    if (book) return book.name
    return 'Versions'
  }
  // The trail records destinations, not exits — every landing spot (book
  // drill, chapter hop, verse selection, warp) appends an entry labeled by
  // where you ARE, so a pill named "John 3:16" restores John 3:16.
  useEffect(() => {
    setBrowseTrail((t) => {
      // Top-level landings aren't recorded — "Versions" is always one tap
      // away on the persistent root crumb, so it never earns a trail pill.
      if (!browseBook && browseVersionLevel) return t
      const last = t[t.length - 1]
      if (
        last &&
        last.versionLevel === browseVersionLevel &&
        last.book === browseBook &&
        last.chapter === browseChapter &&
        last.selectedId === browseSelectedId
      ) {
        return t
      }
      return [
        ...t.slice(-11),
        { label: browseTrailLabel(), versionLevel: browseVersionLevel, book: browseBook, chapter: browseChapter, selectedId: browseSelectedId },
      ]
    })
    // browseTrailLabel/browseBooks/verseById are stable enough for this dedupe —
    // the position fields are the real signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browseVersionLevel, browseBook, browseChapter, browseSelectedId, verseById])
  // Any star on the trail is a waypoint — clicking one returns the
  // constellation there and drops every stop after it.
  const browseTrailGo = (i: number) =>
    setBrowseTrail((t) => {
      const target = t[i]
      if (!target) return t
      diveOriginRef.current = null
      setBrowseVersionLevel(target.versionLevel)
      setBrowseBook(target.book)
      setBrowseChapter(target.chapter)
      setBrowseSelectedId(target.selectedId)
      return t.slice(0, i)
    })

  // Trail entries rendered in the rail — top-level "Versions" landings are
  // dropped (the persistent root crumb covers them) but original indices are
  // kept so browseTrailGo still resolves correctly.
  const railTrail = useMemo(
    () =>
      browseTrail
        .map((entry, i) => ({ entry, i }))
        .filter(({ entry }) => !(entry.versionLevel && !entry.book)),
    [browseTrail],
  )

  // Pin/unpin a translation straight from its star card — the cross
  // re-forms live as the pinned set changes.
  const togglePinVersion = (id: number) => {
    const next = pinnedIds.includes(id) ? pinnedIds.filter((x) => x !== id) : [...pinnedIds, id]
    setPinnedVersionIds(userId, next)
  }
  // "Read in this version" — the Reader opens at the currently selected
  // verse (or John 3:16) already switched to the tapped translation.
  const readInVersion = (v: { id: number; name: string; abbreviation: string }) => {
    onVersionChange({ id: v.id, name: v.name, abbreviation: v.abbreviation })
    onOpenInReader(selectedVerse?.id ?? 'John.3.16', String(v.id), v.abbreviation)
  }
  // Version picking shared by the HUD pill and the rail card — lands on the
  // version's star at the top level so the camera flies there.
  const pickVersion = (v: { id: number; name: string; abbreviation: string }) => {
    onVersionChange({ id: v.id, name: v.name, abbreviation: v.abbreviation })
    setBrowseVersionLevel(true)
    setBrowseBook(null)
    setBrowseChapter(null)
    setBrowseSelectedId(`browse-ver-${v.id}`)
    setIndexOpen(null)
  }

  // Drills one level deeper for a drillable browse node: a version opens its
  // books, a book opens its chapters, a chapter opens its verses. Returns
  // true when the id was drillable.
  const drillIntoBrowse = (id: string): boolean => {
    setCompareBaseId(null)
    // The star passed through becomes the unfold point of the next level —
    // the zoom-through transition anchors there when the layout swaps.
    const through = browseNodes.find((n) => n.id === id)
    diveOriginRef.current = through ? { x: through.x, y: through.y, z: through.z } : null
    if (id.startsWith('browse-ver-')) {
      const vid = Number(id.slice('browse-ver-'.length))
      const v = browseVersions.find((x) => x.id === vid)
      if (v) onVersionChange({ id: v.id, name: v.name, abbreviation: v.abbreviation })
      setBrowseVersionLevel(false)
      setBrowseSelectedId(null)
      return true
    }
    if (id.startsWith('browse-book-')) {
      setBrowseBook(id.slice('browse-book-'.length))
      setBrowseChapter(null)
      setBrowseSelectedId(null)
      return true
    }
    if (id.startsWith('browse-ch-')) {
      const ch = Number(id.split('-').pop())
      if (Number.isFinite(ch)) setBrowseChapter(ch)
      setBrowseSelectedId(null)
      return true
    }
    // Chapter hop stars — sideways navigation between chapters.
    if (id.startsWith('browse-chnav-')) {
      const ch = Number(id.slice('browse-chnav-'.length))
      if (Number.isFinite(ch)) setBrowseChapter(ch)
      setBrowseSelectedId(null)
      return true
    }
    // Linked-verse satellites — following one jumps anywhere in the Bible.
    // The current spot goes on the trail so the Return chip restores it.
    if (id.startsWith('browse-sat-ref-')) {
      const target = verseById.get(id.slice('browse-sat-ref-'.length))
      if (target) {
        setBrowseBook(target.book)
        setBrowseChapter(target.chapter)
        setBrowseSelectedId(`browse-v-${target.id}`)
      }
      return true
    }
    // Place satellites — send the user to the scripture map at that place.
    if (id.startsWith('browse-sat-plc-')) {
      const place = getPlace(id.slice('browse-sat-plc-'.length))
      if (place) onOpenPlaceOnMap?.(place.id, place.name)
      return true
    }
    // Person satellites — their story path opens inside the ember's own
    // card. Drilling the same person again toggles it closed. The star is
    // pinned too: a 1-tap drill or an Enter ▸ reaches here without the
    // satellite ever being selected, and an unpinned owner star would let
    // the story's close-effect tear it down on the same frame.
    if (id.startsWith('browse-sat-per-')) {
      const pid = id.slice('browse-sat-per-'.length)
      const closing = storyViaCard && selectedId === pid
      setBrowseSelectedId(id)
      setSelectedId(closing ? null : pid)
      setStoryViaCard(!closing)
      return true
    }
    // Inside an ember constellation: the sun keeps the original actions —
    // a person's story opens in the card, a place opens on the map.
    if (id.startsWith('ember-sun-per-')) {
      const eid = id.slice('ember-sun-per-'.length)
      const closing = storyViaCard && selectedId === eid
      setBrowseSelectedId(id)
      setSelectedId(closing ? null : eid)
      setStoryViaCard(!closing)
      return true
    }
    if (id.startsWith('ember-sun-plc-')) {
      const place = getPlace(id.slice('ember-sun-plc-'.length))
      if (place) onOpenPlaceOnMap?.(place.id, place.name)
      return true
    }
    // Verse stars in an ember ring warp to that verse's chapter field.
    if (id.startsWith('ember-v-')) {
      const target = verseById.get(id.slice('ember-v-'.length))
      if (target) {
        setEmberDrill(null)
        setBrowseBook(target.book)
        setBrowseChapter(target.chapter)
        setBrowseSelectedId(`browse-v-${target.id}`)
      }
      return true
    }
    if (id === 'ember-back') {
      setEmberDrill(null)
      setBrowseSelectedId(null)
      return true
    }
    // The center "sun" nodes act as the way back out — the sun of a level
    // returns you to its parent constellation.
    if (id.startsWith('browse-sun-')) {
      setBrowseBook(null)
      setBrowseChapter(null)
      setBrowseSelectedId(null)
      return true
    }
    if (id.startsWith('browse-cc-')) {
      setBrowseChapter(null)
      setBrowseSelectedId(null)
      return true
    }
    return false
  }
  // Select a PERSON — their own constellation with the sun star focused —
  // not just a verse they're attached to. Same dive the card's ✦ Expand
  // constellation takes; the first story stop supplies the book/chapter
  // context the ember level renders inside.
  const openPerson = (id: string) => {
    setSelectedId(id)
    setStoryViaCard(false)
    const c = getCharacter(id)
    if (!c) return
    const path = getCharacterPath(c)
    const v = path.length ? findFirstVerse(path[0]) : undefined
    if (!v) return
    diveOriginRef.current = null
    setBrowseVersionLevel(false)
    setBrowseBook(v.book)
    setBrowseChapter(v.chapter)
    setEmberDrill({ kind: 'per', id })
    setBrowseSelectedId(`ember-sun-per-${id}`)
  }
  // Search warp — a result pick behaves like following a linked-verse ember:
  // the current spot goes on the trail, then the camera flies to the verse's
  // position in the constellation, selected with its card and embers open.
  const warpToVerse = (v: Verse) => {
    diveOriginRef.current = null
    setBrowseVersionLevel(false)
    setEmberDrill(null)
    setBrowseBook(v.book)
    setBrowseChapter(v.chapter)
    setBrowseSelectedId(`browse-v-${v.id}`)
  }
  // ── Guided journeys — curated constellation tours. Picking one opens a
  // PREVIEW: the constellation zooms out to the whole-Bible map and the
  // journey's complete prefab'd trail is drawn as dust with event tags, so
  // you can see the whole route before pressing play. Play/Prev/Next/dots
  // then begin the actual tour, warping into each stop's constellation.
  const goJourneyStop = (idx: number) => {
    const j = activeJourney
    if (!j || idx < 0 || idx >= j.stops.length) return
    const v = findVerse(j.stops[idx].verseId)
    setGuidedIndex(idx)
    setGuidedStarted(true)
    if (v) warpToVerse(v)
  }
  const previewJourney = (id: string) => {
    const j = allJourneys.find((x) => x.id === id)
    if (!j) return
    setActiveJourneyId(id)
    setGuidedIndex(0)
    setGuidedPlaying(false)
    setGuidedStarted(false)
    // Open at the journey's own scope: a single-chapter route dives into the
    // verse field (Hall of Faith), a single-book route opens its chapter
    // galaxy (The Exodus), and anything wider reads across the Bible map
    // (Life of Christ). No wider than the route actually needs.
    const books = new Set(j.stops.map((s) => s.verseId.split('.')[0]))
    const chapters = new Set(j.stops.map((s) => s.verseId.split('.').slice(0, 2).join('.')))
    setBrowseVersionLevel(false)
    if (books.size === 1) {
      const book = [...books][0]
      setBrowseBook(book)
      setBrowseChapter(chapters.size === 1 ? Number([...chapters][0].split('.')[1]) : null)
    } else {
      setBrowseBook(null)
      setBrowseChapter(null)
    }
    setBrowseSelectedId(null)
  }
  const endJourney = () => {
    setActiveJourneyId(null)
    setGuidedPlaying(false)
    setGuidedStarted(false)
  }
  useEffect(() => {
    if (!guidedPlaying || !activeJourney) return
    const t = window.setInterval(() => {
      setGuidedIndex((i) => {
        const next = i + 1
        if (next >= activeJourney.stops.length) {
          setGuidedPlaying(false)
          return i
        }
        const v = findVerse(activeJourney.stops[next].verseId)
        if (v) warpToVerse(v)
        return next
      })
    }, 5200)
    return () => window.clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guidedPlaying, activeJourney])
  // Story stops (ember-v-) are deliberately NOT drillable — a tap selects
  // them in place so the ring survives while you read; Enter ▸ 'Follow
  // verse' and the card's 'Enter verse field' remain the explicit warps.
  const DRILLABLE_BROWSE = /^(browse-(ver|book|ch|chnav|sat-ref|sat-plc|sat-per)-|ember-(back|sun)-?)/
  // Camera dive drills a smaller set — linked-verse sats stay explicit-tap
  // only (a dive shouldn't teleport you across the Bible), and ember story
  // stops stay put too: a stray scroll shouldn't yank you out of a story.
  const DIVEABLE_BROWSE = /^(browse-(ver|book|ch|chnav)-)/

  // Live handles for the scene's stable callbacks — the scene memoizes its
  // props, so anything read inside onCameraChange/onHoverNode comes through
  // refs instead of fresh closures.
  const browseLiveRef = useRef({ nodes: browseNodes, journey: !!activeJourney, journeyPreview: false as boolean, hoverId: null as string | null })
  browseLiveRef.current.nodes = browseNodes
  browseLiveRef.current.journey = !!activeJourney
  browseLiveRef.current.journeyPreview = !!(activeJourney && !guidedStarted)
  const drillRef = useRef(drillIntoBrowse)
  drillRef.current = drillIntoBrowse
  // Re-arm only after the camera pulls well back out, so one dive can't
  // chain-fire into the next level's stars mid-flight.
  const zoomDrillReadyRef = useRef(true)
  const escapeReadyRef = useRef(true)
  const prevCamDistRef = useRef(Infinity)
  const lastInwardRef = useRef(0)
  // Latest camera report — feeds the temp view-capture chip (dev tool for
  // dialing in per-level default angles; destined for developer settings).
  const lastCamRef = useRef<{
    distance: number
    fitDistance: number
    target: { x: number; y: number; z: number }
    position?: { x: number; y: number; z: number }
    fov?: number
  } | null>(null)
  const [viewCaptures, setViewCaptures] = useState<
    { level: string; position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov?: number; distance: number; fitDistance: number }[]
  >([])
  const [capOpen, setCapOpen] = useState(false)
  const captureView = () => {
    const c = lastCamRef.current
    if (!c?.position) return
    const level = browseVersionLevel ? 'versions' : !browseBook ? 'books' : browseChapter === null ? 'chapters' : emberDrill ? 'ember' : 'verses'
    setViewCaptures((l) => [...l, { level, position: c.position!, target: c.target, fov: c.fov, distance: c.distance, fitDistance: c.fitDistance }])
    setCapOpen(true)
  }

  // Scrolling out past a level's natural framing bounces back up one
  // constellation — the reverse of the dive: verses → chapters → books →
  // versions.
  const browseUp = () => {
    // Collapse toward the way-out star — the ‹ back anchor if the field has
    // one — so the surface transition implodes where you'd expect.
    const exit = browseNodes.find((n) => n.id === 'ember-back' || n.id.startsWith('browse-sun-') || n.id.startsWith('browse-cc-'))
    diveOriginRef.current = exit ? { x: exit.x, y: exit.y, z: exit.z } : null
    if (emberDrill) {
      setEmberDrill(null)
      setBrowseSelectedId(null)
      return
    }
    if (browseChapter !== null) {
      setBrowseChapter(null)
      setBrowseSelectedId(null)
      return
    }
    if (browseBook) {
      setBrowseBook(null)
      setBrowseChapter(null)
      setBrowseSelectedId(null)
      return
    }
    if (!browseVersionLevel) {
      setBrowseVersionLevel(true)
      setBrowseSelectedId(null)
    }
  }
  const browseUpRef = useRef(browseUp)
  browseUpRef.current = browseUp

  // Double-click (or double-tap) on bare sky resets the CAMERA on the
  // current layer — flies back to the level's fit framing. It never
  // navigates: books/chapters/verses stay put. Suspended while a journey
  // owns the field.
  const [viewResetSeq, setViewResetSeq] = useState(0)
  const resetBrowseView = () => {
    if (activeJourney) return
    setViewResetSeq((n) => n + 1)
  }
  // Only bare-sky double gestures reset — a double-click on a card, label,
  // button, or the rail is that element's own gesture.
  const isSkyTarget = (t: EventTarget | null) => {
    const el = t as HTMLElement | null
    return !!el && (el.tagName === 'CANVAS' || el.tagName === 'svg' || el === sceneDivRef.current)
  }
  // A tap on a star and a tap on empty space both surface as CANVAS
  // targets, so DOM detection alone misreads two-tap dives as sky resets.
  // The scene's own raycast reports hits through onSelect/onEnter — the
  // timestamp here separates "double-tapped a star" from "double-tapped
  // the void".
  const lastSceneHitRef = useRef(0)
  const recentSceneHit = () => Date.now() - lastSceneHitRef.current < 300
  const handleSkyDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isSkyTarget(e.target) && !recentSceneHit()) resetBrowseView()
  }
  // dblclick never fires for touch — run a manual double-tap detector so
  // phones get the same reset. Movement >12px counts as a pan, not a tap.
  const tapDownRef = useRef<{ x: number; y: number } | null>(null)
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null)
  const handleSkyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && isSkyTarget(e.target)) tapDownRef.current = { x: e.clientX, y: e.clientY }
  }
  const handleSkyPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return
    const down = tapDownRef.current
    tapDownRef.current = null
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) return
    const now = Date.now()
    const x = e.clientX
    const y = e.clientY
    // Pair the tap on a delay — the scene's click (and its hit timestamp)
    // fires after pointerup, so the raycast result isn't known here yet.
    window.setTimeout(() => {
      if (recentSceneHit()) return
      const last = lastTapRef.current
      if (last && now - last.t < 350 && Math.hypot(x - last.x, y - last.y) < 32) {
        lastTapRef.current = null
        resetBrowseView()
      } else {
        lastTapRef.current = { t: now, x, y }
      }
    }, 70)
  }

  const handleSceneCamera = useCallback(
    (cam: { distance: number; fitDistance: number; target: { x: number; y: number; z: number }; position?: { x: number; y: number; z: number }; fov?: number; animating?: boolean }) => {
      lastCamRef.current = cam
      const prev = prevCamDistRef.current
      prevCamDistRef.current = cam.distance
      const live = browseLiveRef.current
      const fit = cam.fitDistance || Infinity
      // Scripted flights move the camera on their own — none of their motion
      // is user intent. Approaching an ember crosses the <52 dive gate
      // mid-flight, and a surface flight crosses the >fit*1.6 escape gate;
      // both used to fire navigation off a camera the user never moved.
      if (cam.animating) return
      // Re-arm the scroll-dive relative to THIS level's frame — either the
      // camera pulled back out past the field, or it has landed inside it
      // above the dive gate. A fixed 140 left chapter and verse fields
      // permanently disarmed: their fit distance floors at 120, so the
      // camera never got "far enough out" to re-arm after arriving.
      // The >52 lower bound keeps the gesture that fired the last dive
      // from instantly re-arming and chain-firing the next.
      if (cam.distance > fit * 1.35 || (cam.distance > 52 && cam.distance < fit * 1.12)) zoomDrillReadyRef.current = true
      if (cam.distance < fit * 1.45) escapeReadyRef.current = true
      // Scrolling out past the level's framing bounces up a constellation.
      // Fires whenever the camera is past the threshold and not actively
      // diving — waiting for an outward *delta* missed the case where zoom
      // momentum carried across the line and then stopped.
      // The scroll-out escape is suspended during a journey preview — the
      // scoped fit shrinks fitDistance to the route's span, so a zoomed-out
      // camera would instantly "escape" the level the preview needs.
      if (!live.journey && !live.journeyPreview && escapeReadyRef.current && cam.distance > fit * 1.6 && cam.distance >= prev - 0.5) {
        escapeReadyRef.current = false
        browseUpRef.current()
        return
      }
      // Inward intent: any distance decrease inside the last ~0.7s counts —
      // the threshold is small enough that even a slow creep toward a star
      // registers as diving, so the drill fires at the dive boundary rather
      // than only at the zoom floor. At the floor the target keeps gliding
      // toward the cursor so pinning counts as diving too.
      if (cam.distance < prev - 0.02) lastInwardRef.current = Date.now()
      const diving = Date.now() - lastInwardRef.current < 700 || cam.distance <= 24
      if (live.journey || !zoomDrillReadyRef.current || cam.distance > 52 || !diving) return
      // Diving at the star under the cursor; with no hover (touch) the
      // zoomToCursor target converges onto the star being pinched toward.
      let cand: string | null = null
      const hover = live.hoverId && DIVEABLE_BROWSE.test(live.hoverId) ? live.nodes.find((n) => n.id === live.hoverId) : null
      if (hover && Math.hypot(cam.target.x - hover.x, cam.target.y - hover.y, cam.target.z - hover.z) < 100) {
        cand = hover.id
      } else {
        // The window scales with the field's span: chapter and verse fields
        // put a non-diveable sun at the exact center the camera target
        // converges on, and their diveable ring stars sit 22–30+ units out.
        // A fixed tiny window meant scrolling at the sun ground to the zoom
        // floor without ever finding a star to pass through.
        let bestD = Math.max(14, Number.isFinite(fit) ? fit * 0.22 : 34)
        for (const n of live.nodes) {
          if (!DIVEABLE_BROWSE.test(n.id)) continue
          const d = Math.hypot(cam.target.x - n.x, cam.target.y - n.y, cam.target.z - n.z)
          if (d < bestD) {
            bestD = d
            cand = n.id
          }
        }
      }
      if (!cand) return
      zoomDrillReadyRef.current = false
      drillRef.current(cand)
    },
    [],
  )

  const handleSceneHover = useCallback((id: string | null) => {
    browseLiveRef.current.hoverId = id
  }, [])

  const enterLabelForBrowse = useCallback((node: NetworkNode) => {
    if (node.id.startsWith('browse-ver-')) return 'Enter books'
    if (node.id.startsWith('browse-book-')) return 'Explore chapters'
    if (node.id.startsWith('browse-ch-')) return 'Explore verses'
    if (node.id.startsWith('browse-chnav-')) return 'Jump to chapter'
    if (node.id.startsWith('browse-sat-ref-')) return 'Follow verse'
    if (node.id.startsWith('browse-sat-plc-')) return 'Open on map'
    if (node.id.startsWith('browse-sat-per-')) {
      return storyInCard && selectedId === node.id.slice('browse-sat-per-'.length) ? 'Close story' : 'Open story'
    }
    if (node.id.startsWith('ember-sun-plc-')) return 'Open on map'
    if (node.id.startsWith('ember-sun-per-')) {
      return storyInCard && selectedId === node.id.slice('ember-sun-per-'.length) ? 'Close story' : 'Open story'
    }
    if (node.id.startsWith('ember-v-')) return 'Follow verse'
    if (node.id === 'ember-back') return 'Back to chapter'
    if (node.id.startsWith('browse-sun-')) return 'Back to books'
    if (node.id.startsWith('browse-cc-')) return 'Back to chapters'
    return null
  }, [storyInCard, selectedId, emberDrill])

  const handleEnterNode = useCallback((id: string) => {
    lastSceneHitRef.current = Date.now()
    drillRef.current(id)
  }, [])

  // The memoized scene comparator doesn't watch callbacks, so a plain
  // closure here could go stale — a tap would hit an old browseSelectedId
  // and deselect/drill instead of selecting. Route through a ref that's
  // refreshed every render, exposing one stable callback to the scene.
  const sceneSelectRef = useRef<(id: string | null) => void>(() => {})
  sceneSelectRef.current = (id: string | null) => {
    // Void tap — clear the open star/card so the field is free for a new
    // selection without leaving the current level.
    if (id === null) {
      setBrowseSelectedId(null)
      return
    }
    // Drillable stars: first tap focuses (camera bounces in, card offers
    // Enter ▸); a second tap on the same star drills into it. With the
    // 1-tap toggle on, the first tap dives straight through. Pure navigation
    // stars — books, chapters, chapter hops — and person embers (a figure's
    // story IS its destination) always drill on first tap: focusing them
    // read as a dead click, with only the zoom-drill finishing what the tap
    // started. Version stars keep two taps since their card carries real
    // content (sample text, translation info).
    if (DRILLABLE_BROWSE.test(id)) {
      if (browseSelectedId === id || tapDrills || id.startsWith('browse-bo') || id.startsWith('browse-ch') || id.startsWith('browse-sat-per-')) drillIntoBrowse(id)
      else {
        setBrowseSelectedId(id)
        // Ember-level verse stops carry a verse — selecting one updates the
        // shared reader selection like a regular verse star would.
        const node = browseNodes.find((n) => n.id === id)
        if (node?.verse) onSelect(node.verse.id)
      }
      return
    }
    // Ember story stops select in place — the card offers the stepper and
    // the explicit 'Enter verse field' warp. Never a tap-away teleport.
    if (id.startsWith('ember-v-')) {
      setBrowseSelectedId(id)
      const node = browseNodes.find((n) => n.id === id)
      if (node?.verse) onSelect(node.verse.id)
      return
    }
    if (id.startsWith('browse-region-')) {
      setBrowseSelectedId(browseSelectedId === id ? null : id)
      return
    }
    // Person/place satellites — tap to focus and read the card.
    if (id.startsWith('browse-sat-')) {
      setBrowseSelectedId(browseSelectedId === id ? null : id)
      return
    }
    // The center "sun" nodes are exits, not destinations — one tap bounces
    // straight back out one level, the reverse of drilling in.
    if (id.startsWith('browse-sun-')) {
      setBrowseBook(null)
      setBrowseChapter(null)
      setBrowseSelectedId(null)
      return
    }
    // The chapter sun is an exit, not a destination — one tap bounces
    // straight back to the chapters ring, no focus step.
    if (id.startsWith('browse-cc-')) {
      setBrowseChapter(null)
      setBrowseSelectedId(null)
      return
    }
    // Verses are terminal — their "dive" is the reader. First tap selects
    // (camera focus + card); a second tap on the same verse opens it,
    // matching the card's Read ▸ button.
    if (id.startsWith('browse-v-')) {
      const node = browseNodes.find((n) => n.id === id)
      if (browseSelectedId === id && node?.verse) {
        onOpenInReader(node.verse.id)
        return
      }
      setBrowseSelectedId(id)
      if (node?.verse) onSelect(node.verse.id)
      return
    }
    // Chapter-level pin embers dive straight into their verse.
    if (id.startsWith('browse-pin-')) {
      const v = verseById.get(id.slice('browse-pin-'.length))
      if (v) {
        setBrowseChapter(v.chapter)
        setBrowseSelectedId(`browse-v-${v.id}`)
        onSelect(v.id)
      }
      return
    }

    const node = displayNodes.find((n) => n.id === id)
    if (!node) return
    // Every label click travels: selecting the star fires the camera's
    // focus flight to it, whatever kind it is.
    setBrowseSelectedId(id)
    if ((node.kind === 'related' || node.kind === 'center') && node.verse) {
      onSelect(node.verse.id)
      return
    }
    if (node.kind === 'person' || node.kind === 'place') {
      if (node.jumpVerseId) onSelect(node.jumpVerseId)
      return
    }
    if (['theme', 'originalWord', 'topic', 'doctrine'].includes(node.kind) && node.jumpVerseId) {
      onSelect(node.jumpVerseId)
      return
    }
  }
  const handleSceneSelect = useCallback((id: string | null) => {
    // Star hits and void taps both reach the DOM as CANVAS targets — only
    // a truthy id means the raycast actually landed on a star.
    if (id) lastSceneHitRef.current = Date.now()
    sceneSelectRef.current(id)
  }, [])

  // The camera's fly-to target: the active journey stop while a journey runs,
  // otherwise the focused star inside the constellation.
  const selectedNetworkId = browseSelectedId

  const displayNodes = browseNodes

  // ── Zoom-through transitions ──────────────────────────────────────────
  // Depth derives from the level state, so EVERY path that changes levels —
  // taps, Enter ▸, scroll-dives, breadcrumbs, trail jumps, search warps —
  // gets the fly-through: the old constellation streaks past (dive) or
  // collapses into the exit point (surface) while the new one unfolds.
  const browseDepth = browseVersionLevel ? 0 : !browseBook ? 1 : browseChapter === null ? 2 : emberDrill ? 4 : 3
  const diveOriginRef = useRef<{ x: number; y: number; z: number } | null>(null)
  const depthRef = useRef(browseDepth)
  const prevNodesRef = useRef(displayNodes)
  const [flyThrough, setFlyThrough] = useState<{
    out: NetworkNode[]
    origin: { x: number; y: number; z: number }
    mode: 'dive' | 'surface'
    key: number
    holdMs?: number
  } | null>(null)
  // Versions → books gets a burst of light on top of the fly-through — the
  // cross blooms white and clears onto the testament rings. Keyed so a
  // back-and-forth re-fires it; reduced-motion skips it entirely.
  const [diveFlash, setDiveFlash] = useState<number | null>(null)
  useEffect(() => {
    const prevNodes = prevNodesRef.current
    const prevDepth = depthRef.current
    prevNodesRef.current = displayNodes
    depthRef.current = browseDepth
    // Same array = no rebuild; same depth = sideways hop (chnav, refresh) —
    // neither is a pass-through moment.
    if (displayNodes === prevNodes || browseDepth === prevDepth) return
    let origin = diveOriginRef.current
    diveOriginRef.current = null
    if (!origin) {
      // Fallback: unfold from the new field's own center.
      let x = 0, y = 0, z = 0
      displayNodes.forEach((n) => { x += n.x; y += n.y; z += n.z })
      const n = Math.max(1, displayNodes.length)
      origin = { x: x / n, y: y / n, z: z / n }
    }
    const mode = browseDepth > prevDepth ? 'dive' : 'surface'
    // Dives hold the unfold ~450ms — the departing field streams past and
    // the portal glow peaks first, so the new constellation spreads to its
    // slots as the camera arrives instead of finishing mid-flight behind
    // the warp. Surfaces unfold immediately (the collapse is the cover).
    setFlyThrough({ out: prevNodes, origin, mode, key: Date.now(), holdMs: mode === 'dive' ? 450 : 0 })
    if (
      prevDepth === 0 &&
      browseDepth === 1 &&
      !(typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    ) {
      setDiveFlash(Date.now())
    }
  }, [displayNodes, browseDepth])
  useEffect(() => {
    if (!flyThrough) return
    const t = window.setTimeout(() => setFlyThrough(null), 2000)
    return () => window.clearTimeout(t)
  }, [flyThrough])
  // Header search → dive: jump straight to the hit verse's star through
  // the same depth pipeline a tap takes — level change triggers the
  // fly-through, the selection triggers the camera's focus flight.
  useEffect(() => {
    if (!navTarget) return
    if (navTarget.personId) {
      openPerson(navTarget.personId)
      return
    }
    if (!navTarget.verseId) return
    const v = verseById.get(navTarget.verseId)
    if (!v) return
    setBrowseVersionLevel(false)
    setBrowseBook(v.book)
    setBrowseChapter(v.chapter)
    setEmberDrill(null)
    setBrowseSelectedId(`browse-v-${v.id}`)
    setIndexOpen(null)
  }, [navTarget, verseById])
  // 'pair' edges are decorative only — family links between adjacent cross
  // arms (curated cross) plus the live compare link. Never spawns neighbor
  // chips.
  const displayEdges = useMemo(() => {
    const edges: NetworkEdge[] = []
    if (browseVersionLevel && !showAllVersions) {
      const present = new Set(displayBrowseVersions.map((v) => v.id))
      if (showPairLinks) {
        edges.push(
          ...VERSION_PAIRS.filter(([a, b]) => present.has(a) && present.has(b)).map(([a, b]) => ({ id: `browse-pair-${a}-${b}`, source: `browse-ver-${a}`, target: `browse-ver-${b}`, weight: 1, kind: 'pair' as const })),
        )
      }
      if (compareBaseId != null && browseSelectedId?.startsWith('browse-ver-')) {
        const peer = Number(browseSelectedId.slice('browse-ver-'.length))
        if (peer !== compareBaseId && present.has(compareBaseId) && present.has(peer)) {
          edges.push({ id: 'browse-cmp', source: `browse-ver-${compareBaseId}`, target: `browse-ver-${peer}`, weight: 2, kind: 'pair' })
        }
      }
    }
    return edges.length ? edges : EMPTY_EDGES
  }, [browseVersionLevel, showAllVersions, displayBrowseVersions, compareBaseId, browseSelectedId, showPairLinks])
  // The session trail drawn through the constellation — a faint line through
  // the verse stars visited so far, in order. Only the portion living in the
  // current field shows; the rest lights up as you cross into it.
  // Ember positions persist beyond the field — satellites unmount when you
  // select a different star, but their trail marks should still draw. This
  // snapshot keeps the last seen spot + label for every ember rendered.
  const emberTrailRef = useRef(new Map<string, { x: number; y: number; z: number; label: string; kindLabel?: string; book?: string | null; chapter?: number | null }>())
  useEffect(() => {
    for (const n of browseNodes) {
      if (n.id.startsWith('browse-sat-')) {
        emberTrailRef.current.set(n.id, { x: n.x, y: n.y, z: n.z, label: n.label, kindLabel: n.kindLabel, book: browseBook, chapter: browseChapter })
      }
      posCacheRef.current.set(n.id, { x: n.x, y: n.y, z: n.z })
    }
  }, [browseNodes, browseBook, browseChapter])
  const browseTrailPath = useMemo(() => {
    const byId = new Map(browseNodes.map((n) => [n.id, n]))
    const color = (theme === 'light' ? [85, 100, 165] : [185, 205, 245]) as [number, number, number]
    const pos = (n: { x: number; y: number; z: number }) => ({ x: n.x, y: n.y, z: n.z })
    // Back-to-back visits landing on the same star collapse — a zero-length
    // segment would draw nothing.
    const collapse = (pts: { x: number; y: number; z: number }[]) =>
      pts.filter((p, i) => i === 0 || p.x !== pts[i - 1].x || p.y !== pts[i - 1].y || p.z !== pts[i - 1].z)
    // Vault footsteps arc over the cross like the sky trails — each hop
    // lifts off the plane instead of scribbling a straight chord through
    // the version stars.
    const arcLift = (seq: { x: number; y: number; z: number }[]) => {
      const out: { x: number; y: number; z: number }[] = []
      for (let i = 0; i < seq.length; i++) {
        const p = seq[i]
        out.push(p)
        if (i === seq.length - 1) break
        const q = seq[i + 1]
        const lift = Math.min(26, 6 + Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) * 0.35)
        for (const u of [0.33, 0.66]) {
          out.push({
            x: p.x + (q.x - p.x) * u,
            y: p.y + (q.y - p.y) * u,
            z: p.z + (q.z - p.z) * u + Math.sin(u * Math.PI) * lift,
          })
        }
      }
      return out
    }
    let pts: { x: number; y: number; z: number }[] = []
    if (browseVersionLevel) {
      // The vault — footsteps across the translation cross, versions in
      // use order.
      pts = arcLift(
        pathOrder
          .filter((e) => e.startsWith('ver:'))
          .map((e) => byId.get(`browse-ver-${e.slice(4)}`))
          .filter((n): n is NetworkNode => !!n)
          .map(pos),
      )
    } else if (!browseBook) {
      // The canon — book hops, with chapter and verse visits anchored to
      // their book's star so reading deep inside still shows at this level.
      for (const e of pathOrder) {
        let nid: string | undefined
        if (e.startsWith('book:')) nid = `browse-book-${e.slice(5)}`
        else if (e.startsWith('ch:')) nid = `browse-book-${e.slice(3).split('.')[0]}`
        else if (e.startsWith('v:')) nid = `browse-book-${e.slice(2).split('.')[0]}`
        const n = nid ? byId.get(nid) : undefined
        if (n) pts.push(pos(n))
      }
      pts = collapse(pts)
    } else if (browseChapter === null) {
      // A book's chapter field — chapter hops plus verse visits anchored
      // to their chapter star (only chapters of THIS book exist here).
      for (const e of pathOrder) {
        let nid: string | undefined
        if (e.startsWith('ch:')) {
          const [b, ch] = e.slice(3).split('.')
          if (b === browseBook) nid = `browse-ch-${b}-${ch}`
        } else if (e.startsWith('v:')) {
          const [b, ch] = e.slice(2).split('.')
          if (b === browseBook) nid = `browse-ch-${b}-${ch}`
        }
        const n = nid ? byId.get(nid) : undefined
        if (n) pts.push(pos(n))
      }
      pts = collapse(pts)
    } else {
      // Inside a chapter — verse stars plus ember satellites (embers keep
      // their last-known position via the trail ref). Every step must
      // belong to THIS field: foreign-chapter verses and remembered
      // embers from other fields can't leak a stray wire in.
      pts = pathOrder
        .map((e): { x: number; y: number; z: number } | undefined => {
          if (e.startsWith('v:')) {
            const [b, ch] = e.slice(2).split('.')
            if (b !== browseBook || Number(ch) !== browseChapter) return undefined
            const n = byId.get(`browse-v-${e.slice(2)}`)
            return n ? pos(n) : undefined
          }
          if (e.startsWith('ember:')) {
            const nid = e.slice(6)
            const live = byId.get(nid)
            if (live) return pos(live)
            const stored = emberTrailRef.current.get(nid)
            if (stored && stored.book === browseBook && stored.chapter === browseChapter) return pos(stored)
            return undefined
          }
          return undefined
        })
        .filter((p): p is { x: number; y: number; z: number } => !!p)
    }
    if (pts.length < 2) return undefined
    // Only the current level's stretch — echoing other levels' spans behind
    // the plane read as stray wiring, not depth.
    // Animation amplitude scoped to the layer — a comet sized for the
    // canon field swallows the tiny verse constellation whole.
    const fx = browseVersionLevel ? 1 : !browseBook ? 1 : browseChapter === null ? 0.8 : 0.55
    return [{ id: 'browse-trail', points: pts, color, opacity: 0.9, style: 'dust' as const, comet: true, fx }]
  }, [browseNodes, pathOrder, theme, browseVersionLevel, browseBook, browseChapter])

  // Ghost dust of the other levels — every star ever laid out, faintly
  // echoed behind the current plane at its level's depth. Grows as the
  // user explores, adding real depth cues.
  const browseGhosts = useMemo(() => {
    const byId = new Set(browseNodes.map((n) => n.id))
    const curDepth = browseVersionLevel ? 0 : !browseBook ? 1 : browseChapter === null ? 2 : 3
    const depthOfNode = (id: string) => (id.startsWith('browse-ver-') ? 0 : id.startsWith('browse-book-') || id.startsWith('browse-region-') ? 1 : id.startsWith('browse-ch') ? 2 : 3)
    const others = [0, 1, 2, 3].filter((d) => d !== curDepth).sort((a, b) => Math.abs(a - curDepth) - Math.abs(b - curDepth) || b - a)
    const offFor = new Map(others.map((d, i) => [d, -55 * (i + 1)]))
    const out: { x: number; y: number; z: number }[] = []
    for (const [id, p] of posCacheRef.current) {
      if (byId.has(id)) continue
      const d = depthOfNode(id)
      const off = offFor.get(d)
      if (off === undefined) continue
      out.push({ x: p.x, y: p.y, z: p.z + off })
      if (out.length >= 2500) break
    }
    return out
  }, [browseNodes, browseVersionLevel, browseBook, browseChapter])

  // The trail menu's one unified list — footsteps, marks, and pins merged
  // into a single sortable collection. Each item knows how to fly to its
  // star and how to remove itself; sort modes: Recent (wall-clock),
  // Scripture (canonical order), Grouped (kind, then recency).
  const trailItems = useMemo(() => {
    const canonOf = (vid: string) => {
      const [b, ch, v] = vid.split('.')
      const bi = browseBooks.findIndex((x) => x.id === b)
      return (bi < 0 ? 999 : bi) * 1e6 + Number(ch) * 1e3 + Number(v)
    }
    const items: {
      key: string
      kind: 'footstep' | 'mark' | 'pin'
      icon: string
      label: string
      tag?: string
      at: number
      canon: number
      ember?: boolean
      reachable: boolean
      fly: () => void
      remove?: () => void
      removeLabel?: string
    }[] = []
    visitOrder.forEach((vid, i) => {
      const at = visitTimesRef.current.get(vid) ?? i
      if (vid.startsWith('ember:')) {
        const nodeId = vid.slice('ember:'.length)
        const en = browseNodes.find((n) => n.id === nodeId)
        const stored = emberTrailRef.current.get(nodeId)
        const label = en?.label ?? stored?.label ?? nodeId.replace(/^browse-sat-(per|plc|ref)-/, '')
        const refVerse = !en && nodeId.startsWith('browse-sat-ref-')
          ? verseById.get(nodeId.slice('browse-sat-ref-'.length))
          : undefined
        items.push({
          key: `fs-${vid}`,
          kind: 'footstep',
          icon: '✦',
          label,
          tag: en?.kindLabel ?? stored?.kindLabel ?? 'step',
          at,
          canon: refVerse ? canonOf(refVerse.id) : Number.MAX_SAFE_INTEGER,
          ember: true,
          reachable: !!en || !!refVerse,
          fly: () => {
            if (en) setBrowseSelectedId(nodeId)
            else if (refVerse) warpToVerse(refVerse)
          },
          remove: () => removeVisit(vid),
          removeLabel: `Remove ${label} from trail`,
        })
      } else {
        const v = verseById.get(vid)
        items.push({
          key: `fs-${vid}`,
          kind: 'footstep',
          icon: '·',
          label: v ? `${v.bookName} ${v.chapter}:${v.verse}` : vid,
          tag: 'step',
          at,
          canon: canonOf(vid),
          reachable: !!v,
          fly: () => {
            const vv = verseById.get(vid)
            if (vv) warpToVerse(vv)
          },
          remove: () => removeVisit(vid),
          removeLabel: `Remove ${v ? `${v.bookName} ${v.chapter}:${v.verse}` : vid} from trail`,
        })
      }
    })
    journeyStops.forEach((s) => {
      const kinds = [...s.kinds]
      const ref = `${s.verse.bookName} ${s.verse.chapter}:${s.verse.verse}`
      items.push({
        key: `mk-${s.verse.id}`,
        kind: 'mark',
        icon: '✦',
        label: ref,
        tag: kinds.join(' · '),
        at: s.at,
        canon: canonOf(s.verse.id),
        reachable: true,
        fly: () => warpToVerse(s.verse),
        remove: onRemoveMarks
          ? () => {
              if (window.confirm(`Remove ${kinds.join(', ')} on ${ref}?`)) onRemoveMarks(s.verse.id)
            }
          : undefined,
        removeLabel: `Remove ${kinds.join(', ')} on ${ref}`,
      })
    })
    pins.forEach((p) => {
      const v = verseById.get(p.verseId)
      const label = v ? `${v.bookName} ${v.chapter}:${v.verse}` : p.verseId
      items.push({
        key: `pn-${p.id}`,
        kind: 'pin',
        icon: '📌',
        label,
        tag: 'pin',
        at: Date.parse(p.createdAt) || 0,
        canon: canonOf(p.verseId),
        reachable: !!v,
        fly: () => {
          if (v) warpToVerse(v)
        },
        remove: () => {
          removePin(p.verseId)
          setPins(getPins())
        },
        removeLabel: `Unpin ${label}`,
      })
    })
    const kindRank: Record<string, number> = { footstep: 0, mark: 1, pin: 2 }
    if (trailSort === 'scripture') items.sort((a, b) => a.canon - b.canon || b.at - a.at)
    else if (trailSort === 'kind') items.sort((a, b) => kindRank[a.kind] - kindRank[b.kind] || b.at - a.at)
    else items.sort((a, b) => b.at - a.at)
    return items
  }, [visitOrder, journeyStops, pins, browseNodes, browseBooks, verseById, trailSort, onRemoveMarks])

  // Personal trail — every bookmark, note, memory, and highlight becomes star
  // dust threading through its verse (in mark order), with a tag over each
  // stop naming the events left there. Warm amber so it reads as yours,
  // distinct from the pale-blue session footsteps.
  const personalTrailPath = useMemo(() => {
    const byId = new Map(browseNodes.map((n) => [n.id, n]))
    const anchorId = (verseId: string) => {
      if (browseVersionLevel) return null
      const [b, ch] = verseId.split('.')
      if (!browseBook) return `browse-book-${b}`
      if (browseChapter === null) return b === browseBook ? `browse-ch-${b}-${ch}` : null
      return `browse-v-${verseId}`
    }
    const pts: { x: number; y: number; z: number }[] = []
    const stops: { x: number; y: number; z: number; tag: string; marker?: string; active?: boolean; weight?: number }[] = []
    let last: { x: number; y: number; z: number } | null = null
    // At the book/chapter levels marks sort canonically — the dust flows
    // through the canon instead of zigzagging in mark order across the map.
    // At verse level keep mark order: it's the actual trail you walked.
    const canonIdx = (vid: string) => {
      const [b, ch, v] = vid.split('.')
      return browseBooks.findIndex((x) => x.id === b) * 1e6 + Number(ch) * 1e3 + Number(v)
    }
    const orderedStops = browseChapter === null ? [...journeyStops].sort((a, b) => canonIdx(a.verse.id) - canonIdx(b.verse.id)) : journeyStops
    // Marks sharing an anchor star collapse into ONE ember instead of
    // stacking into a column — weight scales its glow, the tag tallies them.
    const groups = new Map<string, { n: NetworkNode; kinds: Set<string>; at: number; latest: number; count: number }>()
    const order: string[] = []
    for (const s of orderedStops) {
      const id = anchorId(s.verse.id)
      const n = id ? byId.get(id) : undefined
      if (!n) continue
      const g = groups.get(n.id)
      if (!g) {
        groups.set(n.id, { n, kinds: new Set(s.kinds), at: s.at, latest: s.at, count: 1 })
        order.push(n.id)
      } else {
        s.kinds.forEach((k) => g.kinds.add(k))
        g.at = Math.min(g.at, s.at)
        g.latest = Math.max(g.latest, s.at)
        g.count += 1
      }
    }
    // Recency heat — the freshest mark's timestamp per star, normalized
    // 0.2..1 so the oldest stops read as ash, never dead.
    const latests = order.map((id) => groups.get(id)!.latest)
    const hMin = Math.min(...latests)
    const hMax = Math.max(...latests)
    const heatOf = (id: string) => (hMax > hMin ? 0.2 + 0.8 * ((groups.get(id)!.latest - hMin) / (hMax - hMin)) : 1)
    const heat: number[] = []
    for (const id of order) {
      const g = groups.get(id)!
      const n = g.n
      if (!last || last.x !== n.x || last.y !== n.y || last.z !== n.z) {
        pts.push({ x: n.x, y: n.y, z: n.z })
        heat.push(heatOf(id))
        last = { x: n.x, y: n.y, z: n.z }
      }
      stops.push({
        x: n.x,
        y: n.y,
        z: n.z,
        tag: `${markTag(g.kinds, g.at)}${g.count > 1 ? ` · ${g.count} marks` : ''}`,
        marker: markGlyph(g.kinds),
        weight: g.count,
      })
      // Spark-shower — above verse level each marked star hides marks one
      // level down; a faint scatter of micro-embers inside its glow hints
      // at the buried depth without cross-level wiring.
      if (browseChapter === null && g.count > 1) {
        const sparks = Math.min(6, 1 + Math.round(Math.log2(g.count)))
        for (let k = 0; k < sparks; k++) {
          const sa = k * 2.399 + g.count
          const sr = 7 + k * 1.8 + (g.count % 3)
          stops.push({
            x: n.x + Math.cos(sa) * sr,
            y: n.y + Math.sin(sa) * sr,
            z: n.z + ((k * 37) % 5) - 2,
            tag: '',
            weight: 0.4,
          })
        }
      }
    }
    if (!pts.length) return undefined
    const color = SCENE_PALETTE[theme].nodeColors.userWaypoint as [number, number, number]
    const fx = browseVersionLevel ? 1 : !browseBook ? 1 : browseChapter === null ? 0.8 : 0.55
    return [{ id: 'personal-trail', points: pts, color, opacity: 0.95, style: 'dust' as const, comet: true, heat, stops, fx }]
  }, [browseNodes, journeyStops, theme, browseVersionLevel, browseBook, browseChapter, browseBooks])

  // Guided-journey trail — the prefab'd route of the active tour (Life of
  // Christ, Exodus…) drawn as dust with each stop tagged by number and event.
  // Level-aware: at the Bible map it threads through book stars (the whole
  // route at once), at a book's chapter field through that book's chapter
  // stars, and inside a chapter through its verse stars.
  const guidedTrailPath = useMemo(() => {
    if (!activeJourney) return undefined
    const byId = new Map(browseNodes.map((n) => [n.id, n]))
    const anchorId = (verseId: string) => {
      if (browseVersionLevel) return null
      const [b, ch] = verseId.split('.')
      if (!browseBook) return `browse-book-${b}`
      if (browseChapter === null) return b === browseBook ? `browse-ch-${b}-${ch}` : null
      return `browse-v-${verseId}`
    }
    const pts: { x: number; y: number; z: number }[] = []
    const stops: { x: number; y: number; z: number; tag: string; marker?: string; active?: boolean }[] = []
    const anchored = new Map<string, number>()
    let last: { x: number; y: number; z: number } | null = null
    const total = activeJourney.stops.length
    activeJourney.stops.forEach((s, i) => {
      const id = anchorId(s.verseId)
      const n = id ? byId.get(id) : undefined
      // Stops with no star in the current field orbit it as ghost waypoints —
      // the complete journey route stays visible even deep inside a chapter.
      const p = n
        ? { x: n.x, y: n.y, z: n.z }
        : (() => {
            const a = -Math.PI / 2 + (i / Math.max(total, 1)) * Math.PI * 2
            return { x: 50 + Math.cos(a) * 78, y: 50 + Math.sin(a) * 78, z: 30 + Math.sin(a * 3) * 7 }
          })()
      if (!n && browseVersionLevel) return
      const dup = n ? (anchored.get(n.id) ?? 0) : 0
      if (n) anchored.set(n.id, dup + 1)
      // Same anchor twice in a row collapses the dust segment — skip the
      // point but keep the tag.
      if (!last || last.x !== p.x || last.y !== p.y || last.z !== p.z) {
        pts.push(p)
        last = p
      }
      // Stops sharing a star orbit it in a little ember ring (golden-angle
      // scatter) instead of stacking into a vertical column.
      const oa = dup * 2.399
      const or = dup ? 5 + dup * 1.5 : 0
      stops.push({ x: p.x + Math.cos(oa) * or, y: p.y + Math.sin(oa) * or, z: p.z, tag: s.label, marker: `${i + 1}`, active: i === guidedIndex })
    })
    if (!pts.length) return undefined
    const color = (theme === 'light' ? [100, 75, 180] : [175, 155, 240]) as [number, number, number]
    // Narrative hue drift — the route warms from violet toward gold as the
    // story progresses to its last stop.
    const colorEnd = (theme === 'light' ? [170, 130, 40] : [235, 195, 110]) as [number, number, number]
    const fx = browseVersionLevel ? 1 : !browseBook ? 1 : browseChapter === null ? 0.8 : 0.55
    return [{ id: 'guided-trail', points: pts, color, opacity: 0.95, style: 'dust' as const, comet: true, colorEnd, stops, fx }]
  }, [browseNodes, activeJourney, theme, browseVersionLevel, browseBook, browseChapter, guidedIndex])

  // While a guided journey is live its violet dust owns the field — session
  // footsteps and the personal trail step back so only one trail competes.
  const displayPaths = useMemo(() => {
    if (activeJourney) return guidedTrailPath
    const all = [...(showSessionTrail ? (browseTrailPath ?? []) : []), ...(showMarksTrail ? (personalTrailPath ?? []) : [])]
    return all.length ? all : undefined
  }, [browseTrailPath, personalTrailPath, guidedTrailPath, activeJourney, showSessionTrail, showMarksTrail])

  // Version stars get a richer card: a John 3:16 sample in that translation
  // plus a compare flow — tap ⇄ Compare on one card, then tap another
  // version star to see the same verse in both, with a link drawn between them.
  const cardExtraFor = useCallback(
    (node: NetworkNode): React.ReactNode => {
      if (node.id.startsWith('browse-sat-per-') || node.id.startsWith('ember-sun-per-')) {
        const pid = node.id.startsWith('ember-sun-per-') ? node.id.slice('ember-sun-per-'.length) : node.id.slice('browse-sat-per-'.length)
        if (storyInCard && pid === selectedId && selectedCharacter) {
          return (
            // Card taps re-select their star — for an open story that's the
            // drill toggle, so the story body swallows clicks to stay open.
            <div onClick={(e) => e.stopPropagation()}>
              <CharacterStoryBody
                character={selectedCharacter}
                stops={stops}
                activeStopIndex={activeStopIndex}
                isPlaying={isPlaying}
                onPrev={() => setActiveStopIndex((i) => Math.max(0, i - 1))}
                onTogglePlay={() => setIsPlaying((p) => !p)}
                onNext={() => setActiveStopIndex((i) => Math.min(stops.length - 1, i + 1))}
                onStopIndex={setActiveStopIndex}
                onOpenVerse={(verseId) => {
                  const v = verseById.get(verseId)
                  if (v) warpToVerse(v)
                }}
              />
            </div>
          )
        }
        // Before the story opens, the card still shows who this is — plus
        // the constellation expansion: their story stops as a verse ring.
        const c = getCharacter(pid)
        return (
          <div onClick={(e) => e.stopPropagation()}>
            {c?.summary && (
              <p className="star-card-detail" style={{ marginTop: '0.4rem' }}>
                {c.summary}
              </p>
            )}
            {node.id.startsWith('browse-sat-') && (
              <button
                type="button"
                className="star-card-read"
                style={{ marginTop: '0.5rem' }}
                onClick={(e) => {
                  e.stopPropagation()
                  setStoryViaCard(false)
                  setEmberDrill({ kind: 'per', id: pid })
                  setBrowseSelectedId(null)
                }}
              >
                ✦ Expand constellation
              </button>
            )}
          </div>
        )
      }
      if (node.id.startsWith('browse-sat-plc-') || node.id.startsWith('ember-sun-plc-')) {
        const pid = node.id.startsWith('ember-sun-plc-') ? node.id.slice('ember-sun-plc-'.length) : node.id.slice('browse-sat-plc-'.length)
        const place = getPlace(pid)
        if (!place) return null
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <PlacePeekMap place={place} theme={theme} onOpen={() => onOpenPlaceOnMap?.(place.id, place.name)} />
            {place.description && (
              <p className="star-card-detail" style={{ marginTop: '0.4rem' }}>{place.description}</p>
            )}
            {place.modernName && (
              <div className="star-card-detail" style={{ marginTop: '0.3rem', opacity: 0.75 }}>Modern: {place.modernName}</div>
            )}
            {node.id.startsWith('browse-sat-') && (
              <button
                type="button"
                className="star-card-read"
                style={{ marginTop: '0.5rem' }}
                onClick={(e) => {
                  e.stopPropagation()
                  setEmberDrill({ kind: 'plc', id: pid })
                  setBrowseSelectedId(null)
                }}
              >
                ✦ Expand constellation
              </button>
            )}
          </div>
        )
      }
      if (node.id.startsWith('browse-sat-ref-')) {
        // The detail line truncates at 90 chars — the card shows the full text.
        const tv = verseById.get(node.id.slice('browse-sat-ref-'.length))
        if (!tv) return null
        // Chain preview — the embers awaiting at the destination, so a
        // cross-reference chain is explorable before you commit to the hop.
        const leads = [
          ...getCharactersForVerse(tv, 2).map((c) => c.name),
          ...getPlacesForVerse(tv, 1).map((p) => p.name),
        ]
        const moreRefs = getCuratedCrossReferences(tv.id).length
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <p className="star-card-detail" style={{ marginTop: '0.4rem' }}>{tv.text}</p>
            {(leads.length > 0 || moreRefs > 0) && (
              <div className="star-card-detail" style={{ marginTop: '0.4rem', opacity: 0.7, fontSize: '0.72rem' }}>
                Leads to {[...leads, ...(moreRefs ? [`${moreRefs} linked verse${moreRefs > 1 ? 's' : ''}`] : [])].join(' · ')}
              </div>
            )}
            <div style={{ marginTop: '0.5rem' }}>
              <SpeakButton text={tv.text} label={`${tv.bookName} ${tv.chapter}:${tv.verse}`} />
            </div>
          </div>
        )
      }
      if ((node.id.startsWith('browse-v-') || node.id.startsWith('ember-v-')) && node.verse) {
        // The detail line truncates at 90 chars — card shows the full text
        // plus device-voice playback.
        const v = node.verse
        const isEmberStop = node.id.startsWith('ember-v-')
        const stopIdx = isEmberStop ? emberStoryStops.indexOf(v.id) : -1
        const gotoStop = (i: number) => {
          const nv = verseById.get(emberStoryStops[i])
          if (!nv) return
          // Selecting the next star flies the camera to it — the story hops
          // along the ring instead of teleporting out of the constellation.
          setBrowseSelectedId(`ember-v-${nv.id}`)
          onSelect(nv.id)
        }
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <p className="star-card-detail" style={{ marginTop: '0.4rem' }}>{v.text}</p>
            <div style={{ marginTop: '0.5rem' }}>
              <SpeakButton text={v.text} label={`${v.bookName} ${v.chapter}:${v.verse}`} />
            </div>
            {stopIdx >= 0 && emberStoryStops.length > 1 && (
              <div className="ember-story-stepper">
                <button type="button" disabled={stopIdx === 0} onClick={() => gotoStop(stopIdx - 1)} aria-label="Previous story stop">
                  ‹
                </button>
                <span>
                  {stopIdx + 1} / {emberStoryStops.length}
                </span>
                <button type="button" disabled={stopIdx === emberStoryStops.length - 1} onClick={() => gotoStop(stopIdx + 1)} aria-label="Next story stop">
                  ›
                </button>
              </div>
            )}
            {isEmberStop && (
              <button
                type="button"
                className="star-card-read"
                style={{ marginTop: '0.5rem' }}
                onClick={(e) => {
                  e.stopPropagation()
                  const full = verseById.get(v.id)
                  if (full) warpToVerse(full)
                }}
              >
                Enter verse field ▸
              </button>
            )}
          </div>
        )
      }
      if (!node.id.startsWith('browse-ver-')) return null
      const vid = Number(node.id.slice('browse-ver-'.length))
      const v = displayBrowseVersions.find((x) => x.id === vid)
      if (!v) return null
      if (compareBaseId != null && v.id !== compareBaseId) {
        const base = displayBrowseVersions.find((x) => x.id === compareBaseId)
        if (base) return <VersionCompareBlock base={base} peer={v} onDone={() => setCompareBaseId(null)} />
      }
      return (
        <VersionCardExtra
          version={v}
          comparing={compareBaseId === v.id}
          pinned={pinnedIds.includes(v.id)}
          onTogglePin={() => togglePinVersion(v.id)}
          onRead={() => readInVersion(v)}
          onStartCompare={() => setCompareBaseId(v.id)}
          onCancelCompare={() => setCompareBaseId(null)}
        />
      )
    },
    [displayBrowseVersions, compareBaseId, pinnedIds, storyInCard, selectedId, selectedCharacter, stops, activeStopIndex, isPlaying, onSelect, onOpenPlaceOnMap, verseById, theme, emberStoryStops],
  )

  const sortedMemories = useMemo(
    () =>
      [...memories]
        .filter((m) => m.verseId)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [memories],
  )

  const filteredMemories = useMemo(() => {
    return sortedMemories.filter((m) => {
      if (filterType !== 'all' && m.type !== filterType) return false
      if (filterTag && !(m.tags ?? []).some((t) => t.toLowerCase().includes(filterTag.toLowerCase()))) return false
      if (filterMood && !m.mood?.toLowerCase().includes(filterMood.toLowerCase())) return false
      if (filterBook) {
        const v = findVerse(m.verseId)
        if (!v || !v.bookName.toLowerCase().includes(filterBook.toLowerCase())) return false
      }
      if (filterFrom) {
        const d = new Date(m.createdAt)
        if (d < new Date(filterFrom)) return false
      }
      if (filterTo) {
        const d = new Date(m.createdAt)
        const to = new Date(filterTo)
        to.setHours(23, 59, 59, 999)
        if (d > to) return false
      }
      if (filterShareLevel !== 'all' && m.shareLevel !== filterShareLevel) return false
      return true
    })
  }, [sortedMemories, filterType, filterTag, filterMood, filterBook, filterFrom, filterTo, filterShareLevel])

  const selectedMemory = useMemo(() => memories.find((m) => m.id === selectedMemoryId) ?? null, [memories, selectedMemoryId])

  const handleSaveMemory = () => {
    if (!selectedVerse || memoryPhotoBusy) return
    const memory: Memory = {
      id: crypto.randomUUID(),
      verseId: selectedVerse.id,
      type: memoryType,
      body: memoryBody.trim() || undefined,
      color: memoryColor.trim() || undefined,
      tags: memoryTags.split(',').map((s) => s.trim()).filter(Boolean),
      mood: memoryMood.trim() || undefined,
      shareLevel: memoryShareLevel,
      createdAt: new Date().toISOString(),
    }
    const finish = () => {
      onSaveMemory(memory)
      setMemoryBody('')
      setMemoryTags('')
      setMemoryMood('')
      setMemoryColor('')
      setMemoryShareLevel('private')
      setMemoryPhoto(null)
      setShowMemoryForm(false)
    }
    // A picked photo rides the same memory doc once its URLs land — the
    // upload needs a signed-in uid, otherwise the memory saves text-only.
    const uid = getCurrentUserId()
    if (memoryType === 'photo' && memoryPhoto && uid) {
      setMemoryPhotoBusy(true)
      uploadMemoryPhoto(uid, memory.id, memoryPhoto)
        .then(({ photoUrl, photoThumbUrl }) => {
          memory.photoUrl = photoUrl
          memory.photoThumbUrl = photoThumbUrl
          finish()
        })
        .catch(() => finish())
        .finally(() => setMemoryPhotoBusy(false))
      return
    }
    finish()
  }

  // Selected person — a sibling star-card docked in the right-side stack,
  // under any open verse cards. Memoized: the scene is prop-memo'd, so a
  // fresh element each render would re-run the constellation.
  const personCard = useMemo(() => {
    if (!selectedCharacter || storyInCard) return null
    return (
      <PersonDockCard
        character={selectedCharacter}
        stops={stops}
        activeStopIndex={activeStopIndex}
        isPlaying={isPlaying}
        theme={theme}
        onPrev={() => setActiveStopIndex((i) => Math.max(0, i - 1))}
        onTogglePlay={() => setIsPlaying((p) => !p)}
        onNext={() => setActiveStopIndex((i) => Math.min(stops.length - 1, i + 1))}
        onStopIndex={setActiveStopIndex}
        onOpenVerse={(verseId) => {
          const v = verseById.get(verseId)
          if (v) warpToVerse(v)
        }}
        onClose={() => { setSelectedId(null); setStoryViaCard(false) }}
      />
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCharacter, storyInCard, stops, activeStopIndex, isPlaying, theme, verseById])

  return (
    <div className="panel wayfinder-stage">
      <aside className={`wayfinder-dock${dockOpen ? ' open' : ''}`}>
          <div className="dock-head">
            <strong>Atlas</strong>
            <button
              type="button"
              className="dock-close"
              aria-label="Close panel"
              onClick={() => setDockOpen(false)}
            >
              ✕
            </button>
          </div>
          <div className={`bubble-card dock-sec${openSection === 'people' ? ' open' : ''}`} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'people' ? null : 'people')}
              style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0, width: '100%' }}
            >
              <h3 style={{ margin: 0 }}>{t('characters')}</h3>
              <span style={{ fontSize: '0.8rem' }}>{openSection === 'people' ? '▾' : '▸'}</span>
            </button>
            {openSection === 'people' && (
            <>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search people, places, verses…"
              style={{ width: '100%', margin: '0.65rem 0' }}
            />
            <div className="bubble-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
              {query.trim() === '' ? (
                filteredCharacters.map((character) => (
                  <button
                    key={character.id}
                    className="bubble-list-item"
                    onClick={() => openPerson(character.id)}
                    style={{ textAlign: 'left' }}
                  >
                    <span>{character.name}</span>
                    <small>{character.era}{character.approxDateRange ? ` · ${character.approxDateRange}` : ''}</small>
                  </button>
                ))
              ) : (
                <>
                  {filteredCharacters.length > 0 && <small style={{ opacity: 0.6, textTransform: 'uppercase', letterSpacing: '0.08em', padding: '0.2rem 0.4rem' }}>People</small>}
                  {filteredCharacters.slice(0, 6).map((character) => (
                    <button
                      key={character.id}
                      className="bubble-list-item"
                      onClick={() => openPerson(character.id)}
                      style={{ textAlign: 'left' }}
                    >
                      <span>{character.name}</span>
                      <small>{character.era}{character.approxDateRange ? ` · ${character.approxDateRange}` : ''}</small>
                    </button>
                  ))}
                  {searchPlaceResults.length > 0 && <small style={{ opacity: 0.6, textTransform: 'uppercase', letterSpacing: '0.08em', padding: '0.2rem 0.4rem' }}>Places</small>}
                  {searchPlaceResults.map((place) => (
                    <button
                      key={place.id}
                      className="bubble-list-item"
                      onClick={() => {
                        const v = verseForPassage(place.passages[0])
                        if (v) warpToVerse(v)
                        else onOpenPlaceOnMap?.(place.id, place.name)
                      }}
                      style={{ textAlign: 'left' }}
                    >
                      <span>{place.name}</span>
                      <small>{place.region}{place.modernName ? ` · ${place.modernName}` : ''}</small>
                    </button>
                  ))}
                  {searchVerseResults.length > 0 && <small style={{ opacity: 0.6, textTransform: 'uppercase', letterSpacing: '0.08em', padding: '0.2rem 0.4rem' }}>Verses</small>}
                  {searchVerseResults.map((r) => (
                    <button
                      key={r.verse.id}
                      className="bubble-list-item"
                      onClick={() => warpToVerse(r.verse)}
                      style={{ textAlign: 'left' }}
                    >
                      <span>{r.verse.bookName} {r.verse.chapter}:{r.verse.verse}</span>
                      <small>{r.verse.text.slice(0, 80)}{r.verse.text.length > 80 ? '…' : ''}</small>
                    </button>
                  ))}
                  {filteredCharacters.length === 0 && searchPlaceResults.length === 0 && searchVerseResults.length === 0 && (
                    <small style={{ opacity: 0.6, padding: '0.4rem' }}>No matches</small>
                  )}
                </>
              )}
            </div>
            </>
            )}
          </div>

          <div className={`bubble-card dock-sec${openSection === 'guided' ? ' open' : ''}`} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'guided' ? null : 'guided')}
              style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0, width: '100%' }}
            >
              <h3 style={{ margin: 0 }}>Journeys</h3>
              <span style={{ fontSize: '0.8rem' }}>{openSection === 'guided' ? '▾' : '▸'}</span>
            </button>
            {openSection === 'guided' && (
            <div className="bubble-list" style={{ maxHeight: 320, overflowY: 'auto', marginTop: '0.65rem' }}>
              {(() => {
                const bookCount = (j: GuidedJourney) => new Set(j.stops.map((s) => s.verseId.split('.')[0])).size
                const row = (j: GuidedJourney) => (
                  <button
                    key={j.id}
                    className={`bubble-list-item${activeJourneyId === j.id ? ' active' : ''}`}
                    onClick={() => (activeJourneyId === j.id ? endJourney() : previewJourney(j.id))}
                    style={{ textAlign: 'left' }}
                  >
                    <span>{j.name}</span>
                    <small>{j.stops.length} stops · {bookCount(j)} {bookCount(j) === 1 ? 'book' : 'books'} — {j.description}</small>
                  </button>
                )
                const arcs = GUIDED_JOURNEYS.filter((j) => bookCount(j) > 1).sort((a, b) => bookCount(b) - bookCount(a))
                const tours = GUIDED_JOURNEYS.filter((j) => bookCount(j) === 1)
                return (
                  <>
                    <div className="journey-group-head">Story arcs — threads across the canon</div>
                    {arcs.map(row)}
                    <div className="journey-group-head">Book tours — inside one book</div>
                    {tours.map(row)}
                  </>
                )
              })()}
              {savedJourneys.length > 0 && <small style={{ opacity: 0.65, marginTop: '0.5rem', display: 'block' }}>My paths</small>}
              {savedJourneys.map((j) => (
                <div key={j.id} className="trail-saved-row">
                  <button
                    className={`bubble-list-item${activeJourneyId === j.id ? ' active' : ''}`}
                    onClick={() => (activeJourneyId === j.id ? endJourney() : previewJourney(j.id))}
                    style={{ textAlign: 'left' }}
                  >
                    <span>{j.name}</span>
                    <small>{j.stops.length} stops — your path</small>
                  </button>
                  <button
                    type="button"
                    className="trail-saved-del"
                    aria-label={`Delete path ${j.name}`}
                    title="Delete this saved path"
                    onClick={() => deleteSavedJourney(j.id)}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            )}
          </div>

          <div className={`bubble-card dock-sec${openSection === 'journey' ? ' open' : ''}`} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'journey' ? null : 'journey')}
              style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0, width: '100%' }}
            >
              <h3 style={{ margin: 0 }}>My Journey</h3>
              <span style={{ fontSize: '0.8rem' }}>{openSection === 'journey' ? '▾' : '▸'}</span>
            </button>
            {openSection === 'journey' && (
            <>
            {!selectedVerse ? (
              <p style={{ fontSize: '0.88rem', opacity: 0.8 }}>Select a verse in the Reader to add a memory here.</p>
            ) : (
              <button
                type="button"
                className="secondary"
                style={{ margin: '0.5rem 0' }}
                onClick={() => setShowMemoryForm((s) => !s)}
              >
                {showMemoryForm ? 'Cancel' : 'Add memory'}
              </button>
            )}
            {showMemoryForm && selectedVerse && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', margin: '0.5rem 0' }}>
                <select value={memoryType} onChange={(e) => setMemoryType(e.target.value as MemoryType)} style={{ padding: '0.35rem' }}>
                  {(['note', 'prayer', 'photo', 'bookmark'] as MemoryType[]).map((type) => (
                    <option key={type} value={type}>{MEMORY_TYPE_LABELS[type]}</option>
                  ))}
                </select>
                {memoryType === 'photo' && (
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setMemoryPhoto(e.target.files?.[0] ?? null)}
                    style={{ padding: '0.35rem' }}
                  />
                )}
                <textarea
                  placeholder="Write a thought, prayer, or note…"
                  value={memoryBody}
                  onChange={(e) => setMemoryBody(e.target.value)}
                  rows={3}
                  style={{ padding: '0.4rem', resize: 'vertical' }}
                />
                <input
                  type="text"
                  placeholder="Tags (comma separated)"
                  value={memoryTags}
                  onChange={(e) => setMemoryTags(e.target.value)}
                  style={{ padding: '0.35rem' }}
                />
                <input
                  type="text"
                  placeholder="Mood"
                  value={memoryMood}
                  onChange={(e) => setMemoryMood(e.target.value)}
                  style={{ padding: '0.35rem' }}
                />
                <input
                  type="text"
                  placeholder="Color (e.g. #d7be7d)"
                  value={memoryColor}
                  onChange={(e) => setMemoryColor(e.target.value)}
                  style={{ padding: '0.35rem' }}
                />
                <select value={memoryShareLevel} onChange={(e) => setMemoryShareLevel(e.target.value as Memory['shareLevel'])} style={{ padding: '0.35rem' }}>
                  {(['private', 'friends', 'public'] as Memory['shareLevel'][]).map((level) => (
                    <option key={level} value={level}>{SHARE_LEVEL_LABELS[level]}</option>
                  ))}
                </select>
                <button type="button" className="primary" onClick={handleSaveMemory} disabled={memoryPhotoBusy}>
                  {memoryPhotoBusy ? 'Uploading photo…' : 'Save memory'}
                </button>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', margin: '0.5rem 0' }}>
              <select value={filterType} onChange={(e) => setFilterType(e.target.value as MemoryType | 'all')} style={{ padding: '0.35rem' }}>
                <option value="all">All types</option>
                {(['note', 'prayer', 'highlight', 'photo', 'bookmark'] as MemoryType[]).map((type) => (
                  <option key={type} value={type}>{MEMORY_TYPE_LABELS[type]}</option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Book…"
                value={filterBook}
                onChange={(e) => setFilterBook(e.target.value)}
                style={{ padding: '0.35rem' }}
              />
              <input
                type="text"
                placeholder="Tag…"
                value={filterTag}
                onChange={(e) => setFilterTag(e.target.value)}
                style={{ padding: '0.35rem' }}
              />
              <input
                type="text"
                placeholder="Mood…"
                value={filterMood}
                onChange={(e) => setFilterMood(e.target.value)}
                style={{ padding: '0.35rem' }}
              />
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  type="date"
                  value={filterFrom}
                  onChange={(e) => setFilterFrom(e.target.value)}
                  style={{ padding: '0.35rem', flex: 1 }}
                />
                <input
                  type="date"
                  value={filterTo}
                  onChange={(e) => setFilterTo(e.target.value)}
                  style={{ padding: '0.35rem', flex: 1 }}
                />
              </div>
              <select value={filterShareLevel} onChange={(e) => setFilterShareLevel(e.target.value as ShareLevel | 'all')} style={{ padding: '0.35rem' }}>
                <option value="all">All share levels</option>
                {(['private', 'friends', 'public'] as ShareLevel[]).map((level) => (
                  <option key={level} value={level}>{SHARE_LEVEL_LABELS[level]}</option>
                ))}
              </select>
            </div>

            {selectedMemory && (
              <div className="bubble-card" style={{ margin: '0.5rem 0', padding: '0.75rem', background: 'var(--surface)', borderRadius: '0.5rem' }}>
                <h4 style={{ margin: 0 }}>{MEMORY_TYPE_LABELS[selectedMemory.type]} · {new Date(selectedMemory.createdAt).toLocaleString()}</h4>
                <p style={{ margin: '0.25rem 0', fontSize: '0.85rem' }}>
                  {(() => {
                    const v = findVerse(selectedMemory.verseId)
                    return v ? `${v.bookName} ${v.chapter}:${v.verse}` : selectedMemory.verseId
                  })()}
                </p>
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', opacity: 0.8 }}>
                  Share level: {SHARE_LEVEL_LABELS[selectedMemory.shareLevel ?? 'private']}
                </p>
                {selectedMemory.photoUrl && (
                  <img
                    src={selectedMemory.photoUrl}
                    alt=""
                    loading="lazy"
                    style={{ display: 'block', maxWidth: '100%', borderRadius: '0.5rem', marginTop: '0.5rem' }}
                  />
                )}
                {selectedMemory.body && <p style={{ margin: '0.5rem 0 0', fontSize: '0.9rem' }}>{selectedMemory.body}</p>}
                {selectedMemory.mood && <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem', opacity: 0.8 }}>Mood: {selectedMemory.mood}</p>}
                {selectedMemory.color && (
                  <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem' }}>
                    Color: <span style={{ color: selectedMemory.color }}>{selectedMemory.color}</span>
                  </p>
                )}
                {(selectedMemory.tags ?? []).length > 0 && (
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: '0.5rem' }}>
                    {(selectedMemory.tags ?? []).map((tag) => (
                      <span key={tag} style={{ fontSize: '0.75rem', padding: '0.1rem 0.35rem', borderRadius: '0.5rem', background: 'var(--bg)', color: 'var(--accent)' }}>
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                  <button className="secondary" onClick={() => onSelect(selectedMemory.verseId)}>Open in Reader</button>
                  <button className="secondary" onClick={() => onDeleteMemory(selectedMemory.id)}>Delete</button>
                  <button className="secondary" onClick={() => setSelectedMemoryId(null)}>Close</button>
                </div>
              </div>
            )}

            <div className="bubble-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
              {filteredMemories.length === 0 && <div className="empty">No memories match.</div>}
              {filteredMemories.map((memory) => {
                const verse = findVerse(memory.verseId)
                return (
                  <div
                    key={memory.id}
                    className="bubble-list-item"
                    onClick={() => setSelectedMemoryId(memory.id)}
                    style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 4, cursor: 'pointer' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <button
                        className="unstyled"
                        onClick={(e) => {
                          e.stopPropagation()
                          onSelect(memory.verseId)
                        }}
                        style={{ textAlign: 'left', color: 'var(--text)', fontSize: '0.9rem' }}
                      >
                        <span>{verse ? `${verse.bookName} ${verse.chapter}:${verse.verse}` : memory.verseId}</span>
                        <small style={{ display: 'block', opacity: 0.7 }}>{new Date(memory.createdAt).toLocaleDateString()} · {MEMORY_TYPE_LABELS[memory.type]}</small>
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={(e) => {
                          e.stopPropagation()
                          onDeleteMemory(memory.id)
                        }}
                        style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}
                      >
                        Delete
                      </button>
                    </div>
                    {memory.body && <p style={{ margin: 0, fontSize: '0.85rem', opacity: 0.9 }}>{memory.body}</p>}
                    {memory.tags && memory.tags.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {memory.tags.map((tag) => (
                          <span key={tag} style={{ fontSize: '0.75rem', padding: '0.1rem 0.35rem', borderRadius: '0.5rem', background: 'var(--surface)', color: 'var(--accent)' }}>{tag}</span>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            </>
            )}
          </div>

          <div className={`bubble-card dock-sec${openSection === 'friends' ? ' open' : ''}`} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'friends' ? null : 'friends')}
              style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0, width: '100%' }}
            >
              <h3 style={{ margin: 0 }}>Friends</h3>
              <span style={{ fontSize: '0.8rem' }}>{openSection === 'friends' ? '▾' : '▸'}</span>
            </button>
            {openSection === 'friends' && (
            <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', margin: '0.5rem 0' }}>
              <input
                type="text"
                placeholder="Friend user ID or email"
                value={friendUserId}
                onChange={(e) => setFriendUserId(e.target.value)}
                style={{ padding: '0.35rem' }}
              />
              <input
                type="text"
                placeholder="Display name (optional)"
                value={friendDisplayName}
                onChange={(e) => setFriendDisplayName(e.target.value)}
                style={{ padding: '0.35rem' }}
              />
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const uid = friendUserId.trim()
                  if (!uid) return
                  onSaveFriend({
                    id: uid,
                    userId: uid,
                    displayName: friendDisplayName.trim() || undefined,
                    createdAt: new Date().toISOString(),
                  })
                  setFriendUserId('')
                  setFriendDisplayName('')
                }}
              >
                Add friend
              </button>
            </div>
            <div className="bubble-list" style={{ maxHeight: 200, overflowY: 'auto' }}>
              {friends.length === 0 && <div className="empty">No friends added.</div>}
              {friends.map((friend) => (
                <div
                  key={friend.id}
                  className="bubble-list-item"
                  style={{ textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <span style={{ fontSize: '0.9rem' }}>
                    {friend.displayName || friend.userId}
                    <small style={{ display: 'block', opacity: 0.7 }}>{friend.userId}</small>
                  </span>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => onDeleteFriend(friend.id)}
                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
            </>
            )}
          </div>

          <div className={`bubble-card dock-sec${openSection === 'public' ? ' open' : ''}`} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'public' ? null : 'public')}
              style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0, width: '100%' }}
            >
              <h3 style={{ margin: 0 }}>Friends' Public Journey</h3>
              <span style={{ fontSize: '0.8rem' }}>{openSection === 'public' ? '▾' : '▸'}</span>
            </button>
            {openSection === 'public' && (
            <div className="bubble-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
              {friendMemories.length === 0 && <div className="empty">No public memories from friends.</div>}
              {friendMemories.map((memory) => {
                const verse = findVerse(memory.verseId)
                const friend = friends.find((f) => f.userId === memory.ownerUserId)
                return (
                  <div
                    key={memory.id}
                    className="bubble-list-item"
                    onClick={() => setSelectedPublicMemory(memory)}
                    style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 4, cursor: 'pointer' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.9rem' }}>
                        {verse ? `${verse.bookName} ${verse.chapter}:${verse.verse}` : memory.verseId}
                        <small style={{ display: 'block', opacity: 0.7 }}>
                          {friend?.displayName || friend?.userId || memory.ownerUserId} · {new Date(memory.createdAt).toLocaleDateString()} · {MEMORY_TYPE_LABELS[memory.type]}
                        </small>
                      </span>
                    </div>
                    {memory.body && <p style={{ margin: 0, fontSize: '0.85rem', opacity: 0.9 }}>{memory.body}</p>}
                    {memory.tags && memory.tags.length > 0 && (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {memory.tags.map((tag) => (
                          <span key={tag} style={{ fontSize: '0.75rem', padding: '0.1rem 0.35rem', borderRadius: '0.5rem', background: 'var(--surface)', color: 'var(--accent)' }}>{tag}</span>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            )}
          </div>

          {openSection === 'public' && selectedPublicMemory && (
            <div className="bubble-card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, padding: '0.75rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                <h4 style={{ margin: 0 }}>{MEMORY_TYPE_LABELS[selectedPublicMemory.type]}</h4>
                <button type="button" className="secondary" onClick={() => setSelectedPublicMemory(null)} style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}>Back</button>
              </div>
              <p style={{ margin: '0.25rem 0', fontSize: '0.85rem' }}>
                {(() => {
                  const v = findVerse(selectedPublicMemory.verseId)
                  return v ? `${v.bookName} ${v.chapter}:${v.verse}` : selectedPublicMemory.verseId
                })()}
              </p>
              {selectedPublicMemory.photoUrl && (
                <img
                  src={selectedPublicMemory.photoUrl}
                  alt=""
                  loading="lazy"
                  style={{ display: 'block', maxWidth: '100%', borderRadius: '0.5rem', marginTop: '0.5rem' }}
                />
              )}
              {selectedPublicMemory.body && <p style={{ margin: '0.5rem 0 0', fontSize: '0.9rem' }}>{selectedPublicMemory.body}</p>}
              {selectedPublicMemory.tags && (selectedPublicMemory.tags ?? []).length > 0 && (
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: '0.5rem' }}>
                  {selectedPublicMemory.tags.map((tag) => (
                    <span key={tag} style={{ fontSize: '0.75rem', padding: '0.1rem 0.35rem', borderRadius: '0.5rem', background: 'var(--surface)', color: 'var(--accent)' }}>{tag}</span>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                <button className="secondary" onClick={() => onSelect(selectedPublicMemory.verseId)}>Open in Reader</button>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                {(['like', 'pray', 'amen'] as ReactionType[]).map((type) => {
                  const count = reactions.filter((r) => r.type === type).length
                  const isMine = reactions.some((r) => r.userId === currentUserId && r.type === type)
                  return (
                    <button
                      key={type}
                      type="button"
                      className={isMine ? 'primary' : 'secondary'}
                      onClick={() => {
                        if (!currentUserId) return
                        const existing = reactions.find((r) => r.userId === currentUserId)
                        if (existing && existing.type === type) {
                          pullDoc(['publicMemories', selectedPublicMemory.id, 'reactions', existing.id])
                          setReactions((prev) => prev.filter((r) => r.userId !== currentUserId))
                        } else {
                          const reaction: Reaction = {
                            id: `${selectedPublicMemory.id}_${currentUserId}`,
                            memoryId: selectedPublicMemory.id,
                            userId: currentUserId,
                            type,
                            createdAt: new Date().toISOString(),
                          }
                          pushDoc(['publicMemories', selectedPublicMemory.id, 'reactions', reaction.id], reaction)
                          setReactions((prev) => [...prev.filter((r) => r.userId !== currentUserId), reaction])
                        }
                      }}
                      style={{ padding: '0.25rem 0.5rem', fontSize: '0.75rem' }}
                    >
                      {type} {count > 0 ? count : ''}
                    </button>
                  )
                })}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.75rem' }}>
                <h5 style={{ margin: 0 }}>Comments</h5>
                <div className="bubble-list" style={{ maxHeight: 140, overflowY: 'auto' }}>
                  {comments.length === 0 && <div className="empty">No comments yet.</div>}
                  {comments.map((comment) => (
                    <div key={comment.id} className="bubble-list-item" style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: '0.85rem' }}>
                        {comment.authorName || comment.userId}
                        <small style={{ display: 'block', opacity: 0.7 }}>{new Date(comment.createdAt).toLocaleString()}</small>
                      </span>
                      <p style={{ margin: 0, fontSize: '0.85rem' }}>{comment.body}</p>
                    </div>
                  ))}
                </div>
                {currentUserId && (
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      type="text"
                      placeholder="Add a comment…"
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      style={{ padding: '0.35rem', flex: 1 }}
                    />
                    <button
                      type="button"
                      className="primary"
                      onClick={() => {
                        if (!commentBody.trim() || !currentUserId || !selectedPublicMemory) return
                        const comment: Comment = {
                          id: crypto.randomUUID(),
                          memoryId: selectedPublicMemory.id,
                          userId: currentUserId,
                          body: commentBody.trim(),
                          createdAt: new Date().toISOString(),
                        }
                        pushDoc(['publicMemories', selectedPublicMemory.id, 'comments', comment.id], comment)
                        setComments((prev) => [comment, ...prev])
                        setCommentBody('')
                      }}
                      style={{ padding: '0.35rem 0.75rem' }}
                    >
                      Post
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className={`bubble-card dock-sec${openSection === 'insights' ? ' open' : ''}`} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <button
              type="button"
              onClick={() => setOpenSection(openSection === 'insights' ? null : 'insights')}
              style={{ background: 'transparent', border: 'none', color: 'var(--text)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 0, width: '100%' }}
            >
              <h3 style={{ margin: 0 }}>Insights</h3>
              <span style={{ fontSize: '0.8rem' }}>{openSection === 'insights' ? '▾' : '▸'}</span>
            </button>
            {openSection === 'insights' && (
              <div style={{ marginTop: '0.6rem' }}>
                {graphAnalysisLoaded ? graphAnalysis ? (
                  <>
                    <div className="network-focus-metrics" style={{ marginBottom: '0.75rem' }}>
                      <div><span>Verses</span><strong>{graphAnalysis.verseCount}</strong></div>
                      <div><span>Books</span><strong>{graphAnalysis.bookCount}</strong></div>
                      <div><span>Unique terms</span><strong>{graphAnalysis.uniqueTermCount}</strong></div>
                    </div>
                    <div className="network-term-row" style={{ marginBottom: '0.5rem' }}>
                      {graphAnalysis.topTerms.slice(0, 6).map((term) => (
                        <span key={term.label} className="network-term-chip">{term.label} · {term.count}</span>
                      ))}
                    </div>
                    <div className="bubble-list" style={{ maxHeight: 140, overflowY: 'auto' }}>
                      {graphAnalysis.topVerses.slice(0, 5).map((verse) => (
                        <button key={verse.verseId} type="button" className="bubble-list-item network-context-item" onClick={() => onSelect(verse.verseId)}>
                          <span>{verse.reference}</span>
                          <small>Graph score {verse.score.toFixed(2)}</small>
                        </button>
                      ))}
                    </div>
                  </>
                ) : <div className="network-helper-text">No analysis available yet.</div> : <div className="network-helper-text">Loading server-side graph analysis…</div>}
              </div>
            )}
          </div>
        </aside>

      {!dockOpen && (
        <button
          type="button"
          className="wayfinder-edge-tab"
          aria-label="Open wayfinder panel"
          onClick={() => setDockOpen(true)}
        >
          <span aria-hidden="true" className="wayfinder-edge-tab-chev">»</span>
          <span className="wayfinder-edge-tab-label">People · Journey</span>
        </button>
      )}

      <div className="wayfinder-hud">
        <div className="wayfinder-hud-left">
          <button
            type="button"
            className="wayfinder-hud-btn"
            aria-label={dockOpen ? 'Hide wayfinder panel' : 'Show wayfinder panel'}
            aria-pressed={dockOpen}
            onClick={() => setDockOpen((o) => !o)}
          >
            ☰
          </button>
          <span className="wayfinder-hud-title">{t('wayfinderTitle')}</span>
          <span className="verse-meta-pill">{activeJourney ? `${activeJourney.stops.length} stops` : `${browseNodes.length} stars`}</span>
        </div>
        <div className="wayfinder-hud-right">
          {(marksJourney?.stops.length ?? 0) > 0 && (
            <button
              type="button"
              className={`wf-toggle${activeJourneyId === MARKS_JOURNEY_ID ? ' active' : ''}`}
              title="Play your marks as a journey through the constellation"
              onClick={() => {
                if (activeJourneyId === MARKS_JOURNEY_ID) {
                  endJourney()
                } else {
                  previewJourney(MARKS_JOURNEY_ID)
                  goJourneyStop(0)
                  setGuidedPlaying(true)
                }
              }}
            >
              {activeJourneyId === MARKS_JOURNEY_ID ? 'Exit journey' : `Journey · ${journeyStops.length}`}
            </button>
          )}
          <button
            type="button"
            className={`wf-toggle${tapDrills ? ' active' : ''}`}
            title={tapDrills ? 'Single tap dives straight into a star — versions, books, chapters open in one click' : 'Two-tap mode — first tap focuses a star and opens its card, second tap dives in'}
            aria-pressed={tapDrills}
            onClick={toggleTapDrills}
          >
            {tapDrills ? '1-tap' : '2-tap'}
          </button>

          {(visitOrder.length > 0 || journeyStops.length > 0 || pins.length > 0) && (
            <div className="browse-version-wrap" onPointerDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`wf-toggle${trailMenuOpen ? ' active' : ''}`}
                title="Trails — steps, marks, and saved paths"
                aria-expanded={trailMenuOpen}
                onClick={() => setTrailMenuOpen((o) => !o)}
              >
                ✦ {visitOrder.length > 0 ? `${visitOrder.length} ` : ''}▾
              </button>
              {trailMenuOpen && (
                <div className="browse-version-menu trail-menu">
                  <div className="trail-menu-toggles">
                    <button
                      type="button"
                      className={`trail-menu-toggle${showSessionTrail ? ' on' : ''}`}
                      title="Pale-blue dust — verses you've visited this session. Session steps clear when the session ends or when you remove them here."
                      onClick={() => setShowSessionTrail((s) => !s)}
                    >
                      <span className="trail-dot" style={{ background: '#b9cdf5' }} />
                      Steps{visitOrder.length ? ` · ${visitOrder.length}` : ''}
                    </button>
                    <button
                      type="button"
                      className={`trail-menu-toggle${showMarksTrail ? ' on' : ''}`}
                      title="Amber dust — threads through every verse where you've left a bookmark, note, highlight, or memory. Hiding the trail never deletes your marks."
                      onClick={() => setShowMarksTrail((s) => !s)}
                    >
                      <span className="trail-dot" style={{ background: '#e8a04c' }} />
                      Marks{journeyStops.length ? ` · ${journeyStops.length}` : ''}
                    </button>
                    <button
                      type="button"
                      className={`trail-menu-toggle${showPins ? ' on' : ''}`}
                      title="Gold pins — verse anchors you've pinned in the constellation. Pins aren't marks; hiding them never unpins."
                      onClick={() => setShowPins((s) => !s)}
                    >
                      <span className="trail-dot" style={{ background: '#ffd668' }} />
                      Pins{pins.length ? ` · ${pins.length}` : ''}
                    </button>
                  </div>
                  <div className="trail-menu-sort">
                    <span className="trail-menu-sort-label">Sort</span>
                    <div className="trail-menu-sort-opts">
                      {(['recent', 'scripture', 'kind'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`trail-menu-sort-opt${trailSort === m ? ' on' : ''}`}
                          onClick={() => setTrailSort(m)}
                        >
                          {m === 'recent' ? 'Recent' : m === 'scripture' ? 'Scripture' : 'Grouped'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="trail-menu-note">
                    Steps are this session's wandering; marks are your saved bookmarks, notes &amp; memories; pins are your constellation anchors.
                  </p>
                  {trailItems.length > 0 && (
                    <div className="browse-version-list trail-menu-list">
                      {trailItems.map((item) => (
                        <div key={item.key} className={`trail-menu-stop${item.ember ? ' ember' : ''}`}>
                          <button
                            type="button"
                            className="trail-menu-stop-label"
                            disabled={!item.reachable}
                            title={item.reachable ? `Fly to ${item.label}` : `${item.label} — left the field`}
                            onClick={() => {
                              item.fly()
                              setTrailMenuOpen(false)
                            }}
                          >
                            {item.icon} {item.label}
                            {item.tag && <small className="trail-menu-kind">{item.tag}</small>}
                          </button>
                          {item.remove && (
                            <button
                              type="button"
                              className="trail-menu-stop-del"
                              aria-label={item.removeLabel}
                              title={item.kind === 'pin' ? 'Remove this pin' : item.kind === 'mark' ? 'Remove this mark' : 'Remove this stop'}
                              onClick={item.remove}
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="trail-menu-actions">
                    {pathNameOpen ? (
                      <input
                        autoFocus
                        placeholder="Path name…"
                        value={pathName}
                        onChange={(e) => setPathName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            savePath(pathName)
                            setPathName('')
                            setPathNameOpen(false)
                          } else if (e.key === 'Escape') {
                            setPathNameOpen(false)
                          }
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="trail-menu-action"
                        disabled={visitOrder.length < 2}
                        title={visitOrder.length < 2 ? 'Visit at least two verses to save a path' : 'Save your steps as a named path'}
                        onClick={() => setPathNameOpen(true)}
                      >
                        Save path
                      </button>
                    )}
                    <button
                      type="button"
                      className="trail-menu-action danger"
                      disabled={visitOrder.length === 0}
                      onClick={() => {
                        clearSessionTrail()
                        setTrailMenuOpen(false)
                      }}
                    >
                      Clear all
                    </button>
                    <button
                      type="button"
                      className="trail-menu-action danger"
                      disabled={pins.length === 0}
                      onClick={() => {
                        if (window.confirm(`Remove all ${pins.length} pinned verse${pins.length === 1 ? '' : 's'}?`)) {
                          clearPins()
                          setPins([])
                        }
                      }}
                    >
                      Clear pins
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {votd && (
            <button
              type="button"
              className="votd-pill"
              title={votd.verse.text}
              onClick={() => {
                // Fly the constellation straight to today's verse.
                endJourney()
                setBrowseVersionLevel(false)
                setBrowseBook(votd.verse.book)
                setBrowseChapter(votd.verse.chapter)
                setBrowseSelectedId(`browse-v-${votd.verse.id}`)
                onSelect(votd.verse.id)
              }}
            >
              {votd.imageUrl && <img src={votd.imageUrl} alt="" loading="lazy" />}
              Today · {votd.verse.bookName} {votd.verse.chapter}:{votd.verse.verse}
            </button>
          )}
        </div>
      </div>

      <div
        className="wayfinder-scene"
        ref={sceneDivRef}
        onDoubleClick={handleSkyDoubleClick}
        onPointerDown={handleSkyPointerDown}
        onPointerUp={handleSkyPointerUp}
      >
              <Suspense
                fallback={
                  <div style={{ width: '100%', height: '100%', minHeight: 420, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text)' }}>
                    Loading 3D wayfinder…
                  </div>
                }
              >
                <div style={{ position: 'relative', zIndex: 1, width: '100%', height: '100%' }}>
                  <NetworkThreeScene
                    nodes={displayNodes}
                    edges={displayEdges}
                    focus={graphFocus}
                    fitIds={previewFitIds}
                    resetSignal={viewResetSeq}
                    selectedId={selectedNetworkId}
                    onSelect={handleSceneSelect}
                    onHoverNode={handleSceneHover}
                    onCameraChange={handleSceneCamera}
                    onOpenVerse={onOpenInReader}
                    enterLabelFor={enterLabelForBrowse}
                    onEnterNode={handleEnterNode}
                    cardExtraFor={cardExtraFor}
                    paths={displayPaths}
                    rings={browseRings}
                    beams={browseBeams}
                    place={browseVersionLevel ? 'versions' : !browseBook ? 'books' : browseChapter === null ? 'chapters' : 'verses'}
                    viewTune={
                      LEVEL_VIEW_TUNE[
                        browseVersionLevel ? 'versions' : !browseBook ? 'books' : browseChapter === null ? 'chapters' : emberDrill ? 'ember' : 'verses'
                      ]
                    }
                    ghosts={browseGhosts}
                    transition={flyThrough}
                    dockExtra={personCard}
                    theme={theme}
                    userId={userId}
                  />
                  {!activeJourney && (
                    <div className={`browse-rail${indexOpen ? ' index-open' : ''}`}>
                      {railTrail.length > 0 && (
                        <div className="browse-trail-row" aria-label="Return trail">
                          <span className="browse-trail-hint">Trail</span>
                          <div className="browse-trail">
                            {railTrail.map(({ entry, i }, pos) => (
                              <button
                                key={`${entry.label}-${i}`}
                                type="button"
                                className={`browse-trail-star${i === browseTrail.length - 1 ? ' latest' : ''}`}
                                onClick={browseTrailGo.bind(null, i)}
                                title={`Return to ${entry.label}`}
                              >
                                <span className="browse-trail-num">{pos + 1}</span>
                                <span className="browse-trail-dot">✦</span>
                                <span className="browse-trail-label">{entry.label}</span>
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            className="browse-trail-clear"
                            title="Clear session trail"
                            aria-label="Clear session trail"
                            onClick={clearSessionTrail}
                          >
                            ✕
                          </button>
                        </div>
                      )}
                      {/* The Index — every title/card in one cascade sheet.
                          Columns feed each other: translation → book →
                          chapter → verse, and picks drill the constellation
                          live behind the sheet. */}
                      {indexOpen && (
                        <div className="rail-index" onPointerDown={(e) => e.stopPropagation()}>
                          <div className="rail-index-head">
                            <strong>Index</strong>
                            <button
                              type="button"
                              className="rail-index-close"
                              aria-label="Close index"
                              onClick={() => setIndexOpen(null)}
                            >
                              ✕
                            </button>
                          </div>
                          <div className="rail-index-cols">
                            <div className={`rail-index-col${indexOpen === 'version' ? ' focus' : ''}`}>
                              <span className="rail-index-cap">Translation</span>
                              <input
                                className="browse-version-search"
                                type="text"
                                placeholder="Search versions…"
                                value={versionQuery}
                                onChange={(e) => setVersionQuery(e.target.value)}
                              />
                              <div className="rail-index-list">
                                {filteredBrowseVersions.map((v) => (
                                  <button
                                    key={v.id}
                                    type="button"
                                    className={`browse-version-item${readerVersion?.id === v.id ? ' active' : ''}`}
                                    onClick={() => {
                                      onVersionChange({ id: v.id, name: v.name, abbreviation: v.abbreviation })
                                      setIndexBook(null)
                                      setIndexChapter(null)
                                    }}
                                  >
                                    <strong>{v.abbreviation}</strong> {v.name}
                                  </button>
                                ))}
                                {!filteredBrowseVersions.length && <div className="browse-version-empty">No matches</div>}
                              </div>
                            </div>
                            <div className={`rail-index-col${indexOpen === 'book' ? ' focus' : ''}`}>
                              <span className="rail-index-cap">Book</span>
                              <div className="rail-index-list">
                                <span className="rail-menu-cap">Old Testament</span>
                                <div className="rail-book-grid">
                                  {browseBooks.slice(0, 39).map((b) => (
                                    <button
                                      key={b.id}
                                      type="button"
                                      className={`rail-book${(indexBook ?? browseBook) === b.id ? ' active' : ''}`}
                                      onClick={() => {
                                        setIndexBook(b.id)
                                        setIndexChapter(null)
                                        setBrowseVersionLevel(false)
                                        setBrowseBook(b.id)
                                        setBrowseChapter(null)
                                        setBrowseSelectedId(null)
                                      }}
                                    >
                                      {b.name}
                                    </button>
                                  ))}
                                </div>
                                <span className="rail-menu-cap">New Testament</span>
                                <div className="rail-book-grid">
                                  {browseBooks.slice(39).map((b) => (
                                    <button
                                      key={b.id}
                                      type="button"
                                      className={`rail-book${(indexBook ?? browseBook) === b.id ? ' active' : ''}`}
                                      onClick={() => {
                                        setIndexBook(b.id)
                                        setIndexChapter(null)
                                        setBrowseVersionLevel(false)
                                        setBrowseBook(b.id)
                                        setBrowseChapter(null)
                                        setBrowseSelectedId(null)
                                      }}
                                    >
                                      {b.name}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                            {(() => {
                              const ib = indexBook ? browseBooks.find((b) => b.id === indexBook) : null
                              const iChapters = ib ? [...ib.chapters.keys()] : []
                              const iVerses = ib && indexChapter !== null ? ib.chapters.get(indexChapter) ?? [] : []
                              return (
                                <>
                                  <div className={`rail-index-col${indexOpen === 'chapter' ? ' focus' : ''}`}>
                                    <span className="rail-index-cap">Chapter</span>
                                    <div className="rail-index-list">
                                      {ib ? (
                                        <div className="rail-ch-grid">
                                          {iChapters.map((ch) => (
                                            <button
                                              key={ch}
                                              type="button"
                                              className={`rail-ch${(indexChapter ?? browseChapter) === ch ? ' active' : ''}`}
                                              onClick={() => {
                                                setIndexChapter(ch)
                                                setBrowseChapter(ch)
                                                setBrowseSelectedId(null)
                                              }}
                                            >
                                              {ch}
                                            </button>
                                          ))}
                                        </div>
                                      ) : (
                                        <p className="rail-index-empty">Pick a book</p>
                                      )}
                                    </div>
                                  </div>
                                  <div className="rail-index-col">
                                    <span className="rail-index-cap">Verse</span>
                                    <div className="rail-index-list">
                                      {iVerses.length ? (
                                        <div className="rail-ch-grid">
                                          {iVerses.map((v) => (
                                            <button
                                              key={v.id}
                                              type="button"
                                              className={`rail-ch${browseSelectedId === `browse-v-${v.id}` ? ' active' : ''}`}
                                              onClick={() => {
                                                setBrowseSelectedId(`browse-v-${v.id}`)
                                                onSelect(v.id)
                                                setIndexOpen(null)
                                              }}
                                            >
                                              {v.verse}
                                            </button>
                                          ))}
                                        </div>
                                      ) : (
                                        <p className="rail-index-empty">Pick a chapter</p>
                                      )}
                                    </div>
                                  </div>
                                </>
                              )
                            })()}
                          </div>
                        </div>
                      )}
                      {/* Verse scrubbing stays inline — the leaf level is the
                          one place a fast numbered strip beats a menu. */}
                      {browseBook && browseChapter !== null && (
                        <div className="browse-items">
                          {browseVerses.map((v) => (
                            <button
                              key={v.id}
                              type="button"
                              className={`browse-chip${browseSelectedId === `browse-v-${v.id}` ? ' active' : ''}`}
                              onClick={() => {
                                setBrowseSelectedId(`browse-v-${v.id}`)
                                onSelect(v.id)
                              }}
                            >
                              {v.verse}
                            </button>
                          ))}
                        </div>
                      )}
                      {/* Footer row — the quiet hint on the left, the single
                          location pill (translation · book · chapter, opening
                          the Index) anchored on the right. */}
                      <div className="browse-rail-foot">
                      <div className="browse-hint">
                        {!browseBook && browseVersionLevel ? (
                          'Any crumb opens the Index — translation ▸ book ▸ chapter ▸ verse · tap a star to focus, scroll in to open'
                        ) : !browseBook ? (
                          'Books ▾ opens the Index — pick any book · tap a star to focus, scroll in to open'
                        ) : browseChapter === null ? (
                          'Tap a chapter star to focus — Enter ▸ or scroll in to open'
                        ) : browseSelectedId?.startsWith('browse-v-') ? (
                          <button
                            type="button"
                            className="journey-read"
                            onClick={() => onOpenInReader(browseSelectedId.slice('browse-v-'.length))}
                          >
                            Read {(() => {
                              const v = browseVerses.find((x) => `browse-v-${x.id}` === browseSelectedId)
                              return v ? `${v.bookName} ${v.chapter}:${v.verse}` : 'verse'
                            })()}
                          </button>
                        ) : (
                          'Tap a verse to select it'
                        )}
                      </div>
                      <div className="browse-crumbs">
                        <button
                          type="button"
                          className={`browse-crumb browse-crumb-pick browse-loc${indexOpen ? ' open' : ''}`}
                          aria-expanded={!!indexOpen}
                          title="Open the Index — translation ▸ book ▸ chapter ▸ verse"
                          onClick={(e) => {
                            e.stopPropagation()
                            openIndex(
                              browseBook && browseChapter !== null ? 'chapter' : browseBook ? 'book' : browseVersionLevel ? 'version' : 'book',
                            )
                          }}
                        >
                          {(() => {
                            const ctx = browseVersionLevel || !browseBook
                              ? 'Versions'
                              : browseChapter !== null
                                ? `${browseBooks.find((b) => b.id === browseBook)?.name} ${browseChapter}`
                                : browseBooks.find((b) => b.id === browseBook)?.name
                            const ver = readerVersion?.abbreviation || readerVersion?.name
                            return ver && ver !== ctx ? (
                              <>
                                <span className="browse-loc-ver">{ver}</span>
                                <span className="browse-sep">·</span>
                                {ctx}
                              </>
                            ) : ctx
                          })()}
                          {' ▾'}
                        </button>
                      </div>
                      </div>
                    </div>
                  )}
                  {activeJourney && (
                    <div className="journey-player" role="group" aria-label="Guided journey">
                      <div className="journey-player-controls">
                        <button
                          type="button"
                          className="journey-btn"
                          aria-label="Previous stop"
                          disabled={guidedIndex <= 0}
                          onClick={() => goJourneyStop(guidedIndex - 1)}
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          className="journey-btn journey-play"
                          aria-label={guidedPlaying ? 'Pause journey' : guidedStarted ? 'Play journey' : 'Begin journey'}
                          onClick={() => {
                            if (!guidedStarted) {
                              // Leaving preview — warp into the current stop,
                              // then the autoplay interval carries it forward.
                              setGuidedStarted(true)
                              const v = findVerse(activeJourney.stops[guidedIndex].verseId)
                              if (v) warpToVerse(v)
                              setGuidedPlaying(true)
                            } else {
                              setGuidedPlaying(!guidedPlaying)
                            }
                          }}
                        >
                          {guidedPlaying ? '❚❚' : '▶'}
                        </button>
                        <button
                          type="button"
                          className="journey-btn"
                          aria-label="Next stop"
                          disabled={guidedIndex >= activeJourney.stops.length - 1}
                          onClick={() => goJourneyStop(guidedIndex + 1)}
                        >
                          ›
                        </button>
                      </div>
                      <div className="journey-track-area">
                        <div className="journey-track">
                          <div className="journey-track-rail" />
                          <div
                            className="journey-track-fill"
                            style={{ width: `${(guidedIndex / Math.max(1, activeJourney.stops.length - 1)) * 100}%` }}
                          />
                          {activeJourney.stops.map((s, i) => (
                            <button
                              key={s.verseId}
                              type="button"
                              className={`journey-dot journey-dot-btn${i === guidedIndex ? ' active' : i < guidedIndex ? ' passed' : ''}`}
                              style={{ left: `${(i / Math.max(1, activeJourney.stops.length - 1)) * 100}%` }}
                              title={s.label}
                              onClick={() => goJourneyStop(i)}
                            />
                          ))}
                        </div>
                        <div className="journey-meta">
                          <div className="journey-meta-main">
                            <span className="journey-meta-ref">
                              {activeJourney.stops[guidedIndex].label}
                            </span>
                            <span className="journey-meta-sub">
                              {activeJourney.name} · {guidedIndex + 1}/{activeJourney.stops.length}
                            </span>
                            <span className="journey-meta-text">
                              {activeJourney.stops[guidedIndex].note}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="journey-read"
                            onClick={() => onOpenInReader(activeJourney.stops[guidedIndex].verseId)}
                          >
                            Read
                          </button>
                          <button
                            type="button"
                            className="journey-read"
                            onClick={() => { void shareJourneyCard(activeJourney).catch(() => {}) }}
                            title="Share this journey as an image"
                          >
                            Share
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="journey-btn"
                        aria-label="Exit journey"
                        onClick={endJourney}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </div>
              </Suspense>
              {diveFlash && (
                <div
                  key={diveFlash}
                  className="wf-dive-flash"
                  aria-hidden="true"
                  onAnimationEnd={(e) => {
                    if (e.target === e.currentTarget) setDiveFlash(null)
                  }}
                />
              )}
              {ctxMenu && (
                <div className="wf-ctx-menu" style={{ top: ctxMenu.y, left: ctxMenu.x }} onPointerDown={(e) => e.stopPropagation()}>
                  <div className="wf-ctx-ref">{ctxMenu.label}</div>
                  {DIVEABLE_BROWSE.test(ctxMenu.nodeId) && (
                    <button
                      type="button"
                      onClick={() => {
                        handleEnterNode(ctxMenu.nodeId)
                        setCtxMenu(null)
                      }}
                    >
                      Enter {ctxMenu.label} ▸
                    </button>
                  )}
                  {ctxMenu.verseId ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setBrowseSelectedId(`browse-v-${ctxMenu.verseId}`)
                          onSelect(ctxMenu.verseId!)
                          setCtxMenu(null)
                        }}
                      >
                        Select verse
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenInReader(ctxMenu.verseId!)
                          setCtxMenu(null)
                        }}
                      >
                        Open in Reader
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          togglePin(ctxMenu.verseId!)
                          setPins(getPins())
                          setCtxMenu(null)
                        }}
                      >
                        {pins.some((p) => p.verseId === ctxMenu.verseId) ? 'Unpin verse' : 'Pin verse'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onToggleBookmark?.(ctxMenu.verseId!)
                          setCtxMenu(null)
                        }}
                      >
                        {bookmarks.some((b) => b.verseId === ctxMenu.verseId) ? 'Remove bookmark' : 'Bookmark verse'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAddToSermon?.(ctxMenu.verseId!)
                          setCtxMenu(null)
                        }}
                      >
                        Add to sermon
                      </button>
                    </>
                  ) : (
                    !DIVEABLE_BROWSE.test(ctxMenu.nodeId) && (
                      <button
                        type="button"
                        onClick={() => {
                          setBrowseSelectedId(ctxMenu.nodeId)
                          setCtxMenu(null)
                        }}
                      >
                        Select
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        void navigator.clipboard?.writeText(ctxMenu.label)
                      } catch {
                        /* clipboard unavailable */
                      }
                      setCtxMenu(null)
                    }}
                  >
                    Copy {ctxMenu.verseId ? 'reference' : 'name'}
                  </button>
                </div>
              )}
              {/* Temp dev tool — position the camera at the view you want as
                  a level's default, tap 📸, and the capture list can be copied
                  out. Moves into developer settings later. */}
              <div className="wf-viewcap">
                <button
                  type="button"
                  className="wf-viewcap-btn"
                  onClick={captureView}
                  title="Capture the current camera view for this level"
                >
                  📸 {viewCaptures.length > 0 ? viewCaptures.length : 'view'}
                </button>
                {capOpen && viewCaptures.length > 0 && (
                  <div className="wf-viewcap-panel">
                    <div className="wf-viewcap-head">
                      <b>View captures</b>
                      <button type="button" onClick={() => setCapOpen(false)}>✕</button>
                    </div>
                    <div className="wf-viewcap-list">
                      {viewCaptures.map((c, i) => (
                        <div key={i} className="wf-viewcap-row">
                          <b>{c.level}</b>
                          {` pos(${c.position.x.toFixed(1)}, ${c.position.y.toFixed(1)}, ${c.position.z.toFixed(1)}) tgt(${c.target.x.toFixed(1)}, ${c.target.y.toFixed(1)}, ${c.target.z.toFixed(1)}) fov ${c.fov?.toFixed(0) ?? '—'} dist ${c.distance.toFixed(0)} fit ${c.fitDistance.toFixed(0)}`}
                        </div>
                      ))}
                    </div>
                    <div className="wf-viewcap-actions">
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            void navigator.clipboard?.writeText(JSON.stringify(viewCaptures, null, 2))
                          } catch {
                            /* clipboard unavailable */
                          }
                        }}
                      >
                        Copy JSON
                      </button>
                      <button type="button" onClick={() => setViewCaptures([])}>Clear</button>
                    </div>
                  </div>
                )}
              </div>
      </div>


    </div>
  )
}
