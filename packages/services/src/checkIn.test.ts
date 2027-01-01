import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AttendanceEvent } from '@arna/validation';
import { answeredInTime, finerReading, isRough, outOfDateText, todaysRecords } from './checkIn';
import { createOfflineQueue } from './offlineQueue';
import { ServiceError } from './types';

const ev = (id: string, istDate: string, eventType: 'check_in' | 'check_out') => ({ id, istDate, eventType }) as AttendanceEvent;

describe('check-in card', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('an app left open overnight does not offer "Check out" for yesterday', () => {
    const loaded = [ev('b', '2026-12-30', 'check_in')];
    expect(todaysRecords(loaded, null, '2026-12-31')).toEqual([]);
    expect(todaysRecords(loaded, null, '2026-12-30')).toHaveLength(1);
    // nor does yesterday's saved record
    expect(todaysRecords(loaded, ev('b', '2026-12-30', 'check_in'), '2026-12-31')).toEqual([]);
  });
  it('a record just saved flips the button before the list is read again, and is not counted twice after', () => {
    const saved = ev('n', '2026-12-31', 'check_in');
    expect(todaysRecords([], saved, '2026-12-31')!.map((e) => e.id)).toEqual(['n']);
    expect(todaysRecords([saved], saved, '2026-12-31')!.map((e) => e.id)).toEqual(['n']);
    // a later record already loaded stays the newest
    expect(todaysRecords([ev('o', '2026-12-31', 'check_out'), saved], saved, '2026-12-31')![0]!.id).toBe('o');
    expect(todaysRecords(null, saved, '2026-12-31')).toBeNull();
  });
  it('a request that is never answered ends as "no connection"; an answer or a refusal in time passes through', async () => {
    vi.useFakeTimers();
    const never = expect(answeredInTime(new Promise(() => undefined), 20_000)).rejects.toMatchObject({ code: 'OFFLINE' });
    await vi.advanceTimersByTimeAsync(20_000);
    await never;
    await expect(answeredInTime(Promise.resolve(7))).resolves.toBe(7);
    await expect(answeredInTime(Promise.reject(new ServiceError('CONFLICT', 'Already checked in')))).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a check-in that got no answer is kept and sent again with the same key', async () => {
    vi.useFakeTimers();
    const box = new Map<string, string>();
    const keys: string[] = [];
    let dead = true;
    const queue = createOfflineQueue({
      store: { getItem: async (k) => box.get(k) ?? null, setItem: async (k, v) => { box.set(k, v); }, removeItem: async (k) => { box.delete(k); } },
      userId: 'u1',
      record: (i) => answeredInTime(new Promise((ok) => { keys.push(i.idempotencyKey); if (!dead) ok(ev('x', '2026-12-31', 'check_in')); }), 1000),
    });
    await queue.add({ workplaceId: 'w', eventType: 'check_in', gpsState: 'ok', latitude: 1, longitude: 1, accuracyM: 5, mocked: false, reason: null, exceptionReason: null, idempotencyKey: 'same-key-1' } as never);
    const first = queue.sync();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await first).toMatchObject({ remaining: 1, offline: true });
    dead = false;
    expect(await queue.sync()).toMatchObject({ remaining: 0 });
    expect(keys).toEqual(['same-key-1', 'same-key-1']);
  });
  it('says plainly when the server already has the other state, and leaves other problems alone', () => {
    expect(outOfDateText(new ServiceError('CONFLICT', 'Already checked in'))).toBe('You are already checked in.');
    expect(outOfDateText(new ServiceError('CONFLICT', 'No open check-in to close'))).toBe('You are already checked out for this session.');
    expect(outOfDateText(new ServiceError('CONFLICT', 'Check out at the workplace you checked in to'))).toBeNull();
    expect(outOfDateText(new ServiceError('OFFLINE'))).toBeNull();
    expect(outOfDateText(new Error('x'))).toBeNull();
  });
  it('a rough reading is replaced only by a finer one, and a fake-position mark is never lost', () => {
    const rough = { latitude: 1, longitude: 1, accuracyM: 100, mocked: false };
    const fine = { latitude: 2, longitude: 2, accuracyM: 12, mocked: false };
    expect([isRough(rough), isRough(fine), isRough({ ...fine, accuracyM: null })]).toEqual([true, false, false]);
    expect(finerReading(rough, fine)).toEqual(fine);
    expect(finerReading(fine, rough)).toEqual(fine);
    expect(finerReading({ ...rough, mocked: true }, fine)).toEqual({ ...fine, mocked: true });
  });
});
