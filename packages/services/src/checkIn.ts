// The check-in card's rules that do not need a phone to test (0082 review of check-in and check-out problems).
import type { AttendanceEvent } from '@arna/validation';
import { ServiceError } from './types';

/** How long a check-in or check-out may wait for an answer. A phone on dead Wi-Fi otherwise waits for ever. */
export const SEND_LIMIT_MS = 20_000;

/**
 * No answer in time counts as no connection, so a check-in is kept on the phone and a check-out can be tapped again. The
 * same request key goes with every try, so if the first one did arrive the server gives back that record, never a second.
 */
export function answeredInTime<T>(work: Promise<T>, ms: number = SEND_LIMIT_MS): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_ok, no) => { t = setTimeout(() => no(new ServiceError('OFFLINE', 'No answer in time')), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(t));
}

/**
 * Today's records, newest first. An app left open overnight still holds yesterday's: those must not decide today's button.
 * A record just saved counts at once, before the list has been read again.
 */
export function todaysRecords(loaded: readonly AttendanceEvent[] | null, justSaved: AttendanceEvent | null, today: string): AttendanceEvent[] | null {
  if (!loaded) return null;
  const own = loaded.filter((e) => e.istDate === today);
  return justSaved?.istDate === today && !own.some((e) => e.id === justSaved.id) ? [justSaved, ...own] : own;
}

/** The server knew better than the button: say so plainly. The card reloads as well. Null for any other problem. */
export function outOfDateText(e: unknown): string | null {
  if (!(e instanceof ServiceError) || e.code !== 'CONFLICT') return null;
  if (e.message === 'Already checked in') return 'You are already checked in.';
  if (e.message === 'No open check-in to close') return 'You are already checked out for this session.';
  return null;
}

export interface Reading { latitude: number; longitude: number; accuracyM: number | null; mocked: boolean }
/** A first reading rougher than this is worth one more try. */
export const ROUGH_M = 50;
export const isRough = (r: Reading): boolean => r.accuracyM !== null && r.accuracyM > ROUGH_M;
/** The finer of two readings. A fake-position mark on either one stays. */
export function finerReading(a: Reading, b: Reading): Reading {
  const best = (b.accuracyM ?? Infinity) < (a.accuracyM ?? Infinity) ? b : a;
  return { ...best, mocked: a.mocked || b.mocked };
}
