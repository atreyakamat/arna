import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

const signedIn = async () => {
  const s = createInMemoryServices({ requireCheckIn: false, requireMfa: false, now: () => Date.parse('2026-12-08T05:00:00Z') });
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
  const employeeId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  const monthly = await s.checklists.savePersonTask({ employeeId, title: 'Salary sheet', recurrence: { kind: 'monthly', day: 28 } });
  const asked = await s.checklists.savePersonTask({ employeeId, title: 'Fix a tap', recurrence: { kind: 'as_required' } });
  const daily = await s.checklists.savePersonTask({ employeeId, title: 'Office cash' });
  await s.auth.signOut();
  await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
  const get = async (id: string) => (await s.checklists.myAllTasks()).find((t) => t.itemId === id)!;
  return { s, monthly, asked, daily, get };
};

describe('every task a person has (mirrors 0081)', () => {
  it('lists a monthly task long before it is due', async () => {
    const { monthly, get } = await signedIn();
    expect(await get(monthly)).toMatchObject({ dueDate: expect.stringMatching(/^2026-12-/), doneAt: null, canUndo: false });
  });

  it('a monthly task ticked early is done for the month, once, and can be unticked that day', async () => {
    const { s, monthly, get } = await signedIn();
    await s.checklists.tickMyTask(monthly, true);
    await s.checklists.tickMyTask(monthly, true);
    expect((await get(monthly)).doneAt).not.toBeNull();
    expect((await get(monthly)).canUndo).toBe(true);
    await s.checklists.tickMyTask(monthly, false);
    expect((await get(monthly)).doneAt).toBeNull();
  });

  it('marks an as-required task done today', async () => {
    const { s, asked, get } = await signedIn();
    await s.checklists.tickMyTask(asked, true);
    expect((await get(asked)).doneAt).not.toBeNull();
  });

  it('does not tick a daily task from here', async () => {
    const { s, daily } = await signedIn();
    await expect(s.checklists.tickMyTask(daily, true)).rejects.toThrow('today');
  });
});
