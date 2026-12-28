import { describe, expect, it } from 'vitest';
import { resolveDay } from '@arna/business-logic';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { allPages, chunk } from './supabase';
import { loadTeamToday } from './teamToday';
import { loadInsights } from './insights';
import { loadDashboard } from './dashboard';
import { readOnce } from './readOnce';
import type { Services } from './types';

/** Counts every call made through these groups of services. */
function counted(s: Services) {
  const calls: Record<string, number> = {};
  const wrap = <T extends object>(group: T, name: string): T =>
    new Proxy(group, {
      get(target, key, recv) {
        const v = Reflect.get(target, key, recv);
        if (typeof v !== 'function') return v;
        return (...args: unknown[]) => { calls[`${name}.${String(key)}`] = (calls[`${name}.${String(key)}`] ?? 0) + 1; return (v as (...a: unknown[]) => unknown).apply(target, args); };
      },
    });
  return { svc: { ...s, schedules: wrap(s.schedules, 'schedules'), workplaces: wrap(s.workplaces, 'workplaces'), employees: wrap(s.employees, 'employees'), attendance: wrap(s.attendance, 'attendance') } as Services, calls };
}

async function adminWorld(iso: string) {
  const t = Date.parse(iso);
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
  return { s, now: t };
}

describe('screens that show everyone fetch schedules once, not once per person', () => {
  it('team today: one schedule lookup for all staff, same day status as asking person by person', async () => {
    for (const day of ['2026-12-16T10:00:00+05:30', '2026-12-19T10:00:00+05:30', '2026-12-20T10:00:00+05:30']) {
      const w = await adminWorld(day);
      const { svc, calls } = counted(w.s);
      const team = await loadTeamToday(svc, w.now);
      expect(calls['schedules.resolve'] ?? 0).toBe(0);
      expect(calls['schedules.listInputsFor']).toBe(1);
      for (const row of team.rows) {
        const one = await w.s.schedules.resolve(row.employee.id, team.date);
        if (row.summary.status !== 'not_in') expect(row.status).toBe(row.summary.status);
        else if (one.kind === 'working') expect(row.status).toBe('not_in');
        else expect(['off', 'on_leave']).toContain(row.status);
      }
    }
  });

  it('insights: one schedule lookup and one workplace lookup, whatever the number of staff', async () => {
    const w = await adminWorld('2026-12-18T12:00:00+05:30');
    const [shop] = await w.s.workplaces.list();
    const { svc, calls } = counted(w.s);
    const before = await loadInsights(w.s, { from: '2026-12-12', to: '2026-12-18', workplaceId: shop!.id, nowMs: w.now });
    const after = await loadInsights(svc, { from: '2026-12-12', to: '2026-12-18', workplaceId: shop!.id, nowMs: w.now });
    expect(after).toEqual(before);
    expect(calls['schedules.listWeekly'] ?? 0).toBe(0);
    expect(calls['schedules.listOverrides'] ?? 0).toBe(0);
    expect(calls['workplaces.listForEmployee'] ?? 0).toBe(0);
    expect(calls['schedules.listInputsFor']).toBe(1);
    expect(calls['workplaces.listAssignments']).toBe(1);
  });
});

describe('the management board asks for each list once', () => {
  it('one read of people, details, workplaces and schedules, and one of attendance for today and for the week', async () => {
    const w = await adminWorld('2026-12-18T12:00:00+05:30');
    const { svc, calls } = counted(w.s);
    const d = await loadDashboard(svc, w.now);
    expect(calls).toEqual({
      'employees.list': 1, 'employees.listDetails': 1, 'workplaces.list': 1, 'schedules.listInputsFor': 1, 'attendance.list': 2,
    });
    // the same board as its parts loaded one by one
    expect(d.team).toEqual(await loadTeamToday(w.s, w.now));
    const week = await loadInsights(w.s, { from: '2026-12-12', to: '2026-12-18', nowMs: w.now });
    expect(d.week).toMatchObject({ from: '2026-12-12', to: '2026-12-18', presentDays: week.totals.presentDays, lateDays: week.totals.lateDays, absentDays: week.totals.absentDays });
  });
  it('the next load reads everything again, so a change shows', async () => {
    const w = await adminWorld('2026-12-18T12:00:00+05:30');
    const { svc, calls } = counted(w.s);
    await loadDashboard(svc, w.now);
    await loadDashboard(svc, w.now);
    expect(calls['employees.list']).toBe(2);
    expect(calls['attendance.list']).toBe(4);
  });
  it('different questions are never mixed up, and a failed read fails for everyone who asked', async () => {
    const w = await adminWorld('2026-12-18T12:00:00+05:30');
    const one = readOnce(w.s);
    const day = { from: '2026-12-17', to: '2026-12-17' };
    expect(await one.attendance.list(day)).toEqual(await w.s.attendance.list(day));
    expect(await one.attendance.list()).toEqual(await w.s.attendance.list());
    await w.s.auth.signOut();
    const out = readOnce(w.s);
    await expect(out.employees.list()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(out.employees.list()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});

describe('schedules.listInputsFor', () => {
  it('management gets only the people asked for, plus every holiday', async () => {
    const w = await adminWorld('2026-12-16T10:00:00+05:30');
    const staff = (await w.s.employees.list()).filter((p) => p.role === 'employee');
    const id = staff[0]!.id;
    const got = await w.s.schedules.listInputsFor([id]);
    expect(got.weekly).toEqual(await w.s.schedules.listWeekly(id));
    expect(got.overrides).toEqual(await w.s.schedules.listOverrides(id));
    expect(got.holidays).toEqual(await w.s.schedules.listHolidays());
    expect((await w.s.schedules.listInputsFor([])).weekly).toEqual([]);
    // same answer as the per-person path for every date in a fortnight
    for (let d = 10; d <= 24; d++) {
      const date = `2026-12-${String(d).padStart(2, '0')}`;
      expect(resolveDay(date, { employeeId: id, ...got })).toEqual(await w.s.schedules.resolve(id, date));
    }
  });
  it('an employee may ask only about themselves', async () => {
    const s = createInMemoryServices({ seed: 'full', now: () => Date.parse('2026-12-16T10:00:00+05:30') });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    const me = s.auth.getSession()!.profileId;
    await expect(s.schedules.listInputsFor([me])).resolves.toBeTruthy();
    const other = (await s.employees.list().catch(() => [])).find((p) => p.id !== me)?.id ?? 'someone-else';
    await expect(s.schedules.listInputsFor([me, other])).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('database paging helpers', () => {
  it('chunk splits a long id list into groups', () => {
    expect(chunk(['a', 'b', 'c', 'd', 'e'], 2)).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
    expect(chunk([], 2)).toEqual([]);
  });
  it('allPages keeps asking until a short page, so nothing is cut at the 1000-row limit', async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => i);
    const asked: [number, number][] = [];
    const got = await allPages<number>(async (from, to) => { asked.push([from, to]); return { data: rows.slice(from, to + 1), error: null }; }, 1000);
    expect(got).toEqual(rows);
    expect(asked).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });
  it('allPages stops after one call when the first page is short, and an exact multiple ends with an empty page', async () => {
    let n = 0;
    expect(await allPages<number>(async () => { n++; return { data: [1, 2], error: null }; }, 1000)).toEqual([1, 2]);
    expect(n).toBe(1);
    const rows = Array.from({ length: 4 }, (_, i) => i);
    let m = 0;
    expect(await allPages<number>(async (f, t) => { m++; return { data: rows.slice(f, t + 1), error: null }; }, 2)).toEqual(rows);
    expect(m).toBe(3);
  });
  it('allPages turns a database error into a safe service error', async () => {
    await expect(allPages(async () => ({ data: null, error: { code: '42501', message: 'denied' } }), 1000)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
