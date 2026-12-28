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
