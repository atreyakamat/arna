import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { describeTaskChange } from './taskChanges';

const NOW = Date.parse('2026-12-16T09:05:00+05:30'); // a working Wednesday for the demo employee

async function setup(from = NOW) {
  let clock = from;
  const s = createInMemoryServices({ seed: 'full', requireMfa: false, now: () => clock });
  const boss = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password); };
  const emp = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password); };
  await boss();
  const id = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  return { s, id, boss, emp, nextDay: () => { clock += 86_400_000; } };
}
const mine = async (s: ReturnType<typeof createInMemoryServices>) => (await s.checklists.myChecklist()).map((o) => o.title).sort();

describe('one person\'s checklist', () => {
  it("from 1 January a Super User's changes start the next day and are recorded", async () => {
    const { s, id, boss, emp, nextDay } = await setup(Date.parse('2027-01-06T09:05:00+05:30'));
    const a = await s.checklists.savePersonTask({ employeeId: id, title: 'Old' });
    await emp();
    expect(await mine(s)).toEqual([]);
    nextDay();
    expect(await mine(s)).toEqual(['Old']);
    await boss();
    const b = await s.checklists.savePersonTask({ employeeId: id, itemId: a, title: 'New' });
    await s.checklists.savePersonTask({ employeeId: id, title: 'Extra' });
    await emp();
    expect(await mine(s)).toEqual(['Old']);
    nextDay();
    expect(await mine(s)).toEqual(['Extra', 'New']);
    await boss();
    await s.checklists.removePersonTask({ employeeId: id, itemId: b });
    await emp();
    expect(await mine(s)).toEqual(['Extra', 'New']);
    nextDay();
    expect(await mine(s)).toEqual(['Extra']);
    await boss();
    const changes = await s.checklists.listTaskChanges(id);
    expect(changes.map(describeTaskChange)).toEqual(['Deleted "New"', 'Added "Extra" (Every working day)', 'Changed "Old": name: "Old" to "New"', 'Added "Old" (Every working day)']);
  });

  it('up to 31 December added and edited tasks show the same day', async () => {
    const { s, id, boss, emp } = await setup();
    const a = await s.checklists.savePersonTask({ employeeId: id, title: 'Old' });
    await emp();
    expect(await mine(s)).toEqual(['Old']);
    await boss();
    await s.checklists.savePersonTask({ employeeId: id, itemId: a, title: 'New' });
    await emp();
    expect(await mine(s)).toEqual(['New']);
  });

  it('keeps what was already done today when that task is edited', async () => {
    const { s, id, boss, emp, nextDay } = await setup();
    const a = await s.checklists.savePersonTask({ employeeId: id, title: 'Old' });
    await emp();
    const shop = (await s.workplaces.listForEmployee(id))[0]!;
    await s.attendance.record({ workplaceId: shop.id, eventType: 'check_in', gpsState: 'ok', latitude: shop.latitude, longitude: shop.longitude, accuracyM: 10, idempotencyKey: 'start-today-key' } as never);
    const [line] = await s.checklists.myChecklist();
    await s.checklists.complete(line!.id, true);
    await boss();
    await s.checklists.savePersonTask({ employeeId: id, itemId: a, title: 'New' });
    await emp();
    expect(await mine(s)).toEqual(['Old']);
    nextDay();
    expect(await mine(s)).toEqual(['New']);
  });

  it('keeps a task to its owner', async () => {
    const { s, id } = await setup();
    const item = await s.checklists.savePersonTask({ employeeId: id, title: 'Only mine' });
    const other = await s.employees.provision({ fullName: 'Second Person', phone: '9811100000', role: 'employee' });
    await expect(s.checklists.setAssignment({ itemId: item, employeeId: other.profile.id, assigned: true })).rejects.toThrow(/another person/);
    expect(await s.checklists.copyAssignments({ fromEmployeeId: id, toEmployeeId: other.profile.id })).toBeGreaterThan(0);
    const copies = (await s.checklists.listItems()).filter((i) => i.title === 'Only mine');
    expect(new Set(copies.map((i) => i.ownerId))).toEqual(new Set([id, other.profile.id]));
  });
});

describe('the monthly task day', () => {
  it('lists every monthly task on the 15th; only the one due that day is required', async () => {
    const { s, id, boss, emp, nextDay } = await setup(); // 16 Dec 2026
    await s.checklists.savePersonTask({ employeeId: id, title: 'Third', recurrence: { kind: 'monthly', day: 3 } });
    await s.checklists.savePersonTask({ employeeId: id, title: 'Fifteenth', recurrence: { kind: 'monthly', day: 15 } });
    for (let i = 0; i < 30; i++) nextDay(); // 15 Jan 2027, a Friday
    await emp();
    const lines = (await s.checklists.myChecklist()).map((o) => [o.title, o.isRequired, o.extra ?? false]).sort();
    expect(lines).toEqual([['Fifteenth', true, false], ['Third', false, true]]);
    await boss();
  });
});

describe('listPersonTasks', () => {
  it("returns that person's active tasks with their item, and nobody else's", async () => {
    const { s, id } = await setup();
    const a = await s.checklists.savePersonTask({ employeeId: id, title: 'Sweep' });
    const all = (await s.checklists.listAssignments()).filter((x) => x.employeeId === id);
    const list = await s.checklists.listPersonTasks(id);
    expect(list.map((t) => t.item.id).sort()).toEqual(all.map((x) => x.itemId).sort());
    expect(list.find((t) => t.item.id === a)?.item.title).toBe('Sweep');
    expect(list.every((t) => t.assignment.employeeId === id)).toBe(true);
    await s.checklists.removePersonTask({ employeeId: id, itemId: a });
    expect((await s.checklists.listPersonTasks(id)).some((t) => t.item.id === a)).toBe(false);
  });
});

describe('add, edit and delete under pressure', () => {
  it('deleting the last task keeps today, empties tomorrow, and a second tap changes nothing', async () => {
    const { s, id, boss, emp, nextDay } = await setup();
    const a = await s.checklists.savePersonTask({ employeeId: id, title: 'Only one' });
    nextDay();
    await emp();
    expect(await mine(s)).toEqual(['Only one']);
    await boss();
    await s.checklists.removePersonTask({ employeeId: id, itemId: a });
    await expect(s.checklists.removePersonTask({ employeeId: id, itemId: a })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await s.checklists.listPersonTasks(id)).toEqual([]);
    expect((await s.checklists.listTaskChanges(id)).filter((c) => c.action === 'delete')).toHaveLength(1);
    await emp();
    expect(await mine(s)).toEqual(['Only one']);
    nextDay();
    expect(await mine(s)).toEqual([]);
  });
  it('a second save of the same edit is refused, so there is never a second copy', async () => {
    const { s, id } = await setup();
    const a = await s.checklists.savePersonTask({ employeeId: id, title: 'Sweep' });
    await s.checklists.savePersonTask({ employeeId: id, itemId: a, title: 'Sweep twice' });
    await expect(s.checklists.savePersonTask({ employeeId: id, itemId: a, title: 'Sweep twice' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await s.checklists.listPersonTasks(id)).map((t) => t.item.title)).toEqual(['Sweep twice']);
  });
});
