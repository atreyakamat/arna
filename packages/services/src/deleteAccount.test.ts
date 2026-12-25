import { beforeEach, describe, expect, it } from 'vitest';
import { isDeletedAccount } from '@arna/shared';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import type { Services } from './types';

let s: Services;
const as = (who: keyof typeof DEMO_ACCOUNTS) => s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
const idOf = async (name: string) => (await s.employees.list()).find((p) => p.fullName === name)!.id;
let id: string;
beforeEach(async () => {
  s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1' });
  await as('admin');
  id = await idOf('Demo Employee');
});

describe('deleting a deactivated account', () => {
  it('is refused while the person is still active', async () => {
    await expect(s.employees.remove(id)).rejects.toThrow(/Deactivate/);
  });

  it('removes the sign-in and frees the phone number; the record keeps the name', async () => {
    await s.employees.setActive(id, false);
    await s.employees.remove(id);
    const gone = await s.employees.get(id);
    expect(gone.fullName).toBe('Demo Employee');
    expect(isDeletedAccount(gone)).toBe(true);
    expect((await s.employees.getDetails(id)).contactEmail ?? null).toBeNull();
    expect(await s.workplaces.listForEmployee(id)).toEqual([]);
    const again = await s.employees.provision({ fullName: 'New Person', phone: DEMO_ACCOUNTS.employee.phone } as never);
    expect(again.profile.id).not.toBe(id);
    await expect(as('employee')).rejects.toThrow(); // the old password is gone
  });

  it('cannot be undone or given a new password', async () => {
    await s.employees.setActive(id, false);
    await s.employees.remove(id);
    await expect(s.employees.setActive(id, true)).rejects.toThrow(/deleted/);
    await expect(s.employees.resetPassword(id)).rejects.toThrow(/deleted/);
    await expect(s.employees.remove(id)).rejects.toThrow(/deleted/);
  });

  it('is for the Admin only, and never the Admin account', async () => {
    await s.employees.setActive(id, false);
    await expect(s.employees.remove(await idOf('Demo Admin'))).rejects.toThrow();
    await as('superUser');
    await expect(s.employees.remove(id)).rejects.toThrow();
  });

  it('a real number never counts as deleted', () => {
    expect(isDeletedAccount({ phone: '+919000000003' })).toBe(false);
  });
});
