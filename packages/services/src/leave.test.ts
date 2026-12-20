import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { toLeave } from './supabase';

// Wed 16 Dec 2026. Demo shift Mon-Sat 09:00-18:00; Sunday is a day off.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);

async function world() {
  let t = at('2026-12-16', '10:00');
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('superUser');
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  await as('employee');
  return { s, as, empId, setTime: (x: number) => { t = x; } };
}

describe('leave (in-memory adapter mirrors 0023)', () => {
  it('needs 3 days notice: the first day can be 19 Dec or later when asking on 16 Dec', async () => {
    const { s } = await world();
    await expect(s.leave.request({ startDate: '2026-12-18', endDate: '2026-12-18', reason: 'Wedding' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const l = await s.leave.request({ startDate: '2026-12-19', endDate: '2026-12-21', reason: ' Sister wedding ' });
    expect(l).toMatchObject({ status: 'pending', reason: 'Sister wedding', startDate: '2026-12-19' });
  });

  it('refuses bad ranges, missing reasons, more than 31 days, overlaps', async () => {
    const { s } = await world();
    await expect(s.leave.request({ startDate: '2026-12-25', endDate: '2026-12-24', reason: 'x y z' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.leave.request({ startDate: '2026-12-25', endDate: '2026-12-26', reason: ' ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.leave.request({ startDate: '2026-12-25', endDate: '2027-02-01', reason: 'Long trip' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await s.leave.request({ startDate: '2026-12-25', endDate: '2026-12-27', reason: 'Trip' });
    await expect(s.leave.request({ startDate: '2026-12-27', endDate: '2026-12-28', reason: 'More' })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await s.leave.listMine()).toHaveLength(1);
  });

  it('any Admin or Super User decides; rejecting needs a note; the employee is told; deciding twice is refused', async () => {
    const { s, as } = await world();
    const l = await s.leave.request({ startDate: '2026-12-25', endDate: '2026-12-26', reason: 'Trip' });
    await expect(s.leave.decide({ id: l.id, approve: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await as('admin');
    expect((await s.notifications.listMine()).some((n) => n.kind === 'leave_request')).toBe(true);
    await expect(s.leave.decide({ id: l.id, approve: false })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect((await s.leave.decide({ id: l.id, approve: false, note: 'Busy week' }))).toMatchObject({ status: 'rejected', decisionNote: 'Busy week' });
    await as('superUser');
    await expect(s.leave.decide({ id: l.id, approve: true })).rejects.toMatchObject({ code: 'CONFLICT' });
    await as('employee');
    expect((await s.notifications.listMine()).find((n) => n.kind === 'leave_decision')).toMatchObject({ title: 'Your casual leave was not approved' });
    const l2 = await s.leave.request({ startDate: '2026-12-25', endDate: '2026-12-26', reason: 'Trip again' });
    await as('superUser');
    expect(await s.leave.list({ status: 'pending' })).toHaveLength(1);
    expect((await s.leave.decide({ id: l2.id, approve: true })).status).toBe('approved');
  });

  it('approved leave makes the working days days off; taking it back restores them', async () => {
    const { s, as, empId } = await world();
    const l = await s.leave.request({ startDate: '2026-12-22', endDate: '2026-12-24', reason: 'Family trip' }); // Tue-Thu
    await as('superUser');
    await s.leave.decide({ id: l.id, approve: true });
    for (const d of ['2026-12-22', '2026-12-23', '2026-12-24']) expect(await s.schedules.resolve(empId, d)).toEqual({ kind: 'off', reason: 'override' });
    expect(await s.schedules.resolve(empId, '2026-12-21')).toMatchObject({ kind: 'working' });
    expect(await s.schedules.resolve(empId, '2026-12-26')).toMatchObject({ kind: 'working' });
    await as('employee');
    expect((await s.leave.cancel(l.id)).status).toBe('cancelled');
    expect(await s.schedules.resolve(empId, '2026-12-23')).toMatchObject({ kind: 'working' });
    await expect(s.leave.cancel(l.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('an employee cannot withdraw approved leave that has started, or someone else\'s request; management can', async () => {
    const { s, as, setTime } = await world();
    const l = await s.leave.request({ startDate: '2026-12-22', endDate: '2026-12-24', reason: 'Family trip' });
    await as('admin');
    await s.leave.decide({ id: l.id, approve: true });
    setTime(at('2026-12-22', '10:00'));
    await as('employee');
    await expect(s.leave.cancel(l.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await as('admin');
    expect((await s.leave.cancel(l.id)).status).toBe('cancelled');
    await expect(s.leave.cancel('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('days that have passed cannot be approved', async () => {
    const { s, as, setTime } = await world();
    const l = await s.leave.request({ startDate: '2026-12-22', endDate: '2026-12-23', reason: 'Trip' });
    setTime(at('2026-12-24', '10:00'));
    await as('admin');
    await expect(s.leave.decide({ id: l.id, approve: true })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('maps a database row', () => {
    expect(toLeave({ id: 'l', employee_id: 'e', start_date: '2026-12-25', end_date: '2026-12-26', reason: 'r', status: 'approved', decided_at: null, decision_note: null, created_at: 'x', leave_type: 'sick', paid_days: 1, unpaid_days: 0, decider: { full_name: 'Boss' } }))
      .toMatchObject({ decidedByName: 'Boss', employeeName: null, status: 'approved', leaveType: 'sick', paidDays: 1 });
  });
});
