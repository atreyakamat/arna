import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadPersonMonth } from './personMonth';

const at = (iso: string) => Date.parse(iso);

describe('loadPersonMonth', () => {
  async function world() {
    let now = at('2026-12-07T09:00:00+05:30'); // a Monday
    const s = createInMemoryServices({ seed: 'full', now: () => now });
    const as = async (who: 'admin' | 'superUser' | 'employee') => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password); };
    await as('admin');
    const person = (await s.employees.list()).find((p) => p.role === 'employee')!;
    const [place] = await s.workplaces.list();
    let k = 0;
    const punch = async (iso: string, eventType: 'check_in' | 'check_out') => {
      now = at(iso); await as('employee');
      await s.attendance.record({ workplaceId: place!.id, eventType, gpsState: 'ok', latitude: place!.latitude, longitude: place!.longitude, accuracyM: 5, idempotencyKey: `month-key-${k += 1}` } as never);
    };
    await s.assigned.create({ kind: 'task', title: 'Order towels', assigneeIds: [person.id], dueDate: '2026-12-08' });
    await s.assigned.create({ kind: 'task', title: 'Call the plumber', assigneeIds: [person.id], dueDate: '2026-12-20' });
    await s.pay.setRate({ employeeId: person.id, rupees: 31_000, effectiveFrom: '2026-12-01' });
    await punch('2026-12-07T09:00:00+05:30', 'check_in');
    await punch('2026-12-07T17:05:00+05:30', 'check_out');
    await punch('2026-12-08T09:00:00+05:30', 'check_in'); // never checked out
    now = at('2026-12-10T10:00:00+05:30'); // nobody came on the 9th
    await as('superUser');
    await s.pay.raise({ employeeId: person.id, kind: 'incentive', workDate: '2026-12-07', reason: 'Extra shift', rupees: 500 });
    await s.pay.raise({ employeeId: person.id, kind: 'penalty', workDate: '2026-12-08', reason: 'No check-out', rupees: 200 });
    return { s, as, person, now };
  }

  it('joins the days and hours, tasks, penalties, incentives and pay', async () => {
    const { s, person, now } = await world();
    const m = await loadPersonMonth(s, { employeeId: person.id, month: '2026-12', nowMs: now });
    const day = (d: number) => m.days[d - 1]!;
    expect(day(7)).toMatchObject({ word: 'In', hours: '8:05', tone: 'good' });
    expect(day(8)).toMatchObject({ word: 'No check-out', tone: 'warn' });
    expect(day(9)).toMatchObject({ word: 'Absent', hours: null, tone: 'bad' });
    expect(day(31)).toMatchObject({ word: '', hours: null, tone: 'empty' });
    expect(m.days).toHaveLength(31);
    expect(m.tasks.map((t) => [t.title, t.word])).toEqual([['Order towels', 'Past its deadline'], ['Call the plumber', 'Still open']]);
    expect(m.adjustments.map((a) => [a.kind, a.counts])).toEqual(expect.arrayContaining([['incentive', true], ['penalty', false]]));
    // the same line as the salary sheet, and the same card as People
    expect(m.salary).toEqual((await s.pay.salaryMonth('2026-12')).lines.find((l) => l.employeeId === person.id));
    expect(m.salary!.incentivePaise).toBe(50_000);
    expect(m.card!.absentDates).toContain('2026-12-09');
    expect(m.salaryFinal).toBe(false);
  });

  it('is for managers only', async () => {
    const { s, as, person, now } = await world();
    await as('employee');
    await expect(loadPersonMonth(s, { employeeId: person.id, month: '2026-12', nowMs: now })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
