import { describe, expect, it } from 'vitest';
import { webRouteForNotification } from './arrivals';
import { loadDashboard } from './dashboard';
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

describe('staff add daily, monthly and as-required tasks; a manager approves each (mirrors 0083)', () => {
  const NOW = Date.parse('2026-12-16T09:05:00+05:30'); // a working Wednesday for the demo employee
  async function world() {
    const s = createInMemoryServices({ seed: 'full', requireMfa: false, requireCheckIn: false, now: () => NOW });
    const as = async (who: 'superUser' | 'admin' | 'employee') => {
      await s.auth.signOut();
      return s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
    };
    const me = (await as('employee')).profileId;
    return { s, as, me };
  }

  it('a new one waits: on no list, not tickable, and only the person and managers see it', async () => {
    const { s, as, me } = await world();
    const before = (await s.checklists.myChecklist()).length;
    await s.checklists.addMyDailyTask({ title: 'Water the plants' });
    await s.checklists.addMyDailyTask({ title: 'Pay the Wi-Fi', kind: 'monthly', day: 20 });
    const id = await s.checklists.addMyDailyTask({ title: 'Fix a tap', kind: 'as_required' });
    expect(await s.checklists.myChecklist()).toHaveLength(before);
    expect((await s.checklists.myAllTasks()).map((t) => t.title)).not.toContain('Fix a tap');
    await expect(s.checklists.tickMyTask(id, true)).rejects.toThrow('not found');
    expect((await s.checklists.listMyOwnTaskRequests()).map((r) => [r.title, r.status])).toEqual([['Fix a tap', 'pending'], ['Pay the Wi-Fi', 'pending'], ['Water the plants', 'pending']]);
    await as('superUser');
    expect((await s.checklists.listPersonTasks(me)).map((t) => t.item.title)).not.toContain('Water the plants');
    expect((await s.checklists.listOwnTaskRequests({ status: 'pending' })).map((r) => r.title)).toEqual(['Water the plants', 'Pay the Wi-Fi', 'Fix a tap']);
    expect((await s.notifications.listMine()).map((x) => x.title)).toContain('Demo Employee wants to add an as required task: Fix a tap');
  });

  it('approved, it becomes a normal task of the kind they chose, which they still cannot delete', async () => {
    const { s, as, me } = await world();
    const daily = await s.checklists.addMyDailyTask({ title: 'Water the plants' });
    const monthly = await s.checklists.addMyDailyTask({ title: 'Pay the Wi-Fi', kind: 'monthly', day: 20 });
    const asked = await s.checklists.addMyDailyTask({ title: 'Fix a tap', kind: 'as_required' });
    await as('superUser');
    await s.checklists.decideOwnTask({ id: daily, approve: true });
    await as('admin');
    await s.checklists.decideOwnTask({ id: monthly, approve: true });
    await s.checklists.decideOwnTask({ id: asked, approve: true });
    await expect(s.checklists.decideOwnTask({ id: daily, approve: false, note: 'Too late' })).rejects.toThrow('Already decided');
    const items = (await s.checklists.listPersonTasks(me)).map((t) => t.item);
    expect(items.find((i) => i.title === 'Pay the Wi-Fi')).toMatchObject({ recurrence: { kind: 'monthly', day: 20 }, isRequired: true });
    expect(items.find((i) => i.title === 'Fix a tap')).toMatchObject({ recurrence: { kind: 'as_required' }, isRequired: false });
    await as('employee');
    const line = (await s.checklists.myChecklist()).find((o) => o.title === 'Water the plants')!;
    expect((await s.checklists.complete(line.id, true)).status).toBe('completed');
    await expect(s.checklists.removePersonTask({ employeeId: me, itemId: line.itemId })).rejects.toThrow('Management only');
    expect((await s.notifications.listMine()).map((x) => x.title)).toContain('Approved: Water the plants');
  });

  it('refused, it is on no list and the person sees the reason, which is needed', async () => {
    const { s, as } = await world();
    const id = await s.checklists.addMyDailyTask({ title: 'Long lunch' });
    await as('superUser');
    await expect(s.checklists.decideOwnTask({ id, approve: false })).rejects.toThrow('Say why');
    await s.checklists.decideOwnTask({ id, approve: false, note: 'Not a task' });
    expect(await s.checklists.listOwnTaskRequests({ status: 'pending' })).toEqual([]);
    await as('employee');
    expect((await s.checklists.myChecklist()).map((o) => o.title)).not.toContain('Long lunch');
    expect((await s.checklists.listMyOwnTaskRequests())[0]).toMatchObject({ status: 'rejected', decisionNote: 'Not a task' });
    await expect(s.checklists.addMyDailyTask({ title: 'Long lunch' })).resolves.toBeTruthy();
  });

  it('staff cannot approve, read the managers\' list, or add the same one twice while it waits', async () => {
    const { s } = await world();
    const id = await s.checklists.addMyDailyTask({ title: 'Water the plants' });
    await expect(s.checklists.decideOwnTask({ id, approve: true })).rejects.toThrow('Management only');
    await expect(s.checklists.listOwnTaskRequests()).rejects.toThrow('Management only');
    await expect(s.checklists.addMyDailyTask({ title: ' water the PLANTS ' })).rejects.toThrow('waiting for approval');
    await expect(s.checklists.addMyDailyTask({ title: 'No day', kind: 'monthly' })).rejects.toThrow('day of the month');
  });

  it('approved after they left for the day, it starts tomorrow', async () => {
    const { s, as, me } = await world();
    const [shop] = await s.workplaces.listForEmployee(me);
    const punch = (eventType: 'check_in' | 'check_out') => s.attendance.record({
      workplaceId: shop!.id, eventType, gpsState: 'ok', latitude: 15.594, longitude: 73.8081, accuracyM: 10, reason: null,
      exceptionReason: eventType === 'check_out' ? 'Done' : null, idempotencyKey: `own-${eventType}-key`,
    } as never);
    await punch('check_in');
    const id = await s.checklists.addMyDailyTask({ title: 'Lock the store' });
    await punch('check_out');
    await as('superUser');
    await s.checklists.decideOwnTask({ id, approve: true });
    expect((await s.checklists.listPersonTasks(me)).find((t) => t.item.title === 'Lock the store')!.assignment.startsOn).toBe('2026-12-17');
    expect((await s.checklists.listOccurrences({ date: '2026-12-16', employeeId: me })).map((o) => o.title)).not.toContain('Lock the store');
  });

  it('needs a check-in first', async () => {
    const s = createInMemoryServices();
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.checklists.addMyDailyTask({ title: 'Water the plants' })).rejects.toThrow('Check in first');
  });

  it('is on the board until decided, and every notice opens the screen where it is answered', async () => {
    const { s, as } = await world();
    const id = await s.checklists.addMyDailyTask({ title: 'Water the plants' });
    await as('superUser');
    expect((await loadDashboard(s, NOW)).attention.find((a) => a.key === 'own_tasks')).toMatchObject({
      count: 1, title: '1 new task from staff to approve', detail: 'Demo Employee', web: '/checklists', mobile: { pathname: '/more/own-tasks' },
    });
    await s.checklists.decideOwnTask({ id, approve: true });
    expect((await loadDashboard(s, NOW)).attention.find((a) => a.key === 'own_tasks')).toBeUndefined();
    expect(routeForNotification('admin', 'own_daily_task', 'p1')).toEqual({ path: '/more/own-tasks' });
    expect(routeForNotification('employee', 'own_task_decision', 'r1')).toEqual({ path: '/tasks' });
    expect(webRouteForNotification('own_daily_task')).toBe('/checklists');
  });
});
