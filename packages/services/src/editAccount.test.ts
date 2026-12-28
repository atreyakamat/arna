import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

async function setup() {
  const s = createInMemoryServices({ requireMfa: false });
  const as = async (a: { phone: string; password: string }) => { await s.auth.signOut(); return s.auth.signIn(a.phone, a.password); };
  const emp = await as(DEMO_ACCOUNTS.employee);
  await as(DEMO_ACCOUNTS.admin);
  return { s, as, id: emp.profileId };
}

describe("the Admin edits a person's account (mirrors admin-user-ops update)", () => {
  it('changes name, number and role; the old password works with the new number', async () => {
    const { s, as, id } = await setup();
    const p = await s.employees.updateAccount(id, { fullName: ' Gunjan N ', phone: '98000 11122', role: 'super_user' });
    expect(p).toMatchObject({ fullName: 'Gunjan N', phone: '+919800011122', role: 'super_user' });
    await as({ phone: '+919800011122', password: DEMO_ACCOUNTS.employee.password });
    await expect(as(DEMO_ACCOUNTS.employee)).rejects.toThrow();
  });

  it("refuses a number someone else has, and a change to the Admin's role", async () => {
    const { s, id } = await setup();
    await expect(s.employees.updateAccount(id, { fullName: 'X', phone: DEMO_ACCOUNTS.superUser.phone, role: 'employee' })).rejects.toThrow('already registered');
    const me = (await s.employees.list()).find((p) => p.role === 'admin')!;
    await expect(s.employees.updateAccount(me.id, { fullName: 'Me', phone: me.phone, role: 'employee' })).rejects.toThrow("Admin's role");
  });

  it('is refused to a Super User', async () => {
    const { s, as, id } = await setup();
    await as(DEMO_ACCOUNTS.superUser);
    await expect(s.employees.updateAccount(id, { fullName: 'X', phone: '9800011122', role: 'employee' })).rejects.toThrow();
  });
});
