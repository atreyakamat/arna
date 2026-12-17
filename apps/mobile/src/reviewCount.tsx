import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadReviewQueue } from '@arna/services';
import { useServices } from './services';

const Ctx = createContext<{ count: number; setCount: (n: number) => void }>({ count: 0, setCount: () => {} });

/** "Waiting for my decision" count for the Approvals tab badge. Screens that load the queue keep it current. */
export function ReviewCountProvider({ children }: { children: ReactNode }) {
  const services = useServices();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () => loadReviewQueue(services).then((q) => live && setCount(q.total)).catch(() => {});
    void load();
    const t = setInterval(load, 120_000);
    return () => { live = false; clearInterval(t); };
  }, [services]);
  const value = useMemo(() => ({ count, setCount }), [count]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useReviewCount = () => useContext(Ctx);
