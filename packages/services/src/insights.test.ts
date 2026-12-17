import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadInsights } from './insights';

const NEAR = { latitude: 15.594, longitude: 73.8081 };
/** `since` = when the demo accounts were created; absences are only counted from that day on. */
async function world(since = '2026-12-01T09:00:00+05:30') {
  let t = Date.parse(since);
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
  const me = s.auth.getSession()!.profileId;
  const [shop] = await s.workplaces.listForEmployee(me);
  let n = 0;
  const day = async (date: string, inT: string, outT: string) => {
    t = Date.parse(`${date}T${inT}:00+05:30`);
    await s.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: `ins-key-${++n}-xx` });
    t = Date.parse(`${date}T${outT}:00+05:30`);
    await s.attendance.record({ workplaceId: shop!.id, eventType: 'check_out', gpsState: 'ok', ...NEAR, idempotencyKey: `ins-key-${++n}-xx` });
  };
  const admin = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password); };
  return { s, me, shop: shop!, day, admin, now: () => Date.parse('2026-12-17T10:00:00+05:30') };
}

describe('loadInsights (in-memory adapter)', () => {
  it('works from real schedule data: working days, holiday and Sunday are not absences', async () => {
    const w = await world();
    await w.day('2026-12-14', '09:00', '18:00'); // Mon on time
    await w.day('2026-12-15', '09:45', '18:00'); // Tue late
    await w.admin();
    const r = await loadInsights(w.s, { from: '2026-12-14', to: '2026-12-20', nowMs: w.now() });
    const e = r.perEmployee[0]!;
    // Mon..Wed(16 absent), Thu 17 is today (pending). 19 Dec holiday and 20 Dec Sunday are in the future anyway.
    expect(e).toMatchObject({ presentDays: 2, lateDays: 1, absentDays: 1, scheduledDays: 3 });
    expect(e.workedMinutes).toBe(9 * 60 + 8 * 60 + 15);
    expect(r.series.map((p) => p.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']);
  });
  it('a holiday and a Sunday inside the range are neither scheduled nor absent', async () => {
    const w = await world();
    await w.admin();
    const r = await loadInsights(w.s, { from: '2026-12-19', to: '2026-12-20', nowMs: Date.parse('2026-12-21T10:00:00+05:30') });
    expect(r.perEmployee[0]).toMatchObject({ scheduledDays: 0, absentDays: 0, attendanceRate: null });
  });
  it('filters by employee and by workplace', async () => {
    const w = await world();
    await w.day('2026-12-14', '09:00', '18:00');
    await w.admin();
    const none = await loadInsights(w.s, { from: '2026-12-14', to: '2026-12-15', employeeId: 'nobody', nowMs: w.now() });
    expect(none.perEmployee).toEqual([]);
    const wp = await loadInsights(w.s, { from: '2026-12-14', to: '2026-12-15', workplaceId: w.shop.id, nowMs: w.now() });
    expect(wp.perEmployee).toHaveLength(1);
    const other = await loadInsights(w.s, { from: '2026-12-14', to: '2026-12-15', workplaceId: 'missing', nowMs: w.now() });
    expect(other.perEmployee).toEqual([]);
  });
  it('rejects bad, reversed and oversized ranges; employees cannot run it', async () => {
    const w = await world();
    await expect(loadInsights(w.s, { from: '2026-12-10', to: '2026-12-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(loadInsights(w.s, { from: 'x', to: '2026-12-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(loadInsights(w.s, { from: '2026-01-01', to: '2026-12-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(loadInsights(w.s, { from: '2026-12-01', to: '2026-12-02', nowMs: w.now() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('a new joiner is not marked absent for days before the account existed', () => {
  it('employee view: only the days since the account was created count', async () => {
    const { loadMyInsights } = await import('./insights');
    const w = await world('2026-12-16T09:00:00+05:30'); // created Wed 16 Dec
    const r = await loadMyInsights(w.s, { from: '2026-12-01', to: '2026-12-17', nowMs: w.now() });
    // 16 Dec (over, no punch) is the only past scheduled day; 17 Dec is today (pending). Not 14 missed days.
    expect(r.perEmployee[0]).toMatchObject({ scheduledDays: 1, absentDays: 1, presentDays: 0 });
  });
  it('management view: same rule, and a punch before the start still counts as worked', async () => {
    const w = await world('2026-12-16T09:00:00+05:30');
    await w.day('2026-12-15', '09:00', '18:00'); // worked the day before the account existed
    await w.admin();
    const r = await loadInsights(w.s, { from: '2026-12-01', to: '2026-12-17', nowMs: w.now() });
    expect(r.perEmployee[0]).toMatchObject({ scheduledDays: 1, absentDays: 1, extraDays: 1 });
  });
});

describe('loadMyInsights', () => {
  it('employee sees own rates; signed-out is refused', async () => {
    const { loadMyInsights } = await import('./insights');
    const w = await world();
    await w.day('2026-12-14', '09:00', '18:00');
    const r = await loadMyInsights(w.s, { from: '2026-12-14', to: '2026-12-17', nowMs: w.now() });
    expect(r.perEmployee[0]).toMatchObject({ presentDays: 1, absentDays: 2, scheduledDays: 3, name: 'Me' });
    expect(r.perEmployee[0]!.attendanceRate).toBeCloseTo(1 / 3);
    await w.s.auth.signOut();
    await expect(loadMyInsights(w.s, { from: '2026-12-14', to: '2026-12-17' })).rejects.toBeTruthy();
  });
});
