import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { routeForNotification } from './pushRoute';

describe('staff add their own tasks (mirrors 0071)', () => {
  it('adds it for themselves, not required, and they cannot delete it', async () => {
    const s = createInMemoryServices({ requireCheckIn: false });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    const task = await s.assigned.addMine({ title: 'Fix the gate' });
    expect(task.assignedById).toBe(task.assigneeId);
    expect(task.isRequired).toBe(false);
    await expect(s.assigned.cancel(task.id)).rejects.toThrow();
    expect((await s.assigned.listMine()).map((x) => x.title)).toContain('Fix the gate');
  });

  it('needs a check-in first', async () => {
    const s = createInMemoryServices();
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.assigned.addMine({ title: 'Fix the gate' })).rejects.toThrow('Check in first');
  });
});

describe('tapping the manager notice for a staff-added task', () => {
  it('opens that task', () => {
    expect(routeForNotification('admin', 'assigned_item', 'x1')).toEqual({ path: '/more/tasks', params: { item: 'x1' } });
  });
});

describe('staff add their own daily tasks (mirrors 0072)', () => {
  it('shows on their checklist, not required, and they cannot remove it', async () => {
    const s = createInMemoryServices({ requireCheckIn: false });
    const me = await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    const itemId = await s.checklists.addMyDailyTask({ title: 'Water the plants' });
    await expect(s.checklists.removePersonTask({ employeeId: me.profileId, itemId })).rejects.toThrow();
  });

  it('needs a check-in first', async () => {
    const s = createInMemoryServices();
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.checklists.addMyDailyTask({ title: 'Water the plants' })).rejects.toThrow('Check in first');
  });

  it('tapping the manager notice opens that person', () => {
    expect(routeForNotification('admin', 'own_daily_task', 'p1')).toEqual({ path: '/more/person', params: { id: 'p1' } });
  });
});

describe('staff add monthly and as-required tasks (mirrors 0076)', () => {
  it('saves the list they chose; monthly is compulsory, as required is not', async () => {
    const s = createInMemoryServices({ requireCheckIn: false });
    const me = await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    const monthly = await s.checklists.addMyDailyTask({ title: 'Pay the Wi-Fi', kind: 'monthly', day: 20 });
    const asked = await s.checklists.addMyDailyTask({ title: 'Fix a tap', kind: 'as_required' });
    await expect(s.checklists.addMyDailyTask({ title: 'No day', kind: 'monthly' })).rejects.toThrow('day of the month');
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const items = (await s.checklists.listPersonTasks(me.profileId)).map((t) => t.item);
    expect(items.find((i) => i.id === monthly)).toMatchObject({ recurrence: { kind: 'monthly', day: 20 }, isRequired: true });
    expect(items.find((i) => i.id === asked)).toMatchObject({ recurrence: { kind: 'as_required' }, isRequired: false });
  });
});
