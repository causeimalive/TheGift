// Sky render mode override — lets a fast machine simulate what a low-spec
// device gets, so usability can be tested without needing the hardware.
// '2d' forces the no-WebGL DOM sky; 'low3d' pins the 3D scene at the low
// tier (and disables the FPS governor's step-ups); 'auto' is the normal
// detection path. Read once at scene mount — changes apply on reload.
//
// The WebGL probe lives here (not in NetworkThreeScene) so Settings can
// show the device report without pulling in the lazy 3D chunk.
export type SkyMode = 'auto' | 'low3d' | '2d'
export const SKY_MODE_KEY = 'ric-sky-mode'

export function getSkyMode(): SkyMode {
  try {
    const v = localStorage.getItem(SKY_MODE_KEY)
    return v === 'low3d' || v === '2d' ? v : 'auto'
  } catch {
    return 'auto'
  }
}

export function setSkyMode(mode: SkyMode): void {
  try {
    localStorage.setItem(SKY_MODE_KEY, mode)
  } catch {
    // storage unavailable — mode just won't persist
  }
}

// One-shot WebGL probe: availability plus whether the GPU is a software
// rasterizer (SwiftShader/llvmpipe/ANGLE "basic"). Software-GL machines
// can run the scene but only at the low tier — starting them at 'high'
// means seconds of jank before the governor catches up, and on some
// drivers produces artifact renders instead of a clean scene.
export type WebGLProbe = { ok: boolean; software: boolean; renderer: string }
let webglProbeCache: WebGLProbe | null = null
export function probeWebGL(): WebGLProbe {
  if (webglProbeCache) return webglProbeCache
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2') || c.getContext('webgl')
    if (!gl) return (webglProbeCache = { ok: false, software: false, renderer: '' })
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''
    webglProbeCache = { ok: true, software: /swiftshader|llvmpipe|software|basic render|microsoft basic/i.test(renderer), renderer }
    return webglProbeCache
  } catch {
    return (webglProbeCache = { ok: false, software: false, renderer: '' })
  }
}

// Human-readable hardware summary for the Settings → Data card — lets a
// user on an unfamiliar machine read back exactly what the sky detects
// (GPU string, cores, RAM) without opening DevTools.
export function getSkyDeviceReport(): string {
  const probe = probeWebGL()
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 0 : 0
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 0
  const gpu = probe.renderer || (probe.ok ? 'GPU (name hidden)' : 'no WebGL')
  const gl = probe.ok ? (probe.software ? 'software rasterizer' : 'hardware WebGL') : 'unavailable'
  return `${gpu} · ${cores || '?'} cores · ${mem ? `${mem}GB` : '?GB'} · ${gl}`
}

// Shared low-spec heuristic for heavy surfaces (the map): thin CPU/RAM,
// a software rasterizer, or no WebGL at all. The 2D simulation override
// counts too, so testing mode degrades every heavy surface at once.
export function isLowSpecDevice(): boolean {
  if (getSkyMode() === '2d') return true
  if (typeof navigator === 'undefined') return false
  const cores = navigator.hardwareConcurrency ?? 8
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8
  const probe = probeWebGL()
  return cores <= 4 || mem <= 4 || probe.software || !probe.ok
}

// Which sky renderer is active — single source of truth used by the scene
// wrapper AND by consumers that key per-renderer state (view tunes).
// '2d' forces 2D, 'low3d' forces 3D; auto falls back on missing WebGL,
// thin CPU/RAM, or reduced-motion.
export function is2dSkyPreferred(): boolean {
  const mode = getSkyMode()
  if (mode === '2d') return true
  if (mode === 'low3d') return false
  if (typeof navigator === 'undefined') return false
  const cores = navigator.hardwareConcurrency ?? 8
  const mem = (navigator as { deviceMemory?: number }).deviceMemory ?? 8
  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  return !probeWebGL().ok || cores <= 4 || mem <= 4 || reduced
}
