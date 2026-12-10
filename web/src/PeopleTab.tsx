import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchCachedJson } from './indexedStorage'
import { GitBranch, Loader2, Maximize2, Pause, Play, Search, Sparkles, Users, X } from 'lucide-react'
const GenealogySkyLazy = lazy(() => import('./GenealogySky').then((m) => ({ default: m.GenealogySky })))

import {
  familyOf,
  boxWidth,
  formatYears,
  getGenealogy,
  getGenealogyLayout,
  loadGenealogy,
  messianicLine,
  searchGenealogy,
  type GenealogyData,
  type GenealogyLayout,
} from './genealogy'

type Camera = { x: number; y: number; scale: number }

type Palette = {
  bg: string
  text: string
  muted: string
  accent: string
  gold: string
  female: string
  male: string
  edge: string
  edgeFaded: string
  nodeEdge: string
}

function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement)
  const pick = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback
  return {
    bg: pick('--bg', '#101318'),
    text: pick('--text', '#f2efe6'),
    muted: pick('--text-muted', '#a8b0b8'),
    accent: pick('--accent', '#d7be7d'),
    gold: '#e8c45a',
    female: '#d98aa6',
    male: '#7fa8d9',
    edge: pick('--text-muted', '#a8b0b8'),
    edgeFaded: 'rgba(128,128,128,0.12)',
    nodeEdge: pick('--bg', '#101318'),
  }
}

function importance(v: number): number {
  return Math.min(1, Math.sqrt(Math.max(0, v)) / 22)
}

function nodeRadius(v: number, jc: boolean): number {
  return 3.5 + importance(v) * 6 + (jc ? 1.5 : 0)
}

// Major biblical-world events (traditional approximate dates) — the
// historical-context spine of the detail panel timeline.
const WORLD_EVENTS: [number, string][] = [
  [-4000, 'Creation'],
  [-2400, 'The Flood'],
  [-2200, 'Tower of Babel'],
  [-1921, 'Call of Abraham'],
  [-1446, 'The Exodus'],
  [-1406, 'Conquest of Canaan'],
  [-1050, 'Saul crowned'],
  [-1010, 'David crowned'],
  [-960, 'Solomon builds the temple'],
  [-931, 'Kingdom divides'],
  [-722, 'Israel falls to Assyria'],
  [-586, 'Jerusalem falls'],
  [-538, 'Return from exile'],
  [-515, 'Second temple finished'],
  [-445, 'Nehemiah rebuilds the walls'],
  [-4, 'Jesus born'],
  [30, 'Crucifixion'],
  [70, 'Temple destroyed'],
]

// Best-guess life window: birth/death years win; the activity window fills in
// for people whose own dates were never recorded.
function lifeWindow(p: { b: number | null; d: number | null; minY?: number | null; maxY?: number | null }): [number, number] | null {
  if (p.b !== null && p.b !== undefined && p.d !== null && p.d !== undefined) return [Math.min(p.b, p.d), Math.max(p.b, p.d)]
  if (p.b !== null && p.b !== undefined) return [p.b, p.b + 70]
  if (p.d !== null && p.d !== undefined) return [p.d - 70, p.d]
  if (p.minY != null && p.maxY != null && p.maxY > p.minY) {
    // activity windows in the source can run long — cap at a plausible lifetime
    const span = Math.min(90, p.maxY - p.minY)
    return [p.minY, p.minY + span]
  }
  if (p.minY != null) return [p.minY, p.minY + 60]
  return null
}

type CuratedCharacter = {
  id: string
  name: string
  aliases?: string[]
  era?: string
  approxDateRange?: string
  summary?: string
  events?: { order: number; placeId?: string; passages?: { book: string; startChapter: number; endChapter?: number }[]; label: string }[]
}

export function PeopleTab({ onSearchName, onOpenPassage, theme = 'dark' }: { onSearchName?: (name: string) => void; onOpenPassage?: (book: string, chapter: number) => void; theme?: 'light' | 'dark' }) {
  const [viewMode, setViewMode] = useState<'tree' | 'sky'>('tree')
  const [data, setData] = useState<GenealogyData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [selected, setSelected] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [lineOnly, setLineOnly] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [curated, setCurated] = useState<CuratedCharacter[] | null>(null)
  useEffect(() => {
    fetchCachedJson<CuratedCharacter[]>('/data/characters.json', 'characters')
      .then(setCurated)
      .catch(() => setCurated(null))
  }, [])
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [fullTree, setFullTree] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [skyFitSignal, setSkyFitSignal] = useState(0)
  const expandedRef = useRef<Set<number>>(new Set())
  const expandVersionRef = useRef(0)
  const visCacheRef = useRef<{ version: number; set: Set<number> } | null>(null)
  const playingRef = useRef(false)
  const fullTreeRef = useRef(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const cameraRef = useRef<Camera>({ x: 0, y: 0, scale: 1 })
  const targetCameraRef = useRef<Camera | null>(null)
  const pointerRef = useRef<{
    down: boolean
    moved: boolean
    x: number
    y: number
    pinch: number | null
    cam: Camera
  }>({ down: false, moved: false, x: 0, y: 0, pinch: null, cam: { x: 0, y: 0, scale: 1 } })
  const rafRef = useRef(0)
  const zoomAnimRef = useRef<{ scale: number; wx: number; wy: number; mx: number; my: number; rw: number; rh: number } | null>(null)
  const inertiaRef = useRef<{ vx: number; vy: number } | null>(null)
  const needsDrawRef = useRef(true)
  const paletteRef = useRef<Palette>(readPalette())
  const selectedRef = useRef<number | null>(null)
  const lineOnlyRef = useRef(false)
  const hoverRef = useRef<number | null>(null)

  selectedRef.current = selected
  lineOnlyRef.current = lineOnly
  expandedRef.current = expanded
  playingRef.current = playing
  fullTreeRef.current = fullTree

  useEffect(() => {
    let cancelled = false
    loadGenealogy()
      .then((d) => {
        if (cancelled) return
        setData(d)
      })
      .catch((e) => {
        console.error('genealogy load failed', e)
        if (!cancelled) setError('Could not load the family tree data.')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const lineMembers = useMemo(() => new Set(messianicLine()), [data])

  // the structural visible set: golden line, their children, notable figures,
  // plus anything inside branches the user expanded. In full-tree mode the
  // layout is unrestricted and this is null.
  const structureSet = useMemo(() => {
    if (!data || fullTree) return null
    const vis = new Set<number>()
    data.people.forEach((p, i) => {
      if (p.jc) vis.add(i)
    })
    data.people.forEach((p, i) => {
      if (p.jc) for (const c of p.c ?? []) vis.add(c)
    })
    data.people.forEach((p, i) => {
      if (importance(p.v) >= 0.32) vis.add(i)
    })
    let changed = true
    for (let pass = 0; changed && pass < 140; pass++) {
      changed = false
      data.people.forEach((p, i) => {
        if (vis.has(i)) return
        for (const parent of [p.f, p.m]) {
          if (parent >= 0 && vis.has(parent) && expanded.has(parent)) {
            vis.add(i)
            changed = true
            break
          }
        }
      })
    }
    // spouses join their visible partners — a couple reads as one unit
    data.people.forEach((p, i) => {
      if (vis.has(i)) for (const q of p.p) vis.add(q)
    })
    return vis
  }, [data, expanded, fullTree])

  // layout re-flows over exactly the visible people — expanding a branch
  // makes room for it right there instead of revealing a distant pre-laid gap
  const layout = useMemo(
    () => (data ? getGenealogyLayout(structureSet) : null),
    [data, structureSet],
  )
  const structureRef = useRef<Set<number> | null>(null)
  structureRef.current = structureSet

  const centerOn = useCallback(
    (idx: number, scale?: number) => {
      const lay = getGenealogyLayout(structureRef.current)
      if (!lay) return
      const node = lay.posByIdx.get(idx)
      if (!node) return
      const cam = cameraRef.current
      targetCameraRef.current = {
        x: node.x,
        y: node.y,
        scale: scale ?? Math.max(cam.scale, 1.4),
      }
      needsDrawRef.current = true
    },
    [],
  )

  const fitLine = useCallback(() => {
    if (viewMode === 'sky') {
      setPlaying(false)
      setSkyFitSignal((v) => v + 1)
      return
    }
    const lay = getGenealogyLayout(structureRef.current)
    const host = hostRef.current
    if (!lay || !host) return
    const members = messianicLine()
    if (!members.length) return
    let minY = Infinity
    let maxY = -Infinity
    let minX = Infinity
    let maxX = -Infinity
    for (const idx of members) {
      const node = lay.posByIdx.get(idx)
      if (!node) continue
      minY = Math.min(minY, node.y)
      maxY = Math.max(maxY, node.y)
      minX = Math.min(minX, node.x)
      maxX = Math.max(maxX, node.x)
    }
    const h = host.clientHeight
    const w = host.clientWidth
    const spanY = maxY - minY + 200
    const spanX = Math.max(maxX - minX + 320, 420)
    const scale = Math.max(0.06, Math.min(h / spanY, w / spanX))
    targetCameraRef.current = {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      scale,
    }
    needsDrawRef.current = true
  }, [viewMode])

  // initial camera: center on the golden line once layout is ready
  useEffect(() => {
    if (!layout) return
    const adamIdx = data?.people.findIndex((p) => p.n === 'Adam') ?? -1
    if (adamIdx >= 0 && layout.posByIdx.has(adamIdx)) {
      cameraRef.current = {
        x: layout.posByIdx.get(adamIdx)!.x,
        y: 400,
        scale: 0.9,
      }
    }
    needsDrawRef.current = true
  }, [layout, data])

  // redraw when theme colors change (class on <html> flips — poll cheaply on selection/tab actions)
  useEffect(() => {
    const observer = new MutationObserver(() => {
      paletteRef.current = readPalette()
      needsDrawRef.current = true
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => observer.disconnect()
  }, [])

  // -- canvas render loop ----------------------------------------------------
  useEffect(() => {
    if (!layout || !data) return
    const canvas = canvasRef.current
    const host = hostRef.current
    if (!canvas || !host) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.max(1, host.clientWidth * dpr)
      canvas.height = Math.max(1, host.clientHeight * dpr)
      canvas.style.width = `${host.clientWidth}px`
      canvas.style.height = `${host.clientHeight}px`
      needsDrawRef.current = true
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(host)

    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.width / dpr
      const h = canvas.height / dpr
      const cam = cameraRef.current
      const pal = paletteRef.current
      const sel = selectedRef.current
      const lineMode = lineOnlyRef.current

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = pal.bg
      ctx.fillRect(0, 0, w, h)

      const toScreen = (wx: number, wy: number): [number, number] => [
        (wx - cam.x) * cam.scale + w / 2,
        (wy - cam.y) * cam.scale + h / 2,
      ]

      const traceIdx = sel
      const fam = traceIdx !== null ? familyOf(traceIdx) : null
      const dimOthers = fam !== null

      // visible world bounds with margin
      const margin = 140 / cam.scale
      const wx0 = cam.x - w / 2 / cam.scale - margin
      const wx1 = cam.x + w / 2 / cam.scale + margin
      const wy0 = cam.y - h / 2 / cam.scale - margin
      const wy1 = cam.y + h / 2 / cam.scale + margin

      // visibility is layout membership — the layout itself was computed over
      // exactly the people who should appear, so branches re-flow compactly
      const branchVis = layout.posByIdx

      // zoom-filtered density for kinless era people: they are unreachable
      // through branches, so they fade in as the camera goes deep instead
      const kinlessImpMin = cam.scale > 2.2 ? 0.12 : cam.scale > 1.2 ? 0.3 : cam.scale > 0.7 ? 0.52 : 0.75

      const nodeVisible = (idx: number): boolean => {
        if (!layout.posByIdx.has(idx)) return false
        if (lineMode && !lineMembers.has(idx)) return false
        if (idx === sel || idx === hoverRef.current) return true
        if (fullTreeRef.current) {
          // the full fabric — but kinless era dust still fades in with depth,
          // otherwise dense eras drown every other signal
          const p = data.people[idx]
          const kinless = p.f < 0 && p.m < 0 && !(p.c && p.c.length)
          if (!kinless) return true
          return importance(p.v) >= kinlessImpMin
        }
        return true
      }

      // era rail — biblical time down the left edge, anchored to key figures
      {
        const find1 = (name: string) => data.people.findIndex((pp) => pp.n === name && pp.jc)
        const gOf = (name: string, fallback: number) => {
          const i = find1(name)
          return i >= 0 ? data.people[i].gen : fallback
        }
        const gNoah = gOf('Noah', 10)
        const gAbraham = gOf('Abraham', 20)
        const gMoses = gOf('Moses', 27)
        const gDavid = gOf('David', 36)
        const gJesus = Math.max(...data.people.filter((pp) => pp.jc).map((pp) => pp.gen), 70)
        const eras: [string, number, number][] = [
          ['Antediluvian', 0, gNoah],
          ['Nations', gNoah, gAbraham],
          ['Patriarchs', gAbraham, gMoses],
          ['Exodus & Judges', gMoses, gDavid],
          ['Kingdom', gDavid, gDavid + 15],
          ['Exile & Return', gDavid + 15, gDavid + 22],
          ['Second Temple', gDavid + 22, gJesus - 1],
          ['Apostolic', gJesus - 1, layout.maxGen + 1],
        ]
        ctx.font = '600 10px system-ui, sans-serif'
        for (const [label, g0, g1] of eras) {
          const [, y0s] = toScreen(0, layout.rowY[g0] ?? g0 * 150)
          const [, y1s] = toScreen(0, layout.rowY[Math.min(g1, layout.rowY.length - 1)] ?? g1 * 150)
          const top = Math.max(0, y0s)
          const bottom = Math.min(h, y1s)
          if (bottom <= 0 || top >= h || bottom - top < 14) continue
          ctx.fillStyle = pal.muted
          ctx.globalAlpha = 0.08
          ctx.fillRect(0, top, 14, bottom - top)
          ctx.globalAlpha = 0.75
          ctx.fillStyle = pal.text
          // vertical era label along the strip
          ctx.save()
          ctx.translate(10, (top + bottom) / 2)
          ctx.rotate(-Math.PI / 2)
          ctx.textAlign = 'center'
          ctx.fillText(label, 0, 0)
          ctx.textAlign = 'start'
          ctx.restore()
          ctx.globalAlpha = 1
        }
      }

      // timeline sync: the selected person's generation band glows
      if (sel !== null) {
        const selNode = layout.posByIdx.get(sel)
        if (selNode) {
          const gy = layout.rowY[selNode.gen] ?? selNode.gen * 150
          const gh = (layout.rowY[selNode.gen + 1] ?? gy + 150) - gy
          const [, by0] = toScreen(0, gy)
          const [, by1] = toScreen(0, gy + gh)
          ctx.fillStyle = pal.accent
          ctx.globalAlpha = 0.055
          ctx.fillRect(0, by0, w, by1 - by0)
          ctx.globalAlpha = 1
        }
      }

      // year rail — world-anchored just left of the golden spine, so the dates
      // travel with the tree and sit close to the people they describe
      {
        ctx.font = '600 11px system-ui, sans-serif'
        ctx.fillStyle = pal.muted
        ctx.textAlign = 'right'
        let lastLabelY = -Infinity
        for (let g = 0; g <= layout.maxGen; g += 2) {
          const yr = layout.yearAtGen(g)
          if (yr === null) continue
          const [sx2, sy] = toScreen(-150, layout.rowY[g] ?? g * 150)
          if (sy < 10 || sy > h - 10 || sy - lastLabelY < 42) continue
          if (sx2 < -80 || sx2 > w + 80) continue
          lastLabelY = sy
          const txt = yr < 0 ? (Math.round(-yr / 10) * 10) + ' BC' : yr < 5 ? 'AD' : 'AD ' + (Math.round(yr / 10) * 10)
          ctx.globalAlpha = 0.65
          ctx.fillText(txt, sx2, sy + 4)
          ctx.globalAlpha = 1
        }
        ctx.textAlign = 'start'
      }

      // generation row separators + era labels (every 10 generations)
      ctx.strokeStyle = pal.edgeFaded
      ctx.lineWidth = 1
      ctx.font = '10px system-ui, sans-serif'
      ctx.fillStyle = pal.muted
      for (let g = 0; g <= layout.maxGen; g += 10) {
        const gy = layout.rowY[g] ?? g * 150
        const [, sy] = toScreen(0, gy - 75)
        if (sy < -20 || sy > h + 20) continue
        ctx.beginPath()
        ctx.moveTo(0, sy)
        ctx.lineTo(w, sy)
        ctx.stroke()
        ctx.fillText(`generation ${g}`, 8, sy - 3)
      }

      // edges — orthogonal pedigree routing: drop out of the couple's bottom,
      // across a horizontal bus, down into the child's top. Real chart lines.
      const BOX_H = 34
      for (const edge of layout.edges) {
        if (lineMode && !(lineMembers.has(edge.from) && lineMembers.has(edge.to))) continue
        if (!nodeVisible(edge.from) || !nodeVisible(edge.to)) continue
        const a = layout.posByIdx.get(edge.from)
        const b = layout.posByIdx.get(edge.to)
        if (!a || !b) continue
        if ((a.x < wx0 && b.x < wx0) || (a.x > wx1 && b.x > wx1) || (a.y < wy0 && b.y < wy0) || (a.y > wy1 && b.y > wy1)) continue

        const inFocus = fam !== null && fam.has(edge.from) && fam.has(edge.to)
        const golden = edge.golden && edge.kind === 'parent'

        if (edge.kind === 'partner') {
          // marriage bar: short horizontal link between the paired boxes
          const left = a.x < b.x ? a : b
          const right = a.x < b.x ? b : a
          const lw = boxWidth(data.people[left.idx].n) / 2
          const rw = boxWidth(data.people[right.idx].n) / 2
          const [x0s, ys] = toScreen(left.x + lw, left.y)
          const [x1s] = toScreen(right.x - rw, right.y)
          ctx.strokeStyle = dimOthers && inFocus ? pal.accent : dimOthers ? pal.edgeFaded : pal.muted
          ctx.globalAlpha = dimOthers ? (inFocus ? 0.9 : 0.05) : 0.55
          ctx.lineWidth = Math.max(0.8, 1.6 * Math.min(1.5, cam.scale))
          ctx.beginPath()
          ctx.moveTo(x0s, ys)
          ctx.lineTo(x1s, ys)
          ctx.stroke()
          ctx.globalAlpha = 1
          continue
        }

        // parent edge — when both parents are visible partners, the child
        // hangs from the couple midpoint and only the father's edge draws
        const childP = data.people[edge.to]
        const otherParent = edge.from === childP.f ? childP.m : childP.f
        const partnered = otherParent >= 0 && data.people[edge.from].p.includes(otherParent) && nodeVisible(otherParent)
        if (partnered && edge.from !== childP.f) continue
        let originX = a.x
        if (partnered) {
          const otherPos = layout.posByIdx.get(otherParent)
          if (otherPos) originX = (a.x + otherPos.x) / 2
        }

        if (dimOthers && inFocus) {
          ctx.strokeStyle = golden ? pal.gold : pal.accent
          ctx.globalAlpha = 0.95
          ctx.lineWidth = Math.max(1.6, 2.4 * Math.min(1.5, cam.scale))
        } else if (golden) {
          ctx.strokeStyle = pal.gold
          ctx.globalAlpha = dimOthers ? 0.07 : 0.85
          ctx.lineWidth = Math.max(1.2, 2 * Math.min(1.5, cam.scale))
        } else {
          ctx.strokeStyle = dimOthers ? pal.edgeFaded : pal.edge
          ctx.globalAlpha = dimOthers ? 0.05 : 0.5
          ctx.lineWidth = Math.max(0.6, 1.1 * Math.min(1.5, cam.scale))
        }

        // elbow: vertical drop from parent bottom, horizontal bus, vertical
        // into the child top — sharp right angles, followable at a glance
        const parentBottom = a.y + BOX_H / 2
        const childTop = b.y - BOX_H / 2
        const busY = (parentBottom + childTop) / 2
        const [ox, oy] = toScreen(originX, parentBottom)
        const [, busSy] = toScreen(0, busY)
        const [cxs, cys] = toScreen(b.x, childTop)
        ctx.beginPath()
        ctx.moveTo(ox, oy)
        ctx.lineTo(ox, busSy)
        ctx.lineTo(cxs, busSy)
        ctx.lineTo(cxs, cys)
        ctx.stroke()
        ctx.globalAlpha = 1
      }

      // nodes — chart boxes: every visible person is a labeled capsule whose
      // width the layout guaranteed. Text scales with the world; when boxes
      // shrink past readability they collapse to ticks and the gold spine
      // carries the overview.
      const visible = layout.nodes.filter((node) => {
        if (!nodeVisible(node.idx)) return false
        return node.x >= wx0 && node.x <= wx1 && node.y >= wy0 && node.y <= wy1
      })
      visible.sort((a, b) => (data.people[b.idx].v || 0) - (data.people[a.idx].v || 0))

      for (const node of visible) {
        const p = data.people[node.idx]
        const [sx, sy] = toScreen(node.x, node.y)
        const jc = !!p.jc
        const inFocus = fam !== null && fam.has(node.idx)
        const dimmed = dimOthers && !inFocus
        const isSelected = sel === node.idx
        const isHover = hoverRef.current === node.idx

        const bw = boxWidth(p.n) * cam.scale
        const bh = 34 * cam.scale

        if (bw < 12) {
          // far zoom — tick marks, the fabric overview
          ctx.beginPath()
          ctx.arc(sx, sy, Math.max(1.2, 3.5 * cam.scale) + (jc ? 1 : 0), 0, Math.PI * 2)
          ctx.fillStyle = jc ? pal.gold : p.g === 'F' ? pal.female : pal.male
          ctx.globalAlpha = dimmed ? 0.07 : jc ? 0.95 : 0.7
          ctx.fill()
          ctx.globalAlpha = 1
          continue
        }

        const x0 = sx - bw / 2
        const y0 = sy - bh / 2
        const radius = Math.min(bh / 2, 8 * cam.scale)
        ctx.beginPath()
        ctx.roundRect(x0, y0, bw, bh, radius)
        ctx.fillStyle = jc ? pal.gold : p.g === 'F' ? pal.female : pal.male
        ctx.globalAlpha = dimmed ? 0.08 : inFocus || isSelected || isHover ? 0.97 : 0.85
        ctx.fill()
        ctx.globalAlpha = 1
        if (isSelected || isHover || jc) {
          ctx.lineWidth = isSelected ? 2.4 : isHover ? 1.8 : 1
          ctx.strokeStyle = isSelected || isHover ? pal.accent : pal.nodeEdge
          ctx.stroke()
        }

        // the name — the whole point of the chart
        if (bw > 30) {
          const fontSize = 14.5 * cam.scale
          ctx.font = (jc || isSelected ? '600 ' : '500 ') + fontSize + 'px system-ui, sans-serif'
          ctx.fillStyle = pal.bg
          ctx.globalAlpha = dimmed ? 0.15 : 0.95
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(p.n, sx, sy + fontSize * 0.05)
          ctx.textAlign = 'start'
          ctx.textBaseline = 'alphabetic'
          ctx.globalAlpha = 1
        }

        // +N badge: hidden children waiting behind this person
        if (!dimmed) {
          const kids = p.c ?? []
          if (kids.length) {
            const hidden = kids.filter((c) => !branchVis.has(c)).length
            if (hidden > 0) {
              const bx = sx + bw / 2 - 4
              const by = y0 - 11
              ctx.font = '600 9px system-ui, sans-serif'
              const txt = '+' + hidden
              const tw2 = ctx.measureText(txt).width + 7
              ctx.beginPath()
              ctx.roundRect(bx, by, tw2, 12, 6)
              ctx.fillStyle = pal.accent
              ctx.globalAlpha = 0.95
              ctx.fill()
              ctx.globalAlpha = 1
              ctx.fillStyle = pal.bg
              ctx.fillText(txt, bx + 3.5, by + 9.5)
            }
          }
        }
      }
    }

    const tick = () => {
      // eased zoom: glide the scale and re-anchor the cursor's world point
      const zt = zoomAnimRef.current
      if (zt) {
        const cam = cameraRef.current
        const ds = zt.scale - cam.scale
        if (Math.abs(ds) < cam.scale * 0.004) {
          const scale = zt.scale
          cameraRef.current = {
            x: zt.wx - (zt.mx - zt.rw / 2) / scale,
            y: zt.wy - (zt.my - zt.rh / 2) / scale,
            scale,
          }
          zoomAnimRef.current = null
        } else {
          const scale = cam.scale + ds * 0.22
          cameraRef.current = {
            x: zt.wx - (zt.mx - zt.rw / 2) / scale,
            y: zt.wy - (zt.my - zt.rh / 2) / scale,
            scale,
          }
        }
        needsDrawRef.current = true
      }
      // pan inertia: flick decays exponentially until the next touch
      const inertia = inertiaRef.current
      if (inertia && !zt) {
        const cam = cameraRef.current
        const speed = Math.hypot(inertia.vx, inertia.vy)
        if (speed < 0.02) inertiaRef.current = null
        else {
          cameraRef.current = {
            x: cam.x - inertia.vx / cam.scale,
            y: cam.y - inertia.vy / cam.scale,
            scale: cam.scale,
          }
          inertia.vx *= 0.94
          inertia.vy *= 0.94
          needsDrawRef.current = true
        }
      }
      // ease camera toward target
      const target = targetCameraRef.current
      if (target) {
        const cam = cameraRef.current
        const dx = target.x - cam.x
        const dy = target.y - cam.y
        const ds = target.scale - cam.scale
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(ds) < 0.002) {
          cameraRef.current = { ...target }
          targetCameraRef.current = null
        } else {
          cameraRef.current = {
            x: cam.x + dx * 0.18,
            y: cam.y + dy * 0.18,
            scale: cam.scale + ds * 0.18,
          }
        }
        needsDrawRef.current = true
      }
      if (needsDrawRef.current) {
        needsDrawRef.current = false
        draw()
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafRef.current)
      ro.disconnect()
    }
  }, [layout, data, lineMembers])

  // -- interaction -----------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !layout) return

    const screenToWorld = (sx: number, sy: number): [number, number] => {
      const rect = canvas.getBoundingClientRect()
      const cam = cameraRef.current
      const x = (sx - rect.left - rect.width / 2) / cam.scale + cam.x
      const y = (sy - rect.top - rect.height / 2) / cam.scale + cam.y
      return [x, y]
    }

    const hitTest = (sx: number, sy: number): number | null => {
      const [wx, wy] = screenToWorld(sx, sy)
      let best: number | null = null
      let bestD = 16 / cameraRef.current.scale + 6
      for (const node of layout.nodes) {
        if (lineOnlyRef.current && !lineMembers.has(node.idx)) continue
        const p2 = getGenealogy()?.people[node.idx]
        const halfW = boxWidth(p2?.n ?? '') / 2 + 4
        const dx = Math.abs(node.x - wx) - halfW
        const dy = Math.abs(node.y - wy) - 20
        const dist = Math.sqrt(Math.max(0, dx) * Math.max(0, dx) + Math.max(0, dy) * Math.max(0, dy))
        if (dist < bestD) {
          bestD = dist
          best = node.idx
        }
      }
      return best
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const cam = cameraRef.current
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      // accumulate into the zoom animation target rather than jumping —
      // the tick loop glides there and the cursor anchor stays glued
      const zt = zoomAnimRef.current
      const baseScale = zt ? zt.scale : cam.scale
      const wx = (mx - rect.width / 2) / cam.scale + cam.x
      const wy = (my - rect.height / 2) / cam.scale + cam.y
      const factor = Math.exp(-e.deltaY * 0.0016)
      zoomAnimRef.current = {
        scale: Math.min(6, Math.max(0.05, baseScale * factor)),
        wx: zt ? zt.wx : wx,
        wy: zt ? zt.wy : wy,
        mx,
        my,
        rw: rect.width,
        rh: rect.height,
      }
      targetCameraRef.current = null
      inertiaRef.current = null
    }

    const onPointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      pointerRef.current = {
        down: true,
        moved: false,
        x: e.clientX,
        y: e.clientY,
        pinch: null,
        cam: { ...cameraRef.current },
      }
    }

    const moveSamples: { x: number; y: number; t: number }[] = []
    const onPointerMove = (e: PointerEvent) => {
      const state = pointerRef.current
      if (!state.down) {
        const hit = hitTest(e.clientX, e.clientY)
        if (hit !== hoverRef.current) {
          hoverRef.current = hit
          canvas.style.cursor = hit !== null ? 'pointer' : 'grab'
          needsDrawRef.current = true
        }
        return
      }
      const dx = e.clientX - state.x
      const dy = e.clientY - state.y
      if (Math.abs(dx) + Math.abs(dy) > 4) state.moved = true
      if (state.moved) {
        cameraRef.current = {
          x: state.cam.x - dx / state.cam.scale,
          y: state.cam.y - dy / state.cam.scale,
          scale: state.cam.scale,
        }
        targetCameraRef.current = null
        zoomAnimRef.current = null
        inertiaRef.current = null
        // keep a short velocity trail for the release fling
        moveSamples.push({ x: e.clientX, y: e.clientY, t: performance.now() })
        if (moveSamples.length > 8) moveSamples.shift()
        needsDrawRef.current = true
      }
    }

    const onPointerUp = (e: PointerEvent) => {
      const state = pointerRef.current
      // ignore stray mouseups that land on the canvas when the press began
      // elsewhere (e.g. picking a search result — the dropdown unmounts
      // mid-click and the release falls through to the canvas)
      const wasDown = state.down
      state.down = false
      if (!wasDown) return
      if (!state.moved) {
        const hit = hitTest(e.clientX, e.clientY)
        setSelected(hit)
        setPanelOpen(hit !== null)
        if (hit !== null) centerOn(hit)
      } else {
        // release fling: velocity across the last ~90ms of the drag
        const now = performance.now()
        const recent = moveSamples.filter((sm) => now - sm.t < 120)
        if (recent.length > 1) {
          const first = recent[0]
          const last = recent[recent.length - 1]
          const dt = Math.max(1, last.t - first.t)
          const vx = ((last.x - first.x) / dt) * 16
          const vy = ((last.y - first.y) / dt) * 16
          if (Math.hypot(vx, vy) > 1.2) inertiaRef.current = { vx, vy }
        }
        moveSamples.length = 0
      }
    }

    // pinch zoom via touch events (pointer events don't expose distance)
    let lastPinch: number | null = null
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault()
        const [t1, t2] = [e.touches[0], e.touches[1]]
        const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY)
        if (lastPinch !== null) {
          const cam = cameraRef.current
          const scale = Math.min(6, Math.max(0.05, cam.scale * (dist / lastPinch)))
          cameraRef.current = { ...cam, scale }
          needsDrawRef.current = true
        }
        lastPinch = dist
      }
    }
    const onTouchEnd = () => {
      lastPinch = null
    }

    const onDblClick = (e: MouseEvent) => {
      const hit = hitTest(e.clientX, e.clientY)
      const target = hit ?? selectedRef.current
      if (target !== null) toggleExpand(target)
    }

    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('dblclick', onDblClick)
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('touchmove', onTouchMove, { passive: false })
    canvas.addEventListener('touchend', onTouchEnd)
    return () => {
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('dblclick', onDblClick)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('touchmove', onTouchMove)
      canvas.removeEventListener('touchend', onTouchEnd)
    }
  }, [layout, lineMembers, centerOn])

  const toggleExpand = useCallback((idx: number) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
    expandVersionRef.current += 1
    needsDrawRef.current = true
  }, [])

  useEffect(() => {
    needsDrawRef.current = true
  }, [selected, lineOnly, expanded, fullTree])

  // cinematic autoplay: glide down the golden spine, dwell on each figure,
  // trace-highlight following the camera. Any manual interaction stops it.
  useEffect(() => {
    if (!playing || !layout || viewMode === 'sky') return
    const chain = messianicLine()
    if (!chain.length) return
    let i = 0
    const step = () => {
      const idx = chain[i % chain.length]
      const node = layout.posByIdx.get(idx)
      if (node) {
        targetCameraRef.current = { x: node.x, y: node.y, scale: Math.max(1.5, cameraRef.current.scale) }
        setSelected(idx)
        needsDrawRef.current = true
      }
      i += 1
    }
    step()
    const timer = window.setInterval(step, 1600)
    return () => window.clearInterval(timer)
  }, [playing, layout, viewMode])

  // any manual camera interaction halts the flight
  useEffect(() => {
    if (!playing || viewMode === 'sky') return
    const canvas = canvasRef.current
    if (!canvas) return
    const stop = () => setPlaying(false)
    canvas.addEventListener('wheel', stop, { passive: true })
    canvas.addEventListener('pointerdown', stop)
    return () => {
      canvas.removeEventListener('wheel', stop)
      canvas.removeEventListener('pointerdown', stop)
    }
  }, [playing, viewMode])

  const results = useMemo(() => searchGenealogy(query), [query, data])

  const pickPerson = (idx: number) => {
    setPlaying(false)
    setSelected(idx)
    setPanelOpen(true)
    setQuery('')
    centerOn(idx)
    // reveal the branch: expand every ancestor so the picked person is visible
    if (data) {
      setExpanded((prev) => {
        const next = new Set(prev)
        let cur = idx
        let guard = 0
        const people = data.people
        while (guard++ < 130) {
          const p = people[cur]
          if (!p) break
          if (p.jc) break // reached the always-visible spine
          const parent = p.f >= 0 ? p.f : p.m
          if (parent < 0) break
          next.add(parent)
          cur = parent
        }
        if (next.size !== prev.size) expandVersionRef.current += 1
        return next
      })
      needsDrawRef.current = true
    }
  }

  const selectedPerson = selected !== null && data ? data.people[selected] : null

  const relChips = useMemo(() => {
    if (selected === null || !data) return null
    const p = data.people[selected]
    const chip = (idx: number, role: string) => ({ idx, role, name: data.people[idx]?.n ?? '?' })
    const chips: { idx: number; role: string; name: string }[] = []
    if (p.f >= 0) chips.push(chip(p.f, 'Father'))
    if (p.m >= 0) chips.push(chip(p.m, 'Mother'))
    for (const q of p.p) chips.push(chip(q, p.g === 'F' ? 'Husband' : 'Wife'))
    for (const c of p.c ?? []) chips.push(chip(c, 'Child'))
    return chips
  }, [selected, data])

  if (error) {
    return <div className="panel empty people-empty">{error}</div>
  }
  if (!data || !layout) {
    return (
      <div className="panel empty people-empty">
        <Loader2 className="spin" size={20} /> Loading the family tree…
      </div>
    )
  }

  return (
    <div className="people-tab">
      <div className="people-toolbar">
        <div className="people-search">
          <Search size={14} />
          <input
            type="text"
            placeholder={`Search ${data.count.toLocaleString()} people…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="people-search-clear" onClick={() => setQuery('')} aria-label="Clear">
              <X size={13} />
            </button>
          )}
          {query.trim().length >= 2 && (
            <div className="people-search-results">
              {results.length === 0 && <div className="people-search-empty">No one by that name.</div>}
              {results.map((idx) => (
                <button key={idx} type="button" onMouseDown={(e) => { e.preventDefault(); pickPerson(idx) }}>
                  <span className="people-search-name">{data.people[idx].n}</span>
                  <span className="people-search-meta">
                    {data.people[idx].jc ? '· line of Jesus ' : ''}gen {data.people[idx].gen}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          className={`people-toggle ${lineOnly ? 'active' : ''}`}
          onClick={() => setLineOnly((v) => !v)}
          title="Show only the line from Adam to Jesus"
        >
          <Users size={14} /> Line of Jesus
        </button>
        <button
          type="button"
          className={`people-toggle ${fullTree ? 'active' : ''}`}
          onClick={() => setFullTree((v) => !v)}
          title="Toggle the full family fabric vs the clean golden spine"
        >
          <GitBranch size={14} /> {fullTree ? 'Full tree' : 'Curated'}
        </button>
        <button type="button" className="people-toggle" onClick={fitLine} title="Fit the golden line in view">
          <Maximize2 size={14} /> Fit line
        </button>
        <button
          type="button"
          className={`people-toggle ${playing ? 'active' : ''}`}
          onClick={() => setPlaying((v) => !v)}
          title="Glide down the golden line, generation by generation"
        >
          {playing ? <Pause size={14} /> : <Play size={14} />} {playing ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          className={`people-toggle ${viewMode === 'sky' ? 'active' : ''}`}
          onClick={() => setViewMode((v) => (v === 'sky' ? 'tree' : 'sky'))}
          title="Fly the family tree in 3D"
        >
          <Sparkles size={14} /> {viewMode === 'sky' ? '2D tree' : 'Sky'}
        </button>
      </div>

      <div className="people-body">
        <div className="people-canvas-host" ref={hostRef}>
          {viewMode === 'sky' ? (
            <Suspense fallback={<div className="people-sky-loading"><Loader2 className="spin" size={18} /> Entering the sky…</div>}>
              <GenealogySkyLazy
                data={data}
                layout={layout}
                theme={theme}
                selected={selected}
                lineOnly={lineOnly}
                fullTree={fullTree}
                expanded={expanded}
                playing={playing}
                fitSignal={skyFitSignal}
                onPlayingChange={setPlaying}
                onToggleExpand={toggleExpand}
                onNavigate={(idx) => setSelected(idx)}
                onSelect={(idx) => {
                  setSelected(idx)
                  setPanelOpen(idx !== null)
                }}
              />
            </Suspense>
          ) : null}
          <canvas ref={canvasRef} className="people-canvas" style={{ display: viewMode === 'sky' ? 'none' : 'block' }} />
          <div className={`people-legend ${viewMode === 'sky' ? 'people-legend-sky' : ''}`}>
            <span><i className="dot gold" /> line of Jesus</span>
            <span><i className="dot male" /> male</span>
            <span><i className="dot female" /> female</span>
            <span><i className="dash" /> marriage</span>
            {viewMode === 'sky' && <span className="people-sky-hint">tap selects · double-tap/± toggles branches</span>}
          </div>
        </div>

        {panelOpen && selectedPerson && selected !== null && (
          <aside className="people-detail">
            <div className="people-detail-head">
              <div>
                <h3>{selectedPerson.n}</h3>
                <div className="people-detail-meta">
                  {formatYears(selectedPerson)}
                  {selectedPerson.jc ? <span className="people-jc-badge">line of Jesus</span> : null}
                  {selectedPerson.cain ? <span className="people-cain-badge">line of Cain</span> : null}
                </div>
              </div>
              <button type="button" className="people-detail-close" onClick={() => setPanelOpen(false)} aria-label="Close">
                <X size={15} />
              </button>
            </div>
            <div className="people-detail-stats">
              <span>generation {selectedPerson.gen}</span>
              {selectedPerson.v > 0 && <span>mentioned in {selectedPerson.v} verses</span>}
              {selectedPerson.g && <span>{selectedPerson.g === 'F' ? 'female' : 'male'}</span>}
            </div>
            {(() => {
              const win = lifeWindow(selectedPerson)
              if (!win) return null
              const [y0, y1] = win
              const AXIS0 = -4100
              const AXIS1 = 120
              const px = (yr: number) => ((yr - AXIS0) / (AXIS1 - AXIS0)) * 100
              const during = WORLD_EVENTS.filter(([yr]) => yr >= y0 - 30 && yr <= y1 + 10)
              return (
                <div className="people-timeline">
                  <svg viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
                    <line x1="0" y1="20" x2="100" y2="20" className="pt-axis" vectorEffect="non-scaling-stroke" />
                    {WORLD_EVENTS.map(([yr]) => (
                      <circle key={yr} cx={px(yr)} cy="20" r="0.9" className="pt-event" vectorEffect="non-scaling-stroke" />
                    ))}
                    <rect
                      x={px(y0)}
                      y="17.2"
                      width={Math.max(0.8, px(y1) - px(y0))}
                      height="5.6"
                      rx="2.8"
                      className="pt-life"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                  <div className="people-timeline-labels">
                    <span>{y0 < 0 ? `${-y0} BC` : `AD ${y0}`}</span>
                    <span className="people-timeline-now">{y1 - y0 > 0 ? `${y1 - y0} years` : ''}</span>
                    <span>{y1 < 0 ? `${-y1} BC` : `AD ${y1}`}</span>
                  </div>
                  {during.length > 0 && (
                    <div className="people-context">
                      <small>during their lifetime</small>
                      {during.map(([yr, label]) => (
                        <div key={label} className="people-context-row">
                          <span className="people-context-year">{yr < 0 ? `${-yr} BC` : `AD ${yr}`}</span>
                          <span>{label}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })()}
            {(() => {
              const win = lifeWindow(selectedPerson)
              if (!win || !data) return null
              const [y0, y1] = win
              const peers: { idx: number; n: string; v: number }[] = []
              data.people.forEach((q, qi) => {
                if (qi === selected) return
                const qw = lifeWindow(q)
                if (!qw) return
                if (qw[0] <= y1 && qw[1] >= y0 && q.v > 8) peers.push({ idx: qi, n: q.n, v: q.v })
              })
              peers.sort((a, b) => b.v - a.v)
              const top = peers.slice(0, 8)
              if (!top.length) return null
              return (
                <div className="people-peers">
                  <small>contemporaries</small>
                  <div className="people-rel">
                    {top.map((c) => (
                      <button key={c.idx} type="button" className="people-chip people-chip-peer" onClick={() => pickPerson(c.idx)}>
                        {c.n}
                      </button>
                    ))}
                  </div>
                </div>
              )
            })()}
            {(() => {
              if (!curated) return null
              const bare = selectedPerson.n.replace(/ \(\d+\)$/, '').toLowerCase()
              const hit = curated.find(
                (c) => c.name.toLowerCase() === bare || c.name.toLowerCase().startsWith(bare) || (c.aliases ?? []).some((a) => a.toLowerCase() === bare),
              )
              if (!hit) return null
              return (
                <div className="people-curated">
                  {hit.era && (
                    <div className="people-curated-era">
                      {hit.era}
                      {hit.approxDateRange ? ` · ${hit.approxDateRange}` : ''}
                    </div>
                  )}
                  {hit.summary && <p className="people-curated-summary">{hit.summary}</p>}
                  {hit.events && hit.events.length > 0 && (
                    <div className="people-curated-events">
                      {hit.events
                        .slice()
                        .sort((a, b) => a.order - b.order)
                        .slice(0, 8)
                        .map((ev) => (
                          <div key={ev.order} className="people-curated-event">
                            <span className="people-curated-dot" />
                            <div>
                              <div>{ev.label}</div>
                              {ev.passages && ev.passages.length > 0 && (
                                <small>
                                  {ev.passages.map((pp, pi) => {
                                    const label = `${pp.book} ${pp.startChapter}${pp.endChapter && pp.endChapter !== pp.startChapter ? '–' + pp.endChapter : ''}`
                                    return onOpenPassage ? (
                                      <button
                                        key={pi}
                                        type="button"
                                        className="people-passage-link"
                                        onClick={() => onOpenPassage(pp.book, pp.startChapter)}
                                      >
                                        {label}
                                      </button>
                                    ) : (
                                      <span key={pi}>{label} </span>
                                    )
                                  })}
                                </small>
                              )}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )
            })()}
            {relChips && relChips.length > 0 && (

              <div className="people-rel">
                {relChips.map((c, i) => (
                  <button
                    key={`${c.idx}-${i}`}
                    type="button"
                    className="people-chip"
                    onClick={() => pickPerson(c.idx)}
                    title={c.role}
                  >
                    <small>{c.role}</small>
                    {c.name}
                  </button>
                ))}
              </div>
            )}
            {selectedPerson.dict && <p className="people-dict">{selectedPerson.dict}</p>}
            <div className="people-detail-actions">
              {(selectedPerson.c?.length ?? 0) > 0 && (
                <button type="button" className="people-action" onClick={() => toggleExpand(selected)}>
                  <Users size={13} /> {expanded.has(selected) ? 'Collapse branch' : 'Expand branch' + (selectedPerson.c?.length ? ' (' + selectedPerson.c.length + ' children)' : '')}
                </button>
              )}
              {onSearchName && (
                <button
                  type="button"
                  className="people-action"
                  onClick={() => onSearchName(selectedPerson.n.replace(/ \(\d+\)$/, ''))}
                >
                  <Search size={13} /> Search Scripture for “{selectedPerson.n.replace(/ \(\d+\)$/, '')}”
                </button>
              )}
            </div>
            <p className="people-attribution">{data.attribution}</p>
          </aside>
        )}
      </div>
    </div>
  )
}
