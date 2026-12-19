import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import type { Services } from './types';

let s: Services;
const asAdmin = () => s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
const asSuper = () => s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
const asEmployee = () => s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);

beforeEach(() => { s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1' }); });

describe('password reset by approval', () => {
  it('a signed-out person asks; only the Admin is told and sees the request', async () => {
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.employee.phone);
    await asSuper();
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'password_reset_request')).toHaveLength(0);
    await expect(s.passwordResets.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.auth.signOut();
    await asAdmin();
    const notices = (await s.notifications.listMine()).filter((n) => n.kind === 'password_reset_request');
    expect(notices).toHaveLength(1);
    expect(notices[0]!.flagged).toBe(true);
    const list = await s.passwordResets.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'pending', employeePhone: DEMO_ACCOUNTS.employee.phone });
  });

  it('never reveals whether a number has an account, and ignores junk', async () => {
    await expect(s.auth.requestPasswordReset('+910000000000')).resolves.toBeUndefined();
    await expect(s.auth.requestPasswordReset('not a number')).resolves.toBeUndefined();
    await asAdmin();
    expect(await s.passwordResets.list()).toHaveLength(0);
  });

  it('a second request while one is open is ignored', async () => {
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.employee.phone);
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.employee.phone);
    await asAdmin();
    expect(await s.passwordResets.list()).toHaveLength(1);
  });

  it('the Admin generates a new code: request closes, history stays, the old password stops working', async () => {
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.employee.phone);
    await asAdmin();
    const [req] = await s.passwordResets.list();
    const { temporaryPassword } = await s.employees.resetPassword(req!.employeeId);
    expect((await s.passwordResets.list())[0]!.status).toBe('done');
    await s.auth.signOut();
    await expect(asEmployee()).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const session = await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, temporaryPassword);
    expect(session.mustChangePassword).toBe(true);
    await s.auth.changePassword('Brand-New-Pass-77');
    expect((await s.employees.get(req!.employeeId)).id).toBe(req!.employeeId); // the person is still there
  });

  it('the Admin can dismiss; a Super User cannot', async () => {
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.employee.phone);
    await asSuper();
    await expect(s.passwordResets.dismiss('x')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.auth.signOut();
    await asAdmin();
    const [req] = await s.passwordResets.list();
    await s.passwordResets.dismiss(req!.id);
    expect((await s.passwordResets.list())[0]!.status).toBe('dismissed');
    await expect(s.passwordResets.dismiss(req!.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('at most 5 requests per person per month', async () => {
    for (let i = 0; i < 6; i += 1) {
      await s.auth.requestPasswordReset(DEMO_ACCOUNTS.employee.phone);
      await asAdmin();
      const open = (await s.passwordResets.list()).find((r) => r.status === 'pending');
      if (open) await s.passwordResets.dismiss(open.id);
      await s.auth.signOut();
    }
    await asAdmin();
    expect(await s.passwordResets.list()).toHaveLength(5);
  });

  it('employees cannot reset anyone or read requests', async () => {
    await asEmployee();
    await expect(s.passwordResets.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.employees.resetPassword('x')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('Super User password reset (Admin approves)', () => {
  it('a Super User can ask from the sign-in screen; only the Admin sees it', async () => {
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.superUser.phone);
    await asAdmin();
    const list = await s.passwordResets.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ status: 'pending', employeePhone: DEMO_ACCOUNTS.superUser.phone });
    expect((await s.notifications.listMine()).filter((n) => n.kind === 'password_reset_request')).toHaveLength(1);
  });

  it('a Super User cannot approve their own request or anyone else\'s', async () => {
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.superUser.phone);
    await asSuper();
    await expect(s.employees.resetPassword('x')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.passwordResets.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('the Admin approves: the Super User gets a new code and must change it', async () => {
    await s.auth.requestPasswordReset(DEMO_ACCOUNTS.superUser.phone);
    await asAdmin();
    const [req] = await s.passwordResets.list();
    const { temporaryPassword } = await s.employees.resetPassword(req!.employeeId);
    expect((await s.passwordResets.list())[0]!.status).toBe('done');
    await s.auth.signOut();
    await expect(asSuper()).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const session = await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, temporaryPassword);
    expect(session.mustChangePassword).toBe(true);
  });
});
