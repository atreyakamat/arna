import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS, mockTotpCode } from './memory';
import { ServiceError, type Services } from './types';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof ServiceError ? e.code : 'OTHER';
  }
};

let s: Services;
let clock: number;
const T0 = Date.UTC(2026, 0, 12, 4, 0, 0);

beforeEach(() => {
  clock = T0;
  s = createInMemoryServices({ requireMfa: true, now: () => clock });
});

const signInAdmin = () => s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);

describe('management MFA', () => {
  it('blocks everything until MFA is enrolled', async () => {
    const sess = await signInAdmin();
    expect(sess.mfa).toBe('enrol_required');
    expect(await code(s.employees.list())).toBe('MFA_REQUIRED');
    expect(await code(s.workplaces.list())).toBe('MFA_REQUIRED');
  });

  it('enrols, then works; next sign-in needs verification', async () => {
    await signInAdmin();
    const { secret, otpauthUri } = await s.auth.startMfaEnrolment();
    expect(otpauthUri).toContain(secret);
    expect(await code(s.auth.confirmMfaEnrolment('000000'))).toBe('VALIDATION');
    const ok = await s.auth.confirmMfaEnrolment(mockTotpCode(secret, clock));
    expect(ok.mfa).toBe('verified');
    expect(await code(s.employees.list())).toBe('OK');

    await s.auth.signOut();
    expect((await signInAdmin()).mfa).toBe('verify_required');
    expect(await code(s.employees.list())).toBe('MFA_REQUIRED');
    expect(await code(s.auth.verifyMfa('123456'))).toBe('VALIDATION');
    expect((await s.auth.verifyMfa(mockTotpCode(secret, clock))).mfa).toBe('verified');
    expect(await code(s.employees.list())).toBe('OK');
  });

  it('accepts the previous 30 s window, rejects older codes', async () => {
    await signInAdmin();
    const { secret } = await s.auth.startMfaEnrolment();
    const old = mockTotpCode(secret, clock - 90_000);
    expect(await code(s.auth.confirmMfaEnrolment(old))).toBe('VALIDATION');
    const prev = mockTotpCode(secret, clock - 30_000);
    expect(await code(s.auth.confirmMfaEnrolment(prev))).toBe('OK');
  });

  it('locks after 5 wrong codes until the next sign-in', async () => {
    await signInAdmin();
    const { secret } = await s.auth.startMfaEnrolment();
    for (let i = 0; i < 5; i++) await code(s.auth.confirmMfaEnrolment('000000'));
    expect(await code(s.auth.confirmMfaEnrolment(mockTotpCode(secret, clock)))).toBe('FORBIDDEN');
    await s.auth.signOut();
    await signInAdmin();
    const again = await s.auth.startMfaEnrolment();
    expect(await code(s.auth.confirmMfaEnrolment(mockTotpCode(again.secret, clock)))).toBe('OK');
  });

  it('does not apply to employees', async () => {
    const sess = await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    expect(sess.mfa).toBe('not_required');
    expect(await code(s.auth.startMfaEnrolment())).toBe('FORBIDDEN');
  });

  it('password change comes before MFA for a new management account', async () => {
    const svc = createInMemoryServices({ requireMfa: true, now: () => clock, tempPassword: () => 'Temp-Pass-1' });
    await svc.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const adminMfa = await svc.auth.startMfaEnrolment();
    await svc.auth.confirmMfaEnrolment(mockTotpCode(adminMfa.secret, clock));
    await svc.employees.provision({ fullName: 'Boss', phone: '9876500000', role: 'super_user' });
    await svc.auth.signOut();

    const sess = await svc.auth.signIn('9876500000', 'Temp-Pass-1');
    expect(sess).toMatchObject({ mustChangePassword: true, mfa: 'enrol_required' });
    expect(await code(svc.auth.startMfaEnrolment())).toBe('PASSWORD_CHANGE_REQUIRED');
    await svc.auth.changePassword('Brand-New-9');
    expect(await code(svc.employees.list())).toBe('MFA_REQUIRED');
    const m = await svc.auth.startMfaEnrolment();
    expect((await svc.auth.confirmMfaEnrolment(mockTotpCode(m.secret, clock))).mfa).toBe('verified');
  });

  it('Admin and Super User can reset MFA for non-Admin accounts but not for the Admin; reset forces re-enrolment', async () => {
    await signInAdmin();
    const a = await s.auth.startMfaEnrolment();
    await s.auth.confirmMfaEnrolment(mockTotpCode(a.secret, clock));
    const supers = (await s.employees.list()).find((p) => p.role === 'super_user')!;
    await s.employees.resetMfa(supers.id); // no secret yet: harmless
    await s.auth.signOut();

    // super user enrols, then cannot reset an admin's MFA
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const b = await s.auth.startMfaEnrolment();
    await s.auth.confirmMfaEnrolment(mockTotpCode(b.secret, clock));
    const admin = (await s.employees.list()).find((p) => p.role === 'admin')!;
    expect(await code(s.employees.resetMfa(admin.id))).toBe('FORBIDDEN');
    await s.auth.signOut();

    // admin resets the super user: next sign-in requires enrolment again
    await signInAdmin();
    await s.auth.verifyMfa(mockTotpCode(a.secret, clock));
    await s.employees.resetMfa(supers.id);
    await s.auth.signOut();
    expect((await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password)).mfa).toBe('enrol_required');
  });
});
