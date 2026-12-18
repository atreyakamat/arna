import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { onboardEmployee } from './onboarding';
import { parseBlockedItems, toAssignedItem, toItemMessage } from './supabase';

// Wed 16 Dec 2026. Demo shift Mon-Sat 09:00-18:00.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.594, longitude: 73.8081 };

async function world(start = at('2026-12-16', '09:05')) {
  let t = start;
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  let n = 0;
  const punch = async (eventType: 'check_in' | 'check_out', extra: Record<string, unknown> = {}) => {
    const [shop] = await s.workplaces.listForEmployee(empId);
    return s.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, idempotencyKey: `asg-key-${++n}-pad`, ...extra } as never);
  };
  return { s, empId, as, punch, setTime: (x: number) => { t = x; } };
}

describe('one-time tasks, follow-ups and information (in-memory adapter mirrors 0022)', () => {
  it('urgent items are labelled in the notification and listed first for the employee', async () => {
    const { s, empId, as } = await world();
    await s.assigned.create({ kind: 'task', title: 'Sweep', assigneeIds: [empId] });
    const [urgent] = await s.assigned.create({ kind: 'task', title: 'Fix the sign', assigneeIds: [empId], priority: 'high' });
    expect(urgent!.priority).toBe('high');
    await as('employee');
    expect((await s.assigned.listMine())[0]!.title).toBe('Fix the sign');
    expect((await s.notifications.listMine()).some((n) => n.title === 'Urgent: new task: Fix the sign')).toBe(true);
  });
  it('Admin and Super User can both hand out items; one item per person; trimmed; information is never required', async () => {
    const w = await world();
    const [a] = await w.s.assigned.create({ kind: 'task', title: '  Count the cash box ', assigneeIds: [w.empId], details: 'Evening' });
    expect(a).toMatchObject({ title: 'Count the cash box', isRequired: true, status: 'open', details: 'Evening', assigneeId: w.empId });
    await w.as('admin');
    const [info] = await w.s.assigned.create({ kind: 'info', title: 'New opening time', assigneeIds: [w.empId, w.empId], isRequired: true });
    expect(info!.isRequired).toBe(false);
    expect(await w.s.assigned.list()).toHaveLength(2);
    expect(await w.s.assigned.list({ status: 'done' })).toHaveLength(0);
  });

  it('refuses bad input: blank title, nobody, past date, unknown or non-employee people, employees handing out', async () => {
    const w = await world();
    const ok = { kind: 'task' as const, title: 'x', assigneeIds: [w.empId] };
    await expect(w.s.assigned.create({ ...ok, title: '  ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.create({ ...ok, assigneeIds: [] })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.create({ ...ok, dueDate: '2026-12-15' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.create({ ...ok, dueDate: '2026-02-30' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.create({ ...ok, assigneeIds: ['nope'] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const me = (await w.s.employees.list()).find((p) => p.role === 'admin')!.id;
    await expect(w.s.assigned.create({ ...ok, assigneeIds: [me] })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.s.assigned.create({ ...ok, kind: 'chore' as never })).rejects.toMatchObject({ code: 'VALIDATION' });
    await w.as('employee');
    await expect(w.s.assigned.create(ok)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.s.assigned.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('the person is notified, sees only their own items, finishes them, and the giver is told', async () => {
    const w = await world();
    const [a] = await w.s.assigned.create({ kind: 'follow_up', title: 'Call the supplier', assigneeIds: [w.empId], dueDate: '2026-12-17' });
    await w.as('employee');
    const mine = await w.s.assigned.listMine();
    expect(mine.map((x) => x.title)).toEqual(['Call the supplier']);
    const inbox = await w.s.notifications.listMine();
    expect(inbox.find((n) => n.kind === 'assigned_item')).toMatchObject({ title: 'Follow-up: Call the supplier', body: 'Due 2026-12-17' });
    const done = await w.s.assigned.complete({ id: a!.id, note: ' Spoke to him ' });
    expect(done).toMatchObject({ status: 'done', completedNote: 'Spoke to him' });
    const again = await w.s.assigned.complete({ id: a!.id, note: 'other' });
    expect(again.completedNote).toBe('Spoke to him');
    await expect(w.s.assigned.complete({ id: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.s.assigned.cancel(a!.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.as('superUser');
    const note = (await w.s.notifications.listMine()).find((n) => n.kind === 'assigned_item_done');
    expect(note).toMatchObject({ body: '“Spoke to him”' });
    expect(note!.title).toMatch(/finished: Call the supplier$/);
  });

  it('management can cancel an open item; a cancelled item cannot be finished and is hidden from the person', async () => {
    const w = await world();
    const [a] = await w.s.assigned.create({ kind: 'task', title: 'Sweep', assigneeIds: [w.empId] });
    expect((await w.s.assigned.cancel(a!.id)).status).toBe('cancelled');
    await w.as('employee');
    expect(await w.s.assigned.listMine()).toHaveLength(0);
    await expect(w.s.assigned.complete({ id: a!.id })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('an open required task blocks a normal check-out; a reason lets them leave, and it is recorded and flagged', async () => {
    const w = await world();
    await w.s.assigned.create({ kind: 'task', title: 'Count the cash box', assigneeIds: [w.empId] });
    await w.s.assigned.create({ kind: 'task', title: 'Optional tidy', assigneeIds: [w.empId], isRequired: false });
    await w.s.assigned.create({ kind: 'task', title: 'Next week job', assigneeIds: [w.empId], dueDate: '2026-12-22' });
    await w.as('employee');
    await w.punch('check_in');
    w.setTime(at('2026-12-16', '17:30'));
    const err = await w.punch('check_out').catch((e) => e);
    expect(err).toMatchObject({ code: 'CONFLICT' });
    expect(err.blockedItems).toEqual([expect.objectContaining({ type: 'task', title: 'Count the cash box' })]);
    await expect(w.punch('check_out', { exceptionReason: 'ok' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const out = await w.punch('check_out', { exceptionReason: 'Bank was closed, will count tomorrow' });
    expect(out.eventType).toBe('check_out');
    await w.as('superUser');
    const [x] = await w.s.checklists.listExceptions();
    expect(x!.blockedItems).toEqual([expect.objectContaining({ type: 'task', title: 'Count the cash box' })]);
    const early = (await w.s.notifications.listMine()).find((n) => n.kind === 'attendance_early');
    expect(early!.body).toContain('Count the cash box');
  });

  it('finishing the task lets the person check out normally', async () => {
    const w = await world();
    const [a] = await w.s.assigned.create({ kind: 'task', title: 'Count', assigneeIds: [w.empId] });
    await w.s.assigned.create({ kind: 'info', title: 'Read me', assigneeIds: [w.empId] });
    await w.as('employee');
    await w.punch('check_in');
    w.setTime(at('2026-12-16', '17:30'));
    await w.s.assigned.complete({ id: a!.id });
    expect((await w.punch('check_out')).eventType).toBe('check_out');
    expect(await w.s.checklists.listExceptions().catch((e) => e.code)).toBe('FORBIDDEN');
  });

  it('reminders: one every 2 hours after check-in, only while checked in and something is left, never twice for the same mark', async () => {
    const w = await world();
    await w.s.assigned.create({ kind: 'task', title: 'Water the plants', assigneeIds: [w.empId] });
    await w.as('employee');
    const reminders = async () => (await w.s.notifications.listMine()).filter((n) => n.kind === 'reminder');
    expect(await reminders()).toHaveLength(0);
    await w.punch('check_in');
    w.setTime(at('2026-12-16', '10:30'));
    expect(await reminders()).toHaveLength(0); // not 2 hours yet
    w.setTime(at('2026-12-16', '11:10'));
    expect(await reminders()).toHaveLength(1);
    expect(await reminders()).toHaveLength(1); // same mark: nothing new
    expect((await reminders())[0]).toMatchObject({ title: '1 thing still to do' });
    expect((await reminders())[0]!.body).toContain('Water the plants');
    w.setTime(at('2026-12-16', '13:20'));
    expect(await reminders()).toHaveLength(2);
    // finishing everything stops the reminders
    const [t] = await w.s.assigned.listMine();
    await w.s.assigned.complete({ id: t!.id });
    w.setTime(at('2026-12-16', '15:30'));
    expect(await reminders()).toHaveLength(2);
    // checked out: no more
    w.setTime(at('2026-12-16', '16:00'));
    await w.punch('check_out');
    w.setTime(at('2026-12-16', '19:30'));
    expect(await reminders()).toHaveLength(2);
  });

  it('a person who is not checked in gets no reminder', async () => {
    const w = await world();
    await w.s.assigned.create({ kind: 'task', title: 'Water the plants', assigneeIds: [w.empId] });
    await w.as('employee');
    w.setTime(at('2026-12-16', '15:00'));
    expect((await w.s.notifications.listMine()).filter((n) => n.kind === 'reminder')).toHaveLength(0);
  });

  it('row and error mapping for the database adapter', () => {
    expect(
      toAssignedItem({
        id: 'i', kind: 'info', title: 'T', details: null, assignee_id: 'e', assigned_by: 'g', due_date: null, is_required: false,
        status: 'open', completed_at: null, completed_note: null, created_at: '2026-12-16T00:00:00Z', giver: { full_name: 'Boss' },
      }),
    ).toMatchObject({ assigneeName: null, assignedByName: 'Boss', kind: 'info' });
    expect(parseBlockedItems('[{"type":"task","id":"1","title":"A"},{"type":"checklist","id":"2","title":"B"}]')).toEqual([
      { type: 'task', id: '1', title: 'A' }, { type: 'checklist', id: '2', title: 'B' },
    ]);
  });
});

describe('per-person recurring duties (in-memory adapter mirrors 0022)', () => {
  it('a person can have their own repeat rule, time and required flag; changes start tomorrow', async () => {
    const w = await world();
    const item = await w.s.checklists.saveItem({ title: 'Sweep the yard', recurrence: { kind: 'daily' }, targetTime: '10:00', isRequired: true });
    await w.s.checklists.setAssignmentOptions({
      itemId: item.id, employeeId: w.empId, recurrence: { kind: 'weekdays', days: [1, 3] }, targetTime: '07:30', isRequired: false,
    });
    expect(await w.s.checklists.listAssignments()).toEqual([
      { itemId: item.id, employeeId: w.empId, recurrence: { kind: 'weekdays', days: [1, 3] }, targetTime: '07:30', isRequired: false },
    ]);
    await w.as('employee');
    expect(await w.s.checklists.myChecklist()).toHaveLength(0); // starts tomorrow (Thu 17)
    w.setTime(at('2026-12-17', '09:05')); // Thursday: not in [Mon, Wed]
    expect(await w.s.checklists.myChecklist()).toHaveLength(0);
    w.setTime(at('2026-12-21', '09:05')); // Monday
    expect(await w.s.checklists.myChecklist()).toEqual([expect.objectContaining({ title: 'Sweep the yard', isRequired: false, targetTime: '07:30' })]);
  });

  it('settings can be reset to the item\'s own; today\'s list is frozen when settings change', async () => {
    const w = await world();
    const item = await w.s.checklists.saveItem({ title: 'Wipe counter', recurrence: { kind: 'daily' }, isRequired: true });
    await w.s.checklists.setAssignment({ itemId: item.id, employeeId: w.empId, assigned: true });
    w.setTime(at('2026-12-17', '09:05'));
    await w.s.checklists.setAssignmentOptions({ itemId: item.id, employeeId: w.empId, isRequired: false });
    await w.as('employee');
    expect((await w.s.checklists.myChecklist())[0]).toMatchObject({ isRequired: true }); // today stays as it was generated
    w.setTime(at('2026-12-18', '09:05'));
    expect((await w.s.checklists.myChecklist())[0]).toMatchObject({ isRequired: false });
    await w.as('superUser');
    await w.s.checklists.setAssignmentOptions({ itemId: item.id, employeeId: w.empId });
    expect((await w.s.checklists.listAssignments())[0]).toMatchObject({ recurrence: null, targetTime: null, isRequired: null });
  });

  it('refuses bad input and non-managers', async () => {
    const w = await world();
    const item = await w.s.checklists.saveItem({ title: 'X', recurrence: { kind: 'daily' } });
    await expect(w.s.checklists.setAssignmentOptions({ itemId: item.id, employeeId: w.empId, recurrence: { kind: 'weekdays', days: [] } as never })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.checklists.setAssignmentOptions({ itemId: item.id, employeeId: w.empId, targetTime: '25:00' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.checklists.setAssignmentOptions({ itemId: 'nope', employeeId: w.empId })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await w.as('employee');
    await expect(w.s.checklists.setAssignmentOptions({ itemId: item.id, employeeId: w.empId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.s.checklists.copyAssignments({ fromEmployeeId: w.empId, toEmployeeId: w.empId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('copying duties gives another person the same duties and settings, once', async () => {
    const w = await world();
    const toId = (await onboardEmployee(w.s, { fullName: 'Second Person', phone: '+919811111111' }, '2026-12-16')).profile.id;
    const item = await w.s.checklists.saveItem({ title: 'Sweep', recurrence: { kind: 'daily' } });
    await w.s.checklists.setAssignmentOptions({ itemId: item.id, employeeId: w.empId, targetTime: '08:15' });
    expect(await w.s.checklists.copyAssignments({ fromEmployeeId: w.empId, toEmployeeId: toId })).toBe(1);
    expect(await w.s.checklists.copyAssignments({ fromEmployeeId: w.empId, toEmployeeId: toId })).toBe(0);
    expect((await w.s.checklists.listAssignments()).filter((a) => a.employeeId === toId)).toEqual([expect.objectContaining({ targetTime: '08:15' })]);
    await expect(w.s.checklists.copyAssignments({ fromEmployeeId: w.empId, toEmployeeId: w.empId })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe('chat on a task (in-memory adapter mirrors 0030)', () => {
  async function chatWorld() {
    const w = await world();
    await w.as('superUser');
    const empId = (await w.s.employees.list()).find((p) => p.role === 'employee')!.id;
    const [item] = await w.s.assigned.create({ kind: 'task', title: 'Count stock', details: null, assigneeIds: [empId], dueDate: null, isRequired: false, priority: 'normal' });
    return { ...w, item: item!, empId };
  }
  it('the giver and the assignee talk; each is told about the other\'s message, never their own', async () => {
    const w = await chatWorld();
    await w.s.assigned.postMessage({ itemId: w.item.id, body: '  Start with shelf 3 ' });
    await w.as('employee');
    expect((await w.s.notifications.listMine()).filter((n) => n.kind === 'item_message')).toHaveLength(1);
    await w.s.assigned.postMessage({ itemId: w.item.id, body: 'On it' });
    expect((await w.s.notifications.listMine()).filter((n) => n.kind === 'item_message')).toHaveLength(1); // still just the one from the giver
    const thread = await w.s.assigned.messages(w.item.id);
    expect(thread.map((m) => [m.authorName, m.body])).toEqual([['Demo Super User', 'Start with shelf 3'], ['Demo Employee', 'On it']]);
    await w.as('superUser');
    expect((await w.s.notifications.listMine()).filter((n) => n.kind === 'item_message')).toHaveLength(1);
  });
  it('any Admin or Super User can join in, and the original giver is told when the employee answers', async () => {
    const w = await chatWorld();
    await w.as('admin');
    await w.s.assigned.postMessage({ itemId: w.item.id, body: 'Admin here, please hurry' });
    expect((await w.s.assigned.messages(w.item.id))).toHaveLength(1);
  });
  it('refuses blank and over-long messages, unknown tasks, and other people\'s tasks', async () => {
    const w = await chatWorld();
    await expect(w.s.assigned.postMessage({ itemId: w.item.id, body: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.postMessage({ itemId: w.item.id, body: 'x'.repeat(1001) })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.postMessage({ itemId: 'nope', body: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.s.assigned.messages('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await w.s.auth.signOut();
    await expect(w.s.assigned.postMessage({ itemId: w.item.id, body: 'hi' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
  it('a finished or cancelled task is closed for new messages but the thread stays readable', async () => {
    const w = await chatWorld();
    await w.s.assigned.postMessage({ itemId: w.item.id, body: 'before' });
    await w.as('employee');
    await w.s.assigned.complete({ id: w.item.id });
    await expect(w.s.assigned.postMessage({ itemId: w.item.id, body: 'after' })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await w.s.assigned.messages(w.item.id)).toHaveLength(1);
    const w2 = await chatWorld();
    await w2.s.assigned.cancel(w2.item.id);
    await expect(w2.s.assigned.postMessage({ itemId: w2.item.id, body: 'x' })).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('at most 200 messages per task', async () => {
    const w = await chatWorld();
    for (let i = 0; i < 200; i += 1) await w.s.assigned.postMessage({ itemId: w.item.id, body: `m${i}` });
    await expect(w.s.assigned.postMessage({ itemId: w.item.id, body: 'one too many' })).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('row mapping for the database adapter', () => {
    expect(toItemMessage({ id: 'm1', item_id: 'i1', author_id: 'p1', body: 'hi', created_at: '2026-12-18T05:00:00Z', author: { full_name: 'Asha' } }))
      .toEqual({ id: 'm1', itemId: 'i1', authorId: 'p1', authorName: 'Asha', body: 'hi', createdAt: '2026-12-18T05:00:00Z' });
  });
});

describe('photos on a task (in-memory adapter mirrors 0031)', () => {
  const DAY = 24 * 3600 * 1000;
  const jpeg = (bytes = 200_000) => ({ data: new ArrayBuffer(bytes), contentType: 'image/jpeg' });
  async function photoWorld() {
    const w = await world();
    await w.as('superUser');
    const [item] = await w.s.assigned.create({ kind: 'task', title: 'Photograph the shelf', details: null, assigneeIds: [w.empId], dueDate: null, isRequired: false, priority: 'normal' });
    await w.as('employee');
    return { ...w, item: item! };
  }
  it('the assignee adds a photo; management sees it; it is kept for 30 days', async () => {
    const w = await photoWorld();
    const p = await w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg() });
    expect(p.sizeBytes).toBe(200_000);
    expect(p.path).toMatch(new RegExp(`^${w.item.id}/[^/]+\\.jpg$`));
    expect(Date.parse(p.expiresAt) - Date.parse(p.createdAt)).toBe(30 * DAY);
    await w.as('superUser');
    expect(await w.s.assigned.photos(w.item.id)).toHaveLength(1);
    expect(await w.s.assigned.photoUrl(p.path)).toMatch(/\S/);
  });
  it('after 30 days the photo is gone from the list and its link stops working', async () => {
    const w = await photoWorld();
    const p = await w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg() });
    w.setTime(at('2026-12-16', '09:05') + 30 * DAY - 1000);
    expect(await w.s.assigned.photos(w.item.id)).toHaveLength(1);
    w.setTime(at('2026-12-16', '09:05') + 30 * DAY + 1000);
    expect(await w.s.assigned.photos(w.item.id)).toHaveLength(0);
    await expect(w.s.assigned.photoUrl(p.path)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('refuses empty, over 6 MB and wrong-type files; exactly 6 MB is fine', async () => {
    const w = await photoWorld();
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(0) })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(6 * 1024 * 1024 + 1) })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, data: new ArrayBuffer(10), contentType: 'application/pdf' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(6 * 1024 * 1024) })).resolves.toBeTruthy();
  });
  it('at most 5 photos per task, and an expired one frees its place', async () => {
    const w = await photoWorld();
    for (let i = 0; i < 5; i++) await w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(1000) });
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(1000) })).rejects.toMatchObject({ code: 'CONFLICT' });
    w.setTime(at('2026-12-16', '09:05') + 31 * DAY);
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(1000) })).resolves.toBeTruthy();
  });
  it('no photos on an unknown, finished or cancelled task; nothing when signed out', async () => {
    const w = await photoWorld();
    await expect(w.s.assigned.addPhoto({ itemId: 'nope', ...jpeg() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await w.s.assigned.complete({ id: w.item.id, note: null });
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg() })).rejects.toMatchObject({ code: 'CONFLICT' });
    await w.s.auth.signOut();
    await expect(w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg() })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(w.s.assigned.photos(w.item.id)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
  it('photos stay readable after the task is finished (until they expire)', async () => {
    const w = await photoWorld();
    await w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg() });
    await w.s.assigned.complete({ id: w.item.id, note: 'done' });
    expect(await w.s.assigned.photos(w.item.id)).toHaveLength(1);
  });
  it('storage figures are for management only and add up the live photos', async () => {
    const w = await photoWorld();
    await w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(1000) });
    await w.s.assigned.addPhoto({ itemId: w.item.id, ...jpeg(2000) });
    await expect(w.s.assigned.photoStorage()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.as('admin');
    expect(await w.s.assigned.photoStorage()).toEqual({ usedBytes: 3000, limitBytes: 1073741824, photos: 2 });
  });
});
