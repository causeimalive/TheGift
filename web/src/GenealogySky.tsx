import { useMemo, useRef, useState, useCallback, useEffect } from 'react'
import { Canvas, useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html, Line, OrbitControls } from '@react-three/drei'
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing'
import {
  AdditiveBlending,
  NormalBlending,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  Vector3,
  type InstancedMesh,
  type Object3D,
} from 'three'
import { Pause, Play } from 'lucide-react'
import {
  getGenealogyLayout,
  messianicLine,
  type GenealogyData,
  type GenealogyLayout,
} from './genealogy'
import { scenePalette } from './relationshipGraph/palette'
import { probeWebGL } from './skyMode'

// world mapping — the 2D layout is very wide (±4500), compress x hard so the
// tree reads as a river valley rather than a wall; generations step into the
// screen along -z.
const Z_STEP = 38

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

// 3D-native river-canyon layout: the messianic chain IS the spine — pinned near
// the axis with a gentle meander instead of inheriting the 2D zigzag. Everyone
// else orbits the spine in their generation plane; children inherit their
// parent angle so families form coherent spiral streams around the river.
function nodePos(
  layX: number,
  gen: number,
  idx: number,
  theta: number,
  radiusScale: number,
  onChain: boolean,
): [number, number, number] {
  const z = -gen * Z_STEP
  if (onChain) {
    // the spine: smooth, slow meander — flyable, readable, no zigzag
    return [Math.sin(gen * 0.3) * 9, Math.cos(gen * 0.23) * 7, z]
  }
  const proximity = Math.sqrt(Math.abs(layX))
  const r = (30 + proximity * 2.1 + hash01(idx * 13 + 6) * 22) * radiusScale
  const x = Math.cos(theta) * r + Math.sin(gen * 0.3) * 9
  const y = Math.sin(theta) * r * 0.72 + Math.cos(gen * 0.23) * 7
  const jz = (hash01(idx * 7 + 4) - 0.5) * 18
  return [x, y, z + jz]
}

type SkyNode = {
  idx: number
  pos: [number, number, number]
  size: number
  color: [number, number, number]
  jc: boolean
  name: string
  verses: number
}

const GOLD: [number, number, number] = [232, 196, 90]
const GOLD_LIGHT: [number, number, number] = [176, 116, 26]

function buildScene(data: GenealogyData, layout: GenealogyLayout, light: boolean) {
  const pal = scenePalette(light ? 'light' : 'dark')
  const male: [number, number, number] = light ? [70, 96, 150] : [127, 168, 217]
  const female: [number, number, number] = light ? [170, 70, 100] : [217, 138, 166]
  const gold = light ? GOLD_LIGHT : GOLD

  const genCounts = new Map<number, number>()
  for (const n of layout.nodes) genCounts.set(n.gen, (genCounts.get(n.gen) ?? 0) + 1)

  const chainSet = new Set(messianicLine())
  const angleByIdx = new Map<number, number>()
  const TWO_PI = Math.PI * 2

  // place generation by generation so children can inherit parent angles
  const ordered = layout.nodes.slice().sort((a, b) => a.gen - b.gen)
  const nodes: SkyNode[] = []
  for (const n of ordered) {
    const p = data.people[n.idx]
    const jc = !!p.jc || chainSet.has(n.idx)
    const importance = Math.min(1, Math.sqrt(Math.max(0, p.v)) / 22)
    const count = genCounts.get(n.gen) ?? 1
    const radiusScale = 1 + Math.min(1.1, count / 420)

    // angle: inherit from a placed parent when possible — families stream together
    let theta = hash01(n.idx * 11 + 5) * TWO_PI
    const parentAngle =
      (p.f != null ? angleByIdx.get(p.f) : undefined) ?? (p.m != null ? angleByIdx.get(p.m) : undefined)
    if (parentAngle !== undefined) {
      theta = parentAngle + (hash01(n.idx * 17 + 8) - 0.5) * 0.85
    }
    angleByIdx.set(n.idx, theta)

    nodes.push({
      idx: n.idx,
      pos: nodePos(n.x, n.gen, n.idx, theta, radiusScale, chainSet.has(n.idx)),
      size: 0.85 + importance * 2.1 + (jc ? 0.7 : 0),
      color: jc ? gold : p.g === 'F' ? female : male,
      jc,
      name: p.n,
      verses: p.v,
    })
  }
  const byIdx = new Map(nodes.map((n) => [n.idx, n]))

  // parent edges as one segment buffer
  const segPositions: number[] = []
  for (const e of layout.edges) {
    if (e.kind !== 'parent') continue
    const a = byIdx.get(e.from)
    const b = byIdx.get(e.to)
    if (!a || !b) continue
    segPositions.push(...a.pos, ...b.pos)
  }

  // golden chain curve — messianic line sorted by generation
  const chain = messianicLine()
    .map((idx) => byIdx.get(idx))
    .filter((n): n is SkyNode => !!n)
  const chainPoints = chain.map((n) => new Vector3(...n.pos))
  const curve = chainPoints.length > 2 ? new CatmullRomCurve3(chainPoints) : null

  // label-worthy figures: the whole golden chain plus the most-mentioned
  const important = new Set(chain.map((n) => n.idx))

  return { nodes, byIdx, segPositions, curve, chain, important, pal }
}

// ── instanced people stars ──────────────────────────────────────────────
function PeopleStars({
  nodes,
  selected,
  onPick,
  light,
}: {
  nodes: SkyNode[]
  selected: number | null
  onPick: (idx: number | null) => void
  light: boolean
}) {
  const meshRef = useRef<InstancedMesh>(null)
  const count = nodes.length

  // write positions/sizes into instance matrices — static layout, so this
  // only reruns when the selection pulse changes
  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const mat = new Matrix4()
    const pos = new Vector3()
    const quat = new Quaternion()
    const scl = new Vector3()
    const col = new Color()
    nodes.forEach((n, i) => {
      pos.set(n.pos[0], n.pos[1], n.pos[2])
      const s = n.size * (selected === n.idx ? 2.2 : 1)
      scl.set(s, s, s)
      mat.compose(pos, quat, scl)
      mesh.setMatrixAt(i, mat)
      col.setRGB(n.color[0] / 255, n.color[1] / 255, n.color[2] / 255)
      mesh.setColorAt(i, col)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }, [nodes, selected])

  const onClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation()
      if (e.instanceId !== undefined && nodes[e.instanceId]) {
        onPick(nodes[e.instanceId].idx)
      }
    },
    [nodes, onPick],
  )

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, count]}
      onClick={onClick}
      onPointerMissed={() => onPick(null)}
    >
      <sphereGeometry args={[1, 10, 10]} />
      <meshBasicMaterial toneMapped={false} transparent opacity={light ? 0.95 : 0.9} />
    </instancedMesh>
  )
}

// ── faint parent edges ──────────────────────────────────────────────────
function EdgeField({ positions, light }: { positions: number[]; light: boolean }) {
  const geom = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(positions, 3))
    return g
  }, [positions])
  const color = useMemo(() => new Color(...(light ? [0.45, 0.36, 0.2] : [0.55, 0.5, 0.42]).map((c) => c) as [number, number, number]), [light])
  return (
    <lineSegments geometry={geom}>
      <lineBasicMaterial
        color={color}
        transparent
        opacity={light ? 0.08 : 0.035}
        blending={light ? NormalBlending : AdditiveBlending}
        depthWrite={false}
      />
    </lineSegments>
  )
}

// ── the golden river + traveling comet ──────────────────────────────────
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
  const points = useMemo(() => (curve ? curve.getPoints(400) : []), [curve])
  const color = light ? '#b07a1c' : '#e8c45a'

  useFrame(({ clock }) => {
    if (!curve || !cometRef.current) return
    const t = (clock.elapsedTime * 0.02) % 1
    const p = curve.getPointAt(t)
    cometRef.current.position.copy(p)
    const s = flying ? 1.4 : 1
    cometRef.current.scale.setScalar(s)
  })

  if (!curve) return null
  return (
    <group>
      <Line points={points} color={color} lineWidth={light ? 2.4 : 3.2} transparent opacity={light ? 0.85 : 0.95} />
      {/* soft halo pass — a wider, dimmer copy of the same line */}
      <Line points={points} color={color} lineWidth={light ? 6 : 9} transparent opacity={light ? 0.14 : 0.18} />
      <mesh ref={cometRef}>
        <sphereGeometry args={[2.6, 12, 12]} />
        <meshBasicMaterial color="#fff3c4" toneMapped={false} transparent opacity={0.95} blending={AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  )
}

// ── ambient star dust ───────────────────────────────────────────────────
function StarDust({ light }: { light: boolean }) {
  const geom = useMemo(() => {
    const g = new BufferGeometry()
    const n = 900
    const arr = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      arr[i * 3] = (hash01(i * 11) - 0.5) * 1400
      arr[i * 3 + 1] = (hash01(i * 13) - 0.5) * 420
      arr[i * 3 + 2] = -hash01(i * 17) * 2600 + 300
    }
    g.setAttribute('position', new Float32BufferAttribute(arr, 3))
    return g
  }, [])
  return (
    <points geometry={geom}>
      <pointsMaterial
        size={1.6}
        color={light ? '#8a7a52' : '#94866a'}
        transparent
        opacity={light ? 0.4 : 0.55}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  )
}

// ── generation figure labels ────────────────────────────────────────────
function FigureLabels({
  nodes,
  important,
  data,
  light,
}: {
  nodes: SkyNode[]
  important: Set<number>
  data: GenealogyData
  light: boolean
}) {
  const labeled = useMemo(() => nodes.filter((n) => important.has(n.idx)), [nodes, important])
  return (
    <>
      {labeled.map((n) => (
        <CulledFigureLabel
          key={n.idx}
          node={n}
          name={data.people[n.idx].n.replace(/ (d+)$/, '')}
          light={light}
        />
      ))}
    </>
  )
}

// Labels only materialize within camera range — the wide overview would
// otherwise collapse into a knot of overlapping names at dense eras.
const LABEL_RANGE = 380
function CulledFigureLabel({ node, name, light }: { node: SkyNode; name: string; light: boolean }) {
  const divRef = useRef<HTMLDivElement>(null)
  // drei Html ignores group visibility, so cull by toggling the DOM node directly
  useFrame(({ camera }) => {
    const el = divRef.current
    if (!el) return
    const dx = camera.position.x - node.pos[0]
    const dy = camera.position.y - node.pos[1]
    const dz = camera.position.z - node.pos[2]
    const inRange = dx * dx + dy * dy + dz * dz < LABEL_RANGE * LABEL_RANGE
    const want = inRange ? '' : 'none'
    if (el.style.display !== want) el.style.display = want
  })
  return (
    <Html position={[node.pos[0], node.pos[1] + 3.2 + node.size, node.pos[2]]} center distanceFactor={120} zIndexRange={[10, 0]}>
      <div
        ref={divRef}
        className="sky-figure-label"
        style={{
          display: 'none',
          color: node.jc ? (light ? '#8a5f10' : '#e8c45a') : undefined,
          fontWeight: node.jc ? 700 : 500,
        }}
      >
        {name}
      </div>
    </Html>
  )
}

// ── cinematic flight along the golden river ─────────────────────────────
function FlightController({
  curve,
  flying,
  chain,
  data,
  onCaption,
  controlsRef,
}: {
  curve: CatmullRomCurve3 | null
  flying: boolean
  chain: SkyNode[]
  data: GenealogyData
  onCaption: (text: string | null) => void
  controlsRef: React.MutableRefObject<{ target: Vector3; update: () => void } | null>
}) {
  const progressRef = useRef(0)
  const lastCaptionRef = useRef<string | null>(null)

  useEffect(() => {
    if (!flying) {
      onCaption(null)
      lastCaptionRef.current = null
    }
  }, [flying, onCaption])

  useFrame(({ camera }, delta) => {
    if (!flying || !curve) return
    progressRef.current = Math.min(1, progressRef.current + delta * 0.012)
    const t = progressRef.current
    const p = curve.getPointAt(t)
    const ahead = curve.getPointAt(Math.min(1, t + 0.012))

    // camera floats beside and slightly above the river, drifting across it
    const side = Math.sin(t * Math.PI * 5) * 20
    camera.position.x += (p.x + side - camera.position.x) * Math.min(1, delta * 2.2)
    camera.position.y += (p.y + 22 - camera.position.y) * Math.min(1, delta * 2.2)
    camera.position.z += (p.z + 58 - camera.position.z) * Math.min(1, delta * 2.2)
    camera.lookAt(ahead.x, ahead.y, ahead.z)

    // caption: nearest chain figure to the camera focus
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
    const caption = best && bestD < 3400 ? data.people[best.idx].n.replace(/ \(\d+\)$/, '') : null
    if (caption !== lastCaptionRef.current) {
      lastCaptionRef.current = caption
      onCaption(caption)
    }

    if (t >= 1) {
      onCaption(null)
    }
    void controlsRef
  })
  return null
}

// ── main exported scene component ───────────────────────────────────────
export function GenealogySky({
  data,
  theme,
  selected,
  onSelect,
}: {
  data: GenealogyData
  theme: 'light' | 'dark'
  selected: number | null
  onSelect: (idx: number | null) => void
}) {
  const layout = getGenealogyLayout()
  const light = theme === 'light'
  const [flying, setFlying] = useState(false)
  const [caption, setCaption] = useState<string | null>(null)
  const controlsRef = useRef<{ target: Vector3; update: () => void } | null>(null)

  const scene = useMemo(() => (layout ? buildScene(data, layout, light) : null), [layout, data, light])

  const probe = useMemo(() => probeWebGL(), [])
  const handleCaption = useCallback((text: string | null) => setCaption(text), [])

  if (!scene) return null

  const pal = scenePalette(light ? 'light' : 'dark')
  const [cr, cg, cb] = pal.clearColor
  const fogColor = new Color(pal.fogColor[0], pal.fogColor[1], pal.fogColor[2])

  // camera start: above the middle of the tree looking down the generations
  const mid = scene.curve ? scene.curve.getPointAt(0.18) : new Vector3(0, 0, -300)

  return (
    <div className="sky-host">
      <Canvas
        dpr={probe.software ? 1 : [1, 1.75]}
        camera={{ position: [mid.x, 210, mid.z + 360], fov: 55, near: 0.5, far: 8000 }}
        gl={{ antialias: !probe.software, alpha: false }}
        onCreated={({ gl, scene: s }) => {
          gl.setClearColor(new Color(cr, cg, cb))
          s.fog = null
        }}
      >
        <fog attach="fog" args={[fogColor, 320, 1900]} />
        <color attach="background" args={[new Color(cr, cg, cb)]} />

        <PeopleStars nodes={scene.nodes} selected={selected} onPick={onSelect} light={light} />
        <EdgeField positions={scene.segPositions} light={light} />
        <GoldenRiver curve={scene.curve} light={light} flying={flying} />
        <StarDust light={light} />
        <FigureLabels nodes={scene.nodes} important={scene.important} data={data} light={light} />
        <FlightController
          curve={scene.curve}
          flying={flying}
          chain={scene.chain}
          data={data}
          onCaption={handleCaption}
          controlsRef={controlsRef}
        />

        {!flying && (
          <OrbitControls
            makeDefault
            enableDamping
            dampingFactor={0.08}
            maxDistance={1500}
            minDistance={4}
            target={[mid.x, 0, mid.z]}
          />
        )}

        <EffectComposer>
          {!light && <Bloom intensity={0.55} luminanceThreshold={0.2} luminanceSmoothing={0.3} mipmapBlur />}
          <Vignette darkness={light ? 0.25 : 0.5} offset={0.25} />
        </EffectComposer>
      </Canvas>

      <button
        type="button"
        className={`sky-fly-btn ${flying ? 'active' : ''}`}
        onClick={() => setFlying((v) => !v)}
      >
        {flying ? <Pause size={14} /> : <Play size={14} />}
        {flying ? 'Pause flight' : 'Fly the line'}
      </button>

      {flying && caption && (
        <div className="sky-caption">
          <span>{caption}</span>
        </div>
      )}
      {flying && !caption && (
        <div className="sky-caption sky-caption-hint">
          <span>drag or pause to take control</span>
        </div>
      )}
    </div>
  )
}
