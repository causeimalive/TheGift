import { useMemo, useRef, useState, useCallback, useEffect } from 'react'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Line, OrbitControls } from '@react-three/drei'
import {
  AdditiveBlending,
  NormalBlending,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  LinearFilter,
  Matrix4,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type InstancedMesh,
  type Object3D,
  type Sprite as ThreeSprite,
} from 'three'
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from 'lucide-react'
import {
  familyOf,
  formatYears,
  messianicLine,
  type GenealogyData,
  type GenealogyLayout,
} from './genealogy'
import { scenePalette } from './relationshipGraph/palette'
import { isLowSpecDevice, probeWebGL } from './skyMode'

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

type SkyNode = {
  idx: number
  pos: [number, number, number]
  size: number
  color: [number, number, number]
  jc: boolean
  spine: boolean
  gen: number
  name: string
  verses: number
  landmark?: boolean
}

type SkyEdge = {
  from: number
  to: number
  kind: 'parent' | 'partner'
  golden: boolean
}

type TimelineMark = {
  text: string
  pos: [number, number, number]
}

type ControlsHandle = { target: Vector3; update: () => void }

const GOLD: [number, number, number] = [232, 196, 90]
const GOLD_LIGHT: [number, number, number] = [176, 116, 26]
type LabelScreenClaim = {
  x0: number
  y0: number
  x1: number
  y1: number
  score: number
  sprite: ThreeSprite
}
const labelScreenClaims: { frame: number; items: LabelScreenClaim[] } = { frame: -1, items: [] }
const labelProjectTemp = new Vector3()

// The broad jc flag includes spouses and the divergent Matthew/Luke threads.
// The flyable river needs the single strict parent walk used by the 2D spine.
function strictSpine(data: GenealogyData): number[] {
  const people = data.people
  let cur = people.findIndex((p) => p.n === 'Jesus' && p.jc)
  const backwards: number[] = []
  const seen = new Set<number>()
  while (cur >= 0 && !seen.has(cur)) {
    seen.add(cur)
    backwards.push(cur)
    const p = people[cur]
    const next = [p.f, p.m].find((parent) => parent >= 0 && people[parent].jc)
    cur = next ?? -1
  }
  return backwards.reverse()
}

function yearText(year: number): string {
  return year < 0 ? `${-year} BC` : `AD ${year}`
}

function buildCurvedSegments(
  a: Vector3,
  b: Vector3,
  lift: number,
  divisions: number,
): Vector3[] {
  const mid = a.clone().lerp(b, 0.5)
  mid.y += lift
  const out: Vector3[] = []
  for (let i = 0; i <= divisions; i++) {
    const t = i / divisions
    const one = 1 - t
    out.push(
      new Vector3(
        one * one * a.x + 2 * one * t * mid.x + t * t * b.x,
        one * one * a.y + 2 * one * t * mid.y + t * t * b.y,
        one * one * a.z + 2 * one * t * mid.z + t * t * b.z,
      ),
    )
  }
  return out
}

function buildScene(data: GenealogyData, layout: GenealogyLayout, light: boolean, lineOnly: boolean, lowPower: boolean) {
  const pal = scenePalette(light ? 'light' : 'dark')
  const male: [number, number, number] = light ? [70, 96, 150] : [127, 168, 217]
  const female: [number, number, number] = light ? [170, 70, 100] : [217, 138, 166]
  const gold = light ? GOLD_LIGHT : GOLD

  const spineLine = strictSpine(data)
  const spineSet = new Set(spineLine)
  const broadChainSet = new Set(messianicLine())
  const inLineMode = (idx: number) => !lineOnly || broadChainSet.has(idx) || spineSet.has(idx)

  // A 3D-native constellation river: the strict golden spine is a smooth,
  // flyable path; branch families cluster close to the ancestor they belong
  // to instead of inheriting the 2D chart's huge horizontal pedigree spread.
  // This keeps connectors short and makes the view cinematic rather than a
  // warped, less-readable copy of the superior 2D chart.
  const Z_SPAN = 2000
  const zUniformAt = (gen: number) => -(gen / Math.max(1, layout.maxGen)) * Z_SPAN
  const zTimeAt = (gen: number) => -(layout.rowY[gen] / Math.max(1, layout.height)) * Z_SPAN
  const zAt = (gen: number) => zUniformAt(gen) * 0.68 + zTimeAt(gen) * 0.32
  const centerAt = (gen: number): [number, number, number] => [
    Math.sin(gen * 0.28) * 17 + Math.sin(gen * 0.071) * 6,
    Math.cos(gen * 0.19) * 6,
    zAt(gen),
  ]

  const nodes: SkyNode[] = []
  const posByIdx = new Map<number, SkyNode>()
  const makeNode = (idx: number, pos: [number, number, number], gen: number): SkyNode => {
    const p = data.people[idx]
    const spine = spineSet.has(idx)
    const jc = !!p.jc || broadChainSet.has(idx)
    const importance = Math.min(1, Math.sqrt(Math.max(0, p.v)) / 22)
    const node: SkyNode = {
      idx,
      pos,
      size: 1.15 + importance * 2.5 + (spine ? 1.15 : 0),
      color: jc ? gold : p.g === 'F' ? female : male,
      jc,
      spine,
      gen,
      name: p.n,
      verses: p.v,
    }
    nodes.push(node)
    posByIdx.set(idx, node)
    return node
  }

  // Seed the strict spine first — everyone else anchors outward from it.
  const layoutByIdx = layout.posByIdx
  for (const idx of spineLine) {
    const n = layoutByIdx.get(idx)
    if (!n) continue
    makeNode(idx, centerAt(n.gen), n.gen)
  }

  const branchAngle = new Map<number, number>()
  const branchDepth = new Map<number, number>()
  const siblingCount = new Map<number, number>()
  for (const idx of spineLine) {
    branchAngle.set(idx, hash01(idx * 31 + 3) * Math.PI * 2)
    branchDepth.set(idx, 0)
  }

  const ordered = layout.nodes
    .filter((n) => !spineSet.has(n.idx) && inLineMode(n.idx))
    .slice()
    .sort((a, b) => a.gen - b.gen || a.idx - b.idx)

  const placeNearAnchor = (n: { idx: number; gen: number }, anchorIdx: number): boolean => {
    const anchor = posByIdx.get(anchorIdx)
    if (!anchor) return false
    const slot = siblingCount.get(anchorIdx) ?? 0
    siblingCount.set(anchorIdx, slot + 1)
    const depth = Math.min(5, (branchDepth.get(anchorIdx) ?? 0) + 1)
    const p = data.people[n.idx]
    const importance = Math.min(1, Math.sqrt(Math.max(0, p.v)) / 22)
    const base = branchAngle.get(anchorIdx) ?? hash01(anchorIdx * 31 + 3) * Math.PI * 2
    const side = slot % 2 === 0 ? 1 : -1
    const ring = Math.ceil(slot / 2)
    const angle = base + side * ring * 0.52 + (hash01(n.idx * 17 + 8) - 0.5) * 0.22
    const radius = Math.max(14, Math.min(43, 18 + depth * 3.5 + ring * 2.1 + hash01(n.idx * 13 + 6) * 5 - importance * 4))
    // Bound branches inside a ribbon-like shell around this generation's spine.
    // Inheriting the family angle keeps clans coherent, but anchoring the shell
    // to the generation center prevents single-child lines from walking farther
    // and farther outward into scene-crossing spokes.
    const center = centerAt(n.gen)
    const x = center[0] + Math.cos(angle) * radius
    const y = center[1] + Math.sin(angle) * radius * 0.62 + (hash01(n.idx * 19 + 2) - 0.5) * 4
    const z = zAt(n.gen) + (hash01(n.idx * 7 + 4) - 0.5) * 6
    branchAngle.set(n.idx, angle + (hash01(n.idx * 23 + 5) - 0.5) * 0.28)
    branchDepth.set(n.idx, depth)
    makeNode(n.idx, [x, y, z], n.gen)
    return true
  }

  // Several passes let spouses and same-generation relatives become anchors
  // after their partner has been placed.
  for (let pass = 0; pass < 4; pass++) {
    for (const n of ordered) {
      if (posByIdx.has(n.idx)) continue
      const p = data.people[n.idx]
      const anchors = [p.f, p.m, ...p.p].filter((a) => a >= 0)
      let placed = false
      for (const anchor of anchors) {
        if (placeNearAnchor(n, anchor)) {
          placed = true
          break
        }
      }
      void placed
    }
  }

  // Disconnected or era-anchored figures form a deterministic golden-angle
  // constellation in their generation plane. The spiral keeps the curated sky
  // compact, but also spreads the full tree's dense eras enough to remain
  // inspectable instead of collapsing into one bright knot.
  const generationSlots = new Map<number, number>()
  for (const n of ordered) {
    if (posByIdx.has(n.idx)) continue
    const center = centerAt(n.gen)
    const slot = generationSlots.get(n.gen) ?? 0
    generationSlots.set(n.gen, slot + 1)
    const goldenAngle = 2.399963229728653
    const angle = slot * goldenAngle + (hash01(n.idx * 11 + 5) - 0.5) * 0.18
    const radius = Math.min(118, 27 + Math.sqrt(slot) * 10.5 + hash01(n.idx * 13 + 1) * 5)
    branchAngle.set(n.idx, angle)
    branchDepth.set(n.idx, 1)
    makeNode(n.idx, [
      center[0] + Math.cos(angle) * radius,
      center[1] + Math.sin(angle) * radius * 0.62,
      zAt(n.gen) + (hash01(n.idx * 7 + 4) - 0.5) * 7,
    ], n.gen)
  }

  nodes.sort((a, b) => a.gen - b.gen || a.idx - b.idx)
  const byIdx = posByIdx

  const chain = spineLine.map((idx) => byIdx.get(idx)).filter((n): n is SkyNode => !!n)
  const chainPoints = chain.map((n) => new Vector3(...n.pos))
  const curve = chainPoints.length > 2 ? new CatmullRomCurve3(chainPoints, false, 'centripetal', 0.5) : null

  const goldenPairs = new Set<string>()
  for (let i = 1; i < spineLine.length; i++) goldenPairs.add(`${spineLine[i - 1]}>${spineLine[i]}`)

  const edgeRecords: SkyEdge[] = []
  const positions: number[] = []
  const colors: number[] = []
  const parentRgb: [number, number, number] = light ? [0.42, 0.34, 0.2] : [0.25, 0.22, 0.16]
  const partnerRgb: [number, number, number] = light ? [0.56, 0.25, 0.28] : [0.43, 0.24, 0.29]
  const goldRgb: [number, number, number] = light ? [0.68, 0.42, 0.06] : [0.91, 0.72, 0.28]
  const pushVertex = (v: Vector3, rgb: [number, number, number]) => {
    positions.push(v.x, v.y, v.z)
    colors.push(...rgb)
  }

  for (const e of layout.edges) {
    const aNode = byIdx.get(e.from)
    const bNode = byIdx.get(e.to)
    if (!aNode || !bNode) continue
    if (!inLineMode(e.from) || !inLineMode(e.to)) continue
    const golden = goldenPairs.has(`${e.from}>${e.to}`) || goldenPairs.has(`${e.to}>${e.from}`)
    const a = new Vector3(...aNode.pos)
    const b = new Vector3(...bNode.pos)
    if (!golden && a.distanceTo(b) > 78) continue
    const rec: SkyEdge = { from: e.from, to: e.to, kind: e.kind, golden }
    edgeRecords.push(rec)
    const rgb = golden ? goldRgb : e.kind === 'partner' ? partnerRgb : parentRgb
    if (e.kind === 'partner') {
      pushVertex(a, rgb)
      pushVertex(b, rgb)
    } else {
      const pts = buildCurvedSegments(a, b, golden ? 3.2 : 5.4, 4)
      for (let i = 1; i < pts.length; i++) {
        pushVertex(pts[i - 1], rgb)
        pushVertex(pts[i], rgb)
      }
    }
  }

  // Sparse, deterministic label set: key spine anchors plus the most-mentioned
  // non-spine figures. This keeps names readable instead of turning the sky
  // into the DOM-label soup that made the old version slow and jittery.
  const keyNames = new Set([
    'God', 'Adam', 'Eve', 'Seth', 'Noah', 'Shem', 'Abraham', 'Sarah', 'Isaac', 'Jacob',
    'Judah', 'Joseph', 'Moses', 'Boaz', 'David', 'Solomon', 'Josiah', 'Zerubbabel',
    'Mary', 'Jesus',
  ])
  const labelMap = new Map<number, SkyNode>()
  chain.forEach((n, i) => {
    const landmark = keyNames.has(n.name.replace(/ \(\d+\)$/, '')) || i === chain.length - 1
    if (landmark) n.landmark = true
    if (landmark || i % 6 === 0 || n.verses >= 80) labelMap.set(n.idx, n)
  })
  nodes
    .filter((n) => !n.spine)
    .slice()
    .sort((a, b) => b.verses - a.verses)
    .slice(0, lowPower ? 42 : 78)
    .forEach((n) => labelMap.set(n.idx, n))
  const labelNodes = Array.from(labelMap.values())
    .sort((a, b) => a.gen - b.gen || b.verses - a.verses)
    .slice(0, lowPower ? 88 : 136)

  const timelineTargets: [number, string][] = [
    [-4000, 'Creation'],
    [-2400, 'Flood'],
    [-1921, 'Abraham'],
    [-1446, 'Exodus'],
    [-1010, 'David'],
    [-586, 'Exile'],
    [-4, 'Jesus'],
  ]
  const timeline: TimelineMark[] = []
  for (const [year, label] of timelineTargets) {
    let bestGen = -1
    let bestDiff = Infinity
    for (let g = 0; g <= layout.maxGen; g++) {
      const yy = layout.yearAtGen(g)
      if (yy === null || yy === undefined) continue
      const diff = Math.abs(yy - year)
      if (diff < bestDiff) {
        bestDiff = diff
        bestGen = g
      }
    }
    if (bestGen >= 0) {
      timeline.push({
        text: `${yearText(year)} · ${label}`,
        pos: [centerAt(bestGen)[0] - 32, centerAt(bestGen)[1] + 8, zAt(bestGen)],
      })
    }
  }

  const terraces: number[] = []
  for (let g = 0; g <= layout.maxGen; g += 5) {
    const center = centerAt(g)
    terraces.push(center[0] - 58, center[1] - 3.4, center[2], center[0] + 58, center[1] - 3.4, center[2])
  }

  return {
    nodes,
    byIdx,
    edgeRecords,
    edgePositions: positions,
    edgeColors: colors,
    curve,
    chain,
    labelNodes,
    timeline,
    terraces,
    zSpan: Z_SPAN,
    pal,
  }
}

// ── instanced people markers ────────────────────────────────────────────
function PeopleStars({
  nodes,
  selected,
  hover,
  focus,
  onPick,
  onHover,
  onToggleExpand,
  light,
  lowPower,
}: {
  nodes: SkyNode[]
  selected: number | null
  hover: number | null
  focus: Set<number> | null
  onPick: (idx: number | null) => void
  onHover: (idx: number | null) => void
  onToggleExpand: (idx: number) => void
  light: boolean
  lowPower: boolean
}) {
  const meshRef = useRef<InstancedMesh>(null)
  const lastTapRef = useRef<{ idx: number; time: number } | null>(null)
  const count = nodes.length

  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const mat = new Matrix4()
    const pos = new Vector3()
    const quat = new Quaternion()
    const scl = new Vector3()
    nodes.forEach((n, i) => {
      pos.set(n.pos[0], n.pos[1], n.pos[2])
      const s = n.size * (selected === n.idx ? 1.45 : hover === n.idx ? 1.22 : 1)
      scl.set(s, s, s)
      mat.compose(pos, quat, scl)
      mesh.setMatrixAt(i, mat)
    })
    mesh.instanceMatrix.needsUpdate = true
  }, [nodes, selected, hover])

  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const col = new Color()
    nodes.forEach((n, i) => {
      col.setRGB(n.color[0] / 255, n.color[1] / 255, n.color[2] / 255)
      if (focus && !focus.has(n.idx)) col.multiplyScalar(light ? 0.48 : 0.23)
      else if (n.spine) col.multiplyScalar(1.12)
      if (hover === n.idx) col.lerp(new Color('#fff4c8'), 0.34)
      mesh.setColorAt(i, col)
    })
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [nodes, focus, light, hover])

  const onClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation()
      if (e.instanceId === undefined || !nodes[e.instanceId]) return
      const idx = nodes[e.instanceId].idx
      const now = performance.now()
      const last = lastTapRef.current
      if (last && last.idx === idx && now - last.time < 430) {
        lastTapRef.current = null
        onToggleExpand(idx)
        return
      }
      lastTapRef.current = { idx, time: now }
      onPick(idx)
    },
    [nodes, onPick, onToggleExpand],
  )

  const onMove = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      if (e.instanceId !== undefined && nodes[e.instanceId]) {
        e.stopPropagation()
        onHover(nodes[e.instanceId].idx)
      }
    },
    [nodes, onHover],
  )

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, count]}
      onClick={onClick}
      onPointerMove={lowPower ? undefined : onMove}
      onPointerOut={() => onHover(null)}
      onPointerMissed={() => onPick(null)}
      frustumCulled={false}
    >
      <sphereGeometry args={[1, lowPower ? 6 : 9, lowPower ? 4 : 7]} />
      <meshBasicMaterial toneMapped={false} transparent opacity={light ? 0.96 : 0.93} />
    </instancedMesh>
  )
}

// ── edge fields ─────────────────────────────────────────────────────────
function EdgeField({ positions, colors, light }: { positions: number[]; colors: number[]; light: boolean }) {
  const geom = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(positions, 3))
    g.setAttribute('color', new Float32BufferAttribute(colors, 3))
    return g
  }, [positions, colors])
  useEffect(() => () => geom.dispose(), [geom])
  return (
    <lineSegments geometry={geom} frustumCulled={false}>
      <lineBasicMaterial
        vertexColors
        transparent
        opacity={light ? 0.42 : 0.3}
        blending={light ? NormalBlending : AdditiveBlending}
        depthWrite={false}
      />
    </lineSegments>
  )
}

function FocusEdges({
  edges,
  byIdx,
  focus,
  light,
}: {
  edges: SkyEdge[]
  byIdx: Map<number, SkyNode>
  focus: Set<number> | null
  light: boolean
}) {
  const geom = useMemo(() => {
    const positions: number[] = []
    if (focus) {
      for (const e of edges) {
        if (!focus.has(e.from) || !focus.has(e.to)) continue
        const aNode = byIdx.get(e.from)
        const bNode = byIdx.get(e.to)
        if (!aNode || !bNode) continue
        const a = new Vector3(...aNode.pos)
        const b = new Vector3(...bNode.pos)
        if (e.kind === 'partner') positions.push(...aNode.pos, ...bNode.pos)
        else {
          const pts = buildCurvedSegments(a, b, 6.2, 4)
          for (let i = 1; i < pts.length; i++) positions.push(...pts[i - 1].toArray(), ...pts[i].toArray())
        }
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(positions, 3))
    return g
  }, [edges, byIdx, focus])
  useEffect(() => () => geom.dispose(), [geom])
  if (!focus) return null
  return (
    <lineSegments geometry={geom} frustumCulled={false}>
      <lineBasicMaterial
        color={light ? '#8a5f10' : '#ffd978'}
        transparent
        opacity={light ? 0.95 : 0.86}
        blending={light ? NormalBlending : AdditiveBlending}
        depthWrite={false}
      />
    </lineSegments>
  )
}

// ── the golden river, ribbon, and traveling comet ───────────────────────
function RiverRibbon({ curve, light }: { curve: CatmullRomCurve3 | null; light: boolean }) {
  const geom = useMemo(() => {
    if (!curve) return null
    const samples = 220
    const width = light ? 4.8 : 5.8
    const vertices: number[] = []
    const indices: number[] = []
    for (let i = 0; i <= samples; i++) {
      const t = i / samples
      const p = curve.getPointAt(t)
      const tangent = curve.getTangentAt(t)
      const side = new Vector3(-tangent.z, 0, tangent.x).normalize().multiplyScalar(width)
      vertices.push(p.x - side.x, p.y - 2.4, p.z - side.z, p.x + side.x, p.y - 2.4, p.z + side.z)
      if (i < samples) {
        const k = i * 2
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(vertices, 3))
    g.setIndex(indices)
    return g
  }, [curve])
  useEffect(() => () => geom?.dispose(), [geom])
  if (!geom) return null
  return (
    <mesh geometry={geom} frustumCulled={false}>
      <meshBasicMaterial
        color={light ? '#b07a1c' : '#d7a92f'}
        transparent
        opacity={light ? 0.075 : 0.095}
        side={DoubleSide}
        blending={light ? NormalBlending : AdditiveBlending}
        depthWrite={false}
      />
    </mesh>
  )
}

function GoldenRiver({
  curve,
  light,
  flying,
}: {
  curve: CatmullRomCurve3 | null
  light: boolean
  flying: boolean
}) {
  const cometRef = useRef<Object3D>(null)
  const points = useMemo(() => (curve ? curve.getPoints(520) : []), [curve])
  const color = light ? '#a96f16' : '#e8c45a'

  useFrame(({ clock }) => {
    if (!curve || !cometRef.current || !flying) return
    const t = (clock.elapsedTime * 0.055) % 1
    cometRef.current.position.copy(curve.getPointAt(t))
  })

  if (!curve) return null
  return (
    <group>
      <RiverRibbon curve={curve} light={light} />
      <Line points={points} color={color} lineWidth={light ? 3 : 4} transparent opacity={light ? 0.96 : 0.98} />
      <Line points={points} color={color} lineWidth={light ? 8 : 12} transparent opacity={light ? 0.12 : 0.18} />
      <mesh ref={cometRef} visible={flying}>
        <sphereGeometry args={[2.4, 10, 8]} />
        <meshBasicMaterial color="#fff3c4" toneMapped={false} transparent opacity={0.95} blending={AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  )
}

// ── ambient star dust and generation terraces ───────────────────────────
function StarDust({ light, zSpan, lowPower }: { light: boolean; zSpan: number; lowPower: boolean }) {
  const geom = useMemo(() => {
    const g = new BufferGeometry()
    const n = lowPower ? 220 : 620
    const arr = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      arr[i * 3] = (hash01(i * 11) - 0.5) * 760
      arr[i * 3 + 1] = -12 + hash01(i * 13) * 150
      arr[i * 3 + 2] = -hash01(i * 17) * (zSpan + 420) + 180
    }
    g.setAttribute('position', new Float32BufferAttribute(arr, 3))
    return g
  }, [zSpan, lowPower])
  useEffect(() => () => geom.dispose(), [geom])
  return (
    <points geometry={geom} frustumCulled={false}>
      <pointsMaterial
        size={lowPower ? 1.25 : 1.55}
        color={light ? '#8a7a52' : '#94866a'}
        transparent
        opacity={light ? 0.34 : 0.5}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  )
}

function GenerationTerraces({ positions, light }: { positions: number[]; light: boolean }) {
  const geom = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(positions, 3))
    return g
  }, [positions])
  useEffect(() => () => geom.dispose(), [geom])
  return (
    <lineSegments geometry={geom} frustumCulled={false}>
      <lineBasicMaterial
        color={light ? '#6f5a34' : '#71664d'}
        transparent
        opacity={light ? 0.16 : 0.11}
        depthWrite={false}
      />
    </lineSegments>
  )
}

// ── canvas-generated readable name pills ────────────────────────────────
function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function makeLabelTexture(text: string, light: boolean, gold: boolean, subtle: boolean) {
  const font = `${gold ? 700 : 600} 24px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif`
  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) throw new Error('Canvas text unavailable')
  measure.font = font
  const cssW = Math.ceil(measure.measureText(text).width + 34)
  const cssH = 44
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = cssW * scale
  canvas.height = cssH * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas text unavailable')
  ctx.scale(scale, scale)
  ctx.font = font
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const bg = subtle
    ? light ? 'rgba(239,231,205,0.78)' : 'rgba(20,24,30,0.66)'
    : light ? 'rgba(248,241,219,0.92)' : 'rgba(15,19,25,0.86)'
  const fg = subtle
    ? light ? '#625638' : '#aaa086'
    : gold ? light ? '#7c5208' : '#e8c45a' : light ? '#182233' : '#eee8d8'
  const border = gold ? (light ? '#a87418' : '#d6ab3f') : light ? 'rgba(70,75,82,0.34)' : 'rgba(210,190,130,0.28)'

  roundedRect(ctx, 1.5, 1.5, cssW - 3, cssH - 3, 15)
  ctx.fillStyle = bg
  ctx.fill()
  ctx.lineWidth = gold ? 2 : 1.25
  ctx.strokeStyle = border
  ctx.stroke()
  ctx.fillStyle = fg
  ctx.fillText(text, cssW / 2, cssH / 2 + 1)

  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = false
  return { texture, cssW, cssH }
}

function LabelSprite({
  node,
  text,
  light,
  subtle = false,
  onPick,
  dx = 0,
  dy,
  scaleDivisor,
  alwaysVisible = false,
  visibilityDistance,
  priority,
}: {
  node?: SkyNode
  text: string
  light: boolean
  subtle?: boolean
  onPick?: (idx: number) => void
  dx?: number
  dy?: number
  scaleDivisor?: number
  alwaysVisible?: boolean
  visibilityDistance?: number
  priority?: number
}) {
  const spriteRef = useRef<ThreeSprite | null>(null)
  const label = useMemo(
    () => makeLabelTexture(text, light, !!node?.spine, subtle),
    [text, light, node?.spine, subtle],
  )
  useEffect(() => () => label.texture.dispose(), [label])
  const pos = node ? node.pos : [0, 0, 0]
  const divisor = scaleDivisor ?? (subtle ? 8.2 : 5.6)
  const width = label.cssW / divisor
  const height = label.cssH / divisor
  const yOffset = dy ?? (subtle ? 0 : 7.2)
  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      if (!node || !onPick) return
      e.stopPropagation()
      onPick(node.idx)
    },
    [node, onPick],
  )
  useFrame(({ camera, size, gl }) => {
    const sprite = spriteRef.current
    if (!sprite || !node) return
    if (alwaysVisible) {
      sprite.visible = true
      return
    }
    const maxDistance = visibilityDistance ?? (node.landmark ? 1200 : node.spine ? 850 : node.verses >= 100 ? 620 : 450)
    const ddx = camera.position.x - node.pos[0]
    const ddy = camera.position.y - node.pos[1]
    const ddz = camera.position.z - node.pos[2]
    const distSq = ddx * ddx + ddy * ddy + ddz * ddz
    if (distSq > maxDistance * maxDistance) {
      sprite.visible = false
      return
    }

    const dist = Math.sqrt(Math.max(1, distSq))
    const persp = camera as unknown as { fov?: number }
    if (persp.fov) {
      const visibleHeight = 2 * dist * Math.tan((persp.fov * Math.PI) / 360)
      const pxH = (height / visibleHeight) * size.height
      if (pxH < (subtle ? 6.5 : 13)) {
        sprite.visible = false
        return
      }
    }

    labelProjectTemp.set(pos[0] + dx, pos[1] + yOffset, pos[2]).project(camera)
    if (labelProjectTemp.z < -1 || labelProjectTemp.z > 1) {
      sprite.visible = false
      return
    }
    const sx = (labelProjectTemp.x * 0.5 + 0.5) * size.width
    const sy = (-labelProjectTemp.y * 0.5 + 0.5) * size.height
    if (sx < -80 || sx > size.width + 80 || sy < -40 || sy > size.height + 40) {
      sprite.visible = false
      return
    }

    const score = priority ?? (node.landmark ? 1000 : node.spine ? 650 : 250) + Math.min(200, node.verses)
    const frame = gl.info.render.frame
    if (labelScreenClaims.frame !== frame) {
      labelScreenClaims.frame = frame
      labelScreenClaims.items = []
    }
    const perspScale = persp.fov ? size.height / (2 * dist * Math.tan((persp.fov * Math.PI) / 360)) : 0
    const pxW = Math.max(18, width * perspScale)
    const pxHClaim = Math.max(8, height * perspScale)
    const rect = {
      x0: sx - pxW / 2 - 4,
      y0: sy - pxHClaim / 2 - 3,
      x1: sx + pxW / 2 + 4,
      y1: sy + pxHClaim / 2 + 3,
    }
    const overlaps = (other: LabelScreenClaim) =>
      rect.x0 < other.x1 && rect.x1 > other.x0 && rect.y0 < other.y1 && rect.y1 > other.y0
    const blocked = labelScreenClaims.items.some((other) =>
      other.sprite !== sprite && other.score >= score && overlaps(other),
    )
    if (blocked) {
      sprite.visible = false
      return
    }
    labelScreenClaims.items = labelScreenClaims.items.filter((other) => {
      if (other.sprite !== sprite && other.score < score && overlaps(other)) {
        other.sprite.visible = false
        return false
      }
      return true
    })
    labelScreenClaims.items.push({ ...rect, score, sprite })
    sprite.visible = true
  })
  return (
    <sprite
      ref={spriteRef}
      position={[pos[0] + dx, pos[1] + yOffset, pos[2]]}
      scale={[width, height, 1]}
      renderOrder={30}
      onClick={node && onPick ? handleClick : undefined}
    >
      <spriteMaterial
        map={label.texture}
        transparent
        opacity={subtle ? 0.78 : 0.95}
        depthWrite={false}
        depthTest={false}
      />
    </sprite>
  )
}

function FigureLabels({ nodes, light, onPick }: { nodes: SkyNode[]; light: boolean; onPick: (idx: number) => void }) {
  return (
    <>
      {nodes.map((n) => (
        <LabelSprite
          key={n.idx}
          node={n}
          text={n.name.replace(/ \(\d+\)$/, '')}
          light={light}
          scaleDivisor={n.landmark ? 5 : 5.6}
          onPick={onPick}
        />
      ))}
    </>
  )
}

function TimelineMarkers({ marks, light }: { marks: TimelineMark[]; light: boolean }) {
  return (
    <>
      {marks.map((m) => {
        const pseudo: SkyNode = {
          idx: -1,
          pos: m.pos,
          size: 1,
          color: [1, 1, 1],
          jc: false,
          spine: false,
          gen: 0,
          name: m.text,
          verses: 0,
        }
        return <LabelSprite key={m.text} node={pseudo} text={m.text} light={light} subtle alwaysVisible />
      })}
    </>
  )
}

function HoverLabel({ node, data, light }: { node: SkyNode | null; data: GenealogyData; light: boolean }) {
  if (!node) return null
  const person = data.people[node.idx]
  const years = person ? formatYears(person) : ''
  const name = node.name.replace(/ \(\d+\)$/, '')
  const text = years ? `${name} · ${years}` : name
  return (
    <LabelSprite
      node={node}
      text={text}
      light={light}
      dy={11.8}
      scaleDivisor={6.8}
      alwaysVisible
    />
  )
}

function ExpansionBadges({
  nodes,
  data,
  layout,
  expanded,
  light,
  onToggleExpand,
}: {
  nodes: SkyNode[]
  data: GenealogyData
  layout: GenealogyLayout
  expanded: Set<number>
  light: boolean
  onToggleExpand: (idx: number) => void
}) {
  const badges = useMemo(
    () =>
      nodes
        .map((node) => {
          const person = data.people[node.idx]
          const children = (person?.c ?? []).filter((child) => {
            const cp = data.people[child]
            return cp && cp.gen >= 0
          })
          const hidden = children.filter((child) => !layout.posByIdx.has(child)).length
          if (hidden > 0) return { node, text: `+${hidden}`, collapse: false }
          if (children.length > 0 && expanded.has(node.idx)) return { node, text: '−', collapse: true }
          return null
        })
        .filter((b): b is { node: SkyNode; text: string; collapse: boolean } => !!b),
    [nodes, data, layout, expanded],
  )

  return (
    <>
      {badges.map(({ node, text, collapse }) => {
        const pseudo: SkyNode = { ...node, spine: true }
        return (
          <LabelSprite
            key={`expand-${node.idx}-${text}`}
            node={pseudo}
            text={text}
            light={light}
            subtle
            dx={node.size + 8.4}
            dy={-3.8}
            scaleDivisor={7.4}
            visibilityDistance={560}
            priority={collapse ? 760 : 720}
            onPick={onToggleExpand}
          />
        )
      })}
    </>
  )
}

// ── selection beacon and smooth focus ───────────────────────────────────
let glowTexture: CanvasTexture | null = null
function getGlowTexture(): CanvasTexture {
  if (glowTexture) return glowTexture
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64)
    g.addColorStop(0, 'rgba(255,238,170,0.9)')
    g.addColorStop(0.32, 'rgba(232,196,90,0.38)')
    g.addColorStop(1, 'rgba(232,196,90,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
  }
  glowTexture = new CanvasTexture(canvas)
  glowTexture.colorSpace = SRGBColorSpace
  return glowTexture
}

function SelectionBeacon({ node, light }: { node: SkyNode | null; light: boolean }) {
  const groupRef = useRef<Object3D>(null)
  useFrame(({ clock }) => {
    const g = groupRef.current
    if (!g) return
    const pulse = 1 + Math.sin(clock.elapsedTime * 4.4) * 0.055
    g.scale.setScalar(pulse)
  })
  if (!node) return null
  return (
    <group ref={groupRef} position={node.pos}>
      <sprite scale={[12, 12, 1]} renderOrder={22}>
        <spriteMaterial
          map={getGlowTexture()}
          color={light ? '#b87916' : '#e8c45a'}
          transparent
          opacity={light ? 0.52 : 0.66}
          blending={AdditiveBlending}
          depthWrite={false}
          depthTest={false}
        />
      </sprite>
      <mesh rotation-x={-Math.PI / 2} position={[0, -1.3, 0]}>
        <ringGeometry args={[4.7, 5.8, 42]} />
        <meshBasicMaterial color={light ? '#8a5f10' : '#ffd978'} transparent opacity={0.9} side={DoubleSide} depthWrite={false} />
      </mesh>
      <mesh position={[0, 11, 0]}>
        <cylinderGeometry args={[0.28, 0.28, 22, 8, 1, true]} />
        <meshBasicMaterial color={light ? '#b87916' : '#e8c45a'} transparent opacity={0.16} blending={AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  )
}

function SelectionFocus({
  node,
  controlsRef,
}: {
  node: SkyNode | null
  controlsRef: React.MutableRefObject<ControlsHandle | null>
}) {
  const { camera } = useThree()
  const animRef = useRef<{ target: Vector3; camera: Vector3 } | null>(null)

  useEffect(() => {
    if (!node || !controlsRef.current) {
      animRef.current = null
      return
    }
    const controls = controlsRef.current
    const endTarget = new Vector3(...node.pos)
    const offset = camera.position.clone().sub(controls.target)
    if (offset.length() < 55 || offset.length() > 230) offset.setLength(135)
    const endCamera = endTarget.clone().add(offset).add(new Vector3(0, 10, 0))
    animRef.current = { target: endTarget, camera: endCamera }
  }, [node, camera, controlsRef])

  useFrame((_, delta) => {
    const anim = animRef.current
    const controls = controlsRef.current
    if (!anim || !controls) return
    const k = Math.min(1, delta * 4.2)
    controls.target.lerp(anim.target, k)
    camera.position.lerp(anim.camera, k)
    controls.update()
    if (controls.target.distanceTo(anim.target) < 0.08 && camera.position.distanceTo(anim.camera) < 0.2) {
      animRef.current = null
    }
  })
  return null
}

function ResetCamera({
  resetCount,
  position,
  target,
  controlsRef,
}: {
  resetCount: number
  position: [number, number, number]
  target: [number, number, number]
  controlsRef: React.MutableRefObject<ControlsHandle | null>
}) {
  const { camera } = useThree()
  useEffect(() => {
    if (!resetCount) return
    camera.position.set(...position)
    if (controlsRef.current) {
      controlsRef.current.target.set(...target)
      controlsRef.current.update()
    } else {
      camera.lookAt(...target)
    }
  }, [resetCount, position, target, camera, controlsRef])
  return null
}

function FitLineCamera({
  fitSignal,
  chain,
  controlsRef,
}: {
  fitSignal: number
  chain: SkyNode[]
  controlsRef: React.MutableRefObject<ControlsHandle | null>
}) {
  const { camera } = useThree()
  const animRef = useRef<{ target: Vector3; camera: Vector3 } | null>(null)

  useEffect(() => {
    if (!fitSignal || chain.length < 2) return
    const min = new Vector3(Infinity, Infinity, Infinity)
    const max = new Vector3(-Infinity, -Infinity, -Infinity)
    for (const n of chain) {
      min.min(new Vector3(...n.pos))
      max.max(new Vector3(...n.pos))
    }
    const center = min.clone().lerp(max, 0.5)
    let radius = 1
    for (const n of chain) radius = Math.max(radius, center.distanceTo(new Vector3(...n.pos)))
    const persp = camera as unknown as { fov: number; aspect: number }
    const vFov = (persp.fov * Math.PI) / 180
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * persp.aspect)
    const fitDistance = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * 1.08
    const direction = new Vector3(0.92, 0.38, 0.08).normalize()
    animRef.current = {
      target: center,
      camera: center.clone().addScaledVector(direction, fitDistance),
    }
  }, [fitSignal, chain, camera])

  useFrame((_, delta) => {
    const anim = animRef.current
    const controls = controlsRef.current
    if (!anim) return
    const k = Math.min(1, delta * 3.2)
    camera.position.lerp(anim.camera, k)
    if (controls) {
      controls.target.lerp(anim.target, k)
      controls.update()
    } else {
      camera.lookAt(anim.target)
    }
    if (camera.position.distanceTo(anim.camera) < 1.2 && (!controls || controls.target.distanceTo(anim.target) < 0.8)) {
      camera.position.copy(anim.camera)
      if (controls) {
        controls.target.copy(anim.target)
        controls.update()
      }
      animRef.current = null
    }
  })
  return null
}

// ── cinematic flight along the golden river ─────────────────────────────
function FlightController({
  curve,
  flying,
  chain,
  data,
  onCaption,
  onPerson,
  onComplete,
  controlsRef,
}: {
  curve: CatmullRomCurve3 | null
  flying: boolean
  chain: SkyNode[]
  data: GenealogyData
  onCaption: (text: string | null) => void
  onPerson: (idx: number) => void
  onComplete: () => void
  controlsRef: React.MutableRefObject<ControlsHandle | null>
}) {
  const progressRef = useRef(0)
  const lastCaptionRef = useRef<string | null>(null)
  const lastPersonRef = useRef<number | null>(null)
  const endedRef = useRef(false)

  useEffect(() => {
    if (flying) {
      if (progressRef.current >= 1) progressRef.current = 0
      endedRef.current = false
      lastCaptionRef.current = null
      lastPersonRef.current = null
    } else {
      onCaption(null)
      lastCaptionRef.current = null
      lastPersonRef.current = null
    }
  }, [flying, onCaption])

  useFrame(({ camera }, delta) => {
    if (!flying || !curve || endedRef.current) return
    progressRef.current = Math.min(1, progressRef.current + delta * 0.016)
    const t = progressRef.current
    const p = curve.getPointAt(t)
    const ahead = curve.getPointAt(Math.min(1, t + 0.014))

    // Ride behind and beside the tangent of the river. The camera therefore
    // keeps the coming generations in frame instead of depending on the
    // river's mostly-z direction or swinging through the labels.
    const tangent = curve.getTangentAt(t).normalize()
    const sideVec = new Vector3(-tangent.z, 0, tangent.x)
    if (sideVec.lengthSq() < 0.001) sideVec.set(1, 0, 0)
    sideVec.normalize()
    const sway = Math.sin(t * Math.PI * 5.2) * 9
    const desired = p.clone()
      .addScaledVector(tangent, -58)
      .addScaledVector(sideVec, 25 + sway)
      .add(new Vector3(0, 28, 0))
    const k = Math.min(1, delta * 2.7)
    camera.position.lerp(desired, k)
    camera.lookAt(ahead.x, ahead.y + 3, ahead.z)
    if (controlsRef.current) {
      controlsRef.current.target.copy(ahead)
      controlsRef.current.update()
    }

    let best: SkyNode | null = null
    let bestD = Infinity
    for (const n of chain) {
      const dx = n.pos[0] - p.x
      const dz = n.pos[2] - p.z
      const d = dx * dx + dz * dz
      if (d < bestD) {
        bestD = d
        best = n
      }
    }
    if (best && best.idx !== lastPersonRef.current && bestD < 5200) {
      lastPersonRef.current = best.idx
      onPerson(best.idx)
    }
    const person = best ? data.people[best.idx] : null
    const years = person ? formatYears(person) : ''
    const caption = best && bestD < 5200 ? `${best.name.replace(/ \(\d+\)$/, '')}${years ? ` · ${years}` : ''}` : null
    if (caption !== lastCaptionRef.current) {
      lastCaptionRef.current = caption
      onCaption(caption)
    }

    if (t >= 1) {
      endedRef.current = true
      onCaption(null)
      onComplete()
    }
  })
  return null
}

// ── main exported scene component ───────────────────────────────────────
export function GenealogySky({
  data,
  layout,
  theme,
  selected,
  lineOnly,
  fullTree,
  expanded,
  playing,
  fitSignal,
  onPlayingChange,
  onToggleExpand,
  onNavigate,
  onSelect,
}: {
  data: GenealogyData
  layout: GenealogyLayout
  theme: 'light' | 'dark'
  selected: number | null
  lineOnly: boolean
  fullTree: boolean
  expanded: Set<number>
  playing: boolean
  fitSignal: number
  onPlayingChange: (playing: boolean) => void
  onToggleExpand: (idx: number) => void
  onNavigate: (idx: number) => void
  onSelect: (idx: number | null) => void
}) {
  const light = theme === 'light'
  const flying = playing
  const [caption, setCaption] = useState<string | null>(null)
  const [resetCount, setResetCount] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const controlsRef = useRef<ControlsHandle | null>(null)

  const probe = useMemo(() => probeWebGL(), [])
  const lowPower = useMemo(() => probe.software || isLowSpecDevice(), [probe.software])
  const scene = useMemo(() => buildScene(data, layout, light, lineOnly, lowPower), [layout, data, light, lineOnly, lowPower])
  const focus = useMemo(() => (selected !== null ? familyOf(selected) : null), [selected])
  const selectedNode = selected !== null ? scene.byIdx.get(selected) ?? null : null
  const hoverNode = hover !== null && hover !== selected ? scene.byIdx.get(hover) ?? null : null
  const staticLabelIds = useMemo(() => new Set(scene.labelNodes.map((n) => n.idx)), [scene])
  const identityBase = hoverNode ?? selectedNode
  const identityNode = identityBase && !staticLabelIds.has(identityBase.idx) ? identityBase : null
  const handleCaption = useCallback((text: string | null) => setCaption(text), [])
  const stopFlying = useCallback(() => onPlayingChange(false), [onPlayingChange])
  const pickNode = useCallback(
    (idx: number | null) => {
      if (playing) onPlayingChange(false)
      onSelect(idx)
    },
    [playing, onPlayingChange, onSelect],
  )
  const navigateNode = useCallback(
    (idx: number) => {
      if (playing) onPlayingChange(false)
      onNavigate(idx)
    },
    [playing, onPlayingChange, onNavigate],
  )
  const toggleBranch = useCallback(
    (idx: number) => {
      if (playing) onPlayingChange(false)
      onToggleExpand(idx)
    },
    [playing, onPlayingChange, onToggleExpand],
  )
  const chainPosition = selected !== null ? scene.chain.findIndex((n) => n.idx === selected) : -1
  const stepChain = useCallback(
    (direction: -1 | 1) => {
      if (!scene.chain.length) return
      const current = chainPosition
      const nextPosition = current < 0
        ? direction > 0 ? 0 : scene.chain.length - 1
        : (current + direction + scene.chain.length) % scene.chain.length
      const next = scene.chain[nextPosition]
      if (next) navigateNode(next.idx)
    },
    [chainPosition, scene.chain, navigateNode],
  )

  useEffect(() => {
    if (hover !== null && !scene.byIdx.has(hover)) setHover(null)
  }, [scene, hover])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        stepChain(-1)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        stepChain(1)
      } else if (event.key === ' ' && !event.repeat) {
        event.preventDefault()
        onPlayingChange(!playing)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [stepChain, playing, onPlayingChange])

  useEffect(() => {
    if (!hover) return
    document.body.style.cursor = 'pointer'
    return () => {
      document.body.style.cursor = ''
    }
  }, [hover])

  if (!probe.ok) {
    return <div className="sky-fallback">WebGL is unavailable on this device, so the 3D lineage view cannot start.</div>
  }

  const pal = scene.pal
  const [cr, cg, cb] = pal.clearColor
  const fogColor = new Color(pal.fogColor[0], pal.fogColor[1], pal.fogColor[2])
  const homeTargetVec = scene.curve ? scene.curve.getPointAt(0.32) : new Vector3(0, 0, -380)
  const homeTarget: [number, number, number] = [homeTargetVec.x, homeTargetVec.y, homeTargetVec.z]
  const homePosition: [number, number, number] = [homeTargetVec.x + 118, 142, homeTargetVec.z + 255]

  return (
    <div className="sky-host">
      <Canvas
        dpr={lowPower ? 1 : [1, 1.5]}
        camera={{ position: homePosition, fov: 55, near: 0.5, far: 7000 }}
        gl={{ antialias: !lowPower, alpha: false, powerPreference: 'high-performance', stencil: false }}
        onPointerDown={() => {
          if (playing) onPlayingChange(false)
        }}
        onWheel={() => {
          if (playing) onPlayingChange(false)
        }}
        onCreated={({ gl }) => {
          gl.setClearColor(new Color(cr, cg, cb))
        }}
      >
        <fog attach="fog" args={[fogColor, lowPower ? 520 : 460, lowPower ? 5200 : 6500]} />
        <color attach="background" args={[cr, cg, cb]} />

        <GenerationTerraces positions={scene.terraces} light={light} />
        <EdgeField positions={scene.edgePositions} colors={scene.edgeColors} light={light} />
        <FocusEdges edges={scene.edgeRecords} byIdx={scene.byIdx} focus={focus} light={light} />
        <GoldenRiver curve={scene.curve} light={light} flying={flying} />
        <StarDust light={light} zSpan={scene.zSpan} lowPower={lowPower} />
        <PeopleStars
          nodes={scene.nodes}
          selected={selected}
          hover={hover}
          focus={focus}
          onPick={pickNode}
          onHover={setHover}
          onToggleExpand={toggleBranch}
          light={light}
          lowPower={lowPower}
        />
        <FigureLabels nodes={scene.labelNodes} light={light} onPick={pickNode} />
        <TimelineMarkers marks={scene.timeline} light={light} />
        {!lineOnly && !fullTree && (
          <ExpansionBadges
            nodes={scene.nodes}
            data={data}
            layout={layout}
            expanded={expanded}
            light={light}
            onToggleExpand={toggleBranch}
          />
        )}
        <HoverLabel node={identityNode} data={data} light={light} />
        <SelectionBeacon node={selectedNode} light={light} />
        <SelectionFocus node={flying ? null : selectedNode} controlsRef={controlsRef} />
        <ResetCamera resetCount={resetCount} position={homePosition} target={homeTarget} controlsRef={controlsRef} />
        <FitLineCamera fitSignal={fitSignal} chain={scene.chain} controlsRef={controlsRef} />
        <FlightController
          curve={scene.curve}
          flying={flying}
          chain={scene.chain}
          data={data}
          onCaption={handleCaption}
          onPerson={onNavigate}
          onComplete={stopFlying}
          controlsRef={controlsRef}
        />

        <OrbitControls
          ref={(instance) => {
            controlsRef.current = instance as unknown as ControlsHandle | null
          }}
          makeDefault
          enabled={!flying}
          enableDamping
          dampingFactor={0.075}
          rotateSpeed={0.55}
          zoomSpeed={0.78}
          panSpeed={0.68}
          maxDistance={4600}
          minDistance={16}
          target={homeTarget}
        />
      </Canvas>

      <div className="sky-actions">
        <button
          type="button"
          className="sky-fly-btn sky-reset-btn"
          onClick={() => {
            if (playing) onPlayingChange(false)
            setResetCount((v) => v + 1)
          }}
          title="Return to the lineage overview"
        >
          <RotateCcw size={14} /> Reset
        </button>
        <button
          type="button"
          className={`sky-fly-btn ${flying ? 'active' : ''}`}
          onClick={() => onPlayingChange(!playing)}
        >
          {flying ? <Pause size={14} /> : <Play size={14} />}
          {flying ? 'Pause flight' : 'Fly the line'}
        </button>
      </div>

      <div className="sky-stepper" aria-label="Walk the line generation by generation">
        <button type="button" onClick={() => stepChain(-1)} title="Previous generation">
          <ChevronLeft size={15} />
        </button>
        <span>
          {chainPosition >= 0
            ? `${scene.chain[chainPosition]?.name.replace(/ \(\d+\)$/, '') ?? 'generation'} · gen ${scene.chain[chainPosition]?.gen ?? 0}`
            : 'walk the line'}
        </span>
        <button type="button" onClick={() => stepChain(1)} title="Next generation">
          <ChevronRight size={15} />
        </button>
      </div>

      {flying && caption && (
        <div className="sky-caption">
          <span>{caption}</span>
        </div>
      )}
      {flying && !caption && (
        <div className="sky-caption sky-caption-hint">
          <span>pause to take control</span>
        </div>
      )}
    </div>
  )
}
