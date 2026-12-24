import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

const NOW = Date.parse('2026-12-16T09:05:00+05:30'); // a working Wednesday for the demo employee

async function setup() {
  let clock = NOW;
  const s = createInMemoryServices({ seed: 'full', requireMfa: false, now: () => clock });
  const boss = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password); };
  const emp = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password); };
  await boss();
  const id = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  return { s, id, boss, emp, later: (days: number) => { clock += days * 86_400_000; } };
}
const mine = async (s: ReturnType<typeof createInMemoryServices>) => (await s.checklists.myChecklist()).map((o) => [o.title, o.status]);

describe('one person\'s checklist', () => {
  it('a new task shows today, or tomorrow when asked', async () => {
    const { s, id, emp } = await setup();
    await s.checklists.savePersonTask({ employeeId: id, title: 'Now' });
    await s.checklists.savePersonTask({ employeeId: id, title: 'Later', today: false });
    await emp();
    expect(await mine(s)).toEqual([['Now', 'pending']]);
  });

  it('edits and deletes change today only when asked, and never a ticked line', async () => {
    const { s, id, emp, boss } = await setup();
    const item = await s.checklists.savePersonTask({ employeeId: id, title: 'Old' });
    await s.checklists.savePersonTask({ employeeId: id, itemId: item, title: 'New', today: false });
    await emp();
    expect(await mine(s)).toEqual([['Old', 'pending']]);
    await boss();
    await s.checklists.savePersonTask({ employeeId: id, itemId: item, title: 'New' });
    await emp();
    const [line] = await s.checklists.myChecklist();
    expect(line!.title).toBe('New');
    await s.checklists.complete(line!.id, true);
    await boss();
    await s.checklists.removePersonTask({ employeeId: id, itemId: item });
    await emp();
    expect(await mine(s)).toEqual([['New', 'completed']]);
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
