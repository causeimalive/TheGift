export const STANDARD_LIGHT_MAP_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: 'geometry', stylers: [{ color: '#f4ead7' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#fff8eb' }, { weight: 2 }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#4a3e2f' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#93836b' }, { weight: 0.8 }] },
  { featureType: 'administrative.country', elementType: 'labels.text.fill', stylers: [{ color: '#635646' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#6b5b49' }] },
  { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: '#f0e3ce' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#f7f0e3' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#e8ddc9' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#e1d7bf' }, { visibility: 'on' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#d0c1aa' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#6d665d' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#b9a483' }] },
  { featureType: 'road.local', elementType: 'geometry', stylers: [{ color: '#e4d8c8' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#a4bcc3' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#506b72' }] },
]

// A dark map tuned to match the app's dark-mode header search bar, which uses
// color-mix(in srgb, var(--bg) 28%, var(--surface)) ≈ #161a20.
// All map colors are derived from that same neutral gray family.
export const STANDARD_DARK_MAP_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: 'geometry', stylers: [{ color: '#161a20' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#161a20' }, { weight: 2.4 }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#bcc2c9' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#3a4148' }] },
  { featureType: 'administrative.country', elementType: 'labels.text.fill', stylers: [{ color: '#c8ced5' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.neighborhood', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#aeb4bc' }] },
  { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: '#181c22' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#1a1f26' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#13171d' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#181d24' }, { visibility: 'on' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#222830' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#b2b8c0' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#1c2229' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#282e36' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0e1216' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#6e747c' }] },
]

// Pitch-black variant for the app's 'black' (OLED) theme — same feature
// hierarchy as the standard dark map, pushed toward true black.
export const PITCH_BLACK_MAP_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: 'geometry', stylers: [{ color: '#08090c' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#08090c' }, { weight: 2.4 }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9ba1ab' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#22262d' }] },
  { featureType: 'administrative.country', elementType: 'labels.text.fill', stylers: [{ color: '#a8aeb8' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.neighborhood', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#9096a0' }] },
  { featureType: 'landscape', elementType: 'geometry', stylers: [{ color: '#0a0c10' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#0c0f14' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#07090c' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#0b0e13' }, { visibility: 'on' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#14181e' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#8d939c' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#10141a' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#1a1f26' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#05070a' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#565c64' }] },
]

export type ThemeMode = 'dark' | 'light'

export function getMapStyle(theme: ThemeMode, pitchBlack = false): google.maps.MapTypeStyle[] {
  if (theme === 'light') return STANDARD_LIGHT_MAP_STYLE
  // Prefer the explicit flag — the DOM dataset is only a fallback, since a
  // child's setOptions effect can run before the parent writes it.
  if (pitchBlack || (typeof document !== 'undefined' && document.documentElement.dataset.theme === 'black')) {
    return PITCH_BLACK_MAP_STYLE
  }
  return STANDARD_DARK_MAP_STYLE
}
