import { describe, expect, it } from 'vitest';
import { datesBetween, statementDayCode, statementTotals } from '@arna/business-logic';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

// Wed 16 Dec 2026. Demo shift Mon-Sat 09:00-18:00; 19 Dec is a holiday; Sunday 20 Dec is off.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.5940, longitude: 73.8081 };

async function world(start = at('2026-12-16', '19:00')) {
  let t = start;
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('admin');
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  let n = 0;
  const punch = async (eventType: 'check_in' | 'check_out') => {
    await as('employee');
    const [shop] = await s.workplaces.listForEmployee(empId);
    const r = await s.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, idempotencyKey: `stm-key-${++n}-pad` } as never);
    await as('admin');
    return r;
  };
  return { s, empId, as, punch, setTime: (x: number) => { t = x; } };
}

describe('monthly statement (in-memory adapter mirrors 0048)', () => {
  it('only management can read it; employees and signed-out callers are refused', async () => {
    const w = await world();
    expect((await w.s.pay.monthlyStatement('2026-12')).people.length).toBeGreaterThan(0);
    await w.as('superUser');
    expect((await w.s.pay.monthlyStatement('2026-12')).people.length).toBeGreaterThan(0);
    await w.as('employee');
    await expect(w.s.pay.monthlyStatement('2026-12')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.s.auth.signOut();
    await expect(w.s.pay.monthlyStatement('2026-12')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('refuses a future month, a bad month and one older than two years', async () => {
    const w = await world();
    await expect(w.s.pay.monthlyStatement('2027-01')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.pay.monthlyStatement('nope')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.pay.monthlyStatement('2024-11')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('has one row per day of the month for each person, in date order', async () => {
    const w = await world();
    const st = await w.s.pay.monthlyStatement('2026-12');
    expect(st.month).toBe('2026-12-01');
    expect(st.today).toBe('2026-12-16');
    for (const p of st.people) {
      expect(p.days).toHaveLength(31);
      expect(p.days.map((d) => d.date)).toEqual([...p.days.map((d) => d.date)].sort());
      expect(p.days[0]!.date).toBe('2026-12-01');
      expect(p.days[30]!.date).toBe('2026-12-31');
    }
  });

  it('turns a real day into codes: present, holiday, weekly off, absent, blank after today', async () => {
    const w = await world(at('2026-12-21', '09:05'));
    await w.punch('check_in');
    w.setTime(at('2026-12-21', '18:05'));
    await w.punch('check_out');
    const st = await w.s.pay.monthlyStatement('2026-12');
    const p = st.people.find((x) => x.employeeId === w.empId)!;
    const ctx = { today: st.today, started: '2026-01-01', leftAfter: null };
    const code = (date: string) => statementDayCode(p.days.find((d) => d.date === date)!, ctx);
    expect(st.today).toBe('2026-12-21');
    expect(code('2026-12-21')).toBe('P');
    expect(code('2026-12-19')).toBe('H');
    expect(code('2026-12-20')).toBe('WO');
    expect(code('2026-12-17')).toBe('A');
    expect(code('2026-12-22')).toBe('');
    expect(code('2026-12-31')).toBe('');
    const codes = p.days.map((d) => statementDayCode(d, ctx));
    const totals = statementTotals(codes, datesBetween(st.month, st.end).length);
    expect(totals.totalDays).toBe(31);
    expect(totals.presentDays).toBeGreaterThanOrEqual(1);
  });

  it('an inactive person with no attendance that month is not listed; with attendance they stay', async () => {
    const w = await world(at('2026-12-21', '09:05'));
    await w.punch('check_in');
    await w.s.employees.setActive(w.empId, false);
    expect((await w.s.pay.monthlyStatement('2026-12')).people.some((p) => p.employeeId === w.empId)).toBe(true);
    expect((await w.s.pay.monthlyStatement('2026-11')).people.some((p) => p.employeeId === w.empId)).toBe(false);
  });
});
