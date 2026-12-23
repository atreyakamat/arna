// Offline check-in on the phone (0036). With no network the tap (time + GPS) is kept on the phone and sent later.
// The server still decides everything; this only keeps the tap safe and sends it in order with the same request
// key, so a send whose reply was lost can never create a second record.
import type { AttendanceEvent, RecordAttendanceInput } from '@arna/validation';
import { ServiceError } from './types';

/** The same shape as the sign-in storage the phone already uses (SecureStore). */
/** Only check-ins are kept for later; the server refuses a saved check-out (0054). */
export const CHECKOUT_NEEDS_INTERNET = 'Checking out needs internet. Connect and check out again.';
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface QueuedCheckIn {
  /** The tap as it will be sent; capturedAt is the phone time of the tap. deviceNow is added at sending. */
  input: RecordAttendanceInput;
  savedAt: string;
}
export interface FailedCheckIn {
  item: QueuedCheckIn;
  /** The server's own plain-language reason. */
  message: string;
}
export interface SyncResult {
  sent: AttendanceEvent[];
  failed: FailedCheckIn[];
  remaining: number;
  /** Still no connection: the rest waits for the next try. */
  offline: boolean;
}

/** A day has at most a few taps; more than this waiting means something else is wrong. */
export const MAX_QUEUED = 6;
/** These mean "try again later"; anything else the server said is final for that tap. */
const RETRY_LATER = new Set(['OFFLINE', 'UNAVAILABLE', 'UNAUTHENTICATED', 'MFA_REQUIRED', 'PASSWORD_CHANGE_REQUIRED']);

export interface ClockMark { wall: number; mono: number }
/**
 * True when the wall clock was set back. The gap wall - steady only grows on its own (the steady clock stops while the
 * phone sleeps), so a drop of more than the tolerance means someone moved the clock back. A clock moved forward looks
 * like sleep and cannot be told apart; the server's clock check at sending covers that case.
 */
export function clockMovedBack(before: ClockMark, after: ClockMark, toleranceMs = 120_000): boolean {
  return after.wall - after.mono < before.wall - before.mono - toleranceMs;
}

/** The little of a record the phone needs to know whether someone is checked in. */
export type KnownTap = Pick<AttendanceEvent, 'eventType' | 'workplaceId' | 'occurredAt'>;

/** The newest tap: a waiting one wins over the server's records (given newest first). */
export function latestTap(
  server: readonly KnownTap[] | null,
  waiting: readonly QueuedCheckIn[],
): { eventType: KnownTap['eventType']; workplaceId: string | null; at: string; waiting: boolean } | null {
  const w = waiting.at(-1);
  if (w) return { eventType: w.input.eventType, workplaceId: w.input.workplaceId, at: w.input.capturedAt ?? w.savedAt, waiting: true };
  const e = server?.[0];
  return e ? { eventType: e.eventType, workplaceId: e.workplaceId, at: e.occurredAt, waiting: false } : null;
}

export function createOfflineQueue(opts: {
  store: KeyValueStore;
  userId: string;
  record: (input: RecordAttendanceInput) => Promise<AttendanceEvent>;
  now?: () => number;
}) {
  const { store, record } = opts;
  const now = opts.now ?? Date.now;
  // SecureStore keys allow letters, digits, '.', '-' and '_'. One entry per tap keeps each value small.
  const safe = (x: string) => x.replace(/[^A-Za-z0-9._-]/g, '_');
  const indexKey = `arna_offline_${safe(opts.userId)}`;
  const failedKey = `arna_offline_failed_${safe(opts.userId)}`;
  const itemKey = (id: string) => `${indexKey}.${safe(id)}`;

  async function readJson<T>(key: string, fallback: T): Promise<T> {
    try {
      const raw = await store.getItem(key);
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  }
  const ids = async () => {
    const v = await readJson<unknown>(indexKey, []);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  };

  async function list(): Promise<QueuedCheckIn[]> {
    const out: QueuedCheckIn[] = [];
    for (const id of await ids()) {
      const item = await readJson<QueuedCheckIn | null>(itemKey(id), null);
      if (item && typeof item === 'object' && item.input && typeof item.input.idempotencyKey === 'string') out.push(item);
    }
    return out;
  }
  async function failed(): Promise<FailedCheckIn[]> {
    const v = await readJson<unknown>(failedKey, []);
    return Array.isArray(v) ? (v as FailedCheckIn[]) : [];
  }

  async function add(input: RecordAttendanceInput, extra: { clockChanged?: boolean } = {}): Promise<QueuedCheckIn> {
    const id = input.idempotencyKey;
    const current = await ids();
    if (current.includes(id)) return (await list()).find((x) => x.input.idempotencyKey === id)!;
    if (input.eventType === 'check_out') throw new ServiceError('CONFLICT', CHECKOUT_NEEDS_INTERNET);
    if (current.length >= MAX_QUEUED) {
      throw new ServiceError('CONFLICT', 'Too many check-ins are waiting to be sent. Connect to the internet to send them first.');
    }
    const at = new Date(now()).toISOString();
    const item: QueuedCheckIn = {
      input: { ...input, capturedAt: input.capturedAt ?? at, deviceNow: null, clockChanged: input.clockChanged || extra.clockChanged || false },
      savedAt: at,
    };
    await store.setItem(itemKey(id), JSON.stringify(item));
    await store.setItem(indexKey, JSON.stringify([...current, id]));
    return item;
  }
  async function drop(id: string) {
    await store.setItem(indexKey, JSON.stringify((await ids()).filter((x) => x !== id)));
    await store.removeItem(itemKey(id));
  }

  let running: Promise<SyncResult> | null = null;
  async function runSync(): Promise<SyncResult> {
    const result: SyncResult = { sent: [], failed: [], remaining: 0, offline: false };
    const items = await list();
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      try {
        // the phone clock at sending lets the server measure how far off the phone is
        result.sent.push(await record({ ...item.input, deviceNow: new Date(now()).toISOString() }));
        await drop(item.input.idempotencyKey);
      } catch (e) {
        if (e instanceof ServiceError && !RETRY_LATER.has(e.code)) {
          const f: FailedCheckIn = { item, message: e.message };
          result.failed.push(f);
          await store.setItem(failedKey, JSON.stringify([...(await failed()), f]));
          await drop(item.input.idempotencyKey);
          continue;
        }
        result.offline = e instanceof ServiceError ? e.code === 'OFFLINE' : true;
        result.remaining = items.length - i;
        return result;
      }
    }
    return result;
  }

  const todayKey = `arna_today_${safe(opts.userId)}`;
  return {
    list,
    failed,
    add,
    /** Keep today's records (newest first) so a restart with no signal still shows the right state. */
    async rememberToday(date: string, events: readonly KnownTap[]) {
      const compact = events.slice(0, 6).map((e) => ({ eventType: e.eventType, workplaceId: e.workplaceId, occurredAt: e.occurredAt }));
      await store.setItem(todayKey, JSON.stringify({ date, events: compact }));
    },
    async lastKnown(date: string): Promise<KnownTap[] | null> {
      const v = await readJson<{ date?: unknown; events?: unknown } | null>(todayKey, null);
      return v && v.date === date && Array.isArray(v.events) ? (v.events as KnownTap[]) : null;
    },
    /** Send what is waiting, oldest first. Calls made while one is running share it. */
    sync(): Promise<SyncResult> {
      running ??= runSync().finally(() => { running = null; });
      return running;
    },
    async dismissFailed(id: string) {
      await store.setItem(failedKey, JSON.stringify((await failed()).filter((f) => f.item.input.idempotencyKey !== id)));
    },
  };
}
export type OfflineQueue = ReturnType<typeof createOfflineQueue>;
