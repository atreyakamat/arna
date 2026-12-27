import { describe, expect, it } from 'vitest';
import { computeInsights, datesBetween, formatPercent, toCsv, type InsightEvent } from './insights';

const ev = (employeeId: string, date: string, type: 'check_in' | 'check_out', hhmm: string, over: Partial<InsightEvent> = {}): InsightEvent => ({
  employeeId, workplaceId: 'w1', eventType: type, occurredAt: `${date}T${hhmm}:00+05:30`, istDate: date,
  isLate: false, reviewRequired: false, reviewedAt: null, verification: 'verified', ...over,
});
const people = [{ id: 'a', name: 'Asha' }, { id: 'b', name: 'Bala' }];
// Mon 14 .. Sat 19 Dec 2026 scheduled; Sunday 20 off
const sched = (_e: string, d: string) => d !== '2026-12-20';
const base = { from: '2026-12-14', to: '2026-12-20', today: '2026-12-18', nowMs: Date.parse('2026-12-18T12:00:00+05:30'), employees: people, isScheduled: sched };

describe('computeInsights start date', () => {
  it('days before a person started are not scheduled, so never absent; from the start day they count', () => {
    const r = computeInsights({ ...base, events: [], employees: [{ id: 'a', name: 'Asha', startDate: '2026-12-17' }, { id: 'b', name: 'Bala' }] });
    // a: 14..16 skipped; 17 is over and unpunched => absent; 18 (today) pending. b has no start date => 14..17 absent.
    expect(r.perEmployee[0]).toMatchObject({ scheduledDays: 1, absentDays: 1 });
    expect(r.perEmployee[1]).toMatchObject({ scheduledDays: 4, absentDays: 4 });
  });
  it('a null start date means counted from the beginning of the range', () => {
    const r = computeInsights({ ...base, events: [], employees: [{ id: 'a', name: 'Asha', startDate: null }] });
    expect(r.perEmployee[0]).toMatchObject({ scheduledDays: 4, absentDays: 4 });
  });
});

describe('computeInsights', () => {
  it('counts present, absent, late, hours and rates; today without a punch is pending, not absent', () => {
    const events = [
      ev('a', '2026-12-14', 'check_in', '09:00'), ev('a', '2026-12-14', 'check_out', '17:00'),
      ev('a', '2026-12-15', 'check_in', '09:30', { isLate: true }), ev('a', '2026-12-15', 'check_out', '17:30'),
      ev('b', '2026-12-14', 'check_in', '09:00'), ev('b', '2026-12-14', 'check_out', '13:00'),
    ];
    const r = computeInsights({ ...base, events });
    const a = r.perEmployee[0]!, b = r.perEmployee[1]!;
    // days considered: 14,15,16,17,18 (today). 18 is pending for both.
    expect(a).toMatchObject({ scheduledDays: 4, presentDays: 2, absentDays: 2, lateDays: 1, workedMinutes: 16 * 60 });
    expect(a.attendanceRate).toBe(0.5);
    expect(a.punctualityRate).toBe(0.5);
    expect(a.avgMinutesPerPresentDay).toBe(8 * 60);
    expect(b).toMatchObject({ presentDays: 1, absentDays: 3, workedMinutes: 240 });
    expect(r.totals).toMatchObject({ scheduledDays: 8, presentDays: 3, absentDays: 5, lateDays: 1 });
    expect(r.series.map((p) => p.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    expect(r.series[0]).toMatchObject({ scheduled: 2, present: 2, absent: 0 });
    expect(r.series[4]).toMatchObject({ scheduled: 0, present: 0, absent: 0 }); // today pending
  });
  it('today with a punch counts as present', () => {
    const r = computeInsights({ ...base, events: [ev('a', '2026-12-18', 'check_in', '09:00')] });
    expect(r.perEmployee[0]).toMatchObject({ presentDays: 1, workedMinutes: 180 });
    expect(r.series[4]).toMatchObject({ scheduled: 1, present: 1 });
  });
  it('work on an unscheduled day is "extra": hours count, attendance rate does not', () => {
    const r = computeInsights({ ...base, today: '2026-12-21', nowMs: Date.parse('2026-12-21T12:00:00+05:30'),
      events: [ev('a', '2026-12-20', 'check_in', '10:00'), ev('a', '2026-12-20', 'check_out', '14:00')] });
    const a = r.perEmployee[0]!;
    expect(a.extraDays).toBe(1);
    expect(a.workedMinutes).toBe(240);
    expect(a.presentDays).toBe(0);
    expect(a.days.find((d) => d.date === '2026-12-20')!.outcome).toBe('extra');
  });
  it('future days are ignored; empty or reversed ranges are safe; no schedule gives null rates', () => {
    expect(computeInsights({ ...base, from: '2026-12-25', to: '2026-12-30', events: [] }).series).toEqual([]);
    expect(computeInsights({ ...base, from: '2026-12-20', to: '2026-12-14', events: [] }).perEmployee[0]!.days).toEqual([]);
    const none = computeInsights({ ...base, isScheduled: () => false, events: [] });
    expect(none.totals.attendanceRate).toBeNull();
    expect(none.totals.punctualityRate).toBeNull();
  });
  it('exceptions needing review are counted until reviewed', () => {
    const open = ev('a', '2026-12-14', 'check_in', '09:00', { reviewRequired: true, verification: 'outside_geofence' });
    expect(computeInsights({ ...base, events: [open] }).perEmployee[0]!.exceptionDays).toBe(1);
    expect(computeInsights({ ...base, events: [{ ...open, reviewedAt: '2026-12-14T12:00:00Z' }] }).perEmployee[0]!.exceptionDays).toBe(0);
  });
  it('invariant over random data: present + absent never exceeds scheduled; rates within 0..1', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let run = 0; run < 25; run++) {
      const events: InsightEvent[] = [];
      for (const p of people) for (const d of datesBetween('2026-12-01', '2026-12-18')) {
        if (rnd() < 0.7) { events.push(ev(p.id, d, 'check_in', '09:00', { isLate: rnd() < 0.3 })); if (rnd() < 0.8) events.push(ev(p.id, d, 'check_out', '17:00')); }
      }
      const r = computeInsights({ ...base, from: '2026-12-01', to: '2026-12-31', events });
      for (const s of r.perEmployee) {
        expect(s.presentDays + s.absentDays).toBe(s.scheduledDays);
        for (const x of [s.attendanceRate, s.punctualityRate]) if (x !== null) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
      }
      expect(r.series.reduce((a, p) => a + p.present, 0)).toBe(r.totals.presentDays);
    }
  });
});

describe('helpers', () => {
  it('datesBetween is inclusive and bounded', () => {
    expect(datesBetween('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(datesBetween('2026-01-01', '2030-01-01').length).toBeLessThanOrEqual(93);
  });
  it('formatPercent', () => {
    expect([0.923, 1, 0, null, NaN].map(formatPercent)).toEqual(['92%', '100%', '0%', '–', '–']);
  });
  it('toCsv quotes, escapes and neutralises formulas', () => {
    expect(toCsv([['name', 'n'], ['A, "B"', 3], ['=SUM(A1)', null], ['x\ny', 1]])).toBe('name,n\r\n"A, ""B""",3\r\n\'=SUM(A1),\r\n"x\ny",1');
  });
});

describe('insightPresets / needsAttention', () => {
  it('presets end today and start where the label says', async () => {
    const { insightPresets } = await import('./insights');
    const p = insightPresets('2026-12-17');
    expect(p.map((x) => [x.id, x.from, x.to])).toEqual([
      ['today', '2026-12-17', '2026-12-17'], ['7', '2026-12-11', '2026-12-17'], ['30', '2026-11-18', '2026-12-17'], ['month', '2026-12-01', '2026-12-17'],
    ]);
  });
  it('ranks absences first, ignores one late day, and words it plainly', async () => {
    const { needsAttention } = await import('./insights');
    const row = (name: string, absentDays: number, lateDays: number, exceptionDays: number) =>
      ({ employeeId: name, name, absentDays, lateDays, exceptionDays } as never);
    const out = needsAttention([row('Asha', 0, 1, 0), row('Ben', 0, 3, 0), row('Cy', 1, 0, 0), row('Di', 0, 0, 2)]);
    expect(out.map((x) => x.name)).toEqual(['Ben', 'Cy', 'Di']);
    expect(out[0]!.text).toBe('3 late');
    expect(out[2]!.text).toBe('2 not confirmed by GPS');
    expect(needsAttention([row('A', 1, 0, 0), row('B', 1, 0, 0)], 1)).toHaveLength(1);
  });
});

describe('a past day never checked out', () => {
  it('counts no hours, instead of running up to now', () => {
    const r = computeInsights({
      from: '2026-12-24', to: '2026-12-26', today: '2026-12-26', nowMs: Date.parse('2026-12-26T18:00:00+05:30'),
      employees: [{ id: 'e', name: 'E' }], isScheduled: () => true,
      events: [{ employeeId: 'e', workplaceId: null, eventType: 'check_in', occurredAt: '2026-12-24T09:00:00+05:30', istDate: '2026-12-24', isLate: false, reviewRequired: false, reviewedAt: null, verification: 'verified' }],
    });
    expect(r.perEmployee[0]!.workedMinutes).toBe(0);
  });
});
