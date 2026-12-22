import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadEmployeeSummary } from './employeeSummary';

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.5940, longitude: 73.8081 };

async function world() {
  const s = createInMemoryServices({ seed: 'full', now: () => at('2026-12-16', '19:00') });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('admin');
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  return { s, as, empId };
}

describe('loadEmployeeSummary', () => {
  it('Admin and Super User each get the month for one person: strip, totals, trend', async () => {
    const w = await world();
    for (const who of ['admin', 'superUser'] as const) {
      await w.as(who);
      const v = await loadEmployeeSummary(w.s, { employeeId: w.empId, month: '2026-12-01' });
      expect(v.person.employeeId).toBe(w.empId);
      expect(v.strip).toHaveLength(31);
      expect(v.strip[0]!.date).toBe('2026-12-01');
      expect(v.summary.totals.totalDays).toBe(31);
      expect(v.trend.at(-1)!.month).toBe('2026-12-01');
      expect(v.trend.map((t) => t.month)).toEqual([...v.trend.map((t) => t.month)].sort());
    }
  });

  it('days that have not come stay blank', async () => {
    const w = await world();
    const v = await loadEmployeeSummary(w.s, { employeeId: w.empId, month: '2026-12-01' });
    expect(v.strip.filter((d) => d.date > '2026-12-16').every((d) => d.code === '')).toBe(true);
  });

  it('an employee and a signed-out caller are refused', async () => {
    const w = await world();
    await w.as('employee');
    await expect(loadEmployeeSummary(w.s, { employeeId: w.empId, month: '2026-12-01' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.s.auth.signOut();
    await expect(loadEmployeeSummary(w.s, { employeeId: w.empId, month: '2026-12-01' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('refuses a bad month, a future month and an unknown person', async () => {
    const w = await world();
    await expect(loadEmployeeSummary(w.s, { employeeId: w.empId, month: 'nope' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(loadEmployeeSummary(w.s, { employeeId: w.empId, month: '2027-01-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(loadEmployeeSummary(w.s, { employeeId: 'no-such-person', month: '2026-12-01' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
