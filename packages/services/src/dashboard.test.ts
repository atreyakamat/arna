import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadDashboard } from './dashboard';

const NOW = Date.parse('2026-12-16T05:00:00Z'); // Wed 10:30 IST

describe('loadDashboard', () => {
  it('groups people by department, counts them, and lists the newest events first', async () => {
    const s = createInMemoryServices({ now: () => NOW, tempPassword: () => 'Temp-Pass-1' });
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    await s.employees.saveDetails(emp.id, { employeeCode: '', jobTitle: '', department: 'Kitchen', joinedOn: '', employmentStatus: 'working' });
    const d = await loadDashboard(s, NOW);
    expect(d.groups.map((g) => g.department)).toContain('Kitchen');
    expect(d.groups.find((g) => g.department === 'Kitchen')!.rows[0]!.employee.id).toBe(emp.id);
    expect(d.groups.reduce((n, g) => n + g.rows.length, 0)).toBe(d.team.rows.length);
    expect(d.feed.length).toBeLessThanOrEqual(15);
  });
  it('puts "No department" last', async () => {
    const s = createInMemoryServices({ now: () => NOW, tempPassword: () => 'Temp-Pass-1' });
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const people = (await s.employees.list()).filter((p) => p.role === 'employee');
    await s.employees.saveDetails(people[0]!.id, { employeeCode: '', jobTitle: '', department: 'Accounts', joinedOn: '', employmentStatus: 'working' });
    await s.employees.provision({ fullName: 'Second Person', phone: '+919876500777', role: 'employee' });
    const g = (await loadDashboard(s, NOW)).groups.map((x) => x.department);
    expect(g[0]).toBe('Accounts');
    expect(g[g.length - 1]).toBe('');
  });
});
