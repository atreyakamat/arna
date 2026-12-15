import { APP_TIMEZONE, DEFAULT_GEOFENCE_RADIUS_M } from '@arna/shared'

export default function App() {
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-2xl font-semibold">Arna — Workforce Management</h1>
      <p className="mt-2 text-slate-600">
        Sprint 0 foundation. Timezone {APP_TIMEZONE}, default geofence {DEFAULT_GEOFENCE_RADIUS_M} m.
      </p>
    </main>
  )
}
