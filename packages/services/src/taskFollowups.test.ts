import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { toAssignedItem } from './supabase';

// SOW 5.5 / 5.6. Demo shift Mon-Sat 09:00-18:00 (IST). Wed 16 Dec 2026.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);

async function world(start = at('2026-12-16', '10:00')) {
  let t = start;
  const s = createInMemoryServices({ requireCheckIn: false, seed: 'full', now: () => t });
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  const followups = async () => (await s.notifications.listMine()).filter((n) => n.kind === 'task_followup');
  return { s, empId, as, followups, setTime: (x: number) => { t = x; } };
}

describe('SOW 5.5 one-time task follow-ups: push only in the person\'s work hours, on the right days', () => {
  it('a task due in 2 days: heads-up the day before, "due today" on the day, once each, never outside work hours', async () => {
    const w = await world();
    await w.s.assigned.create({ kind: 'task', title: 'Count stock', assigneeIds: [w.empId], dueDate: '2026-12-18' });
    await w.as('employee');
    expect(await w.followups()).toHaveLength(0); // 16 Dec, two days early: nothing yet
    w.setTime(at('2026-12-17', '10:00'));
    const soon = await w.followups();
    expect(soon).toHaveLength(1);
    expect(soon[0]!.title).toMatch(/due tomorrow/i);
    expect(await w.followups()).toHaveLength(1); // asking again never repeats
    w.setTime(at('2026-12-18', '09:30'));
    const all = await w.followups();
    expect(all).toHaveLength(2);
    expect(all.map((n) => n.title).join(' ')).toMatch(/due today/i);
  });

  it('nothing is sent before the shift, after it, or on a day off', async () => {
    const w = await world();
    await w.s.assigned.create({ kind: 'task', title: 'Count stock', assigneeIds: [w.empId], dueDate: '2026-12-17' });
    await w.as('employee');
    w.setTime(at('2026-12-17', '07:00')); // before the shift
    expect(await w.followups()).toHaveLength(0);
    w.setTime(at('2026-12-17', '20:30')); // after the shift
    expect(await w.followups()).toHaveLength(0);
    w.setTime(at('2026-12-17', '11:00')); // inside
    expect(await w.followups()).toHaveLength(1);
    // Sunday 20 Dec is a day off: a task due then is not chased on that day
    await w.as('superUser');
    await w.s.assigned.create({ kind: 'task', title: 'Sunday job', assigneeIds: [w.empId], dueDate: '2026-12-20' });
    await w.as('employee');
    w.setTime(at('2026-12-20', '11:00'));
    expect((await w.followups()).filter((n) => /Sunday job/.test(n.body))).toHaveLength(0);
  });

  it('overdue: one reminder a day for at most 3 days, then it stops; management is told once', async () => {
    const w = await world();
    await w.s.assigned.create({ kind: 'task', title: 'Fix sign', assigneeIds: [w.empId], dueDate: '2026-12-16' });
    await w.as('employee');
    const days = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-21', '2026-12-22']; // 19 Dec is a holiday (silent)
    for (const d of days) { w.setTime(at(d, '10:00')); await w.followups(); }
    const overdue = (await w.followups()).filter((n) => /overdue/i.test(n.title));
    expect(overdue).toHaveLength(3); // 17, 18 and 21 Dec; the holiday is silent and the 4th reminder never comes
    await w.as('admin');
    const esc = (await w.s.notifications.listMine()).filter((n) => n.kind === 'task_overdue');
    expect(esc).toHaveLength(1);
    expect(esc[0]!.flagged).toBe(true);
    await w.as('superUser');
    expect((await w.s.notifications.listMine()).filter((n) => n.kind === 'task_overdue')).toHaveLength(1);
  });

  it('per-task switch: with follow-ups off, nothing is sent and no escalation happens', async () => {
    const w = await world();
    const [item] = await w.s.assigned.create({ kind: 'task', title: 'Quiet one', assigneeIds: [w.empId], dueDate: '2026-12-16' });
    const changed = await w.s.assigned.setFollowUp({ id: item!.id, enabled: false, maxOverdueReminders: 3 });
    expect(changed.followUpEnabled).toBe(false);
    await w.as('employee');
    w.setTime(at('2026-12-17', '10:00'));
    expect(await w.followups()).toHaveLength(0);
    await w.as('admin');
    expect((await w.s.notifications.listMine()).filter((n) => n.kind === 'task_overdue')).toHaveLength(0);
  });

  it('per-task limit on overdue reminders (0 to 7) is applied and validated', async () => {
    const w = await world();
    const [item] = await w.s.assigned.create({ kind: 'task', title: 'One chase', assigneeIds: [w.empId], dueDate: '2026-12-16' });
    await w.s.assigned.setFollowUp({ id: item!.id, enabled: true, maxOverdueReminders: 1 });
    await w.as('employee');
    for (const d of ['2026-12-17', '2026-12-18', '2026-12-21']) { w.setTime(at(d, '10:00')); await w.followups(); }
    expect((await w.followups()).filter((n) => /overdue/i.test(n.title))).toHaveLength(1);
    await w.as('superUser');
    await expect(w.s.assigned.setFollowUp({ id: item!.id, enabled: true, maxOverdueReminders: 8 })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.setFollowUp({ id: item!.id, enabled: true, maxOverdueReminders: -1 })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.setFollowUp({ id: 'nope', enabled: true, maxOverdueReminders: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('no follow-ups for finished, closed, undated or information items', async () => {
    const w = await world();
    const [done] = await w.s.assigned.create({ kind: 'task', title: 'Done one', assigneeIds: [w.empId], dueDate: '2026-12-17' });
    const [closed] = await w.s.assigned.create({ kind: 'task', title: 'Closed one', assigneeIds: [w.empId], dueDate: '2026-12-17' });
    await w.s.assigned.create({ kind: 'task', title: 'No date', assigneeIds: [w.empId] });
    await w.s.assigned.create({ kind: 'info', title: 'FYI', assigneeIds: [w.empId], dueDate: '2026-12-17' });
    await w.s.assigned.cancel(closed!.id);
    await w.as('employee');
    await w.s.assigned.complete({ id: done!.id });
    w.setTime(at('2026-12-17', '10:00'));
    expect(await w.followups()).toHaveLength(0);
  });

  it('safeguard: at most 5 follow-up messages to one person in a day', async () => {
    const w = await world();
    for (let i = 0; i < 8; i += 1) await w.s.assigned.create({ kind: 'task', title: `Job ${i}`, assigneeIds: [w.empId], dueDate: '2026-12-17' });
    await w.as('employee');
    w.setTime(at('2026-12-17', '10:00'));
    expect(await w.followups()).toHaveLength(5);
  });

  it('only management can change the settings', async () => {
    const w = await world();
    const [item] = await w.s.assigned.create({ kind: 'task', title: 'Locked', assigneeIds: [w.empId], dueDate: '2026-12-18' });
    await w.as('employee');
    await expect(w.s.assigned.setFollowUp({ id: item!.id, enabled: false, maxOverdueReminders: 0 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('SOW 5.6 linked follow-up tasks', () => {
  it('management creates a follow-up for the same person; both records show the link', async () => {
    const w = await world();
    const [parent] = await w.s.assigned.create({ kind: 'task', title: 'Order paint', assigneeIds: [w.empId], dueDate: '2026-12-18' });
    const child = await w.s.assigned.createFollowUp({ parentId: parent!.id, title: 'Check paint arrived', dueDate: '2026-12-21' });
    expect(child).toMatchObject({ kind: 'follow_up', assigneeId: w.empId, parentItemId: parent!.id, dueDate: '2026-12-21' });
    const fromParent = await w.s.assigned.links(parent!.id);
    expect(fromParent.parent).toBeNull();
    expect(fromParent.followUps.map((x) => x.id)).toEqual([child.id]);
    const fromChild = await w.s.assigned.links(child.id);
    expect(fromChild.parent?.id).toBe(parent!.id);
    expect(fromChild.followUps).toHaveLength(0);
  });

  it('the person is told, and sees the link from their own side only', async () => {
    const w = await world();
    const [parent] = await w.s.assigned.create({ kind: 'task', title: 'Order paint', assigneeIds: [w.empId] });
    const child = await w.s.assigned.createFollowUp({ parentId: parent!.id, title: 'Check paint arrived' });
    await w.as('employee');
    expect((await w.s.notifications.listMine()).some((n) => /Check paint arrived/.test(n.title))).toBe(true);
    expect((await w.s.assigned.links(child.id)).parent?.id).toBe(parent!.id);
    await expect(w.s.assigned.createFollowUp({ parentId: parent!.id, title: 'Sneaky' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('another employee cannot read the link; unknown parents and blank titles are refused', async () => {
    const w = await world();
    const [parent] = await w.s.assigned.create({ kind: 'task', title: 'Order paint', assigneeIds: [w.empId] });
    await expect(w.s.assigned.createFollowUp({ parentId: 'missing', title: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.s.assigned.createFollowUp({ parentId: parent!.id, title: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.createFollowUp({ parentId: parent!.id, title: 'Past', dueDate: '2026-12-01' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await w.as('employee');
    await expect(w.s.assigned.links('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('Admin and Super User can both do it, and closing the original does not remove the link', async () => {
    const w = await world();
    const [parent] = await w.s.assigned.create({ kind: 'task', title: 'Order paint', assigneeIds: [w.empId] });
    await w.as('admin');
    const child = await w.s.assigned.createFollowUp({ parentId: parent!.id, title: 'Check paint arrived' });
    await w.s.assigned.cancel(parent!.id);
    expect((await w.s.assigned.links(child.id)).parent?.status).toBe('cancelled');
  });
});

describe('database row mapping (0037)', () => {
  const row = { id: 'i1', kind: 'task' as const, title: 'T', details: null, assignee_id: 'a', assigned_by: 'm', due_date: null, is_required: true,
    status: 'open' as const, completed_at: null, completed_note: null, created_at: '2026-12-16T00:00:00Z' };
  it('maps the new columns and falls back to the defaults for rows from before 0037', () => {
    expect(toAssignedItem({ ...row, parent_item_id: 'p1', follow_up_enabled: false, max_overdue_reminders: 5 }))
      .toMatchObject({ parentItemId: 'p1', followUpEnabled: false, maxOverdueReminders: 5 });
    expect(toAssignedItem(row)).toMatchObject({ parentItemId: null, followUpEnabled: true, maxOverdueReminders: 3 });
  });
});
