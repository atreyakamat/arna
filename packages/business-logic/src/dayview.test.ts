import { describe, expect, it } from 'vitest';
import { dayLabel, formatDuration, groupByDate, summarizeDay, type PunchLike } from './dayview';

const p = (eventType: PunchLike['eventType'], hhmm: string, over: Partial<PunchLike> = {}): PunchLike => ({
  eventType, occurredAt: `2026-12-16T${hhmm}:00+05:30`, istDate: '2026-12-16', isLate: false, reviewRequired: false, reviewedAt: null, verification: 'verified', ...over,
});
const now = (hhmm: string) => Date.parse(`2026-12-16T${hhmm}:00+05:30`);

describe('summarizeDay', () => {
  it('no punches: not in', () => {
    expect(summarizeDay([], now('10:00'))).toMatchObject({ status: 'not_in', workedMinutes: 0, firstIn: null, late: false });
  });
  it('open session counts up to now', () => {
    expect(summarizeDay([p('check_in', '09:00')], now('10:30'))).toMatchObject({ status: 'working', workedMinutes: 90 });
  });
  it('closed pairs add up; several sessions', () => {
    const s = summarizeDay([p('check_in', '09:00'), p('check_out', '13:00'), p('check_in', '14:00'), p('check_out', '18:30')], now('23:00'));
    expect(s).toMatchObject({ status: 'done', workedMinutes: 8 * 60 + 30 });
    expect(s.lastOut).toContain('18:30');
  });
  it('order of input does not matter; stray check-out ignored; flags carry over', () => {
    const s = summarizeDay([p('check_out', '08:00'), p('check_out', '17:00'), p('check_in', '09:00', { isLate: true, reviewRequired: true })], now('20:00'));
    expect(s).toMatchObject({ status: 'done', workedMinutes: 8 * 60, late: true, needsReview: true });
  });
  it('a reviewed exception no longer needs review', () => {
    expect(summarizeDay([p('check_in', '09:00', { reviewRequired: true, reviewedAt: '2026-12-16T10:00:00Z' })], now('10:00')).needsReview).toBe(false);
  });
  it('clock skew never yields negative minutes', () => {
    expect(summarizeDay([p('check_in', '10:00')], now('09:00')).workedMinutes).toBe(0);
  });
});

describe('formatDuration', () => {
  it('reads naturally', () => {
    expect([0, 7, 60, 95, 600, -5, NaN].map(formatDuration)).toEqual(['0 min', '7 min', '1 h', '1 h 35 min', '10 h', '0 min', '0 min']);
  });
});

describe('dayLabel', () => {
  it('relative then weekday', () => {
    expect(dayLabel('2026-12-16', '2026-12-16')).toBe('Today');
    expect(dayLabel('2026-12-15', '2026-12-16')).toBe('Yesterday');
    expect(dayLabel('2026-12-14', '2026-12-16')).toBe('Mon 14 Dec');
    expect(dayLabel('2026-12-31', '2027-01-01')).toBe('Yesterday');
    expect(dayLabel('2028-02-29', '2028-03-05')).toBe('Tue 29 Feb');
  });
});

describe('groupByDate', () => {
  it('newest day first, timeline order inside', () => {
    const g = groupByDate([
      { istDate: '2026-12-15', occurredAt: '2026-12-15T10:00:00Z' },
      { istDate: '2026-12-16', occurredAt: '2026-12-16T12:00:00Z' },
      { istDate: '2026-12-16', occurredAt: '2026-12-16T04:00:00Z' },
    ]);
    expect(g.map((x) => x.date)).toEqual(['2026-12-16', '2026-12-15']);
    expect(g[0]!.events.map((e) => e.occurredAt)).toEqual(['2026-12-16T04:00:00Z', '2026-12-16T12:00:00Z']);
  });
});
