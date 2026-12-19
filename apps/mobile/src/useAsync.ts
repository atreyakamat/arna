import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { coalesce } from '@arna/shared';
import { useServices } from './services';

interface State<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
}

/** Minimal data loader: runs `fn` on mount and whenever `reload` is called. */
export function useAsync<T>(fn: () => Promise<T>, deps: readonly unknown[] = []) {
  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: true });
  const alive = useRef(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const load = useCallback(async (silent: boolean) => {
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await fnRef.current();
      if (alive.current) setState({ data, error: null, loading: false });
    } catch (error) {
      // keep what was on screen; a failed refresh should not blank the page
      if (alive.current) setState((s) => ({ data: s.data, error, loading: false }));
    }
  }, []);
  // Background refreshes (live changes, the 30 s safety net, coming back to the app) never overlap: on a slow
  // connection extra requests wait and collapse into one catch-up refresh instead of piling up.
  const quiet = useRef(coalesce(() => load(true))).current;

  /** `silent` refreshes in the background: no spinner, no flash, what is on screen stays until the new data arrives. */
  const reload = useCallback((opts?: { silent?: boolean }) => (opts?.silent ? quiet() : load(false)), [load, quiet]);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, reload };
}

const POLL_MS = 30_000;

/**
 * Keeps a screen current without anyone pulling down: reloads quietly when the screen comes back into view,
 * the moment the database reports a change (live feed), when the app returns to the foreground, and every 30 s
 * as a safety net if the live connection drops. Only runs while the screen is in front.
 */
export function useReloadOnFocus(reload: (opts?: { silent?: boolean }) => unknown) {
  const services = useServices();
  const first = useRef(true);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useFocusEffect(
    useCallback(() => {
      const quiet = () => void reloadRef.current({ silent: true });
      if (first.current) first.current = false; else quiet();

      let timer: ReturnType<typeof setTimeout> | undefined;
      const soon = () => { clearTimeout(timer); timer = setTimeout(quiet, 400); };
      const off = services.live.subscribe(soon);
      const poll = setInterval(() => { if (AppState.currentState === 'active') quiet(); }, POLL_MS);
      const app = AppState.addEventListener('change', (st) => { if (st === 'active') quiet(); });
      return () => { off(); clearInterval(poll); clearTimeout(timer); app.remove(); };
    }, [services]),
  );
}
