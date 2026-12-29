import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

// Wed 16 Dec 2026, 09:05 IST.
const NOW = Date.parse('2026-12-16T09:05:00+05:30');

async function world() {
  const s = createInMemoryServices({ seed: 'full', now: () => NOW });
  const as = async (who: 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  const [task] = await s.assigned.create({ kind: 'task', title: 'Water plants', assigneeIds: [empId] });
  const item = await s.checklists.saveItem({ title: 'Check towels', recurrence: { kind: 'as_required' } });
  await s.checklists.sendAsRequired({ itemId: item.id, employeeIds: [empId] });
  await as('employee');
  const [shop] = await s.workplaces.listForEmployee(empId);
  let n = 0;
  const punch = (eventType: 'check_in' | 'check_out') => s.attendance.record({
    workplaceId: shop!.id, eventType, gpsState: 'ok', latitude: 15.594, longitude: 73.8081, accuracyM: 10, reason: null, exceptionReason: eventType === 'check_out' ? 'Will finish tomorrow' : null, idempotencyKey: `lock-key-${++n}-pad`,
  } as never);
  return { s, task: task!, punch };
}

describe('after check-out, unfinished tasks are locked (mirrors 0068)', () => {
  it('refuses finishing, starting and ticking until the next check-in', async () => {
    const { s, task, punch } = await world();
    await punch('check_in');
    const line = (await s.checklists.myChecklist()).find((o) => o.title === 'Check towels')!;
    await punch('check_out');
    await expect(s.checklists.complete(line.id, true)).rejects.toThrow('You have checked out');
    await expect(s.assigned.complete({ id: task.id })).rejects.toThrow('You have checked out');
    await expect(s.assigned.start(task.id)).rejects.toThrow('You have checked out');
    await punch('check_in');
    expect((await s.checklists.complete(line.id, true)).status).toBe('completed');
    expect((await s.assigned.complete({ id: task.id })).status).toBe('done');
  });
});

describe('before check-in and very short sessions (mirrors 0069)', () => {
  it('refuses task changes before the first check-in', async () => {
    const { s, task } = await world();
    await expect(s.assigned.complete({ id: task.id })).rejects.toThrow('Check in first');
  });

  it('flags a check-out within 5 minutes of the check-in', async () => {
    const { punch } = await world();
    await punch('check_in');
    const out = await punch('check_out');
    expect(out.reviewRequired).toBe(true);
    expect(out.reason).toContain('Very short session');
  });
});
