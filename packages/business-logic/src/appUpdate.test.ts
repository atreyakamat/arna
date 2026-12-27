import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPDATE_POSTPONE_MS, updateRequired, withinTime } from './appUpdate';

describe('required app update', () => {
  it('lets the app be used when there is nothing new', () => {
    expect(updateRequired({ pending: false, available: false })).toBe(false);
  });
  it('blocks when a newer version is on the server or already downloaded', () => {
    expect(updateRequired({ pending: false, available: true })).toBe(true);
    expect(updateRequired({ pending: true, available: false })).toBe(true);
  });
  it('after a failed download the app can be used for a while, then asks again', () => {
    const now = Date.parse('2026-12-28T09:00:00+05:30');
    const postponedUntil = now + UPDATE_POSTPONE_MS;
    expect(updateRequired({ pending: false, available: true, postponedUntil, now })).toBe(false);
    expect(updateRequired({ pending: false, available: true, postponedUntil, now: postponedUntil - 1 })).toBe(false);
    expect(updateRequired({ pending: false, available: true, postponedUntil, now: postponedUntil })).toBe(true);
    expect(updateRequired({ pending: false, available: true, postponedUntil: null, now })).toBe(true);
  });
  it('an update already on the phone cannot be put off: it installs without internet', () => {
    const now = Date.now();
    expect(updateRequired({ pending: true, available: true, postponedUntil: now + UPDATE_POSTPONE_MS, now })).toBe(true);
  });
});

describe('withinTime', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('gives the answer when it comes in time, and passes a failure on', async () => {
    await expect(withinTime(Promise.resolve('ok'), 1000)).resolves.toBe('ok');
    await expect(withinTime(Promise.reject(new Error('no internet')), 1000)).rejects.toThrow('no internet');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('fails when the work hangs', async () => {
    const hung = expect(withinTime(new Promise(() => undefined), 1000)).rejects.toThrow('Took too long');
    await vi.advanceTimersByTimeAsync(1000);
    await hung;
  });
});
