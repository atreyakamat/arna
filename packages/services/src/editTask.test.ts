import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

async function setup() {
  const s = createInMemoryServices({ requireMfa: false });
  await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
  const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
  const [made] = await s.assigned.create({ kind: 'task', title: 'Count linen', assigneeIds: [emp.id] });
  return { s, id: made!.id };
}
const edit = { title: 'Count towels', details: 'Both floors', dueDate: null, priority: 'high' as const, isRequired: false };

describe('editing a task after giving it', () => {
  it('changes it', async () => {
    const { s, id } = await setup();
    await expect(s.assigned.update({ id, ...edit })).resolves.toMatchObject({ title: 'Count towels', details: 'Both floors', priority: 'high', isRequired: false });
  });

  it('needs a title and no past deadline', async () => {
    const { s, id } = await setup();
    await expect(s.assigned.update({ id, ...edit, title: '  ' })).rejects.toThrow(/title/i);
    await expect(s.assigned.update({ id, ...edit, dueDate: '2000-01-01' })).rejects.toThrow(/past/);
  });

  it('refuses a closed task and an employee', async () => {
    const { s, id } = await setup();
    await s.assigned.cancel(id);
    await expect(s.assigned.update({ id, ...edit })).rejects.toThrow(/no longer/);
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.assigned.update({ id, ...edit })).rejects.toThrow();
  });
});
