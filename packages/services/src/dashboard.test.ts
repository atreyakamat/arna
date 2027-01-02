import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadAttention } from './attention';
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
  it('lists what needs attention, most urgent first, with where to open it', async () => {
    let t = Date.parse('2026-12-16T05:00:00Z');
    const s = createInMemoryServices({ now: () => t, tempPassword: () => 'Temp-Pass-1' });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await s.leave.request({ startDate: '2026-12-16', endDate: '2026-12-16', reason: 'Fever', leaveType: 'sick' });
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const emp = (await s.employees.list()).find((p) => p.role === 'employee')!;
    await s.assigned.create({ kind: 'task', title: 'Get a quote', details: null, assigneeIds: [emp.id], dueDate: '2026-12-16', isRequired: false, priority: 'normal', requiresApproval: false });
    t = Date.parse('2026-12-18T05:00:00Z');
    const d = await loadDashboard(s, t);
    const keys = d.attention.map((a) => a.key);
    expect(keys).toEqual(expect.arrayContaining(['leave', 'overdue']));
    expect(keys.indexOf('leave')).toBeLessThan(keys.indexOf('overdue'));
    expect(d.attention.find((a) => a.key === 'leave')).toMatchObject({ title: '1 leave request to decide', detail: '1 is sick leave', web: '/leave', tone: 'bad' });
    expect(d.attention.find((a) => a.key === 'overdue')?.mobile).toEqual({ pathname: '/work', params: { tab: 'open' } });
    // a Super User cannot read password resets: that source is skipped, the rest still shows
    expect(keys).not.toContain('reset_requests');
  });
  it('names the people who are not in yet', async () => {
    const team = (names: string[]) => ({ date: '2026-12-18', rows: names.map((fullName) => ({ status: 'not_in', employee: { fullName } })), counts: {} });
    const s = createInMemoryServices({ now: () => NOW });
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const title = async (names: string[]) => (await loadAttention(s, { team: team(names), queue: { total: 0 }, flaggedCount: 0 } as never)).find((a) => a.key === 'not_in')?.title;
    expect(await title([])).toBeUndefined();
    expect(await title(['Asha'])).toBe('Asha not in yet');
    expect(await title(['Asha', 'Rohan', 'Meera'])).toBe('Asha, Rohan and Meera not in yet');
    expect(await title(['Asha', 'Rohan', 'Meera', 'Kabir'])).toBe('Asha, Rohan and 2 more not in yet');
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

  describe('last 7 days summary', () => {
    const NEAR = { latitude: 15.594, longitude: 73.8081 };
    async function world() {
      let t = Date.parse('2026-12-01T09:00:00+05:30');
      const s = createInMemoryServices({ seed: 'full', now: () => t, tempPassword: () => 'Temp-Pass-1' });
      await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
      const me = s.auth.getSession()!.profileId;
      const [shop] = await s.workplaces.listForEmployee(me);
      let n = 0;
      const day = async (date: string, inT: string, outT: string) => {
        t = Date.parse(`${date}T${inT}:00+05:30`);
        await s.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: `dash-key-${++n}-xx` });
        t = Date.parse(`${date}T${outT}:00+05:30`);
        await s.attendance.record({ workplaceId: shop!.id, eventType: 'check_out', gpsState: 'ok', ...NEAR, idempotencyKey: `dash-key-${++n}-xx` });
      };
      const asManagement = async (who: 'admin' | 'superUser' = 'admin') => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password); };
      return { s, day, asManagement, setNow: (x: string) => { t = Date.parse(x); } };
    }

    it('averages worked time per day present, counts late days and gives the on-time and attendance rates', async () => {
      const w = await world();
      await w.day('2026-12-14', '09:00', '18:00'); // Mon, 9h, on time
      await w.day('2026-12-15', '09:45', '17:45'); // Tue, 8h, late
      await w.asManagement();
      w.setNow('2026-12-17T10:00:00+05:30');
      const d = await loadDashboard(w.s, Date.parse('2026-12-17T10:00:00+05:30'));
      expect(d.week.from).toBe('2026-12-11');
      expect(d.week.to).toBe('2026-12-17');
      expect(d.week.avgMinutesPerPresentDay).toBe(8.5 * 60);
      expect(d.week.lateDays).toBe(1);
      expect(d.week.punctualityRate).toBe(0.5);
      expect(d.week.attendanceRate).not.toBeNull();
      const me = d.week.people.find((p) => p.presentDays === 2)!;
      expect(me).toMatchObject({ presentDays: 2, lateDays: 1, avgMinutesPerPresentDay: 8.5 * 60 });
    });

    it('with nobody present the averages are zero, not NaN, and the rates are null', async () => {
      const w = await world();
      await w.asManagement('superUser');
      const d = await loadDashboard(w.s, Date.parse('2026-12-08T10:00:00+05:30'));
      expect(d.week.avgMinutesPerPresentDay).toBe(0);
      expect(Number.isNaN(d.week.avgMinutesPerPresentDay)).toBe(false);
      expect(d.week.punctualityRate).toBeNull();
    });

    it('is the same for the Admin and a Super User, and an employee cannot load it', async () => {
      const w = await world();
      await w.day('2026-12-14', '09:00', '18:00');
      const now = Date.parse('2026-12-17T10:00:00+05:30');
      await w.asManagement('admin');
      const a = (await loadDashboard(w.s, now)).week;
      await w.asManagement('superUser');
      const b = (await loadDashboard(w.s, now)).week;
      expect(b).toEqual(a);
      await w.s.auth.signOut();
      await w.s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
      await expect(loadDashboard(w.s, now)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
  });

  it('people on approved leave are not counted as scheduled in their department', async () => {
    const s = createInMemoryServices({ seed: 'full', now: () => Date.parse('2026-12-16T10:00:00+05:30'), tempPassword: () => 'Temp-Pass-1' });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await s.leave.request({ startDate: '2026-12-22', endDate: '2026-12-22', reason: 'Appointment' });
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const [l] = await s.leave.list({ status: 'pending' });
    await s.leave.decide({ id: l!.id, approve: true });
    const d = await loadDashboard(s, Date.parse('2026-12-22T10:00:00+05:30'));
    expect(d.team.counts).toMatchObject({ onLeave: 1, notIn: 0 });
    expect(d.groups.reduce((n, g) => n + g.counts.total, 0)).toBe(0);
  });
});
