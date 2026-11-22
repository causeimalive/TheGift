import type { CSSProperties } from 'react'
import { OverlayView } from '@react-google-maps/api'

type MapPulseProps = {
  position: { lat: number; lng: number }
  color?: string
}

// The marker persists once it lands — a solid dot with a slow breathing halo
// keeps the focused location pinned until another place is selected (the
// parent's key swap replays the arrival burst at the new spot).
export default function MapPulse({ position, color = '#d7be7d' }: MapPulseProps) {
  return (
    <OverlayView position={position} mapPaneName="floatPane">
      <div className="map-pulse" style={{ '--pulse-color': color } as CSSProperties}>
        <span className="map-pulse-ring" />
        <span className="map-pulse-ring map-pulse-ring-2" />
        <span className="map-pulse-ring map-pulse-ring-3" />
        <span className="map-pulse-halo" />
        <span className="map-pulse-dot" />
      </div>
    </OverlayView>
  )
}
