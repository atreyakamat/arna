import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  answeredInTime, clockMovedBack, createOfflineQueue, type ClockMark, type FailedCheckIn, type KnownTap, type QueuedCheckIn,
} from '@arna/services';
import type { RecordAttendanceInput } from '@arna/validation';
import { secureStorage, useServices } from './services';

// Offline check-in (0036). No new package: taps are kept in the same secure storage the sign-in already uses, and
// "offline" is learned from the request itself failing, not from a network listener.

const mono = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
const mark = (): ClockMark => ({ wall: Date.now(), mono: mono() });
/** Taken when the app starts; the steady clock restarts with the app, so this is only compared within one run. */
const appStart = mark();
/** True when the phone clock was set back since the app started. */
export const clockSetBackSinceStart = () => clockMovedBack(appStart, mark());

const RETRY_MS = 60_000;

/** The phone's queue of check-ins waiting for a connection, kept in step with the screen. */
export function useOfflineCheckIns(onSent?: () => void) {
  const services = useServices();
  const userId = services.auth.getSession()?.profileId ?? null;
  const queue = useMemo(
    () => (userId ? createOfflineQueue({ store: secureStorage, userId, record: (i) => answeredInTime(services.attendance.record(i)) }) : null),
    [services, userId],
  );
  const [waiting, setWaiting] = useState<QueuedCheckIn[]>([]);
  const [failed, setFailed] = useState<FailedCheckIn[]>([]);
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;

  const refresh = useCallback(async () => {
    if (!queue) return;
    setWaiting(await queue.list());
    setFailed(await queue.failed());
  }, [queue]);

  /** Send what is waiting. Resolves true when nothing is left waiting. */
  const sync = useCallback(async (): Promise<boolean> => {
    if (!queue) return true;
    const r = await queue.sync();
    await refresh();
    if (r.sent.length > 0) {
      void services.notifications.dispatchPush(); // management hears about it once it arrives; best effort
      onSentRef.current?.();
    }
    return r.remaining === 0;
  }, [queue, refresh, services]);

  const save = useCallback(async (input: RecordAttendanceInput) => {
    if (!queue) throw new Error('Not signed in');
    await queue.add(input, { clockChanged: clockSetBackSinceStart() });
    await refresh();
  }, [queue, refresh]);

  const dismiss = useCallback(async (id: string) => {
    await queue?.dismissFailed(id);
    await refresh();
  }, [queue, refresh]);

  const rememberToday = useCallback((date: string, events: readonly KnownTap[]) => queue?.rememberToday(date, events), [queue]);
  const lastKnown = useCallback(async (date: string) => (queue ? queue.lastKnown(date) : null), [queue]);

  // try on open, whenever the app comes back to the front, and every minute while something waits
  useEffect(() => {
    void refresh().then(() => sync());
    const app = AppState.addEventListener('change', (st) => { if (st === 'active') void sync(); });
    return () => app.remove();
  }, [refresh, sync]);
  useEffect(() => {
    if (waiting.length === 0) return;
    const t = setInterval(() => { if (AppState.currentState === 'active') void sync(); }, RETRY_MS);
    return () => clearInterval(t);
  }, [waiting.length, sync]);

  return { waiting, failed, sync, save, dismiss, rememberToday, lastKnown };
}
