import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadReviewQueue } from '@arna/services';
import { useServices } from './services';

interface Counts {
  /** Correction requests waiting for a decision. */
  requests: number;
  /** Unread activity (check-in/out notifications). */
  unread: number;
  refresh: () => void;
}
const Ctx = createContext<Counts>({ requests: 0, unread: 0, refresh: () => {} });

/** Tab badges for management. Refreshes on every live change, every minute, and whenever a screen calls refresh(). */
export function CountsProvider({ children }: { children: ReactNode }) {
  const services = useServices();
  const [requests, setRequests] = useState(0);
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => {
    void loadReviewQueue(services).then((q) => setRequests(q.total)).catch(() => {});
    void services.notifications.listMine({ limit: 200 }).then((n) => setUnread(n.filter((x) => !x.readAt).length)).catch(() => {});
  }, [services]);
  useEffect(() => {
    refresh();
    let soon: ReturnType<typeof setTimeout> | undefined;
    // badges move the moment something arrives; the timer is only a safety net
    const off = services.live.subscribe(() => { clearTimeout(soon); soon = setTimeout(refresh, 400); });
    const t = setInterval(refresh, 60_000);
    return () => { off(); clearTimeout(soon); clearInterval(t); };
  }, [refresh, services]);
  const value = useMemo(() => ({ requests, unread, refresh }), [requests, unread, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useCounts = () => useContext(Ctx);
