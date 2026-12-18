/** Where a yes/no device setting comes from (for example the OS "reduce motion" switch). */
export interface FlagSource {
  read(): Promise<boolean>;
  listen(onChange: (value: boolean) => void): { remove(): void };
}

/**
 * One device setting, read once and shared by every component that needs it, so a list of 30 rows sets up one
 * listener, not 30. Until the device answers, `get()` gives `fallback`. Shaped for React's `useSyncExternalStore`.
 */
export function createSharedFlag(source: FlagSource, fallback = true) {
  let value: boolean | null = null;
  let started = false;
  const subscribers = new Set<() => void>();
  const set = (v: boolean) => {
    if (value === v) return;
    value = v;
    subscribers.forEach((notify) => notify());
  };
  const start = () => {
    if (started) return;
    started = true;
    source.read().then(set, () => set(false));
    source.listen(set);
  };
  return {
    subscribe(notify: () => void): () => void {
      start();
      subscribers.add(notify);
      return () => { subscribers.delete(notify); };
    },
    get: (): boolean => value ?? fallback,
    known: (): boolean => value !== null,
  };
}
