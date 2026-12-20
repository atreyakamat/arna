import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import type { Services } from './types';

let s: Services;
const asSuper = () => s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
const details = (department: string) => ({ employeeCode: '', jobTitle: '', department, joinedOn: '', employmentStatus: 'working' as const });
const emp = async () => (await s.employees.list()).find((p) => p.role === 'employee')!.id;

beforeEach(() => { s = createInMemoryServices({ tempPassword: () => 'Temp-Pass-1' }); });

describe('departments', () => {
  it('management creates and lists them, A to Z, without duplicates', async () => {
    await asSuper();
    await s.departments.create('Kitchen');
    await s.departments.create(' Front office ');
    expect(await s.departments.create('kitchen')).toBe('Kitchen');
    expect(await s.departments.list()).toEqual(['Front office', 'Kitchen']);
  });

  it('rejects an empty name', async () => {
    await asSuper();
    await expect(s.departments.create('   ')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('saving details with a new department name creates it; a known one keeps its spelling', async () => {
    await asSuper();
    const id = await emp();
    expect(await s.employees.saveDetails(id, details('Accounts'))).toMatchObject({ department: 'Accounts' });
    expect(await s.departments.list()).toEqual(['Accounts']);
    expect(await s.employees.saveDetails(id, details('ACCOUNTS'))).toMatchObject({ department: 'Accounts' });
    expect(await s.departments.list()).toEqual(['Accounts']);
  });

  it('an employee cannot list or create departments; signed out neither', async () => {
    await expect(s.departments.list()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.departments.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.departments.create('Sneaky')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('password reset limit', () => {
  it('a person can have at most 5 resets in a calendar month', async () => {
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const { profile } = await s.employees.provision({ fullName: 'Reset Limit', phone: '+919876500009', role: 'employee' });
    for (let i = 0; i < 5; i += 1) await s.employees.resetPassword(profile.id);
    await expect(s.employees.resetPassword(profile.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('one Admin, many Super Users', () => {
  it('the Admin can add Super Users but not a second Admin', async () => {
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    expect((await s.employees.provision({ fullName: 'Second Super', phone: '+919876500001', role: 'super_user' })).profile.role).toBe('super_user');
    await expect(s.employees.provision({ fullName: 'Another Admin', phone: '+919876500002', role: 'admin' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('a Super User edits another Super User\'s details, but sign-in changes to them are the Admin\'s (20 Dec 2026)', async () => {
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const { profile } = await s.employees.provision({ fullName: 'X', phone: '+919876500003', role: 'super_user' });
    await s.auth.signOut();
    await asSuper();
    await expect(s.employees.provision({ fullName: 'Y', phone: '+919876500004', role: 'super_user' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.employees.saveDetails(profile.id, details(''))).toBeTruthy();
    await expect(s.employees.resetPassword(profile.id)).rejects.toMatchObject({ code: 'FORBIDDEN' }); // password resets are Admin-only
    await expect(s.employees.setActive(profile.id, false)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.employees.resetMfa(profile.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const admin = (await s.employees.list()).find((p) => p.role === 'admin')!;
    await expect(s.employees.setActive(admin.id, false)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const { profile: emp } = await s.employees.provision({ fullName: 'Z', phone: '+919876500005', role: 'employee' });
    expect((await s.employees.setActive(emp.id, false)).isActive).toBe(false); // employees: still the Super User's
  });
});

describe('live changes and bulk details', () => {
  it('writes notify subscribers, reads do not, and unsubscribing stops it', async () => {
    await asSuper();
    let n = 0;
    const off = s.live.subscribe(() => { n++; });
    await s.employees.list();
    await s.departments.list();
    expect(n).toBe(0);
    await s.departments.create('Kitchen');
    expect(n).toBe(1);
    off();
    await s.departments.create('Office');
    expect(n).toBe(1);
  });
  it('listDetails returns everyone saved, management only', async () => {
    await asSuper();
    const id = await emp();
    await s.employees.saveDetails(id, details('Kitchen'));
    expect((await s.employees.listDetails())[id]).toMatchObject({ department: 'Kitchen' });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await expect(s.employees.listDetails()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
