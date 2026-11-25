import { getMapStyle } from './mapStyles'

export type MapBaseLayer = 'antique' | 'roadmap' | 'satellite'

export const BASE_LAYERS: { id: MapBaseLayer; label: string }[] = [
  { id: 'antique', label: 'Antique' },
  { id: 'roadmap', label: 'Modern' },
  { id: 'satellite', label: 'Satellite' },
]

export function getMapOptions(
  base: MapBaseLayer,
  theme: 'dark' | 'light',
  pitchBlack = false,
): google.maps.MapOptions {
  const isSatellite = base === 'satellite'
  const isAntique = base === 'antique'
  return {
    // Plain string ids — no dependency on the `google` global, so callers
    // can build options before the Maps script finishes loading.
    mapTypeId: (isSatellite ? 'satellite' : 'roadmap') as google.maps.MapTypeId,
    styles: isAntique ? getMapStyle(theme, pitchBlack) : [],
    disableDefaultUI: true,
    // Gestures still zoom — the ± buttons were removed in favor of the
    // in-app reset-view control.
    zoomControl: false,
    clickableIcons: false,
    gestureHandling: 'greedy',
  }
}

export function isTileLayer(base: MapBaseLayer) {
  return base === 'antique' || base === 'roadmap'
}
