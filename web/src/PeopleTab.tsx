import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GitBranch, Loader2, Maximize2, Pause, Play, Search, Sparkles, Users, X } from 'lucide-react'
const GenealogySkyLazy = lazy(() => import('./GenealogySky').then((m) => ({ default: m.GenealogySky })))

import {
  familyOf,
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

export function PeopleTab({ onSearchName, theme = 'dark' }: { onSearchName?: (name: string) => void; theme?: 'light' | 'dark' }) {
  const [viewMode, setViewMode] = useState<'tree' | 'sky'>('tree')
  const [data, setData] = useState<GenealogyData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [layout, setLayout] = useState<GenealogyLayout | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [lineOnly, setLineOnly] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [fullTree, setFullTree] = useState(true)
  const [playing, setPlaying] = useState(false)
  const expandedRef = useRef<Set<number>>(new Set())
  const expandVersionRef = useRef(0)
  const visCacheRef = useRef<{ version: number; set: Set<number> } | null>(null)
  const playingRef = useRef(false)
  const fullTreeRef = useRef(true)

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
        setLayout(getGenealogyLayout())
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

  const centerOn = useCallback(
    (idx: number, scale?: number) => {
      const lay = getGenealogyLayout()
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
    const lay = getGenealogyLayout()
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
  }, [])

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

      const traceIdx = sel ?? hoverRef.current
      const fam = traceIdx !== null ? familyOf(traceIdx) : null
      const dimOthers = fam !== null

      // visible world bounds with margin
      const margin = 140 / cam.scale
      const wx0 = cam.x - w / 2 / cam.scale - margin
      const wx1 = cam.x + w / 2 / cam.scale + margin
      const wy0 = cam.y - h / 2 / cam.scale - margin
      const wy1 = cam.y + h / 2 / cam.scale + margin

      // branch visibility: golden-line members and their partners form the
      // always-on spine view; everyone else appears only inside branches the
      // user expanded, or (for kinless era-anchored people) when zoomed deep.
      // Cached per expansion version — recomputed only when a branch toggles.
      if (!visCacheRef.current || visCacheRef.current.version !== expandVersionRef.current) {
        const exp = expandedRef.current
        const vis = new Set<number>()
        for (const node of layout.nodes) {
          if (data.people[node.idx].jc) vis.add(node.idx)
        }
        // single pass in gen order covers parents (they always sit in earlier
        // generations); a second pass catches the rare era-anchored inversion
        for (let pass = 0; pass < 2; pass++) {
          for (const node of layout.nodes) {
            if (vis.has(node.idx)) continue
            const p = data.people[node.idx]
            for (const parent of [p.f, p.m]) {
              if (parent >= 0 && vis.has(parent) && exp.has(parent)) {
                vis.add(node.idx)
                break
              }
            }
          }
        }
        // spouses join their visible partners — a couple reads as one unit
        for (const node of layout.nodes) {
          if (!vis.has(node.idx)) continue
          for (const q of data.people[node.idx].p) vis.add(q)
        }
        visCacheRef.current = { version: expandVersionRef.current, set: vis }
      }
      const branchVis = visCacheRef.current.set

      // zoom-filtered density for kinless era people: they are unreachable
      // through branches, so they fade in as the camera goes deep instead
      const kinlessImpMin = cam.scale > 2.2 ? 0.12 : cam.scale > 1.2 ? 0.3 : cam.scale > 0.7 ? 0.52 : 0.75

      const nodeVisible = (idx: number): boolean => {
        const node = layout.posByIdx.get(idx)
        if (!node) return false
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
        if (branchVis.has(idx)) return true
        const p = data.people[idx]
        const kinless = p.f < 0 && p.m < 0 && !(p.c && p.c.length)
        if (kinless && importance(p.v) >= kinlessImpMin) return true
        return false
      }

      // generation row separators + era labels (every 10 generations)
      ctx.strokeStyle = pal.edgeFaded
      ctx.lineWidth = 1
      ctx.font = '10px system-ui, sans-serif'
      ctx.fillStyle = pal.muted
      for (let g = 0; g <= layout.maxGen; g += 10) {
        const [, sy] = toScreen(0, g * 64 - 32)
        if (sy < -20 || sy > h + 20) continue
        ctx.beginPath()
        ctx.moveTo(0, sy)
        ctx.lineTo(w, sy)
        ctx.stroke()
        ctx.fillText(`generation ${g}`, 8, sy - 3)
      }

      // edges
      for (const edge of layout.edges) {
        if (lineMode && !(lineMembers.has(edge.from) && lineMembers.has(edge.to))) continue
        if (!nodeVisible(edge.from) || !nodeVisible(edge.to)) continue
        const a = layout.posByIdx.get(edge.from)
        const b = layout.posByIdx.get(edge.to)
        if (!a || !b) continue
        if ((a.x < wx0 && b.x < wx0) || (a.x > wx1 && b.x > wx1) || (a.y < wy0 && b.y < wy0) || (a.y > wy1 && b.y > wy1)) continue

        const [ax, ay] = toScreen(a.x, a.y)
        const [bx, by] = toScreen(b.x, b.y)

        const inFocus = fam !== null && fam.has(edge.from) && fam.has(edge.to)
        const golden = edge.golden && edge.kind === 'parent'

        if (edge.kind === 'partner') {
          ctx.strokeStyle = dimOthers && inFocus ? pal.accent : dimOthers ? pal.edgeFaded : pal.muted
          ctx.globalAlpha = dimOthers ? (inFocus ? 0.95 : 0.06) : 0.5
          ctx.lineWidth = Math.max(0.6, (dimOthers && inFocus ? 2.2 : 1) * cam.scale)
          ctx.setLineDash(dimOthers && inFocus ? [] : [3, 3])
          ctx.beginPath()
          ctx.moveTo(ax, ay)
          ctx.lineTo(bx, by)
          ctx.stroke()
          ctx.setLineDash([])
          ctx.globalAlpha = 1
          continue
        }

        if (dimOthers && inFocus) {
          // the traced thread — bold and bright so it can actually be followed
          ctx.strokeStyle = golden ? pal.gold : pal.accent
          ctx.globalAlpha = 0.95
          ctx.lineWidth = Math.max(1.6, 2.6 * cam.scale)
        } else if (golden) {
          ctx.strokeStyle = pal.gold
          ctx.globalAlpha = dimOthers ? 0.07 : 0.9
          ctx.lineWidth = Math.max(1.2, 2.2 * cam.scale)
        } else {
          ctx.strokeStyle = dimOthers ? pal.edgeFaded : pal.edge
          ctx.globalAlpha = dimOthers ? 0.05 : 0.55
          ctx.lineWidth = Math.max(0.5, 1 * cam.scale)
        }
        // vertical flow — curve out of the parent into the child
        const midY = (ay + by) / 2
        ctx.beginPath()
        ctx.moveTo(ax, ay)
        ctx.bezierCurveTo(ax, midY, bx, midY, bx, by)
        ctx.stroke()
        ctx.globalAlpha = 1
      }

      // nodes — semantic zoom: far out they are dots in the fabric; as you
      // zoom in they crossfade into readable name pills. Pills take lanes
      // within their generation band, colliding ones yield to more important
      // people (stable priority, so no flicker while panning).
      const labelBoxes: { x0: number; y0: number; x1: number; y1: number }[] = []
      const pillFactor = Math.max(0, Math.min(1, (cam.scale - 0.7) / 0.45))
      const visible = layout.nodes.filter((node) => {
        if (!nodeVisible(node.idx)) return false
        return node.x >= wx0 && node.x <= wx1 && node.y >= wy0 && node.y <= wy1
      })
      visible.sort((a, b) => (data.people[b.idx].v || 0) - (data.people[a.idx].v || 0))

      const pillFont = 12
      const pillH = pillFont + 8
      const laneStep = pillH + 3
      const lanes = [0, -laneStep, laneStep, -2 * laneStep, 2 * laneStep, -3 * laneStep, 3 * laneStep]

      for (const node of visible) {
        const p = data.people[node.idx]
        const [sx, sy] = toScreen(node.x, node.y)
        const jc = !!p.jc
        const r = nodeRadius(p.v, jc) * Math.max(0.55, Math.min(1.6, cam.scale))
        const inFocus = fam !== null && fam.has(node.idx)
        const dimmed = dimOthers && !inFocus
        const isSelected = sel === node.idx
        const isHover = hoverRef.current === node.idx
        const imp = importance(p.v)

        // dot layer (fades out as pills fade in)
        if (pillFactor < 1) {
          ctx.beginPath()
          ctx.arc(sx, sy, r + (isSelected ? 2.5 : 0), 0, Math.PI * 2)
          if (jc) ctx.fillStyle = pal.gold
          else if (p.g === 'F') ctx.fillStyle = pal.female
          else ctx.fillStyle = pal.male
          ctx.globalAlpha = (dimmed ? 0.07 : jc ? 0.95 : 0.8) * (1 - pillFactor)
          ctx.fill()
          ctx.globalAlpha = 1
          if (isSelected || isHover || jc) {
            ctx.lineWidth = isSelected ? 2.4 : 1.2
            ctx.strokeStyle = isSelected ? pal.accent : pal.nodeEdge
            ctx.globalAlpha = 1 - pillFactor
            ctx.stroke()
            ctx.globalAlpha = 1
          }
        }

        // pill layer: name inside a rounded capsule, lane-shifted to fit
        if (pillFactor > 0 && !(dimmed && !isSelected)) {
          ctx.font = `${jc || isSelected ? 600 : 400} ${pillFont}px system-ui, sans-serif`
          const tw = ctx.measureText(p.n).width
          const pw = tw + 14
          // zoomed deep: everyone gets a pill attempt; mid zoom: only the
          // important or focused, so sparse eras don't drown the view
          const attempt = isSelected || isHover || inFocus || jc || cam.scale > 1.15 || imp > 0.15
          if (attempt) {
            let placed = false
            let px = 0
            let py = 0
            for (const lane of lanes) {
              const cx = sx - pw / 2
              const cy = sy - pillH / 2 + lane
              const box = { x0: cx - 2, y0: cy - 1, x1: cx + pw + 2, y1: cy + pillH + 1 }
              const must = isSelected || isHover
              if (!must && labelBoxes.some((o) => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0)) continue
              labelBoxes.push(box)
              px = cx
              py = cy
              placed = true
              break
            }
            if (placed) {
              const alpha = pillFactor * (dimmed && !isSelected ? 0.3 : 1)
              ctx.beginPath()
              ctx.roundRect(px, py, pw, pillH, pillH / 2)
              ctx.fillStyle = jc ? pal.gold : p.g === 'F' ? pal.female : pal.male
              ctx.globalAlpha = alpha * (inFocus || isSelected || isHover ? 0.98 : 0.88)
              ctx.fill()
              if (isSelected || isHover) {
                ctx.lineWidth = 2
                ctx.strokeStyle = pal.accent
                ctx.stroke()
              }
              ctx.globalAlpha = alpha
              ctx.fillStyle = pal.bg
              ctx.fillText(p.n, px + 7, py + pillFont + 1)
              ctx.globalAlpha = 1
            }
          }
        }

        // dot-mode side labels: only the golden line (sparse + stable)
        if (pillFactor < 1 && (jc || isSelected || isHover) && !(dimmed && !isSelected)) {
          const fontSize = Math.max(9, Math.min(15, 11 * Math.max(0.7, Math.min(1.5, cam.scale))))
          ctx.font = `${jc || isSelected ? 600 : 400} ${fontSize}px system-ui, sans-serif`
          const tw = ctx.measureText(p.n).width
          const lx = sx + r + 4
          const ly = sy + fontSize / 2 - 2
          const box = { x0: lx - 2, y0: ly - fontSize, x1: lx + tw + 2, y1: ly + 3 }
          if (isSelected || isHover || !labelBoxes.some((o) => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0)) {
            labelBoxes.push(box)
            ctx.fillStyle = jc ? pal.gold : pal.text
            ctx.globalAlpha = (1 - pillFactor) * 0.92
            ctx.fillText(p.n, lx, ly)
            ctx.globalAlpha = 1
          }
        }

        // +N badge: hidden children waiting behind this person
        if (!dimmed && cam.scale > 0.55) {
          const kids = p.c ?? []
          if (kids.length) {
            const hidden = kids.filter((c) => !branchVis.has(c)).length
            if (hidden > 0) {
              const bx = sx + r + 3
              const by = sy - r - 7
              ctx.font = '600 8px system-ui, sans-serif'
              const txt = '+' + hidden
              const tw2 = ctx.measureText(txt).width + 6
              ctx.beginPath()
              ctx.roundRect(bx, by, tw2, 11, 5)
              ctx.fillStyle = pal.accent
              ctx.globalAlpha = 0.85
              ctx.fill()
              ctx.globalAlpha = 1
              ctx.fillStyle = pal.bg
              ctx.fillText(txt, bx + 3, by + 8.5)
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
      const vis = visCacheRef.current?.set
      for (const node of layout.nodes) {
        if (lineOnlyRef.current && !lineMembers.has(node.idx)) continue
        if (!fullTreeRef.current && vis && !vis.has(node.idx)) {
          // hidden branch nodes are dead to the pointer; kinless era-anchored
          // people stay tappable since zoom is the only way to reach them
          const d = getGenealogy()
          const p = d?.people[node.idx]
          const kinless = p && p.f < 0 && p.m < 0 && !(p.c && p.c.length)
          if (!kinless) continue
        }
        const dx = node.x - wx
        const dy = node.y - wy
        const dist = Math.sqrt(dx * dx + dy * dy)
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
      if (hit !== null) toggleExpand(hit)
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
    if (!playing || !layout) return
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
  }, [playing, layout])

  // any manual camera interaction halts the flight
  useEffect(() => {
    if (!playing) return
    const canvas = canvasRef.current
    if (!canvas) return
    const stop = () => setPlaying(false)
    canvas.addEventListener('wheel', stop, { passive: true })
    canvas.addEventListener('pointerdown', stop)
    return () => {
      canvas.removeEventListener('wheel', stop)
      canvas.removeEventListener('pointerdown', stop)
    }
  }, [playing])

  const results = useMemo(() => searchGenealogy(query), [query, data])

  const pickPerson = (idx: number) => {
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
          <GitBranch size={14} /> {fullTree ? 'Full tree' : 'Spine only'}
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
                theme={theme}
                selected={selected}
                onSelect={(idx) => {
                  setSelected(idx)
                  setPanelOpen(idx !== null)
                }}
              />
            </Suspense>
          ) : null}
          <canvas ref={canvasRef} className="people-canvas" style={{ display: viewMode === 'sky' ? 'none' : 'block' }} />
          <div className="people-legend">
            <span><i className="dot gold" /> line of Jesus</span>
            <span><i className="dot male" /> male</span>
            <span><i className="dot female" /> female</span>
            <span><i className="dash" /> marriage</span>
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
