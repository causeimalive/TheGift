import { useEffect, useRef } from 'react'
import { useGoogleMap } from '@react-google-maps/api'
import { MarkerClusterer, SuperClusterAlgorithm } from '@googlemaps/markerclusterer'
import type { Place } from './types'

type MapMarkersProps = {
  places: Place[]
  palette: {
    markerDefault: string
    markerRelevant: string
    markerActive: string
    markerStroke: string
    markerActiveStroke: string
  }
  theme: 'dark' | 'light'
  relevantIds: Set<string>
  activePlaceId?: string
  onSelect: (id: string) => void
  /** Right-click on a place marker — screen coords for a context menu. */
  onPlaceContext?: (id: string, x: number, y: number) => void
  modernNames?: boolean
}

// Matches SuperClusterAlgorithm's maxZoom below: once the map is at or past
// this zoom, SuperCluster won't split a cluster any further, so zooming in
// again can't reveal more structure and we fall back to spiderfying instead.
const CLUSTER_MAX_ZOOM = 16
const CLUSTER_ZOOM_STEP = 3

type MarkerVisualState = 'default' | 'relevant' | 'active'

function markerVisual(active: boolean, relevant: boolean): MarkerVisualState {
  return active ? 'active' : relevant ? 'relevant' : 'default'
}

// Medallion-style markers: an inked ring around a colored disc with a center
// pip, so a dot reads as a designed waypoint rather than a flat circle. SVG
// data-URIs keep markers on the fast canvas path (no DOM nodes per marker)
// and are cached per state×scale so animation frames reuse identical icons.
const markerIconCache = new Map<string, google.maps.Icon>()

function buildMarkerIcon(state: MarkerVisualState, palette: MapMarkersProps['palette'], scaleK = 1) {
  const key = `${state}:${scaleK.toFixed(3)}`
  const cached = markerIconCache.get(key)
  if (cached) return cached

  const baseR = state === 'active' ? 10 : state === 'relevant' ? 7.5 : 5.5
  const r = baseR * scaleK
  const pad = state === 'active' ? 9 : 5
  const size = Math.ceil((r + pad) * 2)
  const c = size / 2

  const fill = state === 'active' ? palette.markerActive : state === 'relevant' ? palette.markerRelevant : palette.markerDefault
  const stroke = state === 'active' ? palette.markerActiveStroke : palette.markerStroke
  const sw = state === 'active' ? 2.4 : 1.6
  // Center pip always uses the dark ink stroke so it contrasts against every
  // fill in both themes (the active stroke is pale cream).
  const pip = palette.markerStroke

  const halo =
    state === 'active'
      ? `<circle cx="${c}" cy="${c}" r="${(r + 5.5).toFixed(2)}" fill="none" stroke="${fill}" stroke-opacity="0.45" stroke-width="1.6"/>` +
        `<circle cx="${c}" cy="${c}" r="${(r + 2.75).toFixed(2)}" fill="none" stroke="${fill}" stroke-opacity="0.25" stroke-width="1"/>`
      : ''

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    halo +
    `<circle cx="${c}" cy="${c}" r="${r.toFixed(2)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>` +
    `<circle cx="${c}" cy="${c}" r="${(r * 0.34).toFixed(2)}" fill="${pip}"/>` +
    `</svg>`

  const icon: google.maps.Icon = {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(size, size),
    anchor: new google.maps.Point(c, c),
  }
  markerIconCache.set(key, icon)
  return icon
}

// Selection pop — the active marker springs in with an overshoot instead of
// snapping between icon sizes. Steps land back on scale 1 exactly.
const POP_SCALES = [0.55, 0.82, 1.02, 1.18, 1.24, 1.18, 1.08, 1.0]
const POP_FRAME_MS = 44

function getZIndex(active: boolean, relevant: boolean) {
  return active ? 100 : relevant ? 50 : 10
}

// Google's legacy Marker API only uses fast canvas-based ("optimized")
// rendering when a marker has no text `label`; any labeled marker falls
// back to a real DOM element that has to be repositioned by JS on every
// pan/zoom frame. Cluster bubbles previously used icon+label together,
// which forced every visible cluster into that slow path. Baking the count
// directly into an SVG icon keeps clusters on the fast canvas path too.
const clusterIconCache = new Map<string, google.maps.Icon>()

function buildClusterIcon(count: number, theme: 'dark' | 'light') {
  const cacheKey = `${theme}:${count}`
  const cached = clusterIconCache.get(cacheKey)
  if (cached) return cached

  const radius = 20 + Math.min(count / 8, 16)
  const size = Math.ceil(radius * 2 + 4)
  const center = size / 2

  const isDark = theme === 'dark'
  let fill: string
  let stroke: string
  let textColor: string
  if (count < 10) {
    fill = isDark ? '#3e4d5e' : '#dcc69a'
    stroke = isDark ? '#90a4bc' : '#a68f65'
    textColor = isDark ? '#f2f6fa' : '#2a2a2a'
  } else if (count < 50) {
    fill = isDark ? '#2e3a4a' : '#c9a66b'
    stroke = isDark ? '#7d8fa3' : '#8c7349'
    textColor = isDark ? '#e8edf2' : '#2a2a2a'
  } else {
    fill = isDark ? '#1b2532' : '#a8824f'
    stroke = isDark ? '#5c738f' : '#7c6239'
    textColor = isDark ? '#ffffff' : '#1a1a1a'
  }

  const fontSize = Math.max(10, Math.min(16, radius * 0.42))
  const label = count > 999 ? '999+' : count.toString()

  const strokeWidth = count >= 50 ? 2 : 1.5
  const innerR = radius - 4.5
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${center}" cy="${center + 1.5}" r="${radius}" fill="${isDark ? '#000' : '#3d2f18'}" fill-opacity="${isDark ? 0.45 : 0.18}"/>` +
    `<circle cx="${center}" cy="${center}" r="${radius}" fill="${fill}" fill-opacity="0.82" stroke="${stroke}" stroke-width="${strokeWidth}"/>` +
    `<circle cx="${center}" cy="${center}" r="${innerR}" fill="none" stroke="${stroke}" stroke-opacity="0.35" stroke-width="1"/>` +
    `<text x="50%" y="52%" text-anchor="middle" dominant-baseline="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${fontSize}" font-weight="600" fill="${textColor}">${label}</text>` +
    `</svg>`

  const icon: google.maps.Icon = {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new google.maps.Size(size, size),
    anchor: new google.maps.Point(center, center),
  }
  clusterIconCache.set(cacheKey, icon)
  return icon
}

function metersPerPixel(lat: number, zoom: number) {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom)
}

function haversineMeters(a: google.maps.LatLng, b: google.maps.LatLng) {
  const R = 6371000
  const lat1 = (a.lat() * Math.PI) / 180
  const lat2 = (b.lat() * Math.PI) / 180
  const dLat = lat2 - lat1
  const dLng = ((b.lng() - a.lng()) * Math.PI) / 180
  const sinDLat = Math.sin(dLat / 2)
  const sinDLng = Math.sin(dLng / 2)
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng
  return 2 * R * Math.asin(Math.sqrt(h))
}

// Compass bearing (radians, 0 = north, clockwise positive) from a to b.
function bearingRadians(a: google.maps.LatLng, b: google.maps.LatLng) {
  const lat1 = (a.lat() * Math.PI) / 180
  const lat2 = (b.lat() * Math.PI) / 180
  const dLng = ((b.lng() - a.lng()) * Math.PI) / 180
  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return Math.atan2(y, x)
}

// Offset a lat/lng by a distance (meters) along a compass bearing (radians).
function offsetLatLng(center: google.maps.LatLng, bearing: number, meters: number) {
  const dLat = (meters * Math.cos(bearing)) / 111320
  const dLng = (meters * Math.sin(bearing)) / (111320 * Math.cos((center.lat() * Math.PI) / 180))
  return new google.maps.LatLng(center.lat() + dLat, center.lng() + dLng)
}

type SpiderfyState = {
  key: string
  lines: google.maps.Polyline[]
  markers: google.maps.Marker[]
  clickListener: google.maps.MapsEventListener
  zoomListener: google.maps.MapsEventListener
  dragListener: google.maps.MapsEventListener
  rafId: number
}

// Lat/lng lerp — only used across the few dozen pixels of a spiderfy fan,
// where a straight interpolation is indistinguishable from a great-circle.
function lerpLatLng(a: google.maps.LatLng, b: google.maps.LatLng, t: number) {
  return new google.maps.LatLng(a.lat() + (b.lat() - a.lat()) * t, a.lng() + (b.lng() - a.lng()) * t)
}

function easeOutBack(t: number) {
  const c = 1.7
  const u = t - 1
  return 1 + (c + 1) * u * u * u + c * u * u
}

function MapMarkers({
  places,
  palette,
  theme,
  relevantIds,
  activePlaceId,
  onSelect,
  onPlaceContext,
  modernNames,
}: MapMarkersProps) {
  const map = useGoogleMap()
  const markersRef = useRef<Map<string, google.maps.Marker>>(new Map())
  const clustererRef = useRef<MarkerClusterer | null>(null)
  const popTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const prevActiveRef = useRef<string | undefined>(undefined)
  const spiderfyRef = useRef<SpiderfyState | null>(null)

  const onSelectRef = useRef(onSelect)
  const onPlaceContextRef = useRef(onPlaceContext)
  const activePlaceIdRef = useRef(activePlaceId)
  const relevantIdsRef = useRef(relevantIds)

  onSelectRef.current = onSelect
  onPlaceContextRef.current = onPlaceContext
  activePlaceIdRef.current = activePlaceId
  relevantIdsRef.current = relevantIds

  useEffect(() => {
    if (!map || !places.length) return

    const collapseSpiderfy = () => {
      const s = spiderfyRef.current
      if (!s) return
      s.lines.forEach((l) => l.setMap(null))
      s.markers.forEach((m) => {
        google.maps.event.clearInstanceListeners(m)
        m.setMap(null)
      })
      cancelAnimationFrame(s.rafId)
      google.maps.event.removeListener(s.clickListener)
      google.maps.event.removeListener(s.zoomListener)
      google.maps.event.removeListener(s.dragListener)
      spiderfyRef.current = null
    }

    const spiderfy = (
      clusterMap: google.maps.Map,
      center: google.maps.LatLng,
      clusterMarkers: google.maps.Marker[],
      key: string,
    ) => {
      const zoom = clusterMap.getZoom() ?? 6
      const mpp = metersPerPixel(center.lat(), zoom)
      const count = clusterMarkers.length
      const minVisiblePixels = Math.min(70, 22 + count * 5)
      const maxVisiblePixels = 90
      const clusterIcon = buildClusterIcon(count, theme)
      const clusterRadiusPx = Math.max(0, ((clusterIcon.scaledSize as google.maps.Size).width ?? 0) / 2 - 2)
      const clusterRadiusMeters = clusterRadiusPx * mpp
      const lines: google.maps.Polyline[] = []
      const satellites: google.maps.Marker[] = []

      // Use each marker's true bearing/distance from the cluster center so
      // the fanned-out dots point toward their real relative location.
      // Markers that share (near) identical coordinates have no meaningful
      // bearing, so they're spaced evenly among themselves as a fallback.
      const EPSILON_METERS = 0.5
      const withGeometry = clusterMarkers.map((marker) => {
        const pos = marker.getPosition() ?? center
        const distanceMeters = haversineMeters(center, pos)
        return { marker, pos, distanceMeters }
      })
      const zeroDistance = withGeometry.filter((w) => w.distanceMeters <= EPSILON_METERS)
      const bearingById = new Map<google.maps.Marker, number>()
      withGeometry.forEach((w) => {
        if (w.distanceMeters > EPSILON_METERS) {
          bearingById.set(w.marker, bearingRadians(center, w.pos))
        }
      })
      zeroDistance.forEach((w, i) => {
        bearingById.set(w.marker, (2 * Math.PI * i) / zeroDistance.length)
      })

      const targets: { satellite: google.maps.Marker; line: google.maps.Polyline; lineStart: google.maps.LatLng; satPos: google.maps.LatLng }[] = []

      withGeometry.forEach(({ marker: original, distanceMeters }) => {
        const bearing = bearingById.get(original) ?? 0
        const actualPixels = distanceMeters / mpp
        const radiusPixels = Math.min(maxVisiblePixels, Math.max(minVisiblePixels, actualPixels))
        const satPos = offsetLatLng(center, bearing, radiusPixels * mpp)

        const lineStart = offsetLatLng(center, bearing, clusterRadiusMeters)
        const line = new google.maps.Polyline({
          map: clusterMap,
          path: [lineStart, lineStart],
          strokeColor: theme === 'dark' ? '#7d8fa3' : '#8c7349',
          strokeOpacity: 0.45,
          strokeWeight: 1,
          zIndex: 900,
        })
        lines.push(line)

        const placeId = (original as any).__placeId as string | undefined
        const satellite = new google.maps.Marker({
          map: clusterMap,
          position: center,
          title: original.getTitle() ?? undefined,
          icon: original.getIcon() as any,
          zIndex: 950,
        })
        satellite.addListener('click', () => {
          if (placeId) onSelectRef.current(placeId)
        })
        satellites.push(satellite)
        targets.push({ satellite, line, lineStart, satPos })
      })

      // Fan-out: satellites spring from the cluster center along their leader
      // lines with a light stagger, so the cluster visibly unpacks.
      const FAN_MS = 320
      const STAGGER_MS = 22
      const fanStart = performance.now()
      let rafId = 0
      const fan = (now: number) => {
        const elapsed = now - fanStart
        let done = true
        targets.forEach((t, i) => {
          const local = Math.min(1, Math.max(0, (elapsed - i * STAGGER_MS) / FAN_MS))
          if (local < 1) done = false
          const k = local <= 0 ? 0 : local >= 1 ? 1 : easeOutBack(local)
          const pos = lerpLatLng(center, t.satPos, k)
          t.satellite.setPosition(pos)
          t.line.setPath([t.lineStart, pos])
        })
        if (!done && spiderfyRef.current?.key === key) {
          rafId = requestAnimationFrame(fan)
        } else if (done && spiderfyRef.current) {
          targets.forEach((t) => {
            t.satellite.setPosition(t.satPos)
            t.line.setPath([t.lineStart, t.satPos])
          })
        }
      }
      rafId = requestAnimationFrame(fan)

      const clickListener = clusterMap.addListener('click', collapseSpiderfy)
      const zoomListener = clusterMap.addListener('zoom_changed', collapseSpiderfy)
      const dragListener = clusterMap.addListener('dragstart', collapseSpiderfy)

      spiderfyRef.current = { key, lines, markers: satellites, clickListener, zoomListener, dragListener, rafId }
    }

    const clusterer = new MarkerClusterer({
      map,
      algorithm: new SuperClusterAlgorithm({ radius: 64, maxZoom: CLUSTER_MAX_ZOOM, minPoints: 3 }),
      onClusterClick: (_event, cluster, clusterMap) => {
        const clusterMarkers = (cluster as any).markers as google.maps.Marker[] | undefined
        const clusterCount = clusterMarkers?.length ?? cluster.count
        const center = cluster.position
        const key = `${center.lat().toFixed(5)},${center.lng().toFixed(5)},${clusterCount}`
        const currentZoom = clusterMap.getZoom() ?? 6

        const wasSpiderfied = spiderfyRef.current?.key === key
        collapseSpiderfy()
        if (wasSpiderfied) return

        // Once SuperCluster can't split this cluster any further (we're at
        // its maxZoom), zooming in again would do nothing to reveal the
        // individual places, so fan them out around the cluster instead.
        if (currentZoom >= CLUSTER_MAX_ZOOM && clusterMarkers && clusterMarkers.length > 1) {
          spiderfy(clusterMap, center, clusterMarkers, key)
          return
        }

        // Otherwise, zoom in toward the cluster so it breaks apart into its
        // sub-clusters or individual place markers.
        const targetZoom = Math.min(CLUSTER_MAX_ZOOM, currentZoom + CLUSTER_ZOOM_STEP)
        const bounds = cluster.bounds
        if (bounds && !bounds.getSouthWest().equals(bounds.getNorthEast())) {
          clusterMap.fitBounds(bounds, 64)
          google.maps.event.addListenerOnce(clusterMap, 'idle', () => {
            const zoomAfterFit = clusterMap.getZoom()
            if (zoomAfterFit == null || zoomAfterFit < targetZoom) {
              clusterMap.setZoom(targetZoom)
            }
          })
        } else {
          clusterMap.panTo(center)
          clusterMap.setZoom(targetZoom)
        }
      },
      renderer: {
        render: (cluster: { count: number; position: google.maps.LatLng }) => {
          const clusterMarkers = (cluster as any).markers as google.maps.Marker[] | undefined
          const clusterCount = clusterMarkers?.length ?? cluster.count
          return new google.maps.Marker({
            position: cluster.position,
            icon: buildClusterIcon(clusterCount, theme),
            zIndex: 800,
            optimized: true,
          })
        },
      } as any,
    })
    clustererRef.current = clusterer

    const newMarkers = new Map<string, google.maps.Marker>()
    const listeners: google.maps.MapsEventListener[] = []
    for (const place of places) {
      const active = place.id === activePlaceIdRef.current
      const relevant = relevantIdsRef.current.has(place.id)
      const marker = new google.maps.Marker({
        position: { lat: place.lat, lng: place.lng },
        title: modernNames && place.modernName ? `${place.name} · ${place.modernName}` : place.name,
        icon: buildMarkerIcon(markerVisual(active, relevant), palette),
        zIndex: getZIndex(active, relevant),
        optimized: true,
        cursor: 'pointer',
      })
      ;(marker as any).__placeId = place.id
      listeners.push(marker.addListener('click', () => onSelectRef.current(place.id)))
      // Hover grow — the dot swells a touch under the pointer so it reads as
      // interactive before the click lands.
      listeners.push(
        marker.addListener('mouseover', () => {
          if (place.id === activePlaceIdRef.current) return
          marker.setIcon(buildMarkerIcon(markerVisual(false, relevantIdsRef.current.has(place.id)), palette, 1.3))
        }),
      )
      listeners.push(
        marker.addListener('mouseout', () => {
          if (place.id === activePlaceIdRef.current) return
          marker.setIcon(buildMarkerIcon(markerVisual(false, relevantIdsRef.current.has(place.id)), palette))
        }),
      )
      listeners.push(
        marker.addListener('rightclick', (e: google.maps.MapMouseEvent) => {
          const de = e.domEvent as MouseEvent | undefined
          de?.preventDefault()
          onPlaceContextRef.current?.(place.id, de?.clientX ?? 0, de?.clientY ?? 0)
        }),
      )
      newMarkers.set(place.id, marker)
    }
    markersRef.current = newMarkers

    // Only hand visible markers to the clusterer. Off-screen places keep
    // their lightweight Marker instances but don't enter layout/draw work;
    // an idle sync adds/removes deltas as the user pans and zooms.
    let viewportIds = new Set<string>()
    const syncViewport = () => {
      const bounds = map.getBounds()
      if (!bounds) {
        clusterer.addMarkers(Array.from(newMarkers.values()))
        return
      }
      const ne = bounds.getNorthEast()
      const sw = bounds.getSouthWest()
      const latPad = Math.abs(ne.lat() - sw.lat()) * 0.2
      const lngPad = Math.abs(ne.lng() - sw.lng()) * 0.2
      const nextIds = new Set(
        places
          .filter(
            (place) =>
              place.lat <= ne.lat() + latPad &&
              place.lat >= sw.lat() - latPad &&
              place.lng <= ne.lng() + lngPad &&
              place.lng >= sw.lng() - lngPad,
          )
          .map((place) => place.id),
      )
      const remove = [...viewportIds].filter((id) => !nextIds.has(id)).map((id) => newMarkers.get(id)!).filter(Boolean)
      const add = [...nextIds].filter((id) => !viewportIds.has(id)).map((id) => newMarkers.get(id)!).filter(Boolean)
      if (remove.length) clusterer.removeMarkers(remove, true)
      if (add.length) clusterer.addMarkers(add, true)
      if (remove.length || add.length) (clusterer as unknown as { render: () => void }).render()
      viewportIds = nextIds
    }
    const idleListener = map.addListener('idle', syncViewport)
    syncViewport()

    return () => {
      collapseSpiderfy()
      if (popTimerRef.current) clearInterval(popTimerRef.current)
      google.maps.event.removeListener(idleListener)
      listeners.forEach((l) => l.remove())
      clusterer.clearMarkers()
      ;(clusterer as any).setMap(null)
      newMarkers.forEach((m) => m.setMap(null))
      markersRef.current = new Map()
      clustererRef.current = null
    }
  }, [map, places, palette, theme, modernNames])

  useEffect(() => {
    if (!markersRef.current.size) return
    markersRef.current.forEach((marker, id) => {
      const active = id === activePlaceIdRef.current
      const relevant = relevantIds.has(id)
      marker.setIcon(buildMarkerIcon(markerVisual(active, relevant), palette))
      marker.setZIndex(getZIndex(active, relevant))
    })
  }, [relevantIds, palette])

  useEffect(() => {
    if (!markersRef.current.size) return
    const update = (id: string | undefined) => {
      if (!id) return
      const marker = markersRef.current.get(id)
      if (!marker) return
      const active = id === activePlaceId
      const relevant = relevantIdsRef.current.has(id)
      // The pop animation owns the incoming active marker's icon — setting it
      // here would flash the full-size state before frame one shrinks it.
      if (!active) marker.setIcon(buildMarkerIcon(markerVisual(false, relevant), palette))
      marker.setZIndex(getZIndex(active, relevant))
    }
    update(prevActiveRef.current)
    update(activePlaceId)
  }, [activePlaceId, palette])

  // Selection pop — step the icon scale through an overshoot curve so the
  // marker springs into its active state instead of snapping. Replaces the
  // old BOUNCE: a pop keeps the pin anchored while still saying "you're here".
  useEffect(() => {
    if (popTimerRef.current) {
      clearInterval(popTimerRef.current)
      popTimerRef.current = null
    }
    const previous = prevActiveRef.current
    if (previous && previous !== activePlaceId) {
      const prev = markersRef.current.get(previous)
      if (prev) {
        prev.setIcon(buildMarkerIcon(markerVisual(false, relevantIdsRef.current.has(previous)), palette))
      }
    }
    prevActiveRef.current = activePlaceId
    if (!activePlaceId) return
    const marker = markersRef.current.get(activePlaceId)
    if (!marker) return
    let frame = 0
    popTimerRef.current = setInterval(() => {
      if (frame >= POP_SCALES.length) {
        if (popTimerRef.current) clearInterval(popTimerRef.current)
        popTimerRef.current = null
        marker.setIcon(buildMarkerIcon('active', palette))
        return
      }
      marker.setIcon(buildMarkerIcon('active', palette, POP_SCALES[frame]))
      frame += 1
    }, POP_FRAME_MS)
    return () => {
      if (popTimerRef.current) {
        clearInterval(popTimerRef.current)
        popTimerRef.current = null
      }
    }
  }, [activePlaceId, palette])

  return null
}

export default MapMarkers
