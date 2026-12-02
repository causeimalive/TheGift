import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Html, Line, OrbitControls, Trail } from '@react-three/drei'
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing'
import {
  AdditiveBlending,
  NormalBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Fog,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Line as ThreeLine,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MOUSE,
  Object3D,
  PerspectiveCamera,
  QuadraticBezierCurve3,
  CatmullRomCurve3,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three'
import { SCENE_PALETTE, scenePalette } from './relationshipGraph/palette'
import { useWikiSummary } from './wikipedia'
import { getPlace } from './places'
import { getUserPreference, TRAIL_PULSE_KEY, TRAIL_PULSE_CHANGED_EVENT, TRAIL_SPEED_KEY, TRAIL_SPEED_CHANGED_EVENT, AMBIENCE_KEY, AMBIENCE_CHANGED_EVENT, AMBIENCE_PREVIEW_EVENT } from './userProfile'
import { getSkyMode, probeWebGL, is2dSkyPreferred } from './skyMode'

export type NetworkKind =
  | 'center'
  | 'related'
  | 'theme'
  | 'echo'
  | 'ambient'
  | 'book'
  | 'chapter'
  | 'person'
  | 'place'
  | 'event'
  | 'userWaypoint'
  | 'friendWaypoint'
  | 'originalWord'
  | 'topic'
  | 'doctrine'
  | 'character'
  | 'stop'

export type NetworkNode = {
  id: string
  kind: NetworkKind
  label: string
  detail: string
  x: number
  y: number
  z: number
  size: number
  verse?: { id: string; book: string; bookName: string; chapter: number; verse: number; text: string }
  kindLabel?: string
  muted?: boolean
  // Deep-catalog stars (e.g. untested translations) that only appear once the
  // camera dives into the field — the wide view stays clean.
  hidden?: boolean
  /** Rendered and pickable, but excluded from the camera's fit bounds —
   *  ancestry crumbs float outside the field without stretching the frame. */
  noFit?: boolean
  /** Wikipedia lookup key — satellite embers with one render a photo avatar. */
  wikiId?: string
  /** Second line under the compact label pill — e.g. a version star shows its
   *  abbreviation on top and the full translation name beneath so the whole
   *  identity is readable without selecting it. */
  labelSub?: string
  /** Fixed-size label pill (version stars) — every star gets the same box so
   *  the cross/ring layout stays uniform regardless of name length. */
  uniformLabel?: boolean
  /** Visual-only glow multiplier — bigger halo without changing pick/pick layout. */
  glowScale?: number
  /** RGB 0-255 color override — wins over the kind-based palette (e.g. genre tints). */
  tint?: [number, number, number]
  score?: number
  tier?: 'strong' | 'medium' | 'soft'
  jumpVerseId?: string
  parentId?: string
  bookId?: string
  bookName?: string
  chapterNumber?: number
}

export type NetworkEdge = {
  id: string
  source: string
  target: string
  weight: number
  kind: 'spoke' | 'bridge' | 'theme' | 'pair'
}

type NetworkThreeSceneProps = {
  nodes: NetworkNode[]
  edges: NetworkEdge[]
  focus: { x: number; y: number; z: number }
  selectedId: string | null
  onSelect: (id: string | null) => void
  onHoverNode?: (id: string | null) => void
  onCameraChange?: (camera: {
    yaw: number
    pitch: number
    distance: number
    fitDistance: number
    target: { x: number; y: number; z: number }
    position?: { x: number; y: number; z: number }
    fov?: number
    /** True while a scripted flight owns the camera — callers should treat
     *  motion during it as programmatic, not user zoom intent. */
    animating?: boolean
  }) => void
  /** 2D fallback only: the user zoomed out past the field's framing — the
   *  same intent as the 3D scroll-out escape. Deliberately NOT routed
   *  through onCameraChange: synthetic camera reports would pollute every
   *  consumer's camera/gesture state. */
  onZoomEscape?: () => void
  /** 2D fallback only: read-only view state for the 📸 capture tool —
   *  current zoom, last fitted zoom, and the viewport center in world
   *  coords. distScale = fitScale/scale; target = {midX, midY}. */
  onViewChange2d?: (view: { scale: number; fitScale: number; midX: number; midY: number }) => void
  /** Per-level default view captured with the 📸 tool — scales the fit
   *  distance, pans the frame, and approaches along the captured angle. */
  viewTune?: {
    distScale?: number
    targetOffset?: { x: number; y: number; z: number }
    dir?: { x: number; y: number; z: number }
  }
  onOpenVerse?: (verseId: string) => void
  enterLabelFor?: (node: NetworkNode) => string | null
  onEnterNode?: (id: string) => void
  /** Extra content rendered inside the docked card for a node (e.g. version samples). */
  cardExtraFor?: (node: NetworkNode) => React.ReactNode
  paths?: { id: string; points: { x: number; y: number; z: number }[]; color: [number, number, number]; opacity?: number; style?: 'line' | 'dust'; comet?: boolean; heat?: number[]; colorEnd?: [number, number, number]; density?: number; tempo?: number; fx?: number; stops?: { x: number; y: number; z: number; tag: string; marker?: string; active?: boolean; weight?: number }[] }[]
  /** When set, the camera's fit frames only these node ids (e.g. a journey's
   *  anchor stars) instead of the whole field. */
  fitIds?: string[]
  /** Increment to fly the camera back to the level's fit framing — resets
   *  the view on the CURRENT layer without any navigation change. */
  resetSignal?: number
  rings?: { x: number; y: number; z: number; r: number }[]
  /** Thick guide beams drawn under the field (e.g. the version cross's
   *  stem and arms) so the layout reads as one intentional object. */
  beams?: { a: [number, number, number]; b: [number, number, number] }[]
  /** Which "place" this level is — versions cross, canon, a book's
   *  chapters, a chapter's verses. Drives per-place scenery so each level
   *  feels like somewhere different. */
  place?: 'versions' | 'books' | 'chapters' | 'verses'
  /** Faint ghost dust of OTHER levels, positioned behind the current
   *  plane — the depth layers you came from / are about to enter. */
  ghosts?: { x: number; y: number; z: number }[]
  /** A level change in flight: the departing constellation animates out
   *  (streaking past the camera on a dive, collapsing into the exit point
   *  when surfacing) while the arriving one unfolds from `origin` — the
   *  clicked star becomes the place you enter. */
  transition?: {
    out: NetworkNode[]
    origin: { x: number; y: number; z: number }
    mode: 'dive' | 'surface'
    key: number
    /** Delay before the arriving field starts its unfold — lets the
     *  departing warp clear so the spread lands with the camera. */
    holdMs?: number
  } | null
  /** Extra content docked in the card stack, below any open cards (e.g. the
   *  Atlas people menu popping out on the right). */
  dockExtra?: React.ReactNode
  theme: 'dark' | 'light'
  /** Resolves the per-user trail-pulse preference from settings. */
  userId?: string | null
}

type WayfinderPlace = 'versions' | 'books' | 'chapters' | 'verses'

// Each level is its own place — the same nebula spots recolored so the
// vault, the canon, the reading room, and the ember field each feel
// distinct. Order matches the four nebula spot positions.
const PLACE_NEBULA: Record<WayfinderPlace, { dark: string[]; light: string[] }> = {
  // The vaulted hall — indigo heights and gold, the widest sky.
  versions: { dark: ['#5b4bd8', '#2f8f88', '#8a6a3f', '#4a5fd0'], light: ['#b8863f', '#7d8a45', '#a3653d', '#8a7a3f'] },
  // The canon — teal and olive like a library's patina.
  books: { dark: ['#3f6f8a', '#4a7a5f', '#7a6a3f', '#3a5a8a'], light: ['#6f7f4a', '#8a7a3f', '#7a6a45', '#77804a'] },
  // The reading room — warm amber lamplight.
  chapters: { dark: ['#8a6a3f', '#b07a3f', '#6a5a3f', '#8a5a3f'], light: ['#b8863f', '#c09445', '#a3783f', '#b08a45'] },
  // The ember field — intimate rust and coal warmth.
  verses: { dark: ['#a35a3f', '#8a4a3f', '#7a5a3f', '#96523a'], light: ['#a3653d', '#b0703f', '#965f3f', '#a86840'] },
}
// Small clear-color shifts so even the "empty" space between stars feels
// like a different room per level.
const PLACE_CLEAR_TINT: Record<WayfinderPlace, { dark: [number, number, number]; light: [number, number, number] }> = {
  versions: { dark: [0, 0, 0.02], light: [-0.008, -0.004, 0.006] },
  books: { dark: [-0.008, 0.01, 0.008], light: [-0.004, -0.008, -0.012] },
  chapters: { dark: [0.015, 0.005, -0.005], light: [0.008, 0, -0.012] },
  verses: { dark: [-0.012, -0.006, -0.01], light: [-0.004, -0.006, -0.018] },
}
const PLACE_VIGNETTE: Record<WayfinderPlace, number> = {
  versions: 0.04,
  books: -0.02,
  chapters: -0.04,
  verses: 0.08,
}

type Quality = 'high' | 'medium' | 'low'

const DUMMY = new Object3D()

function getNodeColor(kind: NetworkKind, theme: 'dark' | 'light', tier?: 'strong' | 'medium' | 'soft'): [number, number, number] {
  const palette = scenePalette(theme).nodeColors
  switch (kind) {
    case 'center':
      return palette.center
    case 'theme':
      return palette.theme
    case 'echo':
      return palette.echo
    case 'ambient':
      return palette.ambient
    case 'book':
      return palette.book
    case 'chapter':
      return palette.chapter
    case 'person':
    case 'event':
    case 'character':
      return palette.person
    case 'place':
      return palette.place
    case 'stop':
    case 'userWaypoint':
      return palette.verse
    case 'friendWaypoint':
      return palette.friendWaypoint
    case 'originalWord':
      return palette.originalWord
    case 'topic':
      return palette.topic
    case 'doctrine':
      return palette.doctrine
    case 'related':
      if (tier === 'strong') return palette.strong
      if (tier === 'medium') return palette.medium
      return palette.soft
    default:
      return palette.soft
  }
}

function getEdgeColor(kind: NetworkEdge['kind'], theme: 'dark' | 'light'): [number, number, number] {
  const palette = scenePalette(theme).edgeColors
  switch (kind) {
    case 'theme':
      return palette.theme
    case 'spoke':
      return palette.spoke
    case 'pair':
      return palette.theme
    default:
      return palette.bridge
  }
}

function getNodeTargetDistance(kind: NetworkKind, size: number): number {
  switch (kind) {
    case 'center':
      return 130
    case 'book':
      return 140
    case 'chapter':
      return 90
    case 'theme':
      return 130
    case 'echo':
      return 110
    case 'person':
    case 'event':
    case 'userWaypoint':
    case 'friendWaypoint':
    case 'character':
    case 'stop':
      return 95
    case 'place':
      return 120
    default:
      return Math.max(70, Math.sqrt(size) * 1.8 + 30)
  }
}

function getGeometryDetail(quality: Quality): number {
  return quality === 'low' ? 0 : quality === 'medium' ? 1 : 2
}

// The WebGL probe (availability + software-rasterizer detection) lives in
// skyMode.ts alongside the render-mode override so Settings can read it
// without pulling in this lazy chunk.

// The 2D fallback renderer is Network2DFallback (bottom of file) — one
// consolidated SVG scene serves the no-WebGL branch, the low-end device
// heuristic, and the Settings '2D' simulation override.

function getMaxLabelsForQuality(quality: Quality): number {
  return quality === 'low' ? 6 : quality === 'medium' ? 12 : 18
}

// Simulation aid: with frameloop="never" on the Canvas, advance the scene
// on a fixed low cadence. A fast GPU renders the low tier at a silky 60fps
// and feels nothing like a struggling machine — capping at ~15fps makes
// the 'Low 3D' test mode faithful to a software rasterizer's frame budget.
// advance() takes SECONDS under frameloop="never" (delta = timestamp -
// clock.elapsedTime) — passing performance.now() milliseconds made the
// first delta enormous and spun every ambient rotation out of control.
function FrameLimiter({ fps }: { fps: number }) {
  const advance = useThree((s) => s.advance)
  useEffect(() => {
    const start = performance.now()
    const t = setInterval(() => advance((performance.now() - start) / 1000), 1000 / fps)
    return () => clearInterval(t)
  }, [advance, fps])
  return null
}

// Deterministic pseudo-random in [0,1) — stable star scatter per index/seed.
function sr(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

let sharedGlowTex: CanvasTexture | null = null
function getGlowTexture(): CanvasTexture {
  if (sharedGlowTex) return sharedGlowTex
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, size, size)
  sharedGlowTex = new CanvasTexture(canvas)
  return sharedGlowTex
}

// A dove silhouette — body, head, beak, fanned tail, and a raised wing —
// drawn once to a canvas for the dove-glide ambient event's sprite.
let sharedDoveTex: CanvasTexture | null = null
function getDoveTexture(): CanvasTexture {
  if (sharedDoveTex) return sharedDoveTex
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'rgba(255,255,255,1)'
  // Raised wing — a swept arc from the shoulder up and back, the classic
  // wings-raised dove pose.
  ctx.beginPath()
  ctx.moveTo(56, 70)
  ctx.quadraticCurveTo(48, 34, 30, 22)
  ctx.quadraticCurveTo(52, 30, 62, 52)
  ctx.quadraticCurveTo(74, 38, 88, 34)
  ctx.quadraticCurveTo(76, 48, 70, 66)
  ctx.closePath()
  ctx.fill()
  // Tail fan — trailing wedge behind the body.
  ctx.beginPath()
  ctx.moveTo(46, 74)
  ctx.lineTo(18, 60)
  ctx.lineTo(22, 72)
  ctx.lineTo(14, 84)
  ctx.lineTo(44, 84)
  ctx.closePath()
  ctx.fill()
  // Body — a soft ellipse angled slightly up.
  ctx.beginPath()
  ctx.ellipse(60, 78, 24, 10, -0.18, 0, Math.PI * 2)
  ctx.fill()
  // Head + beak.
  ctx.beginPath()
  ctx.arc(84, 66, 8, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(91, 63)
  ctx.lineTo(101, 66)
  ctx.lineTo(91, 69)
  ctx.closePath()
  ctx.fill()
  sharedDoveTex = new CanvasTexture(canvas)
  return sharedDoveTex
}

const GLOW_VERTEX = `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;
varying vec3 vColor;
varying float vDepth;
uniform float uTime;
uniform float uTwinkle;
uniform float uBreathe;
uniform float uFogNear;
uniform float uFogFar;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // Aerial perspective — radial distance fades far points toward uFogFloor
  // so depth reads even though the custom shaders ignore scene.fog.
  vDepth = clamp((length(mv.xyz) - uFogNear) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
  float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * 1.8 + aPhase * 7.0));
  // Breathing — a second, much slower swell so living stars expand and
  // settle like a slow inhale instead of just glittering.
  tw *= 1.0 + uBreathe * sin(uTime * 0.45 + aPhase * 2.3);
  gl_PointSize = aSize * tw * (720.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}
`
const GLOW_FRAGMENT = `
varying vec3 vColor;
varying float vDepth;
uniform float uOpacity;
uniform float uCrisp;
uniform float uFogFloor;
void main() {
  float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
  // uCrisp (light theme): a tighter falloff and a harder clip so specks
  // read as printed points on parchment, not washed-out fades.
  float a = pow(clamp(1.0 - d, 0.0, 1.0), mix(2.0, 4.5, uCrisp)) * uOpacity * mix(1.0, uFogFloor, vDepth);
  if (a < mix(0.01, 0.05, uCrisp)) discard;
  gl_FragColor = vec4(vColor, a);
}
`

// Flowing variant — each mote drifts along its own direction vector on a
// wrapping cycle (aPhase is its random offset). vFade eases it in and out
// at the cycle's ends so particles never pop mid-stream.
const FLOW_VERTEX = `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;
attribute vec3 aDir;
attribute float aU;
varying vec3 vColor;
varying float vFade;
varying float vBoost;
varying float vDepth;
uniform float uTime;
uniform float uTwinkle;
uniform float uBreathe;
uniform float uFlowSpeed;
uniform float uFlowSpan;
uniform float uComet;
uniform float uCometSpan;
uniform float uFogNear;
uniform float uFogFar;
void main() {
  vColor = aColor;
  float p = fract(aPhase * 0.15915494 + uTime * uFlowSpeed);
  vFade = sin(3.14159265 * p);
  vec3 pos = position + aDir * ((p - 0.5) * uFlowSpan);
  // Comet wave — uComet is the pulse head's 0..1 position along the trail.
  // Motes just behind it glow into a luminous wake; a soft halo leads it.
  float boost = 0.0;
  if (uComet >= 0.0) {
    float behind = mod(uComet - aU + 1.0, 1.0);
    float ahead = mod(aU - uComet + 1.0, 1.0);
    boost = exp(-behind / uCometSpan) + exp(-ahead / (uCometSpan * 0.18)) * 0.6;
  }
  vBoost = boost;
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  vDepth = clamp((length(mv.xyz) - uFogNear) / max(1.0, uFogFar - uFogNear), 0.0, 1.0);
  float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * 1.8 + aPhase * 7.0));
  tw *= 1.0 + uBreathe * sin(uTime * 0.45 + aPhase * 2.3);
  gl_PointSize = aSize * tw * (1.0 + boost * 1.4) * (720.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}
`
const FLOW_FRAGMENT = `
varying vec3 vColor;
varying float vFade;
varying float vBoost;
varying float vDepth;
uniform float uOpacity;
uniform float uCrisp;
uniform float uFogFloor;
void main() {
  float d = length(gl_PointCoord - vec2(0.5)) * 2.0;
  float a = pow(clamp(1.0 - d, 0.0, 1.0), mix(2.0, 4.5, uCrisp)) * uOpacity * vFade * mix(1.0, uFogFloor, vDepth);
  if (a < mix(0.01, 0.05, uCrisp)) discard;
  // The wake flashes warm-white and densifies as the pulse passes.
  float b = clamp(vBoost, 0.0, 1.0);
  vec3 hc = mix(vColor, vec3(1.0, 0.97, 0.88), b * 0.75);
  gl_FragColor = vec4(hc, min(1.0, a * (1.0 + b * 0.7)));
}
`

const STAR_FRAGMENT = `
varying vec3 vColor;
varying float vDepth;
uniform float uOpacity;
uniform float uCoreWhite;
uniform float uCrisp;
uniform float uFogFloor;
void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d = length(uv) * 2.0;
  // uCrisp (light theme): tighter core, a narrower and fainter halo, slimmer
  // sparkle arms, and a hard edge — inked stars instead of soft glows.
  float core = pow(clamp(1.0 - d, 0.0, 1.0), mix(3.2, 5.0, uCrisp));
  float glow = pow(clamp(1.0 - d, 0.0, 1.0), mix(1.3, 2.8, uCrisp)) * mix(0.45, 0.22, uCrisp);
  float spikeX = pow(clamp(1.0 - abs(uv.x) * 5.5, 0.0, 1.0), 2.5) * clamp(1.0 - abs(uv.y) * 22.0, 0.0, 1.0);
  float spikeY = pow(clamp(1.0 - abs(uv.y) * 5.5, 0.0, 1.0), 2.5) * clamp(1.0 - abs(uv.x) * 22.0, 0.0, 1.0);
  float a = (core + glow + (spikeX + spikeY) * mix(0.7, 0.5, uCrisp)) * uOpacity * mix(1.0, uFogFloor, vDepth);
  if (a < mix(0.012, 0.055, uCrisp)) discard;
  // Hot cores blow toward white — right on a night sky, invisible on
  // parchment. uCoreWhite dials the white mix out in light mode.
  vec3 hot = mix(vColor, vec3(1.0), uCoreWhite);
  gl_FragColor = vec4(mix(vColor, hot, core), a);
}
`

function PointGlowLayer({
  positions,
  sizes,
  colors,
  dirs,
  us,
  cometPulse,
  flow,
  opacity,
  twinkle,
  star,
  dark,
  breathe,
  depthFade,
}: {
  positions: Float32Array
  sizes: Float32Array
  colors: Float32Array
  /** Per-particle drift direction — enables the flow shader pair. */
  dirs?: Float32Array
  /** Per-particle 0..1 position along its trail — feeds the comet wave. */
  us?: Float32Array
  /** Drives uComet: a brightness wave sweeping the trail at speed laps/sec. */
  cometPulse?: { speed: number; span: number }
  /** flow.speed = cycles/sec each mote travels, flow.span = drift distance. */
  flow?: { speed: number; span: number }
  opacity: number
  twinkle: number
  star?: boolean
  dark?: boolean
  breathe?: number
  /** Aerial perspective — alpha fades to `floor` across near→far distance. */
  depthFade?: { near: number; far: number; floor: number }
}) {
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const flowing = !!(dirs && flow)

  const geometry = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(positions, 3))
    g.setAttribute('aSize', new Float32BufferAttribute(sizes, 1))
    g.setAttribute('aColor', new Float32BufferAttribute(colors, 3))
    const phases = new Float32Array(sizes.length)
    for (let i = 0; i < phases.length; i++) phases[i] = Math.random() * Math.PI * 2
    g.setAttribute('aPhase', new Float32BufferAttribute(phases, 1))
    if (dirs) g.setAttribute('aDir', new Float32BufferAttribute(dirs, 3))
    // aU feeds the comet wave — zero-filled for layers that don't trail.
    g.setAttribute('aU', new Float32BufferAttribute(us ?? new Float32Array(sizes.length), 1))
    return g
  }, [positions, sizes, colors, dirs, us])

  const material = useMemo(
    () =>
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
        // Additive blending reads as glow on a night sky but brightens toward
        // invisible on parchment — light mode composites true colors instead.
        blending: dark === false ? NormalBlending : AdditiveBlending,
        uniforms: {
          uOpacity: { value: opacity },
          uTime: { value: 0 },
          uTwinkle: { value: twinkle },
          uBreathe: { value: breathe ?? 0 },
          uCoreWhite: { value: dark === false ? 0 : 0.45 },
          uCrisp: { value: dark === false ? 1 : 0 },
          uFlowSpeed: { value: flow?.speed ?? 0 },
          uFlowSpan: { value: flow?.span ?? 0 },
          uComet: { value: -1 },
          uCometSpan: { value: cometPulse?.span ?? 0.055 },
          uFogNear: { value: depthFade?.near ?? 1e6 },
          uFogFar: { value: depthFade?.far ?? 1e6 + 1 },
          uFogFloor: { value: depthFade?.floor ?? 1 },
        },
        vertexShader: flowing ? FLOW_VERTEX : GLOW_VERTEX,
        fragmentShader: star ? STAR_FRAGMENT : flowing ? FLOW_FRAGMENT : GLOW_FRAGMENT,
      }),
    [star, dark, flowing, flow, depthFade?.near, depthFade?.far, depthFade?.floor],
  )

  useEffect(() => {
    material.uniforms.uOpacity.value = opacity
    material.uniforms.uTwinkle.value = twinkle
    material.uniforms.uBreathe.value = breathe ?? 0
  }, [opacity, twinkle, breathe, material])

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame(({ clock }) => {
    if (reduced) return
    material.uniforms.uTime.value = clock.elapsedTime
    if (cometPulse) material.uniforms.uComet.value = (clock.elapsedTime * cometPulse.speed) % 1
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}

function Starfield({ theme, quality }: { theme: 'dark' | 'light'; quality: Quality }) {
  const groupRef = useRef<Group | null>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const data = useMemo(() => {
    const count = quality === 'low' ? 600 : quality === 'medium' ? 1400 : 2200
    const pos = new Float32Array(count * 3)
    const siz = new Float32Array(count)
    const col = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const r = 1300 + Math.random() * 1100
      const inBand = Math.random() < 0.42
      if (inBand) {
        // The river — a great-circle band tilted ~24° off the equator, so
        // the dome has a direction the way a real night sky does.
        const bandTheta = Math.random() * Math.PI * 2
        const spread = (Math.random() + Math.random() - 1) * 0.24
        const tilt = 0.42
        // Point on the band circle rotated about x by `tilt`.
        const x = Math.cos(bandTheta)
        const y = -Math.sin(bandTheta) * Math.sin(tilt) + spread
        const z = Math.sin(bandTheta) * Math.cos(tilt)
        pos[i * 3] = r * x
        pos[i * 3 + 1] = r * y
        pos[i * 3 + 2] = r * z
      } else {
        const theta = Math.random() * Math.PI * 2
        const cosPhi = 2 * Math.random() - 1
        const sinPhi = Math.sqrt(1 - cosPhi * cosPhi)
        pos[i * 3] = r * sinPhi * Math.cos(theta)
        pos[i * 3 + 1] = r * cosPhi * 0.75
        pos[i * 3 + 2] = r * sinPhi * Math.sin(theta)
      }
      const big = Math.random() < (inBand ? 0.05 : 0.12)
      siz[i] = big ? 10 + Math.random() * 12 : (inBand ? 2.4 + Math.random() * 4 : 3.5 + Math.random() * 6)
      const tint = Math.random()
      if (theme === 'dark') {
        const dim = 0.45 + Math.random() * 0.55
        if (tint < 0.62) col.set([dim, dim, dim], i * 3)
        else if (tint < 0.85) col.set([dim, dim * 0.88, dim * 0.68], i * 3)
        else col.set([dim * 0.7, dim * 0.82, dim], i * 3)
      } else {
        // Sepia ink specks — pale-gray stars vanish against parchment, so
        // the light theme's starfield is printed like an old star chart.
        const dim = 0.06 + Math.random() * 0.2
        if (tint < 0.62) col.set([dim, dim * 0.88, dim * 0.62], i * 3)
        else if (tint < 0.85) col.set([dim * 0.92, dim * 0.96, dim * 0.58], i * 3)
        else col.set([dim * 0.72, dim * 0.78, dim], i * 3)
      }
    }
    return { pos, siz, col }
  }, [quality, theme])

  useFrame((_, delta) => {
    if (!reduced && groupRef.current) groupRef.current.rotation.y += delta * 0.005
  })

  return (
    <group ref={groupRef}>
      <PointGlowLayer
        positions={data.pos}
        sizes={data.siz}
        colors={data.col}
        opacity={theme === 'dark' ? 0.95 : 0.7}
        twinkle={0.5}
        dark={theme === 'dark'}
        breathe={0.04}
        depthFade={{ near: 1100, far: 2800, floor: 0.35 }}
      />
    </group>
  )
}

// Coals lifting off the page — faint warm specks that rise through the
// verse field, swelling to full glow mid-rise and sinking back out at the
// top before rekindling below. Only rendered in the ember field.
function EmberRise({ theme, quality }: { theme: 'dark' | 'light'; quality: Quality }) {
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const dark = theme === 'dark'

  const { geometry, material, base } = useMemo(() => {
    const count = quality === 'low' ? 18 : 40
    const pos = new Float32Array(count * 3)
    const siz = new Float32Array(count)
    const col = new Float32Array(count * 3)
    const phase = new Float32Array(count)
    const speed = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const r = 14 + Math.random() * 80
      const th = Math.random() * Math.PI * 2
      pos[i * 3] = 50 + Math.cos(th) * r
      pos[i * 3 + 1] = 0 // driven per frame
      pos[i * 3 + 2] = 30 + (Math.random() * 2 - 1) * 26
      siz[i] = 1.6 + Math.random() * 2.2
      const dim = dark ? 0.5 + Math.random() * 0.4 : 0.24 + Math.random() * 0.2
      col.set(dark ? [dim, dim * 0.72, dim * 0.42] : [dim * 0.85, dim * 0.62, dim * 0.35], i * 3)
      phase[i] = Math.random()
      speed[i] = 0.04 + Math.random() * 0.05
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(pos, 3))
    g.setAttribute('aSize', new Float32BufferAttribute(siz, 1))
    g.setAttribute('aColor', new Float32BufferAttribute(col, 3))
    const ph = new Float32Array(count)
    for (let i = 0; i < ph.length; i++) ph[i] = Math.random() * Math.PI * 2
    g.setAttribute('aPhase', new Float32BufferAttribute(ph, 1))
    const m = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: dark ? AdditiveBlending : NormalBlending,
      uniforms: {
        uOpacity: { value: 0 },
        uTime: { value: 0 },
        uTwinkle: { value: 0.2 },
        uBreathe: { value: 0 },
        uCoreWhite: { value: dark ? 0.3 : 0 },
        uCrisp: { value: dark ? 0 : 1 },
        uFogNear: { value: 1e6 },
        uFogFar: { value: 1e6 + 1 },
        uFogFloor: { value: 1 },
      },
      vertexShader: GLOW_VERTEX,
      fragmentShader: GLOW_FRAGMENT,
    })
    return { geometry: g, material: m, base: { pos, siz, phase, speed } }
  }, [quality, dark])

  const mountedAt = useRef(-1)

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame(({ clock }) => {
    if (reduced) return
    const t = clock.elapsedTime
    if (mountedAt.current < 0) mountedAt.current = t
    const age = t - mountedAt.current
    // The effect settles: it breathes in over ~1.5s on entering the field,
    // then fades to a faint ember-floor over ~35s — ambience on arrival,
    // not a perpetual feature in your face.
    material.uniforms.uOpacity.value =
      (dark ? 0.3 : 0.24) * Math.min(1, age / 1.5) * Math.max(0.15, 1 - age / 35)
    const posAttr = geometry.attributes.position as Float32BufferAttribute
    const sizAttr = geometry.attributes.aSize as Float32BufferAttribute
    const n = base.siz.length
    for (let i = 0; i < n; i++) {
      // Each coal kindles quickly, then gutters out over the rest of its
      // short climb — bright for a moment, then fading as it rises.
      const p = (t * base.speed[i] + base.phase[i]) % 1
      posAttr.array[i * 3 + 1] = 50 - 17 + p * 34 + Math.sin(t * 0.5 + base.phase[i] * 9) * 2
      const fade = p < 0.2 ? p / 0.2 : 1 - (p - 0.2) / 0.8
      sizAttr.array[i] = base.siz[i] * fade
    }
    posAttr.needsUpdate = true
    sizAttr.needsUpdate = true
    material.uniforms.uTime.value = t
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}

// ── 3D environment ─────────────────────────────────────────────────────
// The dome and milky-way band turn the backdrop layers into an enclosing
// world: gradient air above and below, and a directional river of stars
// overhead so the sky has a bearing the way a real night sky does.

function SkyDome({ theme, place }: { theme: 'dark' | 'light'; place?: WayfinderPlace }) {
  const [r, g, b] = scenePalette(theme).clearColor
  const tint = PLACE_CLEAR_TINT[place ?? 'verses'][theme]
  const geometry = useMemo(() => new SphereGeometry(2800, 32, 20), [])
  const material = useMemo(() => {
    const dark = theme === 'dark'
    // Zenith is the exact clear color so the dome is invisible at its top;
    // the horizon lifts a deep place-tinted glow; the ground falls away
    // into a faint warm counter-shade — sky above, embers below.
    const zenith = new Color(r, g, b)
    const horizon = dark
      ? new Color(
          Math.min(1, Math.max(0, r + 0.05 + tint[0] * 3)),
          Math.min(1, Math.max(0, g + 0.042 + tint[1] * 3)),
          Math.min(1, Math.max(0, b + 0.072 + tint[2] * 3)),
        )
      : new Color(
          Math.min(1, Math.max(0, r - 0.09 + tint[0] * 2)),
          Math.min(1, Math.max(0, g - 0.12 + tint[1] * 2)),
          Math.min(1, Math.max(0, b - 0.16 + tint[2] * 2)),
        )
    const ground = dark
      ? new Color(0.11, 0.08, 0.05).lerp(zenith, 0.3)
      : new Color(0.7, 0.6, 0.42)
    return new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: zenith },
        uHorizon: { value: horizon },
        uGround: { value: ground },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        void main() {
          float y = vDir.y;
          vec3 c = y >= 0.0
            ? mix(uHorizon, uZenith, pow(clamp(y * 1.55, 0.0, 1.0), 0.65))
            : mix(uHorizon, uGround, pow(clamp(-y * 1.35, 0.0, 1.0), 0.75));
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    })
  }, [theme, place, r, g, b, tint])
  return <mesh geometry={geometry} material={material} renderOrder={-10} />
}

// Ambient depth sheets — sparse dust planes stacked far behind the field,
// each drifting at its own slow rate. The near sheet slides more than the
// far ones as the camera orbits and pans, so the constellation always sits
// inside a larger space instead of against a flat backdrop.
function ParallaxDust({ theme, quality }: { theme: 'dark' | 'light'; quality: Quality }) {
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const g1 = useRef<Group | null>(null)
  const g2 = useRef<Group | null>(null)
  const g3 = useRef<Group | null>(null)

  const layers = useMemo(() => {
    const count = quality === 'low' ? 50 : 110
    const dark = theme === 'dark'
    const specs = [
      { z: -340, drift: 30, speed: 0.014, size: 5.5, opacity: dark ? 0.2 : 0.34, spread: 620 },
      { z: -820, drift: 52, speed: 0.008, size: 9, opacity: dark ? 0.16 : 0.28, spread: 1100 },
      { z: -1400, drift: 85, speed: 0.0045, size: 14, opacity: dark ? 0.13 : 0.24, spread: 1700 },
    ]
    return specs.map((spec) => {
      const pos = new Float32Array(count * 3)
      const siz = new Float32Array(count)
      const col = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() * 2 - 1) * spec.spread
        pos[i * 3 + 1] = (Math.random() * 2 - 1) * spec.spread * 0.7
        pos[i * 3 + 2] = spec.z + (Math.random() * 2 - 1) * 60
        siz[i] = spec.size * (0.7 + Math.random() * 0.7)
        const dim = dark ? 0.5 + Math.random() * 0.5 : 0.16 + Math.random() * 0.24
        // Warm candlelit specks, same family as the field's own dust.
        col.set(dark ? [dim, dim * 0.9, dim * 0.66] : [dim * 0.9, dim * 0.78, dim * 0.55], i * 3)
      }
      return { spec, pos, siz, col }
    })
  }, [quality, theme])

  useFrame(({ clock }) => {
    if (reduced) return
    const t = clock.elapsedTime
    const refs = [g1.current, g2.current, g3.current]
    layers.forEach((layer, i) => {
      const g = refs[i]
      if (!g) return
      g.position.x = Math.sin(t * layer.spec.speed * 10) * layer.spec.drift
      g.position.y = Math.cos(t * layer.spec.speed * 7.3) * layer.spec.drift * 0.55
    })
  })

  return (
    <>
      {layers.map((layer, i) => (
        <group key={i} ref={i === 0 ? g1 : i === 1 ? g2 : g3}>
          <PointGlowLayer
            positions={layer.pos}
            sizes={layer.siz}
            colors={layer.col}
            opacity={layer.spec.opacity}
            twinkle={0.35}
            dark={theme === 'dark'}
            depthFade={{ near: 500, far: 2200, floor: 0.3 }}
          />
        </group>
      ))}
    </>
  )
}

// Ghost dust — the faint starfield of levels above/below the current one,
// non-interactive points sitting behind the plane for depth.
function GhostLayer({ ghosts, theme }: { ghosts?: { x: number; y: number; z: number }[]; theme: 'dark' | 'light' }) {
  const tex = getGlowTexture()
  const geo = useMemo(() => {
    if (!ghosts?.length) return null
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(ghosts.flatMap((p) => [p.x, p.y, p.z]), 3))
    return g
  }, [ghosts])
  if (!geo) return null
  return (
    <points geometry={geo}>
      <pointsMaterial
        map={tex}
        color={theme === 'dark' ? '#a89378' : '#5a4526'}
        size={4.5}
        sizeAttenuation
        transparent
        opacity={theme === 'dark' ? 0.22 : 0.26}
        blending={theme === 'dark' ? AdditiveBlending : NormalBlending}
        depthWrite={false}
      />
    </points>
  )
}

function Nebula({ theme, place = 'verses', quality }: { theme: 'dark' | 'light'; place?: WayfinderPlace; quality?: Quality }) {
  const tex = getGlowTexture()
  const gRef = useRef<Group | null>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const spots = useMemo(() => {
    const colors = PLACE_NEBULA[place][theme]
    const positions = [
      [-520, 320, -780],
      [620, -240, -860],
      [240, 520, -700],
      [-700, -420, -820],
      // Two deeper veils beyond the rest — the farthest haze sits behind
      // the dust sheets so the field reads as stacked atmosphere.
      [180, -540, -1250],
      [-320, 140, -1500],
      // Lateral veils — color washes off the flanks and below so orbiting
      // the field turns through weather on every bearing, not just aft.
      [-1450, -380, 420],
      [1380, 460, 240],
      [140, -880, -420],
    ] as const
    const sizes = [950, 780, 700, 820, 1250, 1400, 1150, 1000, 1350]
    const list = positions.map((pos, i) => ({ pos, s: sizes[i], c: colors[i % colors.length] }))
    return quality === 'low' ? list.slice(0, 4) : list
  }, [theme, place, quality])
  const opacity = theme === 'dark' ? 0.13 : 0.38
  // The veil bank breathes around the view axis — a few seconds of arc per
  // real minute, slow enough that it reads as weather, not motion.
  useFrame(({ clock }) => {
    const g = gRef.current
    if (!g || reduced) return
    g.rotation.z = Math.sin(clock.elapsedTime * 0.008) * 0.045
    g.position.y = Math.sin(clock.elapsedTime * 0.011) * 26
  })
  return (
    <group ref={gRef}>
      {spots.map((s, i) => (
        <sprite key={i} position={[s.pos[0], s.pos[1], s.pos[2]]} scale={[s.s, s.s * 0.75, 1]}>
          <spriteMaterial
            map={tex}
            color={s.c}
            transparent
            opacity={opacity}
            blending={theme === 'dark' ? AdditiveBlending : NormalBlending}
            depthWrite={false}
          />
        </sprite>
      ))}
    </group>
  )
}

// The far wall — a dense sheet of pinprick stars set well behind the
// constellation, colder and tighter than the dome's stars so the browse
// field floats in front of a real depth cue instead of open black.
function FarStarWall({ theme, quality }: { theme: 'dark' | 'light'; quality: Quality }) {
  const dark = theme === 'dark'
  const data = useMemo(() => {
    const count = quality === 'low' ? 260 : quality === 'medium' ? 520 : 800
    const pos = new Float32Array(count * 3)
    const siz = new Float32Array(count)
    const col = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() * 2 - 1) * 1500
      pos[i * 3 + 1] = (Math.random() * 2 - 1) * 900
      pos[i * 3 + 2] = -1050 - Math.random() * 550
      siz[i] = 1.4 + Math.random() * 2.6
      const dim = dark ? 0.35 + Math.random() * 0.4 : 0.08 + Math.random() * 0.16
      // Cooler than the living field — distance reads cold.
      col.set(dark ? [dim * 0.85, dim * 0.9, dim] : [dim * 0.8, dim * 0.85, dim], i * 3)
    }
    return { pos, siz, col }
  }, [quality, dark])
  return (
    <PointGlowLayer
      positions={data.pos}
      sizes={data.siz}
      colors={data.col}
      opacity={dark ? 0.5 : 0.62}
      twinkle={0.3}
      dark={dark}
      depthFade={{ near: 900, far: 2400, floor: 0.3 }}
    />
  )
}

/* ------------------------------------------------------------------ */
/* Ambient events — rare (3–15 min) atmospheric moments that make the  */
/* field feel alive: comets, kindling stars, igniting ember chains,    */
/* drifting nebula tides, and verse whispers in the DOM layer.         */
/* ------------------------------------------------------------------ */

type AmbientEvent =
  | { type: 'comet' }
  | { type: 'kindle'; node: NetworkNode }
  | { type: 'tide' }
  | { type: 'whisper'; node: NetworkNode }
  | { type: 'pillar'; node: NetworkNode }
  | { type: 'dove' }

// Weighted pool — passing glory is common, the still small voice rare.
// ('pillar' and 'dove' were cut from rotation — the renderers remain for
// contextual triggers later, but nothing random fires them.)
const AMBIENT_POOL: AmbientEvent['type'][] = [
  'comet', 'comet', 'comet',
  'kindle', 'kindle',
  'tide', 'tide',
  'whisper',
]
// 'subtle' ambience — only the quiet, close-to-the-field moments.
const AMBIENT_SUBTLE_POOL: AmbientEvent['type'][] = ['kindle', 'whisper']

type AmbienceMode = 'off' | 'subtle' | 'full'

function pickAmbientEvent(
  nodes: NetworkNode[],
  _edges: NetworkEdge[],
  force?: AmbientEvent['type'],
  mode: AmbienceMode = 'full',
): AmbientEvent | null {
  const live = nodes.filter((n) => !n.hidden)
  const pool = mode === 'subtle' ? AMBIENT_SUBTLE_POOL : AMBIENT_POOL
  const type = force ?? pool[Math.floor(Math.random() * pool.length)]
  const rand = (arr: NetworkNode[]) => arr[Math.floor(Math.random() * arr.length)]
  // Subtle mode never escalates to the loud events — no candidate, no event.
  const fallback: AmbientEvent | null = mode === 'subtle' ? null : { type: 'comet' }

  if (type === 'whisper') {
    const withVerse = live.filter((n) => n.verse?.text)
    const node = withVerse.length ? rand(withVerse) : undefined
    if (node) return { type: 'whisper', node }
    return fallback
  }
  if (type === 'kindle' || type === 'pillar') {
    const candidates = live.filter((n) => !n.muted)
    const node = candidates.length ? rand(candidates) : undefined
    if (node) return type === 'pillar' ? { type: 'pillar', node } : { type: 'kindle', node }
    return fallback
  }
  if (type === 'dove') return { type: 'dove' }
  if (type === 'tide') return { type: 'tide' }
  return { type: 'comet' }
}

// A light or ink streak arcing across the far field with a fading tail.
function CometEvent({ theme, onDone }: { theme: 'dark' | 'light'; onDone: () => void }) {
  const tex = getGlowTexture()
  const dark = theme === 'dark'
  const group = useRef<Group>(null)
  const DUR = 3.6
  const curve = useMemo(() => {
    const y = -80 + Math.random() * 340
    const z = -320 - Math.random() * 260
    const flip = Math.random() < 0.5
    const a = new Vector3(flip ? 980 : -980, y + Math.random() * 140, z)
    const b = new Vector3((Math.random() - 0.5) * 500, y + 160 + Math.random() * 220, z - 60)
    const c = new Vector3(flip ? -980 : 980, y - 80 - Math.random() * 160, z + 40)
    return new QuadraticBezierCurve3(a, b, c)
  }, [])
  // Passing glory — a golden-white streak, not a cold space rock.
  const headColor = dark ? '#fff6dc' : '#8a621f'
  const tailColor = dark ? '#f4c96e' : '#a87f34'
  const TRAIL = 9
  const elapsed = useRef(0)
  const doneRef = useRef(false)
  useFrame((_, dt) => {
    elapsed.current += dt
    const t = Math.min(1, elapsed.current / DUR)
    if (t >= 1 && !doneRef.current) {
      doneRef.current = true
      onDone()
      return
    }
    const g = group.current
    if (!g) return
    const env = Math.sin(Math.PI * Math.min(1, t * 1.08)) // fade in and out
    g.children.forEach((child, i) => {
      const lag = i * 0.014
      const pt = curve.getPoint(Math.max(0, t - lag))
      child.position.copy(pt)
      const fade = (1 - i / (TRAIL + 1)) * env
      const mat = (child as import('three').Sprite).material as import('three').SpriteMaterial
      mat.opacity = (i === 0 ? 0.95 : 0.5) * fade
      const s = i === 0 ? 9 : 6.5 - i * 0.45
      child.scale.set(s, s, 1)
    })
  })
  return (
    <group ref={group}>
      {Array.from({ length: TRAIL + 1 }, (_, i) => (
        <sprite key={i}>
          <spriteMaterial
            map={tex}
            color={i === 0 ? headColor : tailColor}
            transparent
            opacity={0}
            blending={dark ? AdditiveBlending : NormalBlending}
            depthWrite={false}
          />
        </sprite>
      ))}
    </group>
  )
}

// One star flares warm for a few seconds — discovery bait.
function KindleEvent({ node, theme, onDone }: { node: NetworkNode; theme: 'dark' | 'light'; onDone: () => void }) {
  const tex = getGlowTexture()
  const dark = theme === 'dark'
  const DUR = 4.6
  const a = useRef<import('three').Sprite>(null)
  const b = useRef<import('three').Sprite>(null)
  const core = useRef<import('three').Sprite>(null)
  const elapsed = useRef(0)
  const doneRef = useRef(false)
  useFrame((_, dt) => {
    elapsed.current += dt
    const t = Math.min(1, elapsed.current / DUR)
    if (t >= 1 && !doneRef.current) {
      doneRef.current = true
      onDone()
      return
    }
    const env = Math.sin(Math.PI * t)
    const pulse = 0.7 + 0.3 * Math.sin(elapsed.current * 7)
    if (core.current) {
      core.current.material.opacity = env * (dark ? 0.55 : 0.34) * pulse
      const s = node.size * 2 + env * 4
      core.current.scale.set(s, s, 1)
    }
    // Two expanding ripple rings at different rates.
    if (a.current) {
      a.current.material.opacity = env * (dark ? 0.18 : 0.12)
      const s = node.size * 2 + t * 46
      a.current.scale.set(s, s, 1)
    }
    if (b.current) {
      b.current.material.opacity = env * (dark ? 0.11 : 0.07)
      const s = node.size * 2 + t * 26
      b.current.scale.set(s, s, 1)
    }
  })
  // A lamp lit — oil-flame amber rather than generic glow.
  const color = dark ? '#ffbf66' : '#a86e1e'
  return (
    <group position={[node.x, node.y, node.z]}>
      <sprite ref={a}><spriteMaterial map={tex} color={color} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} /></sprite>
      <sprite ref={b}><spriteMaterial map={tex} color={color} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} /></sprite>
      <sprite ref={core}><spriteMaterial map={tex} color={dark ? '#ffd9a0' : '#b8811f'} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} /></sprite>
    </group>
  )
}


// A broad wash of color drifts slowly through the nebula layer.
function TideEvent({ theme, onDone }: { theme: 'dark' | 'light'; onDone: () => void }) {
  const tex = getGlowTexture()
  const dark = theme === 'dark'
  const DUR = 14
  const sp = useRef<import('three').Sprite>(null)
  const elapsed = useRef(0)
  const doneRef = useRef(false)
  const { from, to, color } = useMemo(() => {
    const y = -160 + Math.random() * 320
    const flip = Math.random() < 0.5
    return {
      from: new Vector3(flip ? 700 : -700, y, -780),
      to: new Vector3(flip ? -700 : 700, y + (Math.random() - 0.5) * 120, -800),
      // Glory cloud — warm gold warmth passing over the field, not a cold
      // indigo nebula tide.
      color: dark ? '#d9b87a' : '#a98a45',
    }
  }, [dark])
  useFrame((_, dt) => {
    elapsed.current += dt
    const t = Math.min(1, elapsed.current / DUR)
    if (t >= 1 && !doneRef.current) {
      doneRef.current = true
      onDone()
      return
    }
    if (!sp.current) return
    sp.current.position.lerpVectors(from, to, t)
    sp.current.material.opacity = Math.sin(Math.PI * t) * (dark ? 0.16 : 0.13)
  })
  return (
    <sprite ref={sp} scale={[900, 620, 1]}>
      <spriteMaterial map={tex} color={color} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
    </sprite>
  )
}

// Pillar of light — a shaft of glory descends onto a star, like the pillar
// of fire over the tabernacle or the Spirit descending. Heaven reaching
// down to a verse.
function PillarEvent({ node, theme, onDone }: { node: NetworkNode; theme: 'dark' | 'light'; onDone: () => void }) {
  const tex = getGlowTexture()
  const dark = theme === 'dark'
  const DUR = 6
  const beam = useRef<import('three').Sprite>(null)
  const base = useRef<import('three').Sprite>(null)
  const elapsed = useRef(0)
  const doneRef = useRef(false)
  useFrame((_, dt) => {
    elapsed.current += dt
    const t = Math.min(1, elapsed.current / DUR)
    if (t >= 1 && !doneRef.current) {
      doneRef.current = true
      onDone()
      return
    }
    const env = Math.sin(Math.PI * t)
    // The shaft descends: starts tall and high, settles onto the star —
    // narrow and defined, not a diffuse wash.
    const drop = Math.min(1, t * 2.2)
    if (beam.current) {
      beam.current.position.set(node.x, node.y + 165 - drop * 92, node.z)
      beam.current.scale.set(7, 215 - drop * 100, 1)
      beam.current.material.opacity = env * (dark ? 0.34 : 0.2)
    }
    // Glory pooling at the star's foot.
    if (base.current) {
      base.current.material.opacity = env * (dark ? 0.32 : 0.22)
      const s = node.size * 2.4 + env * 14
      base.current.scale.set(s, s * 0.6, 1)
    }
  })
  const beamColor = dark ? '#fff3cf' : '#c49a3f'
  return (
    <group>
      <sprite ref={beam}>
        <spriteMaterial map={tex} color={beamColor} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
      <sprite ref={base} position={[node.x, node.y, node.z]}>
        <spriteMaterial map={tex} color={dark ? '#ffe3ae' : '#b08a34'} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
    </group>
  )
}

// PROTOTYPE: dove glide — a luminous dove silhouette crossing the field
// with a banking wing-beat. Trigger-only until we judge the shape.
function DoveEvent({ theme, onDone }: { theme: 'dark' | 'light'; onDone: () => void }) {
  const tex = getGlowTexture()
  const doveTex = getDoveTexture()
  const dark = theme === 'dark'
  const DUR = 11
  const body = useRef<import('three').Sprite>(null)
  const halo = useRef<import('three').Sprite>(null)
  const elapsed = useRef(0)
  const doneRef = useRef(false)
  const path = useMemo(() => {
    const flip = Math.random() < 0.5
    const y = 40 + Math.random() * 180
    const z = -60 - Math.random() * 140
    return {
      from: new Vector3(flip ? 860 : -860, y, z),
      to: new Vector3(flip ? -860 : 860, y + 60, z - 40),
      amp: 26 + Math.random() * 22,
      freq: 0.9 + Math.random() * 0.5,
      flip,
    }
  }, [])
  useFrame((_, dt) => {
    elapsed.current += dt
    const t = Math.min(1, elapsed.current / DUR)
    if (t >= 1 && !doneRef.current) {
      doneRef.current = true
      onDone()
      return
    }
    const env = Math.sin(Math.PI * t)
    if (!body.current) return
    const pos = path.from.clone().lerp(path.to, t)
    pos.y += Math.sin(t * Math.PI * 2 * path.freq) * path.amp // gentle undulation
    body.current.position.copy(pos)
    // Wing-beat: the silhouette banks and dips its wing like a flapping
    // glide; mirrored horizontally when flying right-to-left.
    const mat = body.current.material
    mat.rotation = Math.sin(elapsed.current * 7) * 0.16 * (path.flip ? -1 : 1)
    const s = 22 + Math.sin(elapsed.current * 7) * 2
    body.current.scale.set(path.flip ? -s : s, s * 0.85, 1)
    mat.opacity = env * (dark ? 0.9 : 0.7)
    if (halo.current) {
      halo.current.position.copy(pos)
      halo.current.scale.set(36, 30, 1)
      halo.current.material.opacity = env * (dark ? 0.3 : 0.18)
    }
  })
  return (
    <group>
      <sprite ref={halo}>
        <spriteMaterial map={tex} color={dark ? '#fff6dc' : '#b08a34'} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
      <sprite ref={body}>
        <spriteMaterial map={doveTex} color={dark ? '#ffffff' : '#8a6a2f'} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
    </group>
  )
}

function AmbientScene({
  event,
  theme,
  onDone,
}: {
  event: AmbientEvent
  theme: 'dark' | 'light'
  onDone: () => void
}) {
  switch (event.type) {
    case 'comet':
      return <CometEvent theme={theme} onDone={onDone} />
    case 'kindle':
      return <KindleEvent node={event.node} theme={theme} onDone={onDone} />
    case 'tide':
      return <TideEvent theme={theme} onDone={onDone} />
    case 'pillar':
      return <PillarEvent node={event.node} theme={theme} onDone={onDone} />
    case 'dove':
      return <DoveEvent theme={theme} onDone={onDone} />
    default:
      return null // 'whisper' renders in the DOM layer, not the canvas
  }
}

// Per-star position/size/color buffers — shared by the static star layer
// and the transition layer that animates these same buffers mid-flight.
function starBufferData(
  nodes: NetworkNode[],
  theme: 'dark' | 'light',
  selectedId: string | null,
  hoveredId: string | null | undefined,
  revealed: boolean | undefined,
) {
  const n = nodes.length
  const pos = new Float32Array(n * 3)
  const siz = new Float32Array(n)
  const col = new Float32Array(n * 3)
  // A selected verse dims its sibling verse stars so the star and its
  // satellite ember ring read as the focal point of the constellation.
  // Holds while an ember is selected too — the ring still belongs to it.
  const verseFocus = !!selectedId && (selectedId.startsWith('browse-v-') || selectedId.startsWith('browse-sat-') || selectedId.startsWith('ember-'))
  nodes.forEach((node, i) => {
    pos[i * 3] = node.x
    pos[i * 3 + 1] = node.y
    pos[i * 3 + 2] = node.z
    const isSelected = node.id === selectedId
    const isHovered = node.id === hoveredId
    if (node.hidden && !revealed && !isSelected) {
      // Concealed until the camera dives in — present in the buffer but
      // invisible so the wide catalog view only shows primary stars.
      siz[i] = 0.001
      return
    }
    const scale = Math.max(1.0, Math.sqrt(node.size) * 0.3)
    const isSun = node.size >= 110
    // Hover lifts the muted fade — the star visibly answers the pointer.
    const dim = node.muted && !isHovered ? 0.45 : 1
    // Sibling verses drop hardest; the chapter sun + hop stars fade partway
    // (still landmarks); embers keep their brightness as the focal ring.
    // A hovered sibling resists the dim so it stays legible under the pointer.
    const focusDim = !isHovered && verseFocus && !isSelected
      ? node.id.startsWith('browse-v-') || node.id.startsWith('ember-v-') ? 0.2 : node.id.startsWith('browse-sat-') || node.id.startsWith('ember-') ? 1 : 0.55
      : 1
    siz[i] = scale * (isSun ? 5.2 : 3.6) * (isSelected ? 1.45 : isHovered ? 1.32 : 1) * (node.muted ? 0.7 : 1) * (focusDim < 1 ? 0.7 : 1) * (node.glowScale ?? 1)
    const [r, g, b] = node.tint ?? getNodeColor(node.kind, theme, node.tier)
    const boost = (isSelected ? 1.3 : isHovered ? 1.3 : isSun ? 1.15 : 1) * dim * focusDim
    // Light theme composites as ink — pulling the values down ~15% deepens
    // the stars against parchment instead of pastel-washing them out.
    const ink = theme === 'light' ? 0.85 : 1
    col[i * 3] = Math.min(1, (r / 255) * boost * ink)
    col[i * 3 + 1] = Math.min(1, (g / 255) * boost * ink)
    col[i * 3 + 2] = Math.min(1, (b / 255) * boost * ink)
  })
  return { pos, siz, col }
}

function makeStarMaterial(dark: boolean, opacity: number, twinkle: number) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    // Additive blending reads as glow on a night sky but brightens toward
    // invisible on parchment — light mode composites true colors instead.
    blending: dark ? AdditiveBlending : NormalBlending,
    uniforms: {
      uOpacity: { value: opacity },
      uTime: { value: 0 },
      uTwinkle: { value: twinkle },
      uBreathe: { value: 0 },
      uCoreWhite: { value: dark ? 0.45 : 0 },
      uCrisp: { value: dark ? 0 : 1 },
      uFogNear: { value: 1e6 },
      uFogFar: { value: 1e6 + 1 },
      uFogFloor: { value: 1 },
    },
    vertexShader: GLOW_VERTEX,
    fragmentShader: STAR_FRAGMENT,
  })
}

// The departing constellation mid-flight. Dive: every star streaks along
// its own ray toward/past the camera's start point — the classic warp —
// while fading. Surface: the whole level collapses back into the exit
// point, the reverse of arriving.
function DepartStars({
  nodes,
  mode,
  origin,
  theme,
}: {
  nodes: NetworkNode[]
  mode: 'dive' | 'surface'
  origin: { x: number; y: number; z: number }
  theme: 'dark' | 'light'
}) {
  const camera = useThree((s) => s.camera)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const base = useMemo(() => starBufferData(nodes, theme, null, null, true), [nodes, theme])
  const baseOpacity = theme === 'dark' ? 0.95 : 0.9

  const { geometry, material } = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(base.pos.slice(), 3))
    g.setAttribute('aSize', new Float32BufferAttribute(base.siz.slice(), 1))
    g.setAttribute('aColor', new Float32BufferAttribute(base.col.slice(), 3))
    const phases = new Float32Array(base.siz.length)
    for (let i = 0; i < phases.length; i++) phases[i] = Math.random() * Math.PI * 2
    g.setAttribute('aPhase', new Float32BufferAttribute(phases, 1))
    return { geometry: g, material: makeStarMaterial(theme === 'dark', baseOpacity, 0.07) }
  }, [base, theme, baseOpacity])

  const start = useRef({ at: -1, dir: null as Float32Array | null, dist: null as Float32Array | null })

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )

  useFrame(({ clock }) => {
    if (reduced) return
    const s = start.current
    if (s.at < 0) {
      s.at = clock.elapsedTime * 1000
      const n = base.siz.length
      // Every star streams along the camera's look direction — they fly
      // past in parallel as the camera advances, which reads as warp no
      // matter how close the camera already is when the dive fires.
      const fwd = new Vector3()
      camera.getWorldDirection(fwd)
      const dir = new Float32Array(n * 3)
      const dist = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        dir[i * 3] = fwd.x
        dir[i * 3 + 1] = fwd.y
        dir[i * 3 + 2] = fwd.z
        // Farther stars get a longer run so the field streams by in depth
        // order rather than sliding away as one flat sheet.
        dist[i] = 0.7 + Math.random() * 0.7
      }
      s.dir = dir
      s.dist = dist
    }
    const t = Math.min(1, Math.max(0, (clock.elapsedTime * 1000 - s.at) / 900))
    const posAttr = geometry.attributes.position as Float32BufferAttribute
    const sizAttr = geometry.attributes.aSize as Float32BufferAttribute
    const n = base.siz.length
    if (mode === 'dive' && s.dir && s.dist) {
      const push = t * t * 420
      for (let i = 0; i < n; i++) {
        const k = push * s.dist[i]
        posAttr.array[i * 3] = base.pos[i * 3] + s.dir[i * 3] * k
        posAttr.array[i * 3 + 1] = base.pos[i * 3 + 1] + s.dir[i * 3 + 1] * k
        posAttr.array[i * 3 + 2] = base.pos[i * 3 + 2] + s.dir[i * 3 + 2] * k
        sizAttr.array[i] = base.siz[i] * (1 + t * 1.6)
      }
      // Dissolve faster than the push runs — the camera is closing in
      // during the dive, so the old field must be gone before the pass
      // peaks or the stars linger visibly in front of the approach.
      material.uniforms.uOpacity.value = baseOpacity * Math.max(0, 1 - t / 0.75)
    } else {
      // Surface — collapse back into the exit star.
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      for (let i = 0; i < n; i++) {
        posAttr.array[i * 3] = base.pos[i * 3] + (origin.x - base.pos[i * 3]) * e
        posAttr.array[i * 3 + 1] = base.pos[i * 3 + 1] + (origin.y - base.pos[i * 3 + 1]) * e
        posAttr.array[i * 3 + 2] = base.pos[i * 3 + 2] + (origin.z - base.pos[i * 3 + 2]) * e
        sizAttr.array[i] = base.siz[i] * (1 - e * 0.85)
      }
      material.uniforms.uOpacity.value = baseOpacity * (1 - e)
    }
    posAttr.needsUpdate = true
    sizAttr.needsUpdate = true
    material.uniforms.uTime.value = clock.elapsedTime
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}

// The dive portal — the star being entered swells to meet the camera and
// flashes, masking the exact frame the old field hands off to the new one.
function DivePortal({ origin, theme }: { origin: { x: number; y: number; z: number }; theme: 'dark' | 'light' }) {
  const tex = getGlowTexture()
  const dark = theme === 'dark'
  const glow = useRef<import('three').Sprite>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const at = useRef(-1)

  useFrame(({ clock }) => {
    if (reduced) return
    if (at.current < 0) at.current = clock.elapsedTime * 1000
    const t = Math.min(1, (clock.elapsedTime * 1000 - at.current) / 1250)
    // Glow swell — accelerates as the camera closes, peaks at ~80% of the
    // window, gone before the arriving field competes with it.
    const g = glow.current
    if (g) {
      const env = Math.sin(Math.PI * Math.min(1, t / 0.8))
      const s = 14 + t * t * 170
      g.scale.set(s, s, 1)
      g.material.opacity = env * (dark ? 0.85 : 0.55)
    }
  })

  return (
    <group position={[origin.x, origin.y, origin.z]}>
      <sprite ref={glow}>
        <spriteMaterial map={tex} color={dark ? '#ffe8c0' : '#a8761d'} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
    </group>
  )
}

// The arriving constellation unfolds out of a single point — the star the
// user passed through — each star landing with a small overshoot, nearer
// stars settling first so the field ripples outward.
function EmergeStars({
  nodes,
  origin,
  theme,
  selectedId,
  revealed,
  emergePos,
  holdMs = 0,
}: {
  nodes: NetworkNode[]
  origin: { x: number; y: number; z: number }
  theme: 'dark' | 'light'
  selectedId: string | null
  revealed?: boolean
  // Live animated positions, shared with NodeInstancer so pick spheres and
  // DOM hit-tests track the stars *as they fly in* — otherwise taps land on
  // empty space for the whole unfold.
  emergePos?: { current: Float32Array | null }
  // Pre-roll before the unfold begins — while held the stars wait at the
  // origin point (the DivePortal glow covers it), so the spread reads as
  // the arriving moment instead of finishing behind the departing warp.
  holdMs?: number
}) {
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const base = useMemo(() => starBufferData(nodes, theme, selectedId, null, revealed), [nodes, theme, selectedId, revealed])

  const { geometry, material, delay, jit } = useMemo(() => {
    const n = base.siz.length
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(base.pos.slice(), 3))
    g.setAttribute('aSize', new Float32BufferAttribute(base.siz.slice(), 1))
    g.setAttribute('aColor', new Float32BufferAttribute(base.col.slice(), 3))
    const phases = new Float32Array(n)
    for (let i = 0; i < n; i++) phases[i] = Math.random() * Math.PI * 2
    g.setAttribute('aPhase', new Float32BufferAttribute(phases, 1))
    // Distance-staggered arrival plus a tiny per-star spawn offset so the
    // unfold reads as a ripple rather than a single pixel splitting.
    let maxD = 0.001
    const ds = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      ds[i] = Math.hypot(base.pos[i * 3] - origin.x, base.pos[i * 3 + 1] - origin.y, base.pos[i * 3 + 2] - origin.z)
      if (ds[i] > maxD) maxD = ds[i]
    }
    const delay = new Float32Array(n)
    const jit = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      delay[i] = (ds[i] / maxD) * 340
      const r = 2 + Math.random() * 5
      const th = Math.random() * Math.PI * 2
      const cp = 2 * Math.random() - 1
      const sp = Math.sqrt(1 - cp * cp)
      jit[i * 3] = r * sp * Math.cos(th)
      jit[i * 3 + 1] = r * cp
      jit[i * 3 + 2] = r * sp * Math.sin(th)
    }
    return {
      geometry: g,
      material: makeStarMaterial(theme === 'dark', theme === 'dark' ? 0.95 : 0.9, 0.07),
      delay,
      jit,
    }
  }, [base, origin, theme])

  const startAt = useRef(-1)

  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
      if (emergePos) emergePos.current = null
    },
    [geometry, material, emergePos],
  )

  useFrame(({ clock }) => {
    if (reduced) return
    if (startAt.current < 0) startAt.current = clock.elapsedTime * 1000
    const t = clock.elapsedTime * 1000 - startAt.current
    const posAttr = geometry.attributes.position as Float32BufferAttribute
    const sizAttr = geometry.attributes.aSize as Float32BufferAttribute
    const n = base.siz.length
    for (let i = 0; i < n; i++) {
      const e = Math.min(1, Math.max(0, (t - holdMs - delay[i]) / 620))
      // easeOutBack — stars overshoot their slot then settle into it.
      const c1 = 1.70158
      const c3 = c1 + 1
      const k = e >= 1 ? 1 : 1 + c3 * Math.pow(e - 1, 3) + c1 * Math.pow(e - 1, 2)
      const grow = Math.min(1, e * 1.7)
      posAttr.array[i * 3] = origin.x + jit[i * 3] + (base.pos[i * 3] - origin.x - jit[i * 3]) * k
      posAttr.array[i * 3 + 1] = origin.y + jit[i * 3 + 1] + (base.pos[i * 3 + 1] - origin.y - jit[i * 3 + 1]) * k
      posAttr.array[i * 3 + 2] = origin.z + jit[i * 3 + 2] + (base.pos[i * 3 + 2] - origin.z - jit[i * 3 + 2]) * k
      sizAttr.array[i] = base.siz[i] * grow
    }
    posAttr.needsUpdate = true
    sizAttr.needsUpdate = true
    material.uniforms.uTime.value = clock.elapsedTime
    if (emergePos) emergePos.current = posAttr.array as Float32Array
  })

  return <points geometry={geometry} material={material} frustumCulled={false} />
}

function StarNodes({
  nodes,
  theme,
  selectedId,
  hoveredId,
  revealed,
}: {
  nodes: NetworkNode[]
  theme: 'dark' | 'light'
  selectedId: string | null
  hoveredId?: string | null
  revealed?: boolean
}) {
  const data = useMemo(() => starBufferData(nodes, theme, selectedId, hoveredId, revealed), [nodes, theme, selectedId, hoveredId, revealed])

  return (
    <PointGlowLayer
      positions={data.pos}
      sizes={data.siz}
      colors={data.col}
      opacity={theme === 'dark' ? 0.95 : 0.9}
      twinkle={0.07}
      star
      dark={theme === 'dark'}
      breathe={0.08}
      depthFade={{ near: 240, far: 1500, floor: 0.3 }}
    />
  )
}

// Foreground drift — a sparse shell of large, faint motes hanging between
// the camera and the constellation. They sweep in front of the stars as
// the camera orbits: near-field parallax is the strongest depth cue there
// is. Motes inside ~150 units fade out rather than blob across the lens.
function NearDust({ theme }: { theme: 'dark' | 'light' }) {
  const dark = theme === 'dark'
  const groupRef = useRef<Group | null>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const data = useMemo(() => {
    const count = 34
    const pos = new Float32Array(count * 3)
    const siz = new Float32Array(count)
    const col = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const r = 420 + Math.random() * 340
      const theta = Math.random() * Math.PI * 2
      const cosPhi = 2 * Math.random() - 1
      const sinPhi = Math.sqrt(1 - cosPhi * cosPhi)
      pos[i * 3] = 50 + r * sinPhi * Math.cos(theta)
      pos[i * 3 + 1] = 50 + r * cosPhi * 0.55
      pos[i * 3 + 2] = 30 + r * sinPhi * Math.sin(theta)
      siz[i] = 7 + Math.random() * 10
      const dim = dark ? 0.55 + Math.random() * 0.35 : 0.2 + Math.random() * 0.22
      col.set(dark ? [dim, dim * 0.88, dim * 0.62] : [dim * 0.85, dim * 0.7, dim * 0.5], i * 3)
    }
    return { pos, siz, col }
  }, [dark])

  useFrame(({ clock }, delta) => {
    if (!reduced && groupRef.current) {
      groupRef.current.rotation.y -= delta * 0.006
      groupRef.current.rotation.z = Math.sin(clock.elapsedTime * 0.03) * 0.02
    }
  })

  return (
    <group ref={groupRef}>
      <PointGlowLayer
        positions={data.pos}
        sizes={data.siz}
        colors={data.col}
        opacity={dark ? 0.11 : 0.2}
        twinkle={0.22}
        dark={dark}
        depthFade={{ near: 150, far: 950, floor: 0.3 }}
      />
    </group>
  )
}

function DustField({ theme }: { theme: 'dark' | 'light' }) {
  const groupRef = useRef<Group | null>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const data = useMemo(() => {
    const count = 380
    const pos = new Float32Array(count * 3)
    const siz = new Float32Array(count)
    const col = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const r = 60 + Math.random() * 320
      const theta = Math.random() * Math.PI * 2
      const cosPhi = 2 * Math.random() - 1
      const sinPhi = Math.sqrt(1 - cosPhi * cosPhi)
      pos[i * 3] = 50 + r * sinPhi * Math.cos(theta)
      pos[i * 3 + 1] = 50 + r * cosPhi * 0.6
      pos[i * 3 + 2] = 30 + r * sinPhi * Math.sin(theta) * 0.6
      siz[i] = 1.5 + Math.random() * 3.5
      const warm = Math.random() < 0.5
      if (theme === 'dark') {
        const dim = 0.5 + Math.random() * 0.5
        col.set(warm ? [dim, dim * 0.85, dim * 0.6] : [dim * 0.7, dim * 0.8, dim], i * 3)
      } else {
        // Sepia dust on parchment — pale motes read as nothing on a light field.
        const dim = 0.1 + Math.random() * 0.2
        col.set(warm ? [dim, dim * 0.86, dim * 0.6] : [dim * 0.72, dim * 0.8, dim], i * 3)
      }
    }
    return { pos, siz, col }
  }, [theme])

  useFrame((_, delta) => {
    if (!reduced && groupRef.current) {
      groupRef.current.rotation.y += delta * 0.012
      groupRef.current.rotation.x = Math.sin(_.clock.elapsedTime * 0.05) * 0.03
    }
  })

  return (
    <group ref={groupRef} position={[0, 0, 0]}>
      <PointGlowLayer
        positions={data.pos}
        sizes={data.siz}
        colors={data.col}
        opacity={theme === 'dark' ? 0.28 : 0.42}
        twinkle={0.35}
        dark={theme === 'dark'}
        depthFade={{ near: 250, far: 1500, floor: 0.4 }}
      />
    </group>
  )
}

function SceneEffects({ theme, quality, place = 'verses' }: { theme: 'dark' | 'light'; quality: Quality; place?: WayfinderPlace }) {
  if (quality !== 'high') return null
  const dark = theme === 'dark'
  return (
    <EffectComposer multisampling={0}>
      <Bloom
        intensity={dark ? 0.85 : 0.5}
        // On the bright parchment scene a low threshold blooms the whole
        // canvas — everything smears. Keep it high so only star cores glow.
        luminanceThreshold={dark ? 0.22 : 0.82}
        luminanceSmoothing={0.35}
        mipmapBlur
        radius={0.7}
      />
      <Vignette offset={0.3} darkness={(dark ? 0.55 : 0.42) + PLACE_VIGNETTE[place]} eskil={false} />
    </EffectComposer>
  )
}

function CameraRig({
  focus,
  selectedId,
  nodes,
  fitIds,
  resetSignal,
  onCameraChange,
  transition,
  viewTune,
}: {
  focus: { x: number; y: number; z: number }
  selectedId: string | null
  nodes: NetworkNode[]
  fitIds?: string[]
  resetSignal?: number
  transition?: NetworkThreeSceneProps['transition']
  onCameraChange?: NetworkThreeSceneProps['onCameraChange']
  viewTune?: NetworkThreeSceneProps['viewTune']
}) {
  const { camera } = useThree()
  const controlsRef = useRef<any>(null)
  const reportRef = useRef(0)
  const fittedRef = useRef(false)
  // A one-shot, user-cancellable approach animation. Once it finishes — or the
  // moment the user grabs/scrolls — the camera is entirely theirs; nothing
  // re-lerps it, so zooming out or orbiting away always works.
  const anim = useRef<{
    start: number
    dur: number
    fromT: Vector3
    toT: Vector3
    fromP: Vector3
    toP: Vector3
    // Level-change flights get a short grace window: the scroll gesture that
    // triggered a drill-down is still firing wheel ticks when the flight
    // starts, and letting the first tick cancel it strands the camera
    // mid-flight — too close to see the level, with scroll-back disarmed.
    cancelableAfter: number
    // Dive flights use one continuous approach — accelerate toward the
    // clicked star, decelerate into the new level's frame — plus a FOV
    // punch. A two-phase near/pass waypoint reads as a bounce because the
    // second half retreats along the axis it just dove down.
    dive?: boolean
    baseFov?: number
  } | null>(null)

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedId), [nodes, selectedId])
  // Once the user grabs the camera, viewport resizes (mobile URL bar, rotation)
  // must not snap them back to the fit position.
  const userControlRef = useRef(false)
  // Captured default view for this level — approach direction, frame pan,
  // and how tight the fit sits relative to the computed bounds.
  const viewDir = useMemo(() => {
    const d = viewTune?.dir
    if (!d) return null
    const v = new Vector3(d.x, d.y, d.z)
    return v.lengthSq() > 1e-6 ? v.normalize() : null
  }, [viewTune])
  const targetOffsetVec = useMemo(
    () => (viewTune?.targetOffset ? new Vector3(viewTune.targetOffset.x, viewTune.targetOffset.y, viewTune.targetOffset.z) : null),
    [viewTune],
  )
  const distScale = viewTune?.distScale ?? 1

  const fitPositionFor = useCallback(
    (goal: Vector3, fovDeg?: number) => {
      if (!(camera instanceof PerspectiveCamera)) return new Vector3(goal.x, goal.y, goal.z + 500)
      const vFov = ((fovDeg ?? camera.fov) * Math.PI) / 180
      const vTan = Math.tan(vFov / 2)
      const aspect = camera.aspect || 1
      const hTan = vTan * Math.max(aspect, 0.01)
      const margin = 14
      let maxD = 0
      let fitMatched = 0
      const fitSet = fitIds?.length ? new Set(fitIds) : null
      nodes.forEach((node) => {
        // Hidden deep-catalog stars don't shape the framing — the fit view
        // tightens around the primary constellation, and the rest surface
        // as the camera dives into the field. Ancestry crumbs live outside
        // the field by design and must never stretch it.
        if (node.hidden || node.noFit) return
        if (fitSet && !fitSet.has(node.id)) return
        fitMatched++
        const dx = node.x - goal.x
        const dy = node.y - goal.y
        const dz = node.z - goal.z
        const transverse = Math.sqrt(dx * dx + dy * dy) + margin
        maxD = Math.max(maxD, dz + transverse / vTan, dz + transverse / hTan)
      })
      // A fitIds set that matched nothing falls back to framing the field.
      if (fitSet && !fitMatched) {
        nodes.forEach((node) => {
          if (node.hidden || node.noFit) return
          const dx = node.x - goal.x
          const dy = node.y - goal.y
          const dz = node.z - goal.z
          const transverse = Math.sqrt(dx * dx + dy * dy) + margin
          maxD = Math.max(maxD, dz + transverse / vTan, dz + transverse / hTan)
        })
      }
      // The floor only guards degenerate near-empty fields — 120 used to
      // park small chapter rings at arm's length with the field filling a
      // fraction of the frame. The margin per node already covers glow +
      // label, so a tight floor still keeps everything on screen.
      const d = Math.max(maxD * distScale, 40)
      // A captured view pans the frame and approaches along its angle —
      // camera and target shift together so the framing is reproduced.
      const g = targetOffsetVec
        ? new Vector3(goal.x + targetOffsetVec.x, goal.y + targetOffsetVec.y, goal.z + targetOffsetVec.z)
        : new Vector3(goal.x, goal.y, goal.z)
      return viewDir ? g.addScaledVector(viewDir, d) : new Vector3(g.x, g.y, g.z + d)
    },
    [camera, nodes, fitIds, distScale, targetOffsetVec, viewDir],
  )

  const fitCamera = useCallback(() => {
    const controls = controlsRef.current
    if (!controls) return
    const goal = new Vector3(focus.x, focus.y, focus.z)
    camera.position.copy(fitPositionFor(goal))
    controls.target.copy(targetOffsetVec ? goal.add(targetOffsetVec) : goal)
    controls.update()
    fittedRef.current = true
  }, [camera, focus, fitPositionFor, targetOffsetVec])

  // Animated fly-to whenever the level (nodes) or the focused node changes.
  // Reduced-motion users get an instant jump instead of a camera flight.
  useEffect(() => {
    if (!fittedRef.current) return
    const goal = selectedNode
      ? new Vector3(selectedNode.x, selectedNode.y, selectedNode.z)
      : new Vector3(focus.x, focus.y, focus.z)
    let toP: Vector3
    let dur = 1500
    // Field fits pan to the captured frame — fitPositionFor applies the
    // offset to the camera side, so only the target needs it here. Star
    // approaches keep their own goal — an offset would park the star
    // off-center.
    const toT = !selectedNode && targetOffsetVec ? goal.clone().add(targetOffsetVec) : goal
    if (selectedNode) {
      // Ember satellites approach extra close (their ring is ~12 units), and
      // a selected verse pulls in tight enough to frame its whole ember
      // ring — the generic per-kind distance leaves satellites as specks.
      const desired = selectedNode.id.startsWith('browse-sat-')
        ? 42
        : selectedNode.id.startsWith('browse-v-')
          ? 54
          : getNodeTargetDistance(selectedNode.kind, selectedNode.size)
      const dir = camera.position.clone().sub(goal)
      if (dir.lengthSq() < 1e-4) dir.set(0.4, 0.3, 1)
      dir.normalize()
      toP = goal.clone().addScaledVector(dir, desired)
      dur = 1100
    } else {
      toP = fitPositionFor(goal)
    }
    const controls = controlsRef.current
    if (!controls) return
    const reduced =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      controls.target.copy(toT)
      camera.position.copy(toP)
      controls.update()
      anim.current = null
      return
    }
    const flight: NonNullable<typeof anim.current> = {
      start: -1,
      dur,
      fromT: controls.target.clone(),
      toT,
      fromP: camera.position.clone(),
      toP,
      // Scoped fits (e.g. a journey preview) fly uncancellable — the flight
      // IS the presentation; a stray scroll mid-route strands the camera
      // halfway to the scope it's meant to show.
      cancelableAfter: fitIds ? Number.MAX_SAFE_INTEGER : Date.now() + 600,
    }
    if (transition?.mode === 'dive') {
      flight.dive = true
      flight.dur = 1400
      flight.baseFov = camera instanceof PerspectiveCamera ? camera.fov : 60
    }
    // A rebuild that doesn't move the goal (a verse tap spawning its ember
    // ring, callback churn) used to restart the flight mid-air — reading as
    // the camera jerking back. Same goal = let the flight finish.
    const prev = anim.current
    if (prev && prev.toT.distanceToSquared(toT) < 0.0025 && prev.toP.distanceToSquared(toP) < 0.0025) return
    anim.current = flight
  }, [focus, selectedNode, camera, fitPositionFor, fitIds, transition, targetOffsetVec])

  // External reset signal (double-click on bare sky) — flies back to this
  // level's fit framing. Same field-fit flight as above, just re-armed on
  // demand; navigation state is untouched so the level never changes.
  const lastResetRef = useRef(resetSignal)
  useEffect(() => {
    if (resetSignal === lastResetRef.current) return
    lastResetRef.current = resetSignal
    const controls = controlsRef.current
    if (!controls || !fittedRef.current) return
    const goal = new Vector3(focus.x, focus.y, focus.z)
    const toT = targetOffsetVec ? goal.clone().add(targetOffsetVec) : goal
    const toP = fitPositionFor(goal)
    const reduced =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      controls.target.copy(toT)
      camera.position.copy(toP)
      controls.update()
      anim.current = null
      return
    }
    anim.current = {
      start: -1,
      dur: 1100,
      fromT: controls.target.clone(),
      toT,
      fromP: camera.position.clone(),
      toP,
      cancelableAfter: fitIds ? Number.MAX_SAFE_INTEGER : Date.now() + 600,
    }
  }, [resetSignal, camera, focus, fitPositionFor, targetOffsetVec, fitIds])

  useEffect(() => {
    const onResize = () => {
      if (!userControlRef.current) fittedRef.current = false
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useFrame((state) => {
    const controls = controlsRef.current
    if (!controls) return

    if (!fittedRef.current) fitCamera()

    const now = state.clock.elapsedTime * 1000
    const a = anim.current
    if (a) {
      if (a.start < 0) a.start = now
      const t = Math.min(1, (now - a.start) / a.dur)
      // Dive: accelerate through the first 55%, then land with an
      // easeOutBack settle — a ~4% overshoot past the frame gives the
      // arrival a physical "catch" instead of a linear stop. Other flights
      // keep easeOut so they never overshoot their landing.
      const e = a.dive
        ? t < 0.55
          ? 0.5 * Math.pow(t / 0.55, 2.6)
          : (() => {
              const u = (t - 0.55) / 0.45
              return 0.5 + 0.5 * (1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2))
            })()
        : 1 - Math.pow(1 - t, 3)
      controls.target.lerpVectors(a.fromT, a.toT, e)
      camera.position.lerpVectors(a.fromP, a.toP, e)
      if (a.dive && camera instanceof PerspectiveCamera && a.baseFov) {
        // FOV swells mid-flight and settles back — sells forward motion.
        camera.fov = a.baseFov + 14 * Math.sin(Math.PI * t)
        camera.updateProjectionMatrix()
      }
      if (t >= 1) {
        if (camera instanceof PerspectiveCamera && a.baseFov && camera.fov !== a.baseFov) {
          camera.fov = a.baseFov
          camera.updateProjectionMatrix()
        }
        anim.current = null
      }
    }
    controls.update()

    if (now - reportRef.current > 150 && onCameraChange) {
      reportRef.current = now
      const distance = camera.position.distanceTo(controls.target)
      // Report the fit at the flight's base fov — the dive's mid-flight FOV
      // punch would otherwise shrink fitDistance ~25% and trip the caller's
      // zoom-out escape gate (distance > fit*1.6 → bounce back a level).
      const fitPos = fitPositionFor(new Vector3(focus.x, focus.y, focus.z), a?.baseFov)
      onCameraChange({
        yaw: 0,
        pitch: 0,
        distance,
        fitDistance: fitPos.z - focus.z,
        target: { x: controls.target.x, y: controls.target.y, z: controls.target.z },
        position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
        fov: camera instanceof PerspectiveCamera ? camera.fov : undefined,
        animating: !!anim.current,
      })
    }
  })

  return (
    <OrbitControls
      ref={controlsRef}
      enableDamping
      dampingFactor={0.05}
      enablePan
      enableZoom
      enableRotate
      zoomToCursor
      rotateSpeed={0.6}
      zoomSpeed={0.9}
      panSpeed={0.8}
      minDistance={20}
      maxDistance={1400}
      // Drag orbits both axes within a sane elevation band — roughly 31°
      // above the plane down to ~15° below it — so the constellation turns
      // like an object in space without ever flipping to a degenerate
      // top-down or bottom-up edge-on view.
      minPolarAngle={0.55}
      maxPolarAngle={1.85}
      // Scroll-click joins left-drag on rotate — the default mapping puts
      // dolly on the middle button, so middle-drag zoomed instead of
      // turning the constellation.
      mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.ROTATE, RIGHT: MOUSE.PAN }}
      target={[focus.x, focus.y, focus.z]}
      onStart={() => {
        userControlRef.current = true
        // Within the grace window the flight wins — the wheel ticks are the
        // tail of the gesture that launched it, not a fresh intent.
        if (anim.current && Date.now() < anim.current.cancelableAfter) return
        anim.current = null
      }}
    />
  )
}

// Faint orbit guides under ordinal-ring layouts — makes the canonical
// ordering legible without turning the constellation into a grid.
function GuideRings({ rings, theme }: { rings?: { x: number; y: number; z: number; r: number }[]; theme: 'dark' | 'light' }) {
  const geometry = useMemo(() => {
    if (!rings?.length) return null
    const segs = 96
    const pos = new Float32Array(rings.length * segs * 2 * 3)
    let o = 0
    for (const ring of rings) {
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2
        const a1 = ((s + 1) / segs) * Math.PI * 2
        pos[o++] = ring.x + Math.cos(a0) * ring.r
        pos[o++] = ring.y + Math.sin(a0) * ring.r
        pos[o++] = ring.z
        pos[o++] = ring.x + Math.cos(a1) * ring.r
        pos[o++] = ring.y + Math.sin(a1) * ring.r
        pos[o++] = ring.z
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(pos, 3))
    return g
  }, [rings])
  const material = useMemo(
    () =>
      new LineBasicMaterial({
        // Cool periwinkle on night; warm sepia on parchment — matches the
        // light palette instead of clashing with it.
        color: new Color(theme === 'dark' ? 0.55 : 0.55, theme === 'dark' ? 0.65 : 0.46, theme === 'dark' ? 0.9 : 0.3),
        transparent: true,
        opacity: theme === 'dark' ? 0.14 : 0.3,
        depthWrite: false,
      }),
    [theme],
  )
  if (!geometry) return null
  return <lineSegments geometry={geometry} material={material} />
}

// Faint structural beams under the stars — used by the version cross so
// the stem and arms read as one carved shape instead of a dot outline.
function BeamGuides({ beams, theme }: { beams?: { a: [number, number, number]; b: [number, number, number] }[]; theme: 'dark' | 'light' }) {
  if (!beams?.length) return null
  return (
    <>
      {beams.map((bm, i) => (
        <Line
          key={i}
          points={[bm.a, bm.b]}
          color={theme === 'dark' ? '#d8b56a' : '#7a5a28'}
          transparent
          opacity={theme === 'dark' ? 0.14 : 0.18}
          lineWidth={3}
          depthWrite={false}
        />
      ))}
    </>
  )
}

function EdgeSegments({ nodes, edges, theme }: { nodes: NetworkNode[]; edges: NetworkEdge[]; theme: 'dark' | 'light' }) {
  const nodeById = useMemo(() => {
    const map = new Map<string, NetworkNode>()
    nodes.forEach((node) => map.set(node.id, node))
    return map
  }, [nodes])

  const geometry = useMemo(() => {
    const validEdges = edges
      // 'pair' edges render as curved fat-lines in PairLinks, not here.
      .filter((edge) => edge.kind !== 'pair')
      .map((edge) => {
        const source = nodeById.get(edge.source)
        const target = nodeById.get(edge.target)
        if (!source || !target) return null
        return { ...edge, source, target }
      })
      .filter((e): e is NonNullable<typeof e> => Boolean(e))

    const positions = new Float32Array(validEdges.length * 2 * 3)
    const colors = new Float32Array(validEdges.length * 2 * 3)

    validEdges.forEach((edge, i) => {
      const [r, g, b] = getEdgeColor(edge.kind, theme)
      const offset = i * 6
      positions[offset] = edge.source.x
      positions[offset + 1] = edge.source.y
      positions[offset + 2] = edge.source.z
      positions[offset + 3] = edge.target.x
      positions[offset + 4] = edge.target.y
      positions[offset + 5] = edge.target.z
      colors[offset] = r / 255
      colors[offset + 1] = g / 255
      colors[offset + 2] = b / 255
      colors[offset + 3] = r / 255
      colors[offset + 4] = g / 255
      colors[offset + 5] = b / 255
    })

    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
    return geometry
  }, [edges, nodeById, theme])

  const material = useMemo(
    () => new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: theme === 'dark' ? 0.4 : 0.55, depthWrite: false, blending: theme === 'dark' ? AdditiveBlending : NormalBlending }),
    [theme],
  )

  useEffect(() => {
    return () => {
      geometry.dispose()
      material.dispose()
    }
  }, [geometry, material])

  if (!geometry.attributes.position.count) return null
  return <lineSegments geometry={geometry} material={material} />
}

// Family/compare links — soft gold arcs rather than straight segments. Each
// 'pair' edge becomes a shallow bezier bowed toward the viewer, drawn with a
// fat line so it reads as a constellation connector instead of a hairline.
function PairLinks({ nodes, edges, theme }: { nodes: NetworkNode[]; edges: NetworkEdge[]; theme: 'dark' | 'light' }) {
  const nodeById = useMemo(() => {
    const map = new Map<string, NetworkNode>()
    nodes.forEach((n) => map.set(n.id, n))
    return map
  }, [nodes])

  const links = useMemo(() => {
    const [r, g, b] = getEdgeColor('pair', theme)
    const color = `rgb(${r}, ${g}, ${b})`
    return edges
      .filter((e) => e.kind === 'pair')
      .map((e) => {
        const a = nodeById.get(e.source)
        const b = nodeById.get(e.target)
        if (!a || !b) return null
        const va = new Vector3(a.x, a.y, a.z)
        const vb = new Vector3(b.x, b.y, b.z)
        const gap = va.distanceTo(vb)
        const mid = va.clone().add(vb).multiplyScalar(0.5)
        // Bow the link up + toward the camera so it doesn't hide behind stars.
        mid.y += gap * 0.08 + 1.2
        mid.z += gap * 0.1 + 2
        const curve = new QuadraticBezierCurve3(va, mid, vb)
        return { id: e.id, points: curve.getPoints(28), weight: e.weight, color }
      })
      .filter((l): l is NonNullable<typeof l> => Boolean(l))
  }, [edges, nodeById, theme])

  if (!links.length) return null
  return (
    <>
      {links.map((l) => (
        <Line
          key={l.id}
          points={l.points}
          color={l.color}
          lineWidth={l.weight > 1 ? 3 : 1.8}
          transparent
          opacity={l.weight > 1 ? 0.9 : 0.55}
          // Decorative only — the arc bows toward the camera and would
          // otherwise intercept taps meant for the stars behind it.
          raycast={() => null}
        />
      ))}
    </>
  )
}

function NodeInstancer({
  nodes,
  selectedId,
  hoverRef,
  onSelect,
  onHoverNode,
  quality,
  revealed,
  dockRef,
  emergePos,
}: {
  nodes: NetworkNode[]
  selectedId: string | null
  // Stable ref carrying the committed hover — avoids re-rendering the whole
  // instanced mesh on every hover commit.
  hoverRef?: { current: string | null }
  onSelect: (id: string | null) => void
  onHoverNode?: (id: string | null) => void
  quality: Quality
  revealed?: boolean
  dockRef?: { current: HTMLDivElement | null }
  // Live emerge positions while a level unfolds — picks track the visible
  // star, not its final slot.
  emergePos?: { current: Float32Array | null }
}) {
  const meshRef = useRef<InstancedMesh | null>(null)
  const geometry = useMemo(() => new IcosahedronGeometry(1, getGeometryDetail(quality)), [quality])
  // Invisible pick proxy: the stars are pure shader billboards, so these
  // invisible spheres exist only to give raycasting/touch a solid target.
  const material = useMemo(() => new MeshBasicMaterial({ colorWrite: false, depthWrite: false }), [])
  const nodeIds = useRef<string[]>([])
  const hoveredId = useRef<string | null>(null)
  const { camera, gl } = useThree()

  // Proximity hover: the raycast only fires while the pointer is exactly over
  // a pick sphere, so near-misses felt dead. Screen-space distance to the
  // nearest star's boundary is the single spatial hover source instead.
  const proxNodes = useRef(nodes)
  const proxRevealed = useRef(revealed)
  const proxSelected = useRef(selectedId)
  proxNodes.current = nodes
  proxRevealed.current = revealed
  proxSelected.current = selectedId
  const proxHover = useRef(onHoverNode)
  proxHover.current = onHoverNode
  const proxSelect = useRef(onSelect)
  proxSelect.current = onSelect
  const lastRaycastClick = useRef<{ t: number; x: number; y: number } | null>(null)
  // Shared hover-eval plumbing: the DOM listeners record the last pointer
  // position and a rAF-trailing boundaryHit processes it, and useFrame
  // re-evaluates while the camera flies under a stationary pointer.
  const lastPointer = useRef<{ x: number; y: number } | null>(null)
  const pointerOnCanvas = useRef(false)
  // The committed hover from ANY source — including DOM overlays (ember dots,
  // portraits) that never pass through the canvas. Without this the
  // canvas-side tracker still held the parent verse, so a pixel off an
  // ember's dot swapped its card for the verse's.
  const localHeld = useRef<string | null>(null)
  const heldRef = hoverRef ?? localHeld
  const boundaryFn = useRef<(x: number, y: number, inflate?: number, floor?: number, onlyId?: string) => string | null>(() => null)
  const corridorFn = useRef<(curId: string, px: number, py: number) => boolean>(() => false)
  const moveAt = useRef(0)
  const camPosRef = useRef(new Vector3())
  const camQuatRef = useRef(new Quaternion())
  const camHoverAt = useRef(0)
  useEffect(() => {
    const el = gl.domElement
    const proj = new Vector3()
    // Nearest star whose on-screen boundary contains the pointer, or null.
    // Hover inflates the boundary (1.45×, 22px floor) so grazes don't flicker;
    // clicks use the tighter true boundary (1.0×, 14px floor).
    const boundaryHit = (clientX: number, clientY: number, inflate = 1, floorPx = 14, onlyId?: string): string | null => {
      const rect = el.getBoundingClientRect()
      const px = clientX - rect.left
      const py = clientY - rect.top
      const fov = ((camera as PerspectiveCamera).fov ?? 60) * (Math.PI / 360)
      let best: string | null = null
      let bestRatio = Infinity
      const ep = emergePos?.current
      for (let ni = 0; ni < proxNodes.current.length; ni++) {
        const node = proxNodes.current[ni]
        if (node.id === 'browse-pad') continue // layout spacer — not a real star
        if (onlyId && node.id !== onlyId) continue
        if (node.hidden && !proxRevealed.current && node.id !== proxSelected.current) continue
        if (ep) proj.set(ep[ni * 3], ep[ni * 3 + 1], ep[ni * 3 + 2])
        else proj.set(node.x, node.y, node.z)
        const dist = proj.distanceTo(camera.position)
        if (dist < 1) continue
        proj.project(camera)
        if (proj.z > 1 || proj.z < -1) continue
        const sx = (proj.x * 0.5 + 0.5) * rect.width
        const sy = (0.5 - proj.y * 0.5) * rect.height
        const d = Math.hypot(sx - px, sy - py)
        // Hover/selection fires inside the star's own boundary — its
        // projected pick radius in pixels (same scale the pick spheres use),
        // floored at 14px so far-away small stars remain reachable.
        const scale = Math.max(1.0, Math.sqrt(node.size) * 0.3)
        const pickScale = node.size >= 110 ? scale * 1.4 : node.id.startsWith('browse-sat-') ? scale * 4 : node.id === proxSelected.current ? scale * 3.0 : scale * 2.3
        const pxPerUnit = rect.height / (2 * dist * Math.tan(fov))
        const boundary = Math.max(pickScale * pxPerUnit * inflate, floorPx)
        if (d <= boundary && d / boundary < bestRatio) {
          bestRatio = d / boundary
          best = node.id
        }
      }
      return best
    }
    boundaryFn.current = boundaryHit
    // Star→card transit corridor: while a card is open, the pointer traveling
    // from its star to the card dock crosses other stars' boundaries — each
    // would instantly swap the card mid-trip. Inside ~64px of the segment
    // between the held star and the dock's nearest edge, the held star keeps
    // hover. Once the pointer strays off the corridor, normal rules resume.
    corridorFn.current = (curId, px, py) => {
      // Intent is motion — a pointer parked in the corridor for a beat is
      // resting on whatever's under it, not traveling to the card. Kept
      // tight: a fast sweep crossing the corridor shouldn't hold the old
      // card hostage mid-flight.
      if (performance.now() - moveAt.current > 160) return false
      const held = proxNodes.current.find((n) => n.id === curId)
      const dock = dockRef?.current
      if (!held || !dock) return false
      const dr = dock.getBoundingClientRect()
      if (dr.width === 0) return false
      const rect = el.getBoundingClientRect()
      proj.set(held.x, held.y, held.z)
      proj.project(camera)
      const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width
      const sy = rect.top + (0.5 - proj.y * 0.5) * rect.height
      const tx = Math.max(dr.left, Math.min(sx, dr.right))
      const ty = Math.max(dr.top, Math.min(sy, dr.bottom))
      const vx = tx - sx
      const vy = ty - sy
      const len2 = vx * vx + vy * vy
      const t = len2 ? Math.max(0, Math.min(1, ((px - sx) * vx + (py - sy) * vy) / len2)) : 0
      return Math.hypot(px - (sx + vx * t), py - (sy + vy * t)) < 40
    }
    // Trailing-edge rAF: a plain time throttle dropped the final pointermove,
    // so a pointer could land on a star, stop, and get no card. Recording the
    // last position and evaluating once per frame guarantees the resting
    // spot is always the one tested.
    let rafId = 0
    const evalBoundaryHover = () => {
      const lp = lastPointer.current
      if (!lp) return
      // Stay-in hysteresis: the held star's region grows ~30%, so the pointer
      // must leave its whole zone before a neighbor takes over. Ember cards
      // sat inside the parent verse's boundary and flipped on every wiggle.
      const cur = heldRef.current ?? hoveredId.current
      const curParent = cur ? proxNodes.current.find((n) => n.id === cur)?.parentId : undefined
      const gen = boundaryHit(lp.x, lp.y, 1.45, 22)
      let next = cur ? boundaryHit(lp.x, lp.y, 1.9, 28, cur) : null
      // Fast mice: the stay-zone protected slow grazes, but it also meant a
      // quick sweep across neighboring stars lagged a full zone behind the
      // pointer. Landing inside a different star's TRUE boundary wins
      // immediately — hysteresis only governs the dead space between stars.
      if (next && gen && gen !== cur && gen !== curParent && boundaryHit(lp.x, lp.y, 1.0, 14, gen) === gen) {
        next = gen
      }
      if (!next) {
        next = gen
        // Card transit: an ember's stay-zone is small, and the path from its
        // dot to the card dock crosses the parent verse's boundary. The
        // parent is the ember's container, not a competing target — a hit on
        // it alone keeps the ember's card held. The verse card still shows
        // as the selected default whenever nothing is hovered.
        if (next && cur && next === curParent) next = cur
      }
      if (cur && next !== cur && corridorFn.current(cur, lp.x, lp.y)) next = cur
      hoveredId.current = next
      el.style.cursor = next ? 'pointer' : 'grab'
      proxHover.current?.(next)
    }
    const onMove = (e: PointerEvent) => {
      pointerOnCanvas.current = true
      moveAt.current = performance.now()
      lastPointer.current = { x: e.clientX, y: e.clientY }
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0
          evalBoundaryHover()
        })
      }
    }
    const onLeave = (e: PointerEvent) => {
      pointerOnCanvas.current = false
      lastPointer.current = null
      // Keep hoveredId — leaving onto a DOM overlay (ember dot, label, card)
      // shouldn't forfeit the held star, or re-entry re-contests the zone.
      // The overlay's pointerenter fires BEFORE this leave, so forwarding a
      // bare null would start the outer 400ms clear and kill a live hover —
      // that's why an ember card used to collapse to its label mid-hover.
      el.style.cursor = 'grab'
      const to = e.relatedTarget as HTMLElement | null
      const ontoOverlay = !!to?.closest?.(
        '[data-wf-node], .ember-card, .star-card, .star-card-peek, .ember-dot, .ember-avatar',
      )
      proxHover.current?.(ontoOverlay ? hoveredId.current : null)
    }
    // Click fallback: taps inside a star's boundary select it even when the
    // raycast misses (thin pick spheres, near-misses on touch). A drag isn't
    // a tap — skip when the pointer moved during the press.
    let downX = 0
    let downY = 0
    const onDown = (e: PointerEvent) => {
      downX = e.clientX
      downY = e.clientY
    }
    const onClick = (e: MouseEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return
      const lc = lastRaycastClick.current
      if (lc && performance.now() - lc.t < 350 && Math.hypot(lc.x - e.clientX, lc.y - e.clientY) < 12) return
      // boundaryHit returns null on empty space — a tap on the void between
      // stars deselects, closing the open card for a new selection.
      proxSelect.current?.(boundaryHit(e.clientX, e.clientY))
    }
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerenter', onMove)
    el.addEventListener('pointerleave', onLeave)
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('click', onClick)
    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      boundaryFn.current = () => null
      corridorFn.current = () => false
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerenter', onMove)
      el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('click', onClick)
    }
  }, [gl, camera])

  // Camera flight moves stars under a stationary pointer — re-evaluate the
  // boundary at the last pointer position while the camera is in motion so
  // hover tracks the star that's actually beneath it (throttled to ~16Hz).
  useFrame(() => {
    // Emerge sync: while a level unfolds, stars fly from the origin to their
    // slots — keep the pick spheres on the *visible* position so taps land
    // mid-flight instead of dying on the empty final spot.
    const ep = emergePos?.current
    if (ep && meshRef.current) {
      const mesh = meshRef.current
      const n = Math.min(nodes.length, ep.length / 3)
      for (let i = 0; i < n; i++) {
        const node = nodes[i]
        DUMMY.position.set(ep[i * 3], ep[i * 3 + 1], ep[i * 3 + 2])
        const scale = Math.max(1.0, Math.sqrt(node.size) * 0.3)
        const isSelected = node.id === selectedId
        const pickable = (!node.hidden || revealed || isSelected) && node.id !== 'browse-pad'
        const isEmber = node.id.startsWith('browse-sat-')
        const pickScale = node.size >= 110 ? scale * 1.4 : isEmber ? scale * 4 : isSelected ? scale * 3.0 : scale * 2.3
        DUMMY.scale.setScalar(pickable ? pickScale : 0.001)
        DUMMY.updateMatrix()
        mesh.setMatrixAt(i, DUMMY.matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    }
    if (!pointerOnCanvas.current || !lastPointer.current) return
    const cam = camera as PerspectiveCamera
    if (cam.position.distanceToSquared(camPosRef.current) < 1e-6 && cam.quaternion.angleTo(camQuatRef.current) < 1e-4) return
    camPosRef.current.copy(cam.position)
    camQuatRef.current.copy(cam.quaternion)
    const now = performance.now()
    if (now - camHoverAt.current < 33) return
    camHoverAt.current = now
    const lp = lastPointer.current
    const cur = heldRef.current ?? hoveredId.current
    const curParent = cur ? proxNodes.current.find((n) => n.id === cur)?.parentId : undefined
    const gen = boundaryFn.current(lp.x, lp.y, 1.45, 22)
    let next = cur ? boundaryFn.current(lp.x, lp.y, 1.9, 28, cur) : null
    if (next && gen && gen !== cur && gen !== curParent && boundaryFn.current(lp.x, lp.y, 1.0, 14, gen) === gen) {
      next = gen
    }
    if (!next) {
      next = gen
      if (next && cur && next === curParent) next = cur
    }
    if (cur && next !== cur && corridorFn.current(cur, lp.x, lp.y)) next = cur
    hoveredId.current = next
    proxHover.current?.(next)
  })

  useEffect(() => {
    if (!meshRef.current) return
    meshRef.current.count = Math.min(nodes.length, PICK_PROXY_CAP)
    nodeIds.current = nodes.map((node) => node.id)

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]
      DUMMY.position.set(node.x, node.y, node.z)
      const scale = Math.max(1.0, Math.sqrt(node.size) * 0.3)
      const isSelected = node.id === selectedId
      // Generous pick radius — slightly larger than the visible glow
      // (radius ≈ scale × 1.8) so taps land even mid-flight or off-center.
      // Hidden (unrevealed) stars shrink to nothing so they can't be picked.
      // The layout spacer (browse-pad) exists only to extend the fit bounds —
      // it must never intercept a tap meant for a real star.
      const pickable = (!node.hidden || revealed || isSelected) && node.id !== 'browse-pad'
      // Center "sun" stars glow huge (size ≥110) but get a small pick radius —
      // their proxy otherwise swallows taps meant for the children orbiting
      // just outside them, sending users back a level on a forward click.
      // Satellite embers are tiny stars with big interaction affordances
      // (portraits, cards, Enter ▸) — their proxy covers the whole ember.
      const isEmber = node.id.startsWith('browse-sat-')
      const pickScale = node.size >= 110 ? scale * 1.4 : isEmber ? scale * 4 : isSelected ? scale * 3.0 : scale * 2.3
      DUMMY.scale.setScalar(pickable ? pickScale : 0.001)
      DUMMY.updateMatrix()
      meshRef.current.setMatrixAt(i, DUMMY.matrix)
    }

    meshRef.current.instanceMatrix.needsUpdate = true
    if (meshRef.current.instanceColor) meshRef.current.instanceColor.needsUpdate = true
  }, [nodes, selectedId, revealed])

  // Hover is deliberately NOT fed by raycast — two spatial systems (pick
  // spheres + boundary proximity) disagreed at edges and produced an
  // A/null/B/null stream the stabilizer spent its life mediating. The
  // boundary check on canvas pointermove is the single spatial source;
  // raycast remains only for clicks, where precision matters.
  const handleClick = (event: any) => {
    event.stopPropagation()
    const instanceId: number | undefined = event.instanceId
    if (instanceId != null) {
      const id = nodeIds.current[instanceId]
      if (id) {
        lastRaycastClick.current = { t: performance.now(), x: event.nativeEvent?.clientX ?? 0, y: event.nativeEvent?.clientY ?? 0 }
        onSelect(id)
      }
    }
  }

  return (
    // Fixed capacity — a live count via mesh.count. Putting nodes.length in
    // args made R3F destroy and rebuild the mesh every time ember satellites
    // spawned/despawned on selection: a one-frame blank where every pick
    // proxy vanished and a tap landed on nothing.
    <instancedMesh
      ref={meshRef}
      args={[geometry, material, PICK_PROXY_CAP]}
      onClick={handleClick}
      frustumCulled
    />
  )
}

// Pick-mesh capacity — sized well past the largest field (~1.5k stars) so
// node-count changes never force the args-change rebuild described above.
const PICK_PROXY_CAP = 8192

type ZoomTier = 'far' | 'mid' | 'close'

const BIG_LABEL_KINDS = new Set<NetworkKind>([
  'center',
  'book',
  'chapter',
  'theme',
  'person',
  'place',
  'character',
  'event',
  'userWaypoint',
  'stop',
])
const MID_LABEL_KINDS = new Set<NetworkKind>([
  'friendWaypoint',
  'originalWord',
  'topic',
  'doctrine',
])
const TITLE_KINDS = new Set<NetworkKind>(['book', 'chapter', 'person', 'character', 'place', 'event'])

// A satellite ember with a Wikipedia identity renders as a small circular
// portrait instead of a bare glow — the photo *is* the star.
const EmberAvatar = memo(function EmberAvatar({
  node,
  theme,
  isHovered,
  onSelect,
  onHover,
  onWheel,
}: {
  node: NetworkNode
  theme: 'dark' | 'light'
  isHovered?: boolean
  onSelect?: (id: string) => void
  onHover?: (id: string | null) => void
  onWheel?: (e: React.WheelEvent) => void
}) {
  const dark = theme === 'dark'
  const { data } = useWikiSummary(node.wikiId, node.label)
  const src = data?.thumbnailUrl
  return (
    <button
      type="button"
      className="ember-avatar"
      title={node.label}
      data-wf-node={node.id}
      onClick={(e) => {
        e.stopPropagation()
        onSelect?.(node.id)
      }}
      onPointerEnter={() => onHover?.(node.id)}
      onWheel={onWheel}
      style={{
        transform: isHovered ? 'scale(1.16)' : undefined,
        transition: 'transform 0.15s ease, box-shadow 0.15s ease',
        width: 64,
        height: 64,
        borderRadius: '50%',
        overflow: 'hidden',
        border: dark ? '1.5px solid rgba(255, 224, 160, 0.75)' : '1.5px solid rgba(150, 96, 30, 0.6)',
        boxShadow: dark
          ? `0 0 ${isHovered ? 20 : 10}px rgba(255, 214, 140, ${isHovered ? 0.85 : 0.5}), 0 0 4px rgba(0,0,0,0.8)`
          : `0 0 ${isHovered ? 16 : 8}px rgba(150, 96, 30, ${isHovered ? 0.6 : 0.3}), 0 1px 4px rgba(77,58,28,0.3)`,
        background: dark ? 'rgba(20, 24, 40, 0.85)' : 'rgba(255, 250, 242, 0.92)',
        cursor: 'pointer',
        padding: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: dark ? 'rgba(255, 224, 160, 0.9)' : 'rgba(94, 56, 10, 0.95)',
        fontSize: '0.85rem',
        fontWeight: 700,
      }}
    >
      {src ? (
        <img src={src} alt={node.label} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      ) : (
        node.label.charAt(0)
      )}
    </button>
  )
})

// A real mini-map for place embers — OSM tiles cropped around the town's
// coordinates, same tile source the offline fallback map uses. The ember
// reads as "this is a place" before the name is ever read.
const EMBER_MAP_ZOOM = 11
const EMBER_TILE = 256
const PlaceEmberMap = memo(function PlaceEmberMap({
  node,
  theme,
  isHovered,
  onSelect,
  onHover,
  onWheel,
}: {
  node: NetworkNode
  theme: 'dark' | 'light'
  isHovered?: boolean
  onSelect?: (id: string) => void
  onHover?: (id: string | null) => void
  onWheel?: (e: React.WheelEvent) => void
}) {
  const dark = theme === 'dark'
  const place = getPlace(node.id.slice('browse-sat-plc-'.length))
  const W = 76
  const H = 56
  const tiles = useMemo(() => {
    if (!place) return [] as { key: string; x: number; y: number; src: string }[]
    const scale = Math.pow(2, EMBER_MAP_ZOOM) * EMBER_TILE
    const wx = ((place.lng + 180) / 360) * scale
    const siny = Math.sin((place.lat * Math.PI) / 180)
    const wy = (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * scale
    const left = wx - W / 2
    const top = wy - H / 2
    const out: { key: string; x: number; y: number; src: string }[] = []
    for (let ty = Math.floor(top / EMBER_TILE); ty <= Math.floor((top + H) / EMBER_TILE); ty++) {
      for (let tx = Math.floor(left / EMBER_TILE); tx <= Math.floor((left + W) / EMBER_TILE); tx++) {
        out.push({
          key: `${tx}-${ty}`,
          x: tx * EMBER_TILE - left,
          y: ty * EMBER_TILE - top,
          src: `https://tile.openstreetmap.org/${EMBER_MAP_ZOOM}/${tx}/${ty}.png`,
        })
      }
    }
    return out
  }, [place])

  const accent = dark ? 'rgb(255, 224, 160)' : 'rgb(150, 96, 30)'
  return (
    <button
      type="button"
      className="ember-map"
      title={node.label}
      data-wf-node={node.id}
      onClick={(e) => {
        e.stopPropagation()
        onSelect?.(node.id)
      }}
      onPointerEnter={() => onHover?.(node.id)}
      onWheel={onWheel}
      style={{
        transform: isHovered ? 'scale(1.16)' : undefined,
        transition: 'transform 0.15s ease, box-shadow 0.15s ease',
        width: W,
        height: H,
        borderRadius: 10,
        overflow: 'hidden',
        border: dark ? '1.5px solid rgba(160, 210, 200, 0.7)' : '1.5px solid rgba(60, 110, 100, 0.55)',
        boxShadow: dark
          ? `0 0 ${isHovered ? 18 : 9}px rgba(160, 210, 200, ${isHovered ? 0.8 : 0.45}), 0 0 4px rgba(0,0,0,0.8)`
          : `0 0 ${isHovered ? 14 : 7}px rgba(60, 110, 100, ${isHovered ? 0.55 : 0.28}), 0 1px 4px rgba(77,58,28,0.3)`,
        background: dark ? 'rgba(20, 30, 34, 0.85)' : 'rgba(240, 235, 218, 0.92)',
        cursor: 'pointer',
        padding: 0,
        position: 'relative',
        display: 'block',
      }}
    >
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
            width: EMBER_TILE,
            height: EMBER_TILE,
            // Tint tiles toward the scene palette so they read as parchment,
            // not a web map screenshot.
            filter: dark ? 'brightness(0.6) saturate(0.55) sepia(0.3)' : 'sepia(0.32) saturate(0.8) brightness(1.04)',
          }}
        />
      ))}
      {/* Location pin — the town sits dead center of the crop. */}
      <span
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: 9,
          height: 9,
          transform: 'translate(-50%, -50%)',
          borderRadius: '50%',
          background: accent,
          border: '1.5px solid rgba(255,255,255,0.85)',
          boxShadow: `0 0 8px ${accent}`,
        }}
      />
      <span
        style={{
          position: 'absolute',
          right: 2,
          bottom: 1,
          fontSize: '6.5px',
          lineHeight: 1,
          color: dark ? 'rgba(255,255,255,0.45)' : 'rgba(60,40,15,0.5)',
          pointerEvents: 'none',
        }}
      >
        © OSM
      </span>
    </button>
  )
})

// Memoized overlay pieces — a hover commit only re-renders the elements
// whose props actually changed instead of all ~150 drei Html portals.
const EmberOverlay = memo(function EmberOverlay({
  node,
  theme,
  isHovered,
  showName,
  onSelect,
  onHover,
  onWheel,
}: {
  node: NetworkNode
  theme: 'dark' | 'light'
  isHovered?: boolean
  showName?: boolean
  onSelect?: (id: string) => void
  onHover?: (id: string | null) => void
  onWheel?: (e: React.WheelEvent) => void
}) {
  const [r, g, b] = node.tint ?? getNodeColor(node.kind, theme, node.tier)
  const dark = theme === 'dark'
  const isPlaceSat = node.id.startsWith('browse-sat-plc-')
  const media = isPlaceSat ? (
    <PlaceEmberMap node={node} theme={theme} isHovered={isHovered} onSelect={onSelect} onHover={onHover} onWheel={onWheel} />
  ) : node.wikiId ? (
    <EmberAvatar node={node} theme={theme} isHovered={isHovered} onSelect={onSelect} onHover={onHover} onWheel={onWheel} />
  ) : null
  return (
    <Html position={[node.x, node.y, node.z + 0.5]} zIndexRange={[14, 0]}>
      {/* Name rides ABOVE the image — the media stays centered on the star
          so the pill can never cover the portrait/map. */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 3,
          transform: `translate(-50%, -50%)${showName && media ? ' translateY(-11px)' : ''}`,
        }}
      >
        {showName && media && (
          <div
            data-wf-node={node.id}
            onClick={(e) => {
              e.stopPropagation()
              onSelect?.(node.id)
            }}
            onPointerEnter={() => onHover?.(node.id)}
            style={{
              color: dark ? 'rgba(255, 236, 200, 0.95)' : 'rgba(70, 50, 20, 0.92)',
              fontSize: '0.6rem',
              fontWeight: 700,
              letterSpacing: '0.05em',
              padding: '1px 6px',
              borderRadius: '5px',
              background: dark ? 'rgba(24, 28, 44, 0.8)' : 'rgba(255, 250, 242, 0.9)',
              border: `1px solid ${dark ? `rgba(${r}, ${g}, ${b}, 0.5)` : `rgba(${r}, ${g}, ${b}, 0.4)`}`,
              whiteSpace: 'nowrap',
              pointerEvents: 'auto',
              cursor: 'pointer',
            }}
          >
            {node.label}
          </div>
        )}
        {media ?? (
        <button
          type="button"
          className="ember-dot"
          title={node.label}
          data-wf-node={node.id}
          onClick={(e) => {
            e.stopPropagation()
            onSelect?.(node.id)
          }}
          onPointerEnter={() => onHover?.(node.id)}
          onWheel={onWheel}
          style={{
            transform: isHovered ? 'scale(1.5)' : undefined,
            transition: 'transform 0.15s ease, background 0.15s ease, box-shadow 0.15s ease',
            width: 22,
            height: 22,
            borderRadius: '50%',
            border: `1.5px solid rgba(${Math.min(255, r + 70)}, ${Math.min(255, g + 70)}, ${Math.min(255, b + 70)}, ${isHovered ? 1 : 0.9})`,
            background: `rgba(${r}, ${g}, ${b}, ${isHovered ? 0.85 : dark ? 0.55 : 0.72})`,
            boxShadow:
              theme === 'dark'
                ? `0 0 ${isHovered ? 20 : 12}px rgba(${r}, ${g}, ${b}, ${isHovered ? 1 : 0.85}), 0 0 4px rgba(0,0,0,0.6)`
                : `0 0 ${isHovered ? 9 : 5}px rgba(${r}, ${g}, ${b}, ${isHovered ? 0.8 : 0.55}), 0 0 2px rgba(77,58,28,0.45)`,
            cursor: 'pointer',
            padding: 0,
          }}
        />
      )}
      </div>
    </Html>
  )
})

// Verse stars share the people/places layout: the reference pill rides
// above, the verse "card" (its text) is anchored on the star below it —
// instead of the whole label hovering above the star as one pill.
const VerseOverlay = memo(function VerseOverlay({
  node,
  theme,
  onSelect,
  onHover,
  onWheel,
}: {
  node: NetworkNode
  theme: 'dark' | 'light'
  onSelect?: (id: string) => void
  onHover?: (id: string | null) => void
  onWheel?: (e: React.WheelEvent) => void
}) {
  const [r, g, b] = node.tint ?? getNodeColor(node.kind, theme, node.tier)
  const dark = theme === 'dark'
  const handlers = {
    'data-wf-node': node.id,
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation()
      onSelect?.(node.id)
    },
    onWheel,
    onPointerEnter: () => onHover?.(node.id),
  }
  return (
    <Html position={[node.x, node.y, node.z + 0.5]} zIndexRange={[14, 0]}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 3,
          transform: 'translate(-50%, -50%) translateY(-14px)',
        }}
      >
        <div
          {...handlers}
          style={{
            color: dark ? 'rgba(255, 236, 200, 0.95)' : 'rgba(70, 50, 20, 0.92)',
            fontSize: '0.6rem',
            fontWeight: 700,
            letterSpacing: '0.05em',
            padding: '1px 6px',
            borderRadius: '5px',
            background: dark ? 'rgba(24, 28, 44, 0.8)' : 'rgba(255, 250, 242, 0.9)',
            border: `1px solid ${dark ? `rgba(${r}, ${g}, ${b}, 0.5)` : `rgba(${r}, ${g}, ${b}, 0.4)`}`,
            whiteSpace: 'nowrap',
            pointerEvents: 'auto',
            cursor: 'pointer',
          }}
        >
          {node.label}
        </div>
        <div
          {...handlers}
          style={{
            color: dark ? 'rgba(238, 240, 255, 0.92)' : 'rgba(52, 40, 18, 0.9)',
            fontSize: '0.62rem',
            fontWeight: 500,
            lineHeight: 1.5,
            padding: '6px 10px',
            borderRadius: '8px',
            background: dark ? 'rgba(16, 20, 36, 0.82)' : 'rgba(255, 250, 242, 0.92)',
            border: `1px solid ${dark ? `rgba(${r}, ${g}, ${b}, 0.45)` : `rgba(${r}, ${g}, ${b}, 0.35)`}`,
            boxShadow: dark ? `0 0 14px rgba(${r}, ${g}, ${b}, 0.25)` : '0 2px 8px rgba(77,58,28,0.2)',
            // A real scripture measure — a fixed comfortable width, not a
            // shrink-wrapped caption. Short verses deserve the same card.
            width: 'min(15rem, 32vw)',
            boxSizing: 'border-box',
            textAlign: 'left',
            pointerEvents: 'auto',
            cursor: 'pointer',
          }}
        >
          {node.verse?.text ?? node.detail}
        </div>
      </div>
    </Html>
  )
})

const StarLabel = memo(function StarLabel({
  node,
  isActive,
  focusDim,
  theme,
  onSelect,
  onHover,
  onWheel,
}: {
  node: NetworkNode
  isActive: boolean
  focusDim: boolean
  theme: 'dark' | 'light'
  onSelect?: (id: string) => void
  onHover?: (id: string | null) => void
  onWheel?: (e: React.WheelEvent) => void
}) {
  const isTitle = TITLE_KINDS.has(node.kind) || isActive
  const [r, g, b] = node.tint ?? getNodeColor(node.kind, theme, node.tier)
  const labelColor = `rgb(${r}, ${g}, ${b})`
  const yOffset = Math.max(0.6, Math.sqrt(node.size) * 0.14) + 1.6
  const handlers = {
    'data-wf-node': node.id,
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation()
      onSelect?.(node.id)
    },
    onWheel,
    // The label sits above its star — without this, crossing the label kills
    // the hover and the card flickers. Forward it as a hover.
    onPointerEnter: () => onHover?.(node.id),
  }
  const dark = theme === 'dark'
  if (!isTitle) {
    // Constellation chart style: a small tinted name beside the star. Nodes
    // carrying a sub-label (version stars) get a fixed-size pill so the
    // cross/ring layout stays uniform — same box under every star no matter
    // how long the full name runs.
    const uniform = !!node.uniformLabel
    return (
      <Html position={[node.x, node.y, node.z + yOffset * 0.6]} zIndexRange={[14, 0]}>
        <div
          {...handlers}
          style={{
            color: dark
              ? `rgb(${Math.min(255, r + 90)}, ${Math.min(255, g + 90)}, ${Math.min(255, b + 90)})`
              : `rgb(${Math.max(0, r - 20)}, ${Math.max(0, g - 20)}, ${Math.max(0, b - 20)})`,
            fontSize: '0.6rem',
            fontWeight: 600,
            letterSpacing: '0.04em',
            padding: '1px 5px',
            borderRadius: '5px',
            background: dark
              ? 'rgba(34, 40, 62, 0.68)'
              : 'rgba(255, 250, 242, 0.85)',
            border: `1px solid ${dark ? `rgba(${r}, ${g}, ${b}, 0.4)` : `rgba(${r}, ${g}, ${b}, 0.32)`}`,
            textShadow: 'none',
            whiteSpace: uniform ? 'normal' : 'nowrap',
            pointerEvents: 'auto',
            cursor: 'pointer',
            // Bottom-anchored — the label hangs just above its star so the
            // glow overlaps the label's lower edge instead of the DOM box
            // painting over the star.
            transform: 'translate(-50%, -100%)',
            opacity: focusDim ? 0.25 : 0.92,
            ...(uniform && {
              width: '4.25rem',
              height: '2.15rem',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              boxSizing: 'border-box',
            }),
          }}
        >
          <div style={{ whiteSpace: 'nowrap', lineHeight: 1.1 }}>{node.label}</div>
          {node.labelSub && (
            <div
              style={{
                fontSize: '0.42rem',
                fontWeight: 500,
                letterSpacing: '0.01em',
                textAlign: 'center',
                width: '100%',
                lineHeight: 1.25,
                opacity: 0.85,
                marginTop: 2,
                // Two lines max inside the fixed box — longer names clip
                // instead of stretching the pill.
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {node.labelSub}
            </div>
          )}
        </div>
      </Html>
    )
  }
  return (
    <Html position={[node.x, node.y, node.z + yOffset]} zIndexRange={[14, 0]}>
      <div
        {...handlers}
        style={{
          color: dark ? 'white' : '#3d2e14',
          fontSize: '0.8rem',
          fontWeight: 700,
          letterSpacing: '0.06em',
          lineHeight: 1.15,
          padding: '4px 9px',
          borderRadius: '7px',
          background: dark
            ? `rgba(${Math.max(0, r - 60)}, ${Math.max(0, g - 60)}, ${Math.max(0, b - 60)}, 0.72)`
            : 'rgba(255, 250, 242, 0.94)',
          border: `1px solid ${labelColor}`,
          boxShadow: isActive
            ? `0 0 14px ${labelColor}`
            : dark
              ? '0 0 8px rgba(0,0,0,0.4)'
              : '0 2px 8px rgba(77,58,28,0.25)',
          textShadow: dark ? '0 1px 3px rgba(0,0,0,0.9)' : 'none',
          whiteSpace: 'nowrap',
          pointerEvents: 'auto',
          cursor: 'pointer',
          transform: 'translate(-50%, -100%)',
          backdropFilter: dark ? 'blur(4px)' : 'none',
        }}
      >
        <div>{node.label}</div>
        {isActive && node.detail && (
          <div style={{ fontSize: '0.62rem', fontWeight: 500, letterSpacing: 'normal', opacity: 0.9, marginTop: 2, maxWidth: '16rem', whiteSpace: 'normal' }}>{node.detail}</div>
        )}
      </div>
    </Html>
  )
})

function LabelRenderer({
  nodes,
  selectedId,
  hoveredId,
  theme,
  quality,
  zoomTier,
  revealed,
  onSelect,
  onHover,
}: {
  nodes: NetworkNode[]
  selectedId: string | null
  hoveredId: string | null
  theme: 'dark' | 'light'
  quality: Quality
  zoomTier: ZoomTier
  revealed?: boolean
  onSelect?: (id: string) => void
  onHover?: (id: string | null) => void
}) {
  const { gl, camera } = useThree()
  // Labels overlay the canvas — a wheel gesture on one would never reach
  // OrbitControls, so re-dispatch it to keep scroll-zoom alive over labels.
  const forwardWheel = useCallback(
    (e: React.WheelEvent) => {
      gl.domElement.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: e.nativeEvent.deltaY,
          deltaX: e.nativeEvent.deltaX,
          deltaMode: e.nativeEvent.deltaMode,
          clientX: e.nativeEvent.clientX,
          clientY: e.nativeEvent.clientY,
        }),
      )
    },
    [gl],
  )
  const nodeById = useMemo(() => {
    const map = new Map<string, NetworkNode>()
    nodes.forEach((node) => map.set(node.id, node))
    return map
  }, [nodes])
  // Every satellite ember gets a DOM hit-target overlaying its star — DOM
  // taps are deterministic, instanced-mesh raycast hits on ~6-unit spheres
  // tucked between verse stars are not.
  const emberNodes = useMemo(() => nodes.filter((n) => n.id.startsWith('browse-sat-')), [nodes])

  // Each browse level is a discrete constellation — name everything in view.
  // Quality tiers still protect weak GPUs from label storms. Browse fields
  // are bounded (≤ ~170 nodes, e.g. Psalms' 150 chapters), so they skip the
  // cap entirely — the caps exist for the dense journey/graph clouds.
  const browseAll = nodes.length > 0 && nodes.every((n) => n.id.startsWith('browse-') || n.id.startsWith('ember-'))
  const tierCap = zoomTier === 'far' ? 80 : zoomTier === 'mid' ? 90 : 50
  const qualityCap = quality === 'low' ? 16 : quality === 'medium' ? 34 : 95
  const cap = browseAll ? Math.min(nodes.length, 220) : Math.min(tierCap, qualityCap)

  const labelIds = useMemo(() => {
    const ids: string[] = []
    if (selectedId) ids.push(selectedId)
    if (hoveredId && hoveredId !== selectedId) ids.push(hoveredId)

    const visible = (node: NetworkNode) => {
      // Label-less spacer nodes (the cross layout's fit pads) must never
      // mount a pill — an empty label renders as a floating empty box.
      if (!node.label) return false
      // Browse constellations name every star at every zoom — a label is
      // the click target that travels you to its star, so it can't vanish
      // with the tier.
      const tierOk = browseAll || zoomTier === 'close' || (zoomTier === 'mid' ? BIG_LABEL_KINDS.has(node.kind) || MID_LABEL_KINDS.has(node.kind) : BIG_LABEL_KINDS.has(node.kind))
      if (!tierOk) return false
      // Hidden stars stay unlabeled until the camera reveals their field.
      if (node.hidden && !revealed && node.id !== selectedId) return false
      // Muted stars only label up close or when they're the active
      // selection — keeps the wide catalog view readable.
      return !node.muted || zoomTier === 'close' || node.id === selectedId || node.id === hoveredId
    }

    const candidates = nodes.filter(visible)
    const topRelated = candidates
      .filter((n) => n.kind === 'related')
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))

    const pool = [...ids]
    for (const node of candidates) {
      if (node.kind === 'related') continue
      if (!pool.includes(node.id)) pool.push(node.id)
    }
    for (const node of topRelated) if (!pool.includes(node.id)) pool.push(node.id)

    return pool.slice(0, cap)
  }, [nodes, selectedId, hoveredId, cap, zoomTier, revealed])

  // Frustum culling — DOM portals only mount for stars projecting inside the
  // viewport (with margin), so the dense catalog field doesn't carry ~200
  // offscreen Html subtrees. Re-evaluated at ~7Hz while the camera moves.
  // Hysteresis: a label that leaves the margin keeps its mount for ~0.7s —
  // stars straddling the edge during flights used to mount/unmount every
  // eval and read as constant flicker.
  const projRef = useRef(new Vector3())
  const [visibleIds, setVisibleIds] = useState<Set<string> | null>(null)
  const lastCullRef = useRef(0)
  const lastInsideRef = useRef(new Map<string, number>())
  useFrame(() => {
    const now = performance.now()
    if (now - lastCullRef.current < 150) return
    lastCullRef.current = now
    const next = new Set<string>()
    for (const id of labelIds) {
      const n = nodeById.get(id)
      if (!n) continue
      const v = projRef.current.set(n.x, n.y, n.z).project(camera)
      if (v.z < 1 && Math.abs(v.x) <= 1.25 && Math.abs(v.y) <= 1.25) {
        lastInsideRef.current.set(id, now)
        next.add(id)
        continue
      }
      const last = lastInsideRef.current.get(id)
      if (last !== undefined && now - last < 700) next.add(id)
      else lastInsideRef.current.delete(id)
    }
    // The active card's label stays mounted even mid-transit offscreen.
    if (selectedId) next.add(selectedId)
    if (hoveredId) next.add(hoveredId)
    setVisibleIds((prev) => {
      if (prev && prev.size === next.size && [...next].every((id) => prev.has(id))) return prev
      return next
    })
  })
  const renderIds = visibleIds ? labelIds.filter((id) => visibleIds.has(id)) : labelIds

  return (
    <>
      {emberNodes.map((node) => (
        <EmberOverlay
          key={node.id}
          node={node}
          theme={theme}
          isHovered={node.id === hoveredId}
          // Person/place embers carry their own name pill above the media —
          // same visibility rule the StarLabel used (muted: close/selected/
          // hovered only), so nothing labels twice.
          showName={zoomTier === 'close' || node.id === selectedId || node.id === hoveredId}
          onSelect={onSelect}
          onHover={onHover}
          onWheel={forwardWheel}
        />
      ))}
      {renderIds.map((id) => {
        const node = nodeById.get(id)
        if (!node) return null
        // Person/place sats name themselves inside their overlay — a
        // StarLabel here would sit on top of the portrait/map.
        if (node.id.startsWith('browse-sat-per-') || node.id.startsWith('browse-sat-plc-')) return null
        const isActive = id === selectedId || id === hoveredId
        // Sibling verse labels fade while one verse holds the focus.
        const focusDim = !!selectedId && (selectedId.startsWith('browse-v-') || selectedId.startsWith('browse-sat-')) && id.startsWith('browse-v-') && !isActive
        // Active verse stars get the ember treatment — reference pill above,
        // verse text card anchored on the star below it.
        const isVerse = node.id.startsWith('browse-v-') || node.id.startsWith('ember-v-') || node.id.startsWith('browse-sat-ref-')
        if (isVerse && isActive && node.detail) {
          return (
            <VerseOverlay
              key={id}
              node={node}
              theme={theme}
              onSelect={onSelect}
              onHover={onHover}
              onWheel={forwardWheel}
            />
          )
        }
        return (
          <StarLabel
            key={id}
            node={node}
            isActive={isActive}
            focusDim={focusDim}
            theme={theme}
            onSelect={onSelect}
            onHover={onHover}
            onWheel={forwardWheel}
          />
        )
      })}
    </>
  )
}

function PathTraveler({ points, color }: { points: { x: number; y: number; z: number }[]; color: string }) {
  const ref = useRef<Mesh | null>(null)

  useFrame(({ clock }) => {
    const obj = ref.current
    if (!obj || points.length < 2) return
    const t = (clock.getElapsedTime() * 0.055) % 1
    const scaled = t * (points.length - 1)
    const seg = Math.min(points.length - 2, Math.floor(scaled))
    const f = scaled - seg
    const a = points[seg]
    const b = points[seg + 1]
    obj.position.set(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f)
  })

  if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null

  return (
    <mesh ref={ref}>
      <sphereGeometry args={[1.6, 12, 12]} />
      <meshBasicMaterial color={color} />
    </mesh>
  )
}

// Trail pulse styles — picked in Settings → Look & feel: off, sprite
// comet, in-dust shader wave, meshline ribbon, electric filament,
// waypoint bursts (no traveler), a braided double helix, a long
// in-dust afterglow wake, a crackling spark arc, orbiting beads,
// and expanding ripple hoops sliding down the path.
export type CometMode =
  | 'off'
  | 'sprites'
  | 'wave'
  | 'ribbon'
  | 'filament'
  | 'burst'
  | 'braid'
  | 'wake'
  | 'spark'
  | 'beads'
  | 'ripple'
export const COMET_MODES: CometMode[] = [
  'off',
  'sprites',
  'wave',
  'ribbon',
  'filament',
  'burst',
  'braid',
  'wake',
  'spark',
  'beads',
  'ripple',
]

/** Trail-speed setting → tempo multiplier. 'steady' is the new default
 *  — the old 1.0 pace read as frantic on dense fields. */
const TRAIL_SPEEDS: Record<string, number> = { calm: 0.28, steady: 0.5, swift: 0.8 }

function JourneyPaths({ paths, theme, cometMode = 'sprites', speed = 1 }: { paths?: NetworkThreeSceneProps['paths']; theme: 'dark' | 'light'; cometMode?: CometMode; speed?: number }) {
  if (!paths?.length) return null
  return (
    <>
      {paths.map((path) => {
        if (path.points.length < 2 && !path.stops?.length) return null
        const [r, g, b] = path.color
        const css = `rgb(${r}, ${g}, ${b})`
        if (path.style === 'dust') {
          const d = theme === 'dark'
          const tempo = (path.tempo ?? 1) * speed
          const fx = path.fx ?? 1
          return (
            <group key={path.id}>
              {path.points.length >= 2 &&
                (cometMode === 'braid' ? (
                  <>
                    <TrailDust points={path.points} color={path.color} dark={d} heat={path.heat} colorEnd={path.colorEnd} helix={0} wave density={path.density} tempo={tempo} fx={fx} />
                    <TrailDust points={path.points} color={path.color} dark={d} heat={path.heat} colorEnd={path.colorEnd} helix={Math.PI} wave density={path.density} tempo={tempo} fx={fx} />
                  </>
                ) : (
                  <TrailDust
                    points={path.points}
                    color={path.color}
                    dark={d}
                    heat={path.heat}
                    colorEnd={path.colorEnd}
                    wave={cometMode === 'wave' || cometMode === 'wake'}
                    pulseSpan={cometMode === 'wake' ? 0.16 : undefined}
                    density={path.density}
                    tempo={tempo}
                    fx={fx}
                  />
                ))}
              {cometMode === 'sprites' && path.comet && <TrailComet points={path.points} color={path.color} dark={d} stops={path.stops} tempo={tempo} fx={fx} />}
              {(cometMode === 'wave' || cometMode === 'wake') && path.points.length >= 2 && (
                <PulseHead points={path.points} color={path.color} dark={d} dim={cometMode === 'wave'} tempo={tempo} fx={fx} />
              )}
              {cometMode === 'ribbon' && <TrailRibbon points={path.points} color={path.color} dark={d} tempo={tempo} fx={fx} />}
              {cometMode === 'filament' && <TrailFilament points={path.points} color={path.color} dark={d} tempo={tempo} fx={fx} />}
              {cometMode === 'spark' && <TrailSpark points={path.points} color={path.color} dark={d} tempo={tempo} fx={fx} />}
              {cometMode === 'beads' && <TrailBeads points={path.points} color={path.color} dark={d} tempo={tempo} fx={fx} />}
              {cometMode === 'ripple' && <TrailRipples points={path.points} color={path.color} dark={d} tempo={tempo} fx={fx} />}
              {cometMode === 'burst' && path.stops && <StopBursts stops={path.stops} color={path.color} dark={d} tempo={tempo} fx={fx} />}
              {path.stops && <TrailStopMarkers stops={path.stops} color={path.color} theme={theme} />}
            </group>
          )
        }
        return (
          <group key={path.id}>
            <Line
              points={path.points.map((p) => [p.x, p.y, p.z] as [number, number, number])}
              color={css}
              lineWidth={1.6}
              transparent
              opacity={path.opacity ?? 0.85}
            />
            <PathTraveler points={path.points} color={css} />
            {path.stops && <TrailStopMarkers stops={path.stops} color={path.color} theme={theme} />}
          </group>
        )
      })}
    </>
  )
}

// Trail stops rendered as embers in the trail's own color — part of the
// constellation itself instead of DOM badge dots floating over the scene.
// The active stop keeps a single small tag so the current waypoint is
// still legible.
function TrailStopMarkers({
  stops,
  color,
  theme,
}: {
  stops: { x: number; y: number; z: number; tag: string; marker?: string; active?: boolean; weight?: number }[]
  color: [number, number, number]
  theme: 'dark' | 'light'
}) {
  const dark = theme === 'dark'
  const data = useMemo(() => {
    const n = stops.length
    const pos = new Float32Array(n * 3)
    const siz = new Float32Array(n)
    const col = new Float32Array(n * 3)
    stops.forEach((s, i) => {
      pos.set([s.x, s.y, s.z], i * 3)
      const w = s.weight ?? 1
      siz[i] = (s.active ? 7.5 : 4.2) * (1 + Math.min(3, Math.log2(w)) * 0.22)
      const f = s.active ? 1.3 : Math.min(1.25, 0.8 + (w - 1) * 0.08)
      col.set([(Math.min(255, color[0] * f)) / 255, (Math.min(255, color[1] * f)) / 255, (Math.min(255, color[2] * f)) / 255], i * 3)
    })
    return { pos, siz, col }
  }, [stops, color])
  const active = stops.find((s) => s.active)
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  const bright = dark ? `rgb(${Math.min(255, color[0] + 90)}, ${Math.min(255, color[1] + 90)}, ${Math.min(255, color[2] + 90)})` : css
  return (
    <>
      <PointGlowLayer positions={data.pos} sizes={data.siz} colors={data.col} opacity={dark ? 0.95 : 0.85} twinkle={0.22} breathe={0.35} star dark={dark} depthFade={{ near: 320, far: 1800, floor: 0.5 }} />
      {active && (
        <Html position={[active.x, active.y, active.z + 3.2]} zIndexRange={[13, 0]} center>
          <div className="trail-stop-marker active" style={{ borderColor: bright, color: bright }}>
            <span className="trail-stop-num">{active.marker ?? '✦'}</span>
            <span className="trail-stop-tag">{active.tag}</span>
          </div>
        </Html>
      )}
    </>
  )
}

// A trail rendered as glimmering star dust — motes ribboned along a
// catmull-rom ribbon through the walk, drifting slowly along it and
// glowing brighter toward the head. `heat` (0..1 per point, parallel to
// `points`) warms recent stops; `colorEnd` drifts the hue down the walk.
function TrailDust({
  points,
  color,
  dark,
  heat,
  colorEnd,
  wave,
  pulseSpan,
  helix,
  density,
  tempo,
  fx,
}: {
  points: { x: number; y: number; z: number }[]
  color: [number, number, number]
  dark: boolean
  heat?: number[]
  colorEnd?: [number, number, number]
  /** In-dust comet: the pulse rides the shader, not a sprite. */
  wave?: boolean
  /** Tail length of the in-dust pulse — larger reads as an afterglow. */
  pulseSpan?: number
  /** Helix phase (0/π) — two braided ribbons coiled around the walk. */
  helix?: number
  /** Mote density multiplier — <1 thins the dust (settings preview). */
  density?: number
  /** Animation speed multiplier — >1 speeds the pulse (settings preview). */
  tempo?: number
  /** Effect amplitude multiplier — >1 enlarges the pulse (settings preview). */
  fx?: number
}) {
  const data = useMemo(() => {
    // The walk is a smooth curve, not taut chords — motes sample it by
    // arc length so spacing stays even through the bends.
    const curve = new CatmullRomCurve3(
      points.map((p) => new Vector3(p.x, p.y, p.z)),
      false,
      'centripetal',
      0.5,
    )
    const total = curve.getLength()
    // Cumulative chord fraction per input point — maps arc-length u back
    // onto the point list so per-stop heat lerps along the walk.
    const cum: number[] = [0]
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]
      const b = points[i]
      cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z))
    }
    const plen = cum[cum.length - 1] || 1
    const heatAt = (u: number) => {
      if (!heat?.length) return 1
      const d = u * plen
      let i = 1
      while (i < cum.length - 1 && cum[i] < d) i++
      const a = cum[i - 1]
      const b = cum[i]
      const f = b > a ? (d - a) / (b - a) : 0
      const h0 = heat[i - 1] ?? heat[heat.length - 1] ?? 1
      const h1 = heat[Math.min(i, heat.length - 1)] ?? h0
      return h0 + (h1 - h0) * f
    }
    const n = Math.max(4, Math.round(total / (0.7 / (density ?? 1))))
    const samples: { x: number; y: number; z: number; tx: number; ty: number; tz: number; u: number; h: number }[] = []
    const pt = new Vector3()
    const tan = new Vector3()
    const up = new Vector3()
    const u1 = new Vector3()
    const v1 = new Vector3()
    // Braid mode: motes coil around the walk on a helix instead of a
    // gaussian scatter — two phase-offset layers make the double strand.
    const turns = Math.max(2, Math.round(total / 26))
    const helixR = 0.85
    for (let j = 0; j < n; j++) {
      const u = n > 1 ? j / (n - 1) : 0
      curve.getPointAt(u, pt)
      curve.getTangentAt(u, tan)
      // Perpendicular basis — motes scatter across the ribbon, not along
      // it, so the trail reads as a soft band instead of a noisy rope.
      up.set(Math.abs(tan.y) < 0.9 ? 0 : 1, Math.abs(tan.y) < 0.9 ? 1 : 0, 0)
      u1.crossVectors(up, tan).normalize()
      v1.crossVectors(tan, u1).normalize()
      // Averaged uniforms ≈ gaussian — dense core, wispy edge.
      const o1 = (Math.random() + Math.random() + Math.random() - 1.5) * 0.45 * (helix !== undefined ? 0.4 : 1)
      const o2 = (Math.random() + Math.random() + Math.random() - 1.5) * 0.45 * (helix !== undefined ? 0.4 : 1)
      const along = (Math.random() - 0.5) * 0.7
      const hx = helix !== undefined ? Math.cos(u * Math.PI * 2 * turns + helix) * helixR : 0
      const hy = helix !== undefined ? Math.sin(u * Math.PI * 2 * turns + helix) * helixR : 0
      samples.push({
        x: pt.x + u1.x * (o1 + hx) + v1.x * (o2 + hy) + tan.x * along,
        y: pt.y + u1.y * (o1 + hx) + v1.y * (o2 + hy) + tan.y * along,
        z: pt.z + u1.z * (o1 + hx) + v1.z * (o2 + hy) + tan.z * along,
        tx: tan.x,
        ty: tan.y,
        tz: tan.z,
        u,
        h: heatAt(u),
      })
    }
    // Abundant but capped — a hard ceiling keeps weak GPUs safe on long trails.
    const MAX = 2600
    const stride = samples.length > MAX ? samples.length / MAX : 1
    const count = Math.ceil(samples.length / stride)
    const pos = new Float32Array(count * 3)
    const dir = new Float32Array(count * 3)
    const us = new Float32Array(count)
    const siz = new Float32Array(count)
    const col = new Float32Array(count * 3)
    let w = 0
    for (let i = 0; i < samples.length; i += stride) {
      const s = samples[Math.floor(i)]
      pos.set([s.x, s.y, s.z], w * 3)
      dir.set([s.tx, s.ty, s.tz], w * 3)
      us[w] = s.u
      // Mostly fine dust with the occasional brighter spark.
      siz[w] = Math.random() < 0.12 ? 2.2 + Math.random() * 1.1 : 0.6 + Math.random() * 1.4
      // The walk brightens toward its head — where you're going reads
      // warmer than where you've been — and heat warms recent stops.
      const f = (0.45 + 0.55 * s.u) * (0.65 + Math.random() * 0.35) * (heat ? 0.45 + 0.55 * s.h : 1)
      // Hue drift — color eases toward colorEnd down the walk — plus a
      // per-mote jitter so the band isn't one flat monochrome tint.
      const jitter = () => 1 + (Math.random() - 0.5) * 0.16
      const cr = (colorEnd ? color[0] + (colorEnd[0] - color[0]) * s.u : color[0]) * jitter()
      const cg = (colorEnd ? color[1] + (colorEnd[1] - color[1]) * s.u : color[1]) * jitter()
      const cb = (colorEnd ? color[2] + (colorEnd[2] - color[2]) * s.u : color[2]) * jitter()
      // On parchment, whitening the dust erases it — lift saturation instead.
      const lift = dark ? 255 * 0.55 : 0
      col.set(
        [
          ((Math.min(255, cr) * f + lift * (1 - f)) / 255),
          ((Math.min(255, cg) * f + lift * (1 - f)) / 255),
          ((Math.min(255, cb) * f + lift * (1 - f)) / 255),
        ],
        w * 3,
      )
      w++
    }
    // The luminous thread under the dust — motes alone read as noise at
    // low density; a faint continuous line along the curve makes the
    // trail one connected path the dust then decorates.
    const thread = curve.getPoints(Math.max(24, Math.min(240, Math.round(total / 2.2))))
    return { pos, dir, us, siz, col, thread }
  }, [points, color, dark, heat, colorEnd, helix, density])
  // span ≈ two sample gaps so drifting motes hand off seamlessly; speed is
  // slow on purpose — a breathed drift, not a conveyor.
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  return (
    <group>
      <Line points={data.thread} color={css} lineWidth={1.1} transparent opacity={dark ? 0.34 : 0.42} />
      <PointGlowLayer
        positions={data.pos}
        sizes={data.siz}
        colors={data.col}
        dirs={data.dir}
        us={data.us}
        cometPulse={wave ? { speed: 0.05 * (tempo ?? 1), span: (pulseSpan ?? 0.055) * (fx ?? 1) } : undefined}
        flow={{ speed: 0.09, span: 2.6 }}
        opacity={1}
        twinkle={0.5}
        dark={dark}
        depthFade={{ near: 350, far: 1800, floor: 0.45 }}
      />
    </group>
  )
}

// A pulse of light endlessly walking the trail — head sprite with a
// fading wake riding the same catmull-rom ribbon as the dust, flaring as
// it crosses each stop. The lap fades out and back in at the ends so the
// wrap never pops.
function TrailComet({
  points,
  color,
  dark,
  stops,
  tempo,
  fx,
}: {
  points: { x: number; y: number; z: number }[]
  color: [number, number, number]
  dark: boolean
  stops?: { x: number; y: number; z: number }[]
  tempo?: number
  fx?: number
}) {
  const tex = getGlowTexture()
  const group = useRef<Group>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const curve = useMemo(
    () =>
      new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        false,
        'centripetal',
        0.5,
      ),
    [points],
  )
  // Where each stop sits along the curve (0..1) — the comet flares as it
  // crosses one, reading as the pulse arriving at a waypoint.
  const stopUs = useMemo(() => {
    if (!stops?.length || points.length < 2) return [] as number[]
    const cum: number[] = [0]
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]
      const b = points[i]
      cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z))
    }
    const plen = cum[cum.length - 1] || 1
    return stops.map((s) => {
      let best = 0
      let bd = Infinity
      points.forEach((p, i) => {
        const d = (p.x - s.x) ** 2 + (p.y - s.y) ** 2 + (p.z - s.z) ** 2
        if (d < bd) {
          bd = d
          best = i
        }
      })
      return cum[best] / plen
    })
  }, [stops, points])
  const TRAIL = 7
  useFrame(({ clock }) => {
    const g = group.current
    if (!g) return
    const t = (clock.elapsedTime * 0.05 * (tempo ?? 1)) % 1
    const env = Math.min(1, t / 0.07, (1 - t) / 0.07)
    // Flare when the head is passing a stop.
    let flare = 0
    for (const su of stopUs) {
      const wd = Math.abs(t - su)
      if (wd < 0.015) flare = Math.max(flare, 1 - wd / 0.015)
    }
    g.children.forEach((child, i) => {
      const pt = curve.getPointAt(Math.max(0, t - i * 0.011 * (fx ?? 1)))
      child.position.copy(pt)
      const fade = (1 - i / (TRAIL + 1)) * env
      const mat = (child as import('three').Sprite).material as import('three').SpriteMaterial
      mat.opacity = Math.min(1, ((i === 0 ? 0.85 : 0.34) + (i === 0 ? flare * 0.12 : 0)) * fade)
      // A faint 11Hz shimmer keeps the head alive instead of a frozen orb.
      const flick = 1 + Math.sin(clock.elapsedTime * 11.3) * 0.07
      const s = (i === 0 ? 4.2 * (1 + flare * 0.45) * flick : 3.0 - i * 0.3) * (fx ?? 1)
      child.scale.set(s, s, 1)
    })
  })
  if (reduced || points.length < 2) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  return (
    <group ref={group}>
      {Array.from({ length: TRAIL + 1 }, (_, i) => {
        // Head-to-tail color falloff — the streak cools from the hot core
        // into the trail's own hue instead of ending in a flat band.
        const m = i / TRAIL
        const wcolor = `rgb(${Math.round(color[0] * m + Math.min(255, color[0] + 120) * (1 - m))}, ${Math.round(color[1] * m + Math.min(255, color[1] + 120) * (1 - m))}, ${Math.round(color[2] * m + Math.min(255, color[2] + 120) * (1 - m))})`
        return (
          <sprite key={i}>
            <spriteMaterial
              map={tex}
              color={dark ? wcolor : css}
              transparent
              opacity={0}
              blending={dark ? AdditiveBlending : NormalBlending}
              depthWrite={false}
            />
          </sprite>
        )
      })}
    </group>
  )
}

// Ribbon mode — a smooth tapering mesh streak (drei Trail) following a
// bright head along the curve. One continuous filament instead of sprite
// ghosts.
function TrailRibbon({ points, color, dark, tempo, fx }: { points: { x: number; y: number; z: number }[]; color: [number, number, number]; dark: boolean; tempo?: number; fx?: number }) {
  const tex = getGlowTexture()
  const target = useRef<Mesh | null>(null)
  const glow = useRef<import('three').Sprite | null>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const curve = useMemo(
    () =>
      new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        false,
        'centripetal',
        0.5,
      ),
    [points],
  )
  useFrame(({ clock }) => {
    const t = target.current
    if (!t) return
    t.position.copy(curve.getPointAt((clock.elapsedTime * 0.05 * (tempo ?? 1)) % 1))
    // A soft halo riding the solid head — without it the sphere reads as
    // a bare marble where the trail should be brightest.
    if (glow.current) glow.current.position.copy(t.position)
  })
  if (reduced || points.length < 2) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  const hot = dark
    ? `rgb(${Math.min(255, color[0] + 120)}, ${Math.min(255, color[1] + 120)}, ${Math.min(255, color[2] + 120)})`
    : css
  return (
    <>
      <Trail width={1.5 * (fx ?? 1)} length={10} color={css} attenuation={(w) => w * w} interval={1}>
        <mesh ref={target} scale={fx ?? 1}>
          <sphereGeometry args={[0.9, 12, 12]} />
          <meshBasicMaterial color={hot} />
        </mesh>
      </Trail>
      <sprite ref={glow} scale={[4.2 * (fx ?? 1), 4.2 * (fx ?? 1), 1]}>
        <spriteMaterial map={tex} color={hot} transparent opacity={0.6} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
    </>
  )
}

// Filament mode — an electric thin streak: the last N curve positions
// behind the head as one glowing line plus a hot head sprite.
function TrailFilament({ points, color, dark, tempo, fx }: { points: { x: number; y: number; z: number }[]; color: [number, number, number]; dark: boolean; tempo?: number; fx?: number }) {
  const tex = getGlowTexture()
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const curve = useMemo(
    () =>
      new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        false,
        'centripetal',
        0.5,
      ),
    [points],
  )
  const N = 46
  const lineObj = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(new Float32Array(N * 3), 3))
    const m = new LineBasicMaterial({
      color: `rgb(${Math.min(255, color[0] + 110)}, ${Math.min(255, color[1] + 110)}, ${Math.min(255, color[2] + 110)})`,
      transparent: true,
      opacity: 0.9,
      blending: dark ? AdditiveBlending : NormalBlending,
    })
    const l = new ThreeLine(g, m)
    l.frustumCulled = false
    return l
  }, [color, dark])
  const head = useRef<import('three').Sprite>(null)
  useFrame(({ clock }) => {
    const t = (clock.elapsedTime * 0.05 * (tempo ?? 1)) % 1
    const attr = lineObj.geometry.getAttribute('position')
    for (let i = 0; i < N; i++) {
      const p = curve.getPointAt(Math.max(0, t - i * 0.0042 * (fx ?? 1)))
      attr.setXYZ(i, p.x, p.y, p.z)
    }
    attr.needsUpdate = true
    if (head.current) head.current.position.copy(curve.getPointAt(t))
    const env = Math.min(1, t / 0.07, (1 - t) / 0.07)
    ;(lineObj.material as LineBasicMaterial).opacity = 0.85 * env
    if (head.current) ((head.current.material as import('three').SpriteMaterial).opacity = 0.8 * env)
  })
  if (reduced || points.length < 2) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  return (
    <>
      <primitive object={lineObj} />
      <sprite ref={head} scale={[3.4 * (fx ?? 1), 3.4 * (fx ?? 1), 1]}>
        <spriteMaterial map={tex} color={css} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
    </>
  )
}

// Burst mode — no traveler at all: each waypoint exhales a soft ring-pulse
// on a slow staggered timer, so the stops themselves feel alive.
function StopBursts({ stops, color, dark, tempo, fx }: { stops: { x: number; y: number; z: number }[]; color: [number, number, number]; dark: boolean; tempo?: number; fx?: number }) {
  const tex = getGlowTexture()
  const group = useRef<Group>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  useFrame(({ clock }) => {
    const g = group.current
    if (!g) return
    const t = clock.elapsedTime * (tempo ?? 1)
    g.children.forEach((c, i) => {
      const ph = (t * 0.14 + i * 0.618) % 1
      const s = (2 + ph * 9) * (fx ?? 1)
      c.scale.set(s, s, 1)
      const mat = (c as import('three').Sprite).material as import('three').SpriteMaterial
      mat.opacity = 0.4 * (1 - ph) * Math.min(1, ph / 0.12)
    })
  })
  if (reduced || !stops.length) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  return (
    <group ref={group}>
      {stops.map((s, i) => (
        <sprite key={i} position={[s.x, s.y, s.z]}>
          <spriteMaterial map={tex} color={css} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
        </sprite>
      ))}
    </group>
  )
}

// A single glow sprite riding the curve — the visible "source" of the
// in-dust pulses (wave/wake), dimmer for wave where the dust itself is
// the show, brighter for wake where it leads the afterglow.
function PulseHead({ points, color, dark, dim, tempo, fx }: { points: { x: number; y: number; z: number }[]; color: [number, number, number]; dark: boolean; dim?: boolean; tempo?: number; fx?: number }) {
  const tex = getGlowTexture()
  const ref = useRef<import('three').Sprite | null>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const curve = useMemo(
    () =>
      new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        false,
        'centripetal',
        0.5,
      ),
    [points],
  )
  useFrame(({ clock }) => {
    const s = ref.current
    if (!s) return
    const t = (clock.elapsedTime * 0.05 * (tempo ?? 1)) % 1
    s.position.copy(curve.getPointAt(t))
    const env = Math.min(1, t / 0.07, (1 - t) / 0.07)
    ;(s.material as import('three').SpriteMaterial).opacity = (dim ? 0.45 : 0.8) * env
    const sc = (dim ? 3 : 4.4) * (fx ?? 1) * (1 + Math.sin(clock.elapsedTime * 9.1) * 0.08)
    s.scale.set(sc, sc, 1)
  })
  if (reduced || points.length < 2) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  const hot = dark
    ? `rgb(${Math.min(255, color[0] + 120)}, ${Math.min(255, color[1] + 120)}, ${Math.min(255, color[2] + 120)})`
    : css
  return (
    <sprite ref={ref} scale={[3, 3, 1]}>
      <spriteMaterial map={tex} color={hot} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
    </sprite>
  )
}

// Spark mode — like filament but alive: the trailing arc jitters off the
// curve and crackles in opacity, reading as electricity arcing down the
// trail rather than a clean streak.
function TrailSpark({ points, color, dark, tempo, fx }: { points: { x: number; y: number; z: number }[]; color: [number, number, number]; dark: boolean; tempo?: number; fx?: number }) {
  const tex = getGlowTexture()
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const curve = useMemo(
    () =>
      new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        false,
        'centripetal',
        0.5,
      ),
    [points],
  )
  const N = 40
  const lineObj = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(new Float32Array(N * 3), 3))
    const m = new LineBasicMaterial({
      color: `rgb(${Math.min(255, color[0] + 130)}, ${Math.min(255, color[1] + 130)}, ${Math.min(255, color[2] + 130)})`,
      transparent: true,
      opacity: 0.9,
      blending: dark ? AdditiveBlending : NormalBlending,
    })
    const l = new ThreeLine(g, m)
    l.frustumCulled = false
    return l
  }, [color, dark])
  const head = useRef<import('three').Sprite | null>(null)
  useFrame(({ clock }) => {
    const t = (clock.elapsedTime * 0.06 * (tempo ?? 1)) % 1
    const attr = lineObj.geometry.getAttribute('position')
    for (let i = 0; i < N; i++) {
      const p = curve.getPointAt(Math.max(0, t - i * 0.004 * (fx ?? 1)))
      // Jitter grows along the tail — the head stays pinned, the arc whips.
      const j = (0.15 + (i / N) * 0.8) * (fx ?? 1)
      attr.setXYZ(i, p.x + (Math.random() - 0.5) * j, p.y + (Math.random() - 0.5) * j, p.z + (Math.random() - 0.5) * j)
    }
    attr.needsUpdate = true
    const env = Math.min(1, t / 0.07, (1 - t) / 0.07)
    // Crackle — per-frame random opacity makes the arc sputter.
    ;(lineObj.material as LineBasicMaterial).opacity = (0.5 + Math.random() * 0.45) * env
    if (head.current) {
      head.current.position.copy(curve.getPointAt(t))
      ;(head.current.material as import('three').SpriteMaterial).opacity = (0.55 + Math.random() * 0.4) * env
      const s = (2.6 + Math.random() * 1.4) * (fx ?? 1)
      head.current.scale.set(s, s, 1)
    }
  })
  if (reduced || points.length < 2) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  return (
    <>
      <primitive object={lineObj} />
      <sprite ref={head} scale={[3, 3, 1]}>
        <spriteMaterial map={tex} color={css} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
      </sprite>
    </>
  )
}

// Beads mode — a procession of evenly spaced glow pearls endlessly
// circulating the trail, like a rosary being walked through the stars.
function TrailBeads({ points, color, dark, tempo, fx }: { points: { x: number; y: number; z: number }[]; color: [number, number, number]; dark: boolean; tempo?: number; fx?: number }) {
  const tex = getGlowTexture()
  const group = useRef<Group>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const curve = useMemo(
    () =>
      new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        false,
        'centripetal',
        0.5,
      ),
    [points],
  )
  const K = 9
  useFrame(({ clock }) => {
    const g = group.current
    if (!g) return
    const t = (clock.elapsedTime * 0.045 * (tempo ?? 1)) % 1
    g.children.forEach((c, i) => {
      const u = (t + i / K) % 1
      c.position.copy(curve.getPointAt(u))
      const env = Math.min(1, u / 0.06, (1 - u) / 0.06)
      const mat = (c as import('three').Sprite).material as import('three').SpriteMaterial
      mat.opacity = (0.55 + 0.3 * Math.sin(clock.elapsedTime * 2.4 + i * 1.7)) * env
      const s = (2.4 + 0.5 * Math.sin(clock.elapsedTime * 2.4 + i * 1.7)) * (fx ?? 1)
      c.scale.set(s, s, 1)
    })
  })
  if (reduced || points.length < 2) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  const hot = dark
    ? `rgb(${Math.min(255, color[0] + 90)}, ${Math.min(255, color[1] + 90)}, ${Math.min(255, color[2] + 90)})`
    : css
  return (
    <group ref={group}>
      {Array.from({ length: K }, (_, i) => (
        <sprite key={i} scale={[2.4, 2.4, 1]}>
          <spriteMaterial map={tex} color={hot} transparent opacity={0} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
        </sprite>
      ))}
    </group>
  )
}

// Ripple mode — glowing hoops slide down the trail like rings on a wire,
// expanding and fading as they go; three staggered so one is always in
// flight.
function TrailRipples({ points, color, dark, tempo, fx }: { points: { x: number; y: number; z: number }[]; color: [number, number, number]; dark: boolean; tempo?: number; fx?: number }) {
  const group = useRef<Group>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const curve = useMemo(
    () =>
      new CatmullRomCurve3(
        points.map((p) => new Vector3(p.x, p.y, p.z)),
        false,
        'centripetal',
        0.5,
      ),
    [points],
  )
  const K = 3
  const zAxis = useMemo(() => new Vector3(0, 0, 1), [])
  const tan = useMemo(() => new Vector3(), [])
  useFrame(({ clock }) => {
    const g = group.current
    if (!g) return
    g.children.forEach((c, i) => {
      const p = (clock.elapsedTime * 0.06 * (tempo ?? 1) + i / K) % 1
      c.position.copy(curve.getPointAt(p))
      // Hoop plane faces the direction of travel — a ring sliding on a wire.
      curve.getTangentAt(p, tan)
      c.quaternion.setFromUnitVectors(zAxis, tan)
      const s = (1.6 + p * 10) * (fx ?? 1)
      c.scale.set(s, s, s)
      const env = Math.min(1, p / 0.08, (1 - p) / 0.08)
      ;((c as Mesh).material as MeshBasicMaterial).opacity = 0.5 * (1 - p) * env
    })
  })
  if (reduced || points.length < 2) return null
  const css = `rgb(${color[0]}, ${color[1]}, ${color[2]})`
  const hot = dark
    ? `rgb(${Math.min(255, color[0] + 90)}, ${Math.min(255, color[1] + 90)}, ${Math.min(255, color[2] + 90)})`
    : css
  return (
    <group ref={group}>
      {Array.from({ length: K }, (_, i) => (
        <mesh key={i}>
          <ringGeometry args={[0.86, 1, 48]} />
          <meshBasicMaterial color={hot} transparent opacity={0} side={DoubleSide} blending={dark ? AdditiveBlending : NormalBlending} depthWrite={false} />
        </mesh>
      ))}
    </group>
  )
}

// ── Settings preview ────────────────────────────────────────────────────
// A tiny standalone canvas in Settings → Look & feel that renders one
// demo trail through the REAL renderers above — what you pick is exactly
// what Wayfinder shows. Lazy-loaded from App so the scene chunk only
// loads when the card is opened.
// Scaled to the main scene's units — the glow shaders size points as
// `720/z`, so a miniature world at z≈34 would smear every mote into a
// giant blob. The preview is a single straight dust line at scene scale
// so each pulse style is the only thing on screen.
const PREVIEW_PATH_POINTS = [
  { x: -80, y: 0, z: 0 },
  { x: -40, y: 0, z: 0 },
  { x: 0, y: 0, z: 0 },
  { x: 40, y: 0, z: 0 },
  { x: 80, y: 0, z: 0 },
]
const PREVIEW_PATHS = [
  {
    id: 'preview',
    points: PREVIEW_PATH_POINTS,
    color: [158, 126, 255] as [number, number, number],
    style: 'dust' as const,
    comet: true,
    colorEnd: [255, 190, 96] as [number, number, number],
    density: 0.55,
    // ~4× scene tempo — the real pulses take ~20s a lap across a star
    // field; in a thumbnail that's a static glow, so the preview sprints.
    tempo: 4,
    // ~2.5× effect amplitude — scene-scale pulses are specks in a strip.
    fx: 2.5,
    stops: [
      { ...PREVIEW_PATH_POINTS[1], tag: 'Waypoint', marker: '1' },
      { ...PREVIEW_PATH_POINTS[3], tag: 'Waypoint', marker: '2' },
    ],
  },
]

function PreviewScene({ mode }: { mode: CometMode }) {
  // Always dark — additive glows wash out to pastel on parchment; the
  // preview's job is to show the pulse, and pulses live on night sky.
  const [r, g, b] = SCENE_PALETTE.dark.clearColor
  return (
    <>
      <color attach="background" args={[r, g, b]} />
      <JourneyPaths paths={PREVIEW_PATHS} theme="dark" cometMode={mode} />
    </>
  )
}

export function TrailPulsePreview({ mode }: { mode: CometMode; theme?: 'dark' | 'light' }) {
  return (
    <Canvas
      frameloop="always"
      dpr={1}
      camera={{ fov: 40, position: [0, 10, 88] }}
      gl={{ antialias: true, alpha: false }}
      style={{ width: '100%', height: '100%' }}
    >
      <PreviewScene mode={mode} />
    </Canvas>
  )
}

function SelectionHalo({ node, theme }: { node?: NetworkNode; theme: 'dark' | 'light' }) {
  const ref = useRef<Mesh | null>(null)
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  useFrame(({ clock }) => {
    const obj = ref.current
    if (!obj || !node || reduced) return
    const pulse = 0.5 + Math.sin(clock.elapsedTime * 3.4) * 0.5
    obj.scale.setScalar(1 + pulse * 0.35)
    const mat = obj.material as MeshBasicMaterial
    mat.opacity = 0.25 + pulse * 0.45
  })

  if (!node) return null
  const [r, g, b] = node.tint ?? getNodeColor(node.kind, theme, node.tier)
  const radius = Math.max(2.4, Math.sqrt(node.size) * 0.42)
  return (
    <mesh ref={ref} position={[node.x, node.y, node.z]}>
      <ringGeometry args={[radius, radius * 1.22, 40]} />
      <meshBasicMaterial color={`rgb(${r}, ${g}, ${b})`} transparent opacity={0.55} side={DoubleSide} />
    </mesh>
  )
}

function NeighborHints({
  nodes,
  edges,
  selectedId,
  theme,
  onSelect,
}: {
  nodes: NetworkNode[]
  edges: NetworkEdge[]
  selectedId: string | null
  theme: 'dark' | 'light'
  onSelect: (id: string) => void
}) {
  const nodeById = useMemo(() => {
    const map = new Map<string, NetworkNode>()
    nodes.forEach((n) => map.set(n.id, n))
    return map
  }, [nodes])

  const neighbors = useMemo(() => {
    if (!selectedId) return [] as NetworkNode[]
    const origin = nodeById.get(selectedId)
    if (!origin) return []

    const linked: { node: NetworkNode; w: number }[] = []
    for (const e of edges) {
      // 'pair' edges are decorative links (version families, compare mode) —
      // they must never spawn neighbor pills.
      if (e.kind === 'pair') continue
      const other = e.source === selectedId ? e.target : e.target === selectedId ? e.source : null
      const n = other ? nodeById.get(other) : undefined
      if (n) linked.push({ node: n, w: e.weight })
    }
    if (linked.length) {
      return linked
        .filter((l) => l.node.label !== origin.label)
        .sort((a, b) => b.w - a.w)
        .slice(0, 6)
        .map((l) => l.node)
    }

    // No edges (browse mode) — every star already carries its own label, so
    // spatial "closest" chips would just echo duplicate names around the
    // selection. Quick navigation lives in the browse rail + chnav stars.
    return [] as NetworkNode[]
  }, [selectedId, edges, nodes, nodeById])

  if (!neighbors.length) return null
  return (
    <>
      {neighbors.map((n) => {
        const [r, g, b] = n.tint ?? getNodeColor(n.kind, theme, n.tier)
        return (
          <Html key={n.id} position={[n.x, n.y, n.z]} zIndexRange={[15, 0]}>
            <button
              type="button"
              className={`star-chip${theme === 'light' ? ' light' : ''}`}
              style={{ borderColor: `rgba(${r}, ${g}, ${b}, 0.6)`, color: theme === 'dark' ? `rgb(${Math.min(255, r + 60)}, ${Math.min(255, g + 60)}, ${Math.min(255, b + 60)})` : `rgb(${r}, ${g}, ${b})` }}
              onClick={(e) => {
                e.stopPropagation()
                onSelect(n.id)
              }}
            >
              {n.label}
            </button>
          </Html>
        )
      })}
    </>
  )
}

// Larger portrait inside the docked card for wiki-linked satellite embers.
function CardWikiThumb({ id, title }: { id: string; title: string }) {
  const { data } = useWikiSummary(id, title)
  if (!data?.thumbnailUrl) return null
  return <img src={data.thumbnailUrl} alt={title} loading="lazy" className="star-card-thumb" />
}

function NodeCard({
  node,
  theme,
  onOpenVerse,
  onClose,
  enterLabel,
  onEnter,
  extra,
  onSelect,
}: {
  node?: NetworkNode
  theme: 'dark' | 'light'
  onOpenVerse?: (verseId: string) => void
  onClose: () => void
  enterLabel?: string | null
  onEnter?: () => void
  extra?: React.ReactNode
  onSelect?: (id: string) => void
}) {
  if (!node) return null
  const [r, g, b] = node.tint ?? getNodeColor(node.kind, theme, node.tier)
  const accent = `rgb(${r}, ${g}, ${b})`
  return (
      <div
        className={`star-card ${theme}${node.id.startsWith('browse-sat-') ? ' star-card--wide' : ''}${node.id.startsWith('browse-v-') || node.id.startsWith('ember-v-') || node.id.startsWith('browse-sat-ref-') ? ' star-card--verse' : ''}`}
        style={{ borderColor: accent, cursor: 'pointer' }}
        onMouseDown={(e) => e.stopPropagation()}
        // The card is an extension of its star — clicking it fires the same
        // select handler, so a selected star's card drills just like a
        // second tap on the star or its title label.
        onClick={(e) => {
          e.stopPropagation()
          onSelect?.(node.id)
        }}
      >
        <button type="button" className="star-card-close" aria-label="Close" onClick={(e) => { e.stopPropagation(); onClose() }}>
          ×
        </button>
        <div className="star-card-kind" style={{ color: accent }}>{node.kindLabel ?? node.kind}</div>
        {node.wikiId && <CardWikiThumb id={node.wikiId} title={node.label} />}
        <div className="star-card-title">{node.label}</div>
        {node.detail && <div className="star-card-detail">{node.detail}</div>}
        {extra}
        {enterLabel && onEnter && (
          <button
            type="button"
            className="star-card-read"
            style={{ borderColor: accent, color: accent }}
            onClick={(e) => {
              e.stopPropagation()
              onEnter()
            }}
          >
            {enterLabel} ▸
          </button>
        )}
        {node.verse && (
          <button
            type="button"
            className="star-card-read"
            style={{ borderColor: accent, color: accent }}
            onClick={(e) => {
              e.stopPropagation()
              onOpenVerse?.(node.verse!.id)
            }}
          >
            Read {node.verse.bookName} {node.verse.chapter}:{node.verse.verse}
          </button>
        )}
      </div>
  )
}

// Quality governor — picks an initial tier from a 2s probe, then keeps
// watching: two consecutive bad windows (~3s each) step quality down, four
// good windows step it back up, and a low-battery device gets a hard ceiling
// so the scene never fights the phone it's running on.
const QUALITY_ORDER: Quality[] = ['low', 'medium', 'high']

function LODController({ onQuality, initial }: { onQuality: (q: Quality) => void; initial: Quality }) {
  const { clock } = useThree()
  const sampleStart = useRef(clock.getElapsedTime())
  const frames = useRef(0)
  const decided = useRef(false)
  const tier = useRef<Quality>(initial)
  const cap = useRef<Quality>('high')
  const bad = useRef(0)
  const good = useRef(0)
  const nextBattCheck = useRef(0)

  const apply = (q: Quality) => {
    const capped = QUALITY_ORDER.indexOf(q) > QUALITY_ORDER.indexOf(cap.current) ? cap.current : q
    if (capped !== tier.current) {
      tier.current = capped
      onQuality(capped)
    }
  }
  const applyRef = useRef(apply)
  applyRef.current = apply

  useFrame(() => {
    frames.current += 1
    const now = clock.getElapsedTime()

    // Battery ceiling — polled lazily (API is async and not universal).
    if (now >= nextBattCheck.current) {
      nextBattCheck.current = now + 25
      const nav = navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean; level: number }> }
      void nav.getBattery?.()
        .then((b) => {
          cap.current = !b.charging && b.level < 0.15 ? 'low' : !b.charging && b.level < 0.3 ? 'medium' : 'high'
          applyRef.current(tier.current)
        })
        .catch(() => {})
    }

    const windowLen = decided.current ? 3 : 2
    const elapsed = now - sampleStart.current
    if (elapsed < windowLen) return
    const fps = frames.current / elapsed
    frames.current = 0
    sampleStart.current = now

    if (!decided.current) {
      decided.current = true
      apply(fps >= 55 ? 'high' : fps >= 30 ? 'medium' : 'low')
      return
    }
    if (fps < 28) {
      bad.current += 1
      good.current = 0
    } else if (fps >= 55) {
      good.current += 1
      bad.current = 0
    } else {
      bad.current = 0
      good.current = 0
    }
    const idx = QUALITY_ORDER.indexOf(tier.current)
    if (bad.current >= 2 && idx > 0) {
      bad.current = 0
      apply(QUALITY_ORDER[idx - 1])
    } else if (good.current >= 4 && idx < QUALITY_ORDER.length - 1) {
      good.current = 0
      apply(QUALITY_ORDER[idx + 1])
    }
  })

  return null
}

function SceneContent(
  props: NetworkThreeSceneProps & {
    quality: Quality
    hoveredId: string | null
    zoomTier: ZoomTier
    revealed: boolean
    onHover: (id: string | null) => void
    onCamera: (cam: CameraReport) => void
    cometMode?: CometMode
    trailSpeed?: number
    dockRef?: { current: HTMLDivElement | null }
    hoverRef?: { current: string | null }
  },
) {
  const { scene } = useThree()
  const [r, g, b] = scenePalette(props.theme).clearColor
  // Per-place tint — the vault, canon, reading room, and ember field each
  // get their own cast so the space between stars feels like somewhere else.
  const placeTint = PLACE_CLEAR_TINT[props.place ?? 'verses'][props.theme]
  const clear = useMemo(
    () => new Color(Math.min(1, Math.max(0, r + placeTint[0])), Math.min(1, Math.max(0, g + placeTint[1])), Math.min(1, Math.max(0, b + placeTint[2]))),
    [r, g, b, placeTint],
  )
  const { hoveredId, zoomTier, revealed } = props

  useEffect(() => {
    scene.background = clear
    scene.fog = new Fog(clear, 800, 2600)
    return () => {
      scene.fog = null
    }
  }, [clear, scene])

  const selectedNode = useMemo(
    () => props.nodes.find((n) => n.id === props.selectedId),
    [props.nodes, props.selectedId],
  )
  // Live positions shared between EmergeStars (writes) and NodeInstancer
  // (reads) so picking tracks the unfold, not the settled layout.
  const emergePos = useRef<Float32Array | null>(null)

  return (
    <>
      <SkyDome theme={props.theme} place={props.place} />
      <Starfield theme={props.theme} quality={props.quality} />
      <Nebula theme={props.theme} place={props.place} quality={props.quality} />
      <ParallaxDust theme={props.theme} quality={props.quality} />
      <FarStarWall theme={props.theme} quality={props.quality} />
      <GhostLayer ghosts={props.ghosts} theme={props.theme} />
      <DustField theme={props.theme} />
      <NearDust theme={props.theme} />
      {props.place === 'verses' && <EmberRise theme={props.theme} quality={props.quality} />}
      <CameraRig focus={props.focus} selectedId={props.selectedId} nodes={props.nodes} fitIds={props.fitIds} resetSignal={props.resetSignal} onCameraChange={props.onCamera} transition={props.transition} viewTune={props.viewTune} />
      <EdgeSegments nodes={props.nodes} edges={props.edges} theme={props.theme} />
      <PairLinks nodes={props.nodes} edges={props.edges} theme={props.theme} />
      <GuideRings rings={props.rings} theme={props.theme} />
      <BeamGuides beams={props.beams} theme={props.theme} />
      <JourneyPaths paths={props.paths} theme={props.theme} cometMode={props.cometMode} speed={props.trailSpeed} />
      <SelectionHalo node={selectedNode} theme={props.theme} />
      {props.transition ? (
        <>
          <DepartStars nodes={props.transition.out} mode={props.transition.mode} origin={props.transition.origin} theme={props.theme} />
          {props.transition.mode === 'dive' && <DivePortal origin={props.transition.origin} theme={props.theme} />}
          <EmergeStars nodes={props.nodes} origin={props.transition.origin} theme={props.theme} selectedId={props.selectedId} revealed={revealed} emergePos={emergePos} holdMs={props.transition.holdMs} />
        </>
      ) : (
        <StarNodes nodes={props.nodes} theme={props.theme} selectedId={props.selectedId} hoveredId={hoveredId} revealed={revealed} />
      )}
      <NodeInstancer
        nodes={props.nodes}
        selectedId={props.selectedId}
        hoverRef={props.hoverRef}
        onSelect={props.onSelect}
        onHoverNode={props.onHover}
        quality={props.quality}
        revealed={revealed}
        dockRef={props.dockRef}
        emergePos={emergePos}
      />
      <LabelRenderer
        nodes={props.nodes}
        selectedId={props.selectedId}
        hoveredId={hoveredId}
        theme={props.theme}
        quality={props.quality}
        zoomTier={zoomTier}
        revealed={revealed}
        onSelect={props.onSelect}
        onHover={props.onHover}
      />
      <NeighborHints
        nodes={props.nodes}
        edges={props.edges}
        selectedId={props.selectedId}
        theme={props.theme}
        onSelect={props.onSelect}
      />
      <SceneEffects theme={props.theme} quality={props.quality} place={props.place} />
    </>
  )
}

type CameraReport = {
  yaw: number
  pitch: number
  distance: number
  fitDistance: number
  target: { x: number; y: number; z: number }
  animating?: boolean
}

function Network3DScene(props: NetworkThreeSceneProps) {
  const { theme } = props
  const [r, g, b] = scenePalette(theme).clearColor
  const placeTint = PLACE_CLEAR_TINT[props.place ?? 'verses'][theme]
  const cr = Math.min(1, Math.max(0, r + placeTint[0]))
  const cg = Math.min(1, Math.max(0, g + placeTint[1]))
  const cb = Math.min(1, Math.max(0, b + placeTint[2]))
  // Coarse-pointer / small-viewport devices (phones, folded screens) start
  // at 'low' instead of eating a 2s probe window of high-tier jank — the
  // governor still upgrades after sustained good frame times.
  const coarseDevice = useMemo(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 820),
    [],
  )
  // Low-spec desktops never hit the coarse heuristic — probe the actual GPU.
  // Software rasterizers (SwiftShader/llvmpipe/ANGLE basic) go straight to
  // 'low'; thin CPU/RAM hints start at 'medium'. No WebGL at all drops to
  // the DOM fallback below.
  const glProbe = useMemo(() => probeWebGL(), [])
  // Settings → Data override for testing degraded hardware on a fast
  // machine: '2d' forces the DOM sky, 'low3d' pins the low tier and skips
  // the FPS governor below.
  const skyMode = useMemo(() => getSkyMode(), [])
  const initialQuality = useMemo<Quality>(() => {
    if (skyMode === 'low3d') return 'low'
    if (!glProbe.ok || glProbe.software || coarseDevice) return 'low'
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 8 : 8
    const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8
    if (cores <= 4 || memory <= 4) return 'medium'
    return 'high'
  }, [coarseDevice, glProbe, skyMode])
  const [quality, setQuality] = useState<Quality>(initialQuality)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [zoomTier, setZoomTier] = useState<ZoomTier>('far')
  const [revealed, setRevealed] = useState(false)
  const [dismissedCardId, setDismissedCardId] = useState<string | null>(null)
  // The card dock element — NodeInstancer uses its rect for the star→card
  // transit corridor that keeps hover alive while the pointer travels over.
  const dockRef = useRef<HTMLDivElement | null>(null)
  // Stable ref view of committed hover for the instancer — a prop would
  // re-render the whole mesh on every commit.
  const hoverRef = useRef<string | null>(null)
  hoverRef.current = hoveredId

  useEffect(() => {
    setDismissedCardId(null)
  }, [props.selectedId])

  // Dead-simple hover: any star under the pointer shows its card instantly.
  // Clears are debounced — a null only counts if no star/label/ember/card
  // reports the pointer for 400ms, which absorbs DOM-transit gaps and leaves
  // time to travel from the star down to its card's buttons. With a single
  // spatial source feeding this, instant swaps can't oscillate.
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rawHover = useRef(props.onHoverNode)
  rawHover.current = props.onHoverNode
  const handleHover = useCallback((id: string | null) => {
    rawHover.current?.(id) // raw hover still feeds zoom-drill targeting
    if (clearTimer.current) {
      clearTimeout(clearTimer.current)
      clearTimer.current = null
    }
    if (id) {
      setHoveredId(id)
    } else {
      clearTimer.current = setTimeout(() => {
        clearTimer.current = null
        setHoveredId(null)
      }, 400)
    }
  }, [])
  useEffect(
    () => () => {
      if (clearTimer.current) clearTimeout(clearTimer.current)
    },
    [],
  )

  const handleCamera = useCallback(
    (cam: CameraReport) => {
      setZoomTier((prev) => {
        const next = cam.distance > 320 ? 'far' : cam.distance > 140 ? 'mid' : 'close'
        return prev === next ? prev : next
      })
      // Hidden deep-catalog stars surface once the camera dives well inside
      // the level's framing, and fold away again on the pull-back.
      const fit = cam.fitDistance || Infinity
      setRevealed((prev) => {
        const next = prev ? cam.distance < fit * 0.8 : cam.distance < fit * 0.62
        return prev === next ? prev : next
      })
      props.onCameraChange?.(cam)
    },
    [props.onCameraChange],
  )

  const selectedNode = useMemo(
    () => props.nodes.find((n) => n.id === props.selectedId),
    [props.nodes, props.selectedId],
  )
  // One committed owner, no tug-of-war: the live hover if any, else the last
  // committed star. Hover commits stick — leaving the star never strips the
  // card, and moving onto the card keeps the same commit alive (its own
  // pointer handlers re-commit). Selection changes replace the commit; an
  // explicit deselect clears it. × dismisses until the next commit.
  const [lastId, setLastId] = useState<string | null>(null)
  useEffect(() => { setLastId(props.selectedId) }, [props.selectedId])
  useEffect(() => { if (hoveredId && !props.selectedId) setLastId(hoveredId) }, [hoveredId, props.selectedId])
  useEffect(() => { setDismissedCardId(null) }, [props.selectedId, lastId])
  // Selection pins the primary card — hover can never displace it. With no
  // selection the sticky hover model applies: live hover, else last commit.
  const cardId = props.selectedId ?? hoveredId ?? lastId
  const cardNode = useMemo(() => (cardId ? props.nodes.find((n) => n.id === cardId) : undefined), [props.nodes, cardId])
  // The peek card: while a selection is pinned, hovering a different star
  // opens a secondary card below the dock so you can scan details without
  // giving up the selected one.
  const peekId = props.selectedId && hoveredId && hoveredId !== cardId ? hoveredId : null
  const peekNode = useMemo(() => (peekId ? props.nodes.find((n) => n.id === peekId) : undefined), [props.nodes, peekId])

  // Ambient events: rare, self-dismissing moments every 3–15 min (first
  // lands earlier so they're discoverable). Suppressed under reduced-motion
  // and never fires while the tab is hidden.
  const [ambient, setAmbient] = useState<AmbientEvent | null>(null)
  const ambientData = useRef({ nodes: props.nodes, edges: props.edges })
  ambientData.current = { nodes: props.nodes, edges: props.edges }
  // Ambience level — a per-user setting (Settings → Look & feel): 'off'
  // silences the events, 'subtle' keeps only the quiet close ones.
  const readAmbience = useCallback((uid?: string | null): AmbienceMode => {
    const v = getUserPreference(uid, AMBIENCE_KEY)
    return v === 'off' || v === 'subtle' || v === 'full' ? v : 'full'
  }, [])
  const [ambience, setAmbience] = useState<AmbienceMode>(() => readAmbience(props.userId))
  useEffect(() => {
    setAmbience(readAmbience(props.userId))
    const onChange = () => setAmbience(readAmbience(props.userId))
    window.addEventListener(AMBIENCE_CHANGED_EVENT, onChange)
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(AMBIENCE_CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [props.userId, readAmbience])
  useEffect(() => {
    if (ambience === 'off') setAmbient(null)
  }, [ambience])
  useEffect(() => {
    if (ambience === 'off') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let timer: ReturnType<typeof setTimeout>
    let first = true
    const schedule = () => {
      const delay = first ? 25000 + Math.random() * 35000 : 180000 + Math.random() * 720000
      first = false
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible') {
          setAmbient((cur) => cur ?? pickAmbientEvent(ambientData.current.nodes, ambientData.current.edges, undefined, ambience))
        }
        schedule()
      }, delay)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [ambience])
  // Settings peek: picking an ambience mode fires one representative event
  // so the choice is visible on the live scene — the ghosted menu would
  // otherwise show a field where nothing happens for minutes.
  useEffect(() => {
    const onPreview = (e: Event) => {
      const mode = (e as CustomEvent<{ mode?: AmbienceMode }>).detail?.mode
      if (!mode || mode === 'off' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setAmbient(null)
        return
      }
      setAmbient(pickAmbientEvent(ambientData.current.nodes, ambientData.current.edges, mode === 'subtle' ? 'kindle' : 'comet', mode))
    }
    window.addEventListener(AMBIENCE_PREVIEW_EVENT, onPreview)
    return () => window.removeEventListener(AMBIENCE_PREVIEW_EVENT, onPreview)
  }, [])
  const ambientDone = useCallback(() => setAmbient(null), [])

  // Trail-pulse style — a per-user setting (Settings → Look & feel), read
  // live so the scene restyles the moment the preference changes.
  const readCometMode = useCallback((uid?: string | null): CometMode => {
    const v = getUserPreference(uid, TRAIL_PULSE_KEY)
    return (COMET_MODES as string[]).includes(v ?? '') ? (v as CometMode) : 'sprites'
  }, [])
  const [cometMode, setCometMode] = useState<CometMode>(() => readCometMode(props.userId))
  useEffect(() => {
    setCometMode(readCometMode(props.userId))
    const onChange = () => setCometMode(readCometMode(props.userId))
    window.addEventListener(TRAIL_PULSE_CHANGED_EVENT, onChange)
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(TRAIL_PULSE_CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [props.userId, readCometMode])

  // Trail speed — same per-user pattern as the pulse style.
  const readTrailSpeed = useCallback((uid?: string | null): number => {
    const v = getUserPreference(uid, TRAIL_SPEED_KEY)
    return TRAIL_SPEEDS[v ?? 'steady'] ?? 0.5
  }, [])
  const [trailSpeed, setTrailSpeed] = useState<number>(() => readTrailSpeed(props.userId))
  useEffect(() => {
    setTrailSpeed(readTrailSpeed(props.userId))
    const onChange = () => setTrailSpeed(readTrailSpeed(props.userId))
    window.addEventListener(TRAIL_SPEED_CHANGED_EVENT, onChange)
    window.addEventListener('storage', onChange)
    return () => {
      window.removeEventListener(TRAIL_SPEED_CHANGED_EVENT, onChange)
      window.removeEventListener('storage', onChange)
    }
  }, [props.userId, readTrailSpeed])

  // Diving to another level flashes a quick zoom-through pulse — the
  // "passing through the star into the place behind it" moment.
  const [diveAt, setDiveAt] = useState(0)
  const lastPlace = useRef(props.place)
  useEffect(() => {
    if (props.place !== lastPlace.current) {
      lastPlace.current = props.place
      setDiveAt(Date.now())
    }
  }, [props.place])

  return (
    <div
      className={`network-three-scene-shell ${theme}`}
      style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0, background: `rgb(${cr * 255}, ${cg * 255}, ${cb * 255})` }}
    >
      {!glProbe.ok ? (
        <Network2DFallback {...props} />
      ) : (
      <Canvas
        camera={{ fov: 60, near: 1, far: 4000, position: [props.focus.x, props.focus.y, props.focus.z + 180] }}
        style={{ width: '100%', height: '100%' }}
        gl={{ antialias: quality !== 'low', alpha: false, powerPreference: quality === 'low' ? 'low-power' : 'default' }}
        dpr={quality === 'low' ? 1 : [1, 1.5]}
        frameloop={skyMode === 'low3d' ? 'never' : 'always'}
        fallback={<Network2DFallback {...props} />}
      >
        <SceneContent
          {...props}
          quality={quality}
          hoveredId={hoveredId}
          zoomTier={zoomTier}
          revealed={revealed}
          onHover={handleHover}
          onCamera={handleCamera}
          dockRef={dockRef}
          hoverRef={hoverRef}
          cometMode={cometMode}
          trailSpeed={trailSpeed}
        />
        {/* Pinned 'low3d' mode skips the governor so the tier can't step
            back up on a fast machine — keeps the simulation faithful. */}
        {skyMode !== 'low3d' && <LODController onQuality={setQuality} initial={initialQuality} />}
        {skyMode === 'low3d' && <FrameLimiter fps={15} />}
        {ambient && ambient.type !== 'whisper' && (
          <AmbientScene event={ambient} theme={theme} onDone={ambientDone} />
        )}
      </Canvas>
      )}
      {diveAt > 0 && <div key={diveAt} className={`wayfinder-dive ${theme}`} aria-hidden />}
      {ambient?.type === 'whisper' && ambient.node.verse && (
        <button
          className={`ambient-whisper ${theme}`}
          onAnimationEnd={ambientDone}
          onClick={() => props.onSelect(ambient.node.id)}
          title="Go to this verse"
        >
          <span className="ambient-whisper-text">“{ambient.node.verse.text}”</span>
          <span className="ambient-whisper-ref">{ambient.node.label}</span>
        </button>
      )}
      {(cardNode && dismissedCardId !== cardNode.id) || peekNode || props.dockExtra ? (
        <div className="star-card-stack">
          {cardNode && dismissedCardId !== cardNode.id && (
            // The card counts as part of its star — sliding the pointer onto it
            // holds the hover instead of flickering the card out from under you.
            <div
              ref={dockRef}
              className="star-card-dock"
              onPointerEnter={() => handleHover(cardNode.id)}
              // Any movement over the card recommits it — covers remounts and
              // DOM-under-pointer races where pointerenter never fired.
              onPointerMove={() => handleHover(cardNode.id)}
              onPointerLeave={() => handleHover(null)}
            >
              <NodeCard
                node={cardNode}
                theme={theme}
                onOpenVerse={props.onOpenVerse}
                onClose={() => setDismissedCardId(cardNode.id)}
                enterLabel={props.enterLabelFor?.(cardNode)}
                onEnter={props.onEnterNode ? () => props.onEnterNode!(cardNode.id) : undefined}
                extra={props.cardExtraFor?.(cardNode)}
                onSelect={props.onSelect}
              />
            </div>
          )}
          {props.dockExtra}
          {peekNode && (
            <div
              className="star-card-peek"
              onPointerEnter={() => handleHover(peekNode.id)}
              onPointerMove={() => handleHover(peekNode.id)}
              onPointerLeave={() => handleHover(null)}
            >
              <NodeCard
                node={peekNode}
                theme={theme}
                onOpenVerse={props.onOpenVerse}
                onClose={() => handleHover(null)}
                enterLabel={props.enterLabelFor?.(peekNode)}
                onEnter={props.onEnterNode ? () => props.onEnterNode!(peekNode.id) : undefined}
                extra={props.cardExtraFor?.(peekNode)}
                onSelect={props.onSelect}
              />
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

function Network2DFallback({
  nodes,
  edges,
  focus,
  selectedId,
  onSelect,
  onHoverNode,
  onZoomEscape,
  theme,
  enterLabelFor,
  onEnterNode,
  onOpenVerse,
  rings,
  cardExtraFor,
  dockExtra,
  resetSignal,
  viewTune,
  onViewChange2d,
}: Omit<NetworkThreeSceneProps, 'onCameraChange' | 'paths'>) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => setViewport({ width: el.clientWidth, height: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [scale, setScale] = useState(1)
  const [translate, setTranslate] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const dragStart = useRef({ x: 0, y: 0 })
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [dismissedCardId, setDismissedCardId] = useState<string | null>(null)
  const [r, g, b] = scenePalette(theme).clearColor

  useEffect(() => {
    setDismissedCardId(null)
  }, [selectedId])

  // Zooming OUT past the framing escapes to the preceding level, the same
  // intent as the 3D scroll-out gesture — but through a dedicated callback,
  // not synthetic camera reports. Hysteresis mirrors the 3D gates: arms
  // inside 0.72, fires below 0.625, and can't machine-gun no-op escapes at
  // the top level.
  const escapeArmedRef = useRef(true)
  useEffect(() => {
    if (scale > 0.72) {
      escapeArmedRef.current = true
      return
    }
    if (escapeArmedRef.current && scale < 0.625) {
      escapeArmedRef.current = false
      onZoomEscape?.()
    }
  }, [scale, onZoomEscape])

  const nodeById = useMemo(() => {
    const map = new Map<string, NetworkNode>()
    nodes.forEach((node) => map.set(node.id, node))
    return map
  }, [nodes])

  // Label decluttering: a constant-size label on every star turns dense
  // fields into collision soup, so only the most important stars (center
  // first, then largest) are labeled — the budget grows as you zoom in,
  // and hovered/selected stars always show their label regardless.
  const labelIds = useMemo(() => {
    const budget = Math.max(8, Math.min(60, Math.round(16 * scale)))
    const ranked = nodes
      .filter((n) => !n.hidden || scale >= 1.5)
      .slice()
      .sort((a, b) => {
        if (a.kind === 'center' && b.kind !== 'center') return -1
        if (b.kind === 'center' && a.kind !== 'center') return 1
        return (b.size || 0) - (a.size || 0)
      })
    return new Set(ranked.slice(0, budget).map((n) => n.id))
  }, [nodes, scale])

  const edgeList = useMemo(() => {
    return edges
      .map((edge) => ({ edge, source: nodeById.get(edge.source), target: nodeById.get(edge.target) }))
      .filter((e): e is { edge: NetworkEdge; source: NetworkNode; target: NetworkNode } => Boolean(e.source && e.target))
  }, [edges, nodeById])

  // Fit-to-bounds: the old fallback centered the centroid at scale 1, so
  // wide verse fields overflowed off-screen and tiny fields sat lost in
  // space. Fit the visible field into the viewport with a margin, the 2D
  // equivalent of the 3D camera's fitPositionFor. Runs on level entry,
  // viewport resize, and the ⤾ reset button.
  const lastFitScaleRef = useRef(1)
  const fitView = useCallback(() => {
    // Muted nodes stay IN the fit, matching the 3D rig (only hidden/noFit
    // are excluded there) — browse-pad and the genre labels exist precisely
    // to shape the frame; dropping them framed levels tighter than 3D.
    const fitNodes = nodes.filter((n) => !n.hidden && !n.noFit)
    const w = viewport.width || 800
    const h = viewport.height || 460
    // A fitted level is never already "escaped" — the zoom-out escape
    // re-arms only once the user zooms back in past the threshold.
    escapeArmedRef.current = false
    if (!fitNodes.length) {
      setScale(1)
      setTranslate({ x: 0, y: 0 })
      return
    }
    // Replicate the 3D rig's fitPositionFor exactly — the 3D view is the
    // reference behavior. It measures each node's RADIAL transverse distance
    // from the fixed focus point (not a bounding box), adds a fixed 14-unit
    // margin, and sets camera distance so the farthest node fits the tighter
    // frustum axis at fov 60. The old bounding-box fit with a proportional
    // 86% margin squeezed small fields (chapters, verses) far tighter than
    // 3D — proportional margins shrink with the field, a fixed margin doesn't.
    // Radial measurement is from the UN-offset focus, exactly like
    // fitPositionFor's goal.
    const cx = focus.x
    const cy = focus.y
    let transverseMax = 0
    for (const n of fitNodes) {
      transverseMax = Math.max(transverseMax, Math.hypot(n.x - cx, n.y - cy))
    }
    const midX = cx + (viewTune?.targetOffset?.x ?? 0)
    const midY = cy + (viewTune?.targetOffset?.y ?? 0)
    // fov-60 vertical half-angle; horizontal tightens in portrait aspect.
    const vTan = Math.tan(((60 * Math.PI) / 180) / 2)
    const aspect = w / h
    const tightTan = Math.min(vTan, vTan * aspect)
    // 3D: d = max(maxD * distScale, 40) — the floor caps fit zoom-in on
    // tiny fields. scale = viewport-height / visible-world-height and
    // visible height at distance d is 2*d*vTan.
    const distScale = viewTune?.distScale ?? 1
    const fitScaleFor = (ds: number) => {
      const maxD = (transverseMax + 14) / tightTan
      const d = Math.max(maxD * ds, 40)
      return h / (2 * d * vTan)
    }
    // Capture fitDistance must be the RAW auto-fit (untuned) — reporting
    // the tuned fit made each capture re-apply the old distScale on top
    // of itself, drifting the zoom further in every time.
    const rawFitScale = Math.max(0.2, Math.min(64, fitScaleFor(1)))
    lastFitScaleRef.current = rawFitScale
    const fitScale = Math.max(0.2, Math.min(64, fitScaleFor(distScale)))
    setScale(fitScale)
    // Render negates world Y (SVG is +Y-down), so centering a world point
    // uses +midY here and -midX.
    setTranslate({ x: -midX * fitScale, y: midY * fitScale })
  }, [nodes, viewport.width, viewport.height, viewTune, focus])
  const fieldKey = useMemo(() => nodes.map((n) => n.id).join('|'), [nodes])
  // Selection dives TOWARD the star, like the 3D flight — center it and
  // bring the view in, never out. Runs only on an actual selection change
  // WITHIN the same field — when the field itself changes (drill, ember
  // warp), the level fit owns the framing and the dive must not override it,
  // or a warp lands zoomed on the verse instead of at the verse-level view.
  const prevSelectedRef = useRef(selectedId)
  const prevFieldRef = useRef(fieldKey)
  useEffect(() => {
    const fieldChanged = prevFieldRef.current !== fieldKey
    prevFieldRef.current = fieldKey
    if (prevSelectedRef.current === selectedId) return
    prevSelectedRef.current = selectedId
    if (!selectedId || fieldChanged) return
    const n = nodes.find((node) => node.id === selectedId)
    if (!n) return
    // Recenter only, at the user's current zoom — never force a zoom-in.
    // 2D markers are constant screen size, so the 2.2x minimum zoom bought
    // nothing; it just ambushed the framing every time a verse was clicked
    // (read as "the ember view is wrong" — the close-up after opening a
    // verse's embers).
    const s = scaleRef.current
    setTranslate({ x: -n.x * s, y: n.y * s })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, nodes])
  useEffect(() => {
    if (viewport.width && viewport.height) fitView()
    // Fit only when the FIELD changes (level drill, explicit reset), the
    // viewport resizes, or the TUNE changes (capture applied / tunes reset —
    // without this a reset cleared the tune but left the stale zoom on
    // screen, looking like the reset did nothing). Selection rebuilds the
    // nodes array with the same ids — fitting on that reference change
    // zoomed the user back out every time they selected a verse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldKey, resetSignal, viewport.width, viewport.height, viewTune])

  // Read-only view feed for the 📸 capture tool (WayfinderTab converts it
  // to the same capture shape as 3D). Fires on committed pan/zoom only.
  useEffect(() => {
    if (!onViewChange2d || scale <= 0) return
    onViewChange2d({
      scale,
      fitScale: lastFitScaleRef.current,
      midX: -translate.x / scale,
      midY: translate.y / scale, // world Y is negated at render
    })
  }, [scale, translate, onViewChange2d])

  // Non-passive wheel listener: React's onWheel is passive at the root, so
  // preventDefault there can't stop the page scrolling. Zoom is anchored
  // at the cursor — the field point under the pointer stays put, matching
  // the 3D controls' zoomToCursor.
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const translateRef = useRef(translate)
  translateRef.current = translate
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const cx = e.clientX - rect.left - rect.width / 2
      const cy = e.clientY - rect.top - rect.height / 2
      const s0 = scaleRef.current
      const s1 = Math.max(0.2, Math.min(64, s0 * (1 - e.deltaY * 0.001)))
      const t0 = translateRef.current
      const k = s1 / s0
      setTranslate({ x: cx - (cx - t0.x) * k, y: cy - (cy - t0.y) * k })
      setScale(s1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Pan: translate is applied BEFORE scale() in the SVG transform, so the
  // pan offset is in SCREEN pixels — dividing the drag delta by scale (the
  // old math) made the field crawl at high zoom and race at low zoom.
  // Pointer capture starts only past a movement threshold, so plain taps
  // still deliver node clicks, and drags survive leaving the container.
  const panDragRef = useRef<{ sx: number; sy: number; startT: { x: number; y: number }; moved: boolean } | null>(null)
  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType !== 'touch') return
    dragStart.current = { x: e.clientX, y: e.clientY }
    panDragRef.current = { sx: e.clientX, sy: e.clientY, startT: { ...translateRef.current }, moved: false }
  }
  const handlePointerMove = (e: React.PointerEvent) => {
    const d = panDragRef.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved) {
      if (Math.abs(dx) + Math.abs(dy) < 5) return
      d.moved = true
      setIsDragging(true)
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    setTranslate({ x: d.startT.x + dx, y: d.startT.y + dy })
  }
  const handlePointerUp = (e: React.PointerEvent) => {
    panDragRef.current = null
    setIsDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }
  const handlePointerCancel = () => {
    panDragRef.current = null
    setIsDragging(false)
  }

  const handleNodeClick = (id: string) => (e: React.MouseEvent) => {
    e.stopPropagation()
    onSelect(id)
  }
  // A tap on empty space deselects — guarded so pan-drags don't count.
  const handleVoidClick = (e: React.MouseEvent) => {
    if (Math.hypot(e.clientX - dragStart.current.x, e.clientY - dragStart.current.y) > 8) return
    onSelect(null)
  }
  // Same dead-simple hover as the 3D scene: any hit shows instantly,
  // clears debounce 200ms.
  const hoverClear2d = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hover2d = (id: string | null) => {
    onHoverNode?.(id)
    if (hoverClear2d.current) {
      clearTimeout(hoverClear2d.current)
      hoverClear2d.current = null
    }
    if (id) {
      setHoveredId(id)
    } else {
      hoverClear2d.current = setTimeout(() => {
        hoverClear2d.current = null
        setHoveredId(null)
      }, 200)
    }
  }
  const handleNodeEnter = (id: string) => () => hover2d(id)
  const handleNodeLeave = () => hover2d(null)

  // Same card model as the 3D scene: selection pins the primary card; with no
  // selection the sticky hover model applies — live hover, else last commit.
  const [lastId, setLastId] = useState<string | null>(null)
  useEffect(() => { setLastId(selectedId) }, [selectedId])
  useEffect(() => { if (hoveredId && !selectedId) setLastId(hoveredId) }, [hoveredId, selectedId])
  useEffect(() => { setDismissedCardId(null) }, [selectedId, lastId])
  const cardId = selectedId ?? hoveredId ?? lastId
  const cardNode = cardId ? nodeById.get(cardId) : undefined
  const peekId = selectedId && hoveredId && hoveredId !== cardId ? hoveredId : null
  const peekNode = peekId ? nodeById.get(peekId) : undefined

  return (
    <div
      ref={containerRef}
      className={`network-three-scene-shell network-2d-fallback ${theme}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClick={handleVoidClick}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 0,
        background: `rgb(${r * 255}, ${g * 255}, ${b * 255})`,
        overflow: 'hidden',
        cursor: isDragging ? 'grabbing' : 'grab',
        touchAction: 'none',
      }}
    >
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        style={{ display: 'block' }}
        preserveAspectRatio="xMidYMid slice"
        viewBox={`0 0 ${viewport.width || 800} ${viewport.height || 460}`}
      >
        <g transform={`translate(${translate.x + (viewport.width || 800) / 2}, ${translate.y + (viewport.height || 460) / 2}) scale(${scale})`}>
          {rings?.map((ring, i) => (
            <circle
              key={`ring-${i}`}
              cx={ring.x}
              cy={-ring.y}
              r={ring.r}
              fill="none"
              stroke={theme === 'dark' ? 'rgb(140,166,230)' : 'rgb(90,107,153)'}
              strokeOpacity={theme === 'dark' ? 0.18 : 0.25}
              strokeWidth={1 / scale}
            />
          ))}
          {edgeList.map(({ edge, source, target }) => {
            const [er, eg, eb] = getEdgeColor(edge.kind, theme)
            return (
              <line
                key={edge.id}
                x1={source.x}
                y1={-source.y}
                x2={target.x}
                y2={-target.y}
                stroke={`rgb(${er}, ${eg}, ${eb})`}
                strokeOpacity={0.4}
                strokeWidth={1 / scale}
              />
            )
          })}
          {nodes.map((node) => {
            const [nr, ng, nb] = node.tint ?? getNodeColor(node.kind, theme, node.tier)
            const isSelected = node.id === selectedId
            const isHovered = node.id === hoveredId
            const concealed = !!node.hidden && !isSelected && scale < 1.5
            const focusDim = !!selectedId && (selectedId.startsWith('browse-v-') || selectedId.startsWith('browse-sat-')) && node.id.startsWith('browse-v-') && !isSelected ? 0.45 : 1
            // Markers live in a counter-scaled group: positions track the
            // field zoom, but dots, hit targets, and labels keep a constant
            // screen size (the 3D Html labels' behavior). Zooming out never
            // shrinks text to specks.
            const radius = Math.max(3.5, Math.sqrt(node.size) * 1.1) * (isSelected ? 1.25 : isHovered ? 1.15 : 1)
            const showLabel = isSelected || isHovered || labelIds.has(node.id)
            return (
              <g
                key={node.id}
                // World space is +Y-up (Three.js convention); SVG is +Y-down.
                // Negate Y at render or the version cross draws upside-down.
                transform={`translate(${node.x}, ${-node.y})`}
                onClick={handleNodeClick(node.id)}
                onMouseEnter={handleNodeEnter(node.id)}
                onMouseLeave={handleNodeLeave}
                opacity={concealed ? 0 : focusDim}
                style={{ cursor: 'pointer', pointerEvents: concealed || node.id === 'browse-pad' ? 'none' : 'auto' }}
              >
                <g transform={`scale(${1 / scale})`}>
                  <circle r={Math.max(radius * 2, 11)} fill="rgba(0,0,0,0)" stroke="none" />
                  <circle r={radius} fill={`rgb(${nr}, ${ng}, ${nb})`} stroke={isSelected ? (theme === 'dark' ? '#f2d78a' : '#a97b1f') : 'white'} strokeWidth={isSelected ? 2 : 0.5} strokeOpacity={0.8} />
                  {showLabel && (
                    <text
                      y={radius + 13}
                      textAnchor="middle"
                      fill={theme === 'dark' ? '#e8e0cd' : '#3c2d14'}
                      stroke={theme === 'dark' ? 'rgba(10,10,16,0.85)' : 'rgba(250,246,235,0.92)'}
                      strokeWidth={3}
                      paintOrder="stroke"
                      fontSize={11}
                      fontWeight={600}
                      style={{ pointerEvents: 'none' }}
                    >
                      {node.label}
                      {node.labelSub && (
                        <tspan x={0} dy={12} fontSize={9} fontWeight={500}>
                          {node.labelSub}
                        </tspan>
                      )}
                    </text>
                  )}
                </g>
              </g>
            )
          })}
        </g>
      </svg>
      <div
        style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', flexDirection: 'column', gap: 6, zIndex: 2 }}
        onClick={(e) => e.stopPropagation()}
      >
        {([
          ['+', 'Zoom in', 1.25],
          ['−', 'Zoom out', 1 / 1.25],
        ] as const).map(([glyph, label, factor]) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            onClick={() => {
              const s0 = scaleRef.current
              const s1 = Math.max(0.2, Math.min(64, s0 * factor))
              const k = s1 / s0
              const t0 = translateRef.current
              setTranslate({ x: t0.x * k, y: t0.y * k })
              setScale(s1)
            }}
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              border: `1px solid ${theme === 'dark' ? 'rgba(232,217,176,0.3)' : 'rgba(120,90,40,0.35)'}`,
              background: theme === 'dark' ? 'rgba(20,18,14,0.75)' : 'rgba(250,246,235,0.85)',
              color: theme === 'dark' ? '#e8d9b0' : '#6b5320',
              fontSize: 16,
              cursor: 'pointer',
            }}
          >
            {glyph}
          </button>
        ))}
        <button
          type="button"
          aria-label="Reset view"
          onClick={fitView}
          style={{
            width: 32,
            height: 32,
            borderRadius: 8,
            border: `1px solid ${theme === 'dark' ? 'rgba(232,217,176,0.3)' : 'rgba(120,90,40,0.35)'}`,
            background: theme === 'dark' ? 'rgba(20,18,14,0.75)' : 'rgba(250,246,235,0.85)',
            color: theme === 'dark' ? '#e8d9b0' : '#6b5320',
            fontSize: 16,
            cursor: 'pointer',
          }}
        >
          ⤾
        </button>
      </div>
      {(cardNode && dismissedCardId !== cardNode.id) || peekNode || dockExtra ? (
        <div className="star-card-stack">
          {cardNode && dismissedCardId !== cardNode.id && (
            <div
              className="star-card-dock"
              onPointerEnter={() => hover2d(cardNode.id)}
              onPointerMove={() => hover2d(cardNode.id)}
              onPointerLeave={() => hover2d(null)}
            >
              <NodeCard
                node={cardNode}
                theme={theme}
                onOpenVerse={onOpenVerse}
                onClose={() => setDismissedCardId(cardNode.id)}
                enterLabel={enterLabelFor?.(cardNode)}
                onEnter={onEnterNode ? () => onEnterNode(cardNode.id) : undefined}
                extra={cardExtraFor?.(cardNode)}
                onSelect={onSelect}
              />
            </div>
          )}
          {dockExtra}
          {peekNode && (
            <div
              className="star-card-peek"
              onPointerEnter={() => hover2d(peekNode.id)}
              onPointerMove={() => hover2d(peekNode.id)}
              onPointerLeave={() => hover2d(null)}
            >
              <NodeCard
                node={peekNode}
                theme={theme}
                onOpenVerse={onOpenVerse}
                onClose={() => hover2d(null)}
                enterLabel={enterLabelFor?.(peekNode)}
                onEnter={onEnterNode ? () => onEnterNode(peekNode.id) : undefined}
                extra={cardExtraFor?.(peekNode)}
                onSelect={onSelect}
              />
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

function NetworkThreeScene(props: NetworkThreeSceneProps) {
  // One 2D renderer for every degraded path — the preference logic lives
  // in skyMode.ts so consumers (per-renderer view tunes) agree with it.
  const [useFallback, setUseFallback] = useState(is2dSkyPreferred)

  useEffect(() => {
    setUseFallback(is2dSkyPreferred())
  }, [])

  if (useFallback) {
    return <Network2DFallback {...props} />
  }

  return <Network3DScene {...props} />
}

export default React.memo(NetworkThreeScene, (prev, next) => {
  // Callbacks must compare too — an unwatched prop can silently trap a stale
  // closure, making taps hit old selection state (select acting as deselect).
  return (
    prev.nodes === next.nodes &&
    prev.edges === next.edges &&
    prev.focus === next.focus &&
    prev.fitIds === next.fitIds &&
    prev.selectedId === next.selectedId &&
    prev.paths === next.paths &&
    prev.rings === next.rings &&
    prev.transition === next.transition &&
    prev.dockExtra === next.dockExtra &&
    prev.theme === next.theme &&
    prev.onSelect === next.onSelect &&
    prev.onHoverNode === next.onHoverNode &&
    prev.onZoomEscape === next.onZoomEscape &&
    prev.onViewChange2d === next.onViewChange2d &&
    prev.onCameraChange === next.onCameraChange &&
    prev.onOpenVerse === next.onOpenVerse &&
    prev.enterLabelFor === next.enterLabelFor &&
    prev.onEnterNode === next.onEnterNode &&
    prev.viewTune === next.viewTune &&
    prev.cardExtraFor === next.cardExtraFor
  )
})
