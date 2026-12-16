import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

export interface LatLng { latitude: number; longitude: number }

const GOA: LatLng = { latitude: 15.4909, longitude: 73.8278 }

/**
 * OpenStreetMap picker (free, no API key). Click the map to place the workplace; the circle shows the
 * geofence radius. Tiles come from tile.openstreetmap.org, which is fine at this scale; switch to a
 * hosted tile provider if usage ever grows (OSM tile usage policy).
 */
export default function MapPicker({ value, radiusM, onChange }: { value: LatLng | null; radiusM: number; onChange(c: LatLng): void }) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const marker = useRef<L.CircleMarker | null>(null)
  const circle = useRef<L.Circle | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    if (!el.current || map.current) return
    const start = value ?? GOA
    const m = L.map(el.current).setView([start.latitude, start.longitude], value ? 17 : 11)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m)
    m.on('click', (e: L.LeafletMouseEvent) => onChangeRef.current({ latitude: e.latlng.lat, longitude: e.latlng.lng }))
    map.current = m
    return () => { m.remove(); map.current = null; marker.current = null; circle.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!value) { marker.current?.remove(); circle.current?.remove(); marker.current = null; circle.current = null; return }
    const ll: L.LatLngExpression = [value.latitude, value.longitude]
    const r = Math.min(Math.max(radiusM || 0, 1), 1000)
    if (!marker.current) marker.current = L.circleMarker(ll, { radius: 7, color: '#0f172a', fillColor: '#0f172a', fillOpacity: 1 }).addTo(m)
    else marker.current.setLatLng(ll)
    if (!circle.current) circle.current = L.circle(ll, { radius: r, color: '#2563eb', fillOpacity: 0.12 }).addTo(m)
    else { circle.current.setLatLng(ll); circle.current.setRadius(r) }
    m.setView(ll, Math.max(m.getZoom(), 16))
  }, [value?.latitude, value?.longitude, radiusM]) // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={el} className="h-72 w-full overflow-hidden rounded-md border border-slate-300" role="application" aria-label="Map: click to set the workplace location" />
}
