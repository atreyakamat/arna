import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { createArrivals, webRouteForNotification } from '@arna/services'
import type { AppNotification } from '@arna/validation'
import { useServices } from '../lib/services'

const SHOW_MS = 8000
const ASKED = 'arna.desktop-alerts-asked'
const canAsk = () => {
  try { return typeof Notification !== 'undefined' && Notification.permission === 'default' && localStorage.getItem(ASKED) !== '1' } catch { return false }
}

/** A desktop alert when this tab is in the background and the person has allowed it. */
function desktopAlert(n: AppNotification) {
  try {
    if (document.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(n.title, { body: n.body, tag: n.id })
  } catch { /* some phone browsers refuse this constructor; the on-page card still shows */ }
}

/** Pop-ups on the dashboard: anything new appears by itself. */
export function LiveToasts() {
  const { notifications, live } = useServices()
  const go = useNavigate()
  const [items, setItems] = useState<AppNotification[]>([])
  const [asking, setAsking] = useState(canAsk)
  const drop = (id: string) => setItems((l) => l.filter((x) => x.id !== id))

  useEffect(() => {
    const arrivals = createArrivals()
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const timers: ReturnType<typeof setTimeout>[] = []
    const check = () => void notifications.listMine({ limit: 30 }).then((list) => {
      const fresh = arrivals(list)
      if (!alive || !fresh.length) return
      fresh.forEach(desktopAlert)
      setItems((l) => [...l, ...fresh].slice(-4))
      fresh.forEach((n) => timers.push(setTimeout(() => setItems((l) => l.filter((x) => x.id !== n.id)), SHOW_MS)))
    }).catch(() => undefined)
    check()
    const off = live.subscribe(() => { clearTimeout(timer); timer = setTimeout(check, 300) })
    const poll = setInterval(check, 20_000)
    return () => { alive = false; off(); clearTimeout(timer); clearInterval(poll); timers.forEach(clearTimeout) }
  }, [notifications, live])

  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 max-lg:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {asking && (
        <div className="pointer-events-auto hidden items-center gap-1 self-end rounded-full border border-slate-300 bg-surface px-3 py-1.5 text-xs shadow md:flex">
          <button type="button" className="min-h-6" onClick={() => void Notification.requestPermission().then(() => setAsking(false))}>Turn on desktop alerts</button>
          <button type="button" aria-label="Not now" className="min-h-6 min-w-6"
            onClick={() => { setAsking(false); try { localStorage.setItem(ASKED, '1') } catch { /* asks again next visit */ } }}>✕</button>
        </div>
      )}
      {items.map((n) => (
        <div key={n.id} className="pointer-events-auto flex items-start gap-3 rounded-2xl border border-[#E0A526] bg-[#141414] p-3 text-white shadow-xl">
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#E0A526] text-lg font-bold text-[#141414]">A</span>
          <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { drop(n.id); void go(webRouteForNotification(n.kind)) }}>
            <span className="block text-sm font-semibold">{n.title}</span>
            {n.body && <span className="mt-0.5 block text-xs text-white/70">{n.body}</span>}
          </button>
          <button type="button" aria-label="Dismiss" className="text-[#E0A526]" onClick={() => drop(n.id)}>✕</button>
        </div>
      ))}
    </div>
  )
}
