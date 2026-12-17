import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { parseBlockedItems, toChecklistItem, toException, toOccurrence, mapAttendanceError } from './supabase';

// Wed 16 Dec 2026. Demo shift Mon-Sat 09:00-18:00; Sunday 20 Dec is a day off; 19 Dec is a holiday.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.5940, longitude: 73.8081 };

async function world(start = at('2026-12-16', '09:05')) {
  let t = start;
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const admin = DEMO_ACCOUNTS.admin;
  const emp = DEMO_ACCOUNTS.employee;
  await s.auth.signIn(admin.phone, admin.password);
  const profiles = await s.employees.list();
  const empId = profiles.find((p) => p.role === 'employee')!.id;
  const item = (over: Record<string, unknown> = {}) =>
    s.checklists.saveItem({ title: 'Open the shutters', recurrence: { kind: 'daily' }, ...over } as never);
  const asEmployee = async () => { await s.auth.signOut(); await s.auth.signIn(emp.phone, emp.password); };
  const asAdmin = async () => { await s.auth.signOut(); await s.auth.signIn(admin.phone, admin.password); };
  let n = 0;
  const punch = async (eventType: 'check_in' | 'check_out', extra: Record<string, unknown> = {}) => {
    const [shop] = await s.workplaces.listForEmployee(empId);
    return s.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, idempotencyKey: `chk-key-${++n}-pad`, ...extra } as never);
  };
  /** Assignments start tomorrow; these tests want them already in force, so assign "yesterday". */
  const assign = async (itemId: string, employeeId: string) => {
    const back = t; t -= 86_400_000;
    try { await s.checklists.setAssignment({ itemId, employeeId, assigned: true }); } finally { t = back; }
  };
  return { s, empId, item, asEmployee, asAdmin, punch, assign, setTime: (x: number) => { t = x; } };
}

describe('checklists (in-memory adapter mirrors 0011)', () => {
  it('management creates, edits (version bump) and lists items; employees cannot', async () => {
    const w = await world();
    const a = await w.item({ instructions: 'Before 9:30' });
    expect(a).toMatchObject({ version: 1, status: 'active', isRequired: true, instructions: 'Before 9:30' });
    const b = await w.item({ id: a.id, title: 'Open shutters', status: 'paused' });
    expect(b).toMatchObject({ id: a.id, version: 2, status: 'paused', title: 'Open shutters' });
    expect(await w.s.checklists.listItems()).toHaveLength(1);
    await expect(w.item({ title: ' ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.item({ recurrence: { kind: 'weekdays', days: [] } })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.item({ recurrence: { kind: 'weekdays', days: [1, 1] } })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.item({ recurrence: { kind: 'monthly', day: 32 } })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.item({ id: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await w.asEmployee();
    await expect(w.s.checklists.listItems()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.item()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('an assignment made today starts tomorrow, not today', async () => {
    const w = await world();
    const a = await w.item();
    await w.s.checklists.setAssignment({ itemId: a.id, employeeId: w.empId, assigned: true });
    expect(await w.s.checklists.listAssignments()).toHaveLength(1);
    await w.asEmployee();
    expect(await w.s.checklists.myChecklist()).toHaveLength(0);
    w.setTime(at('2026-12-17', '09:05'));
    expect(await w.s.checklists.myChecklist()).toHaveLength(1);
  });

  it('generates today on demand for assigned employees, idempotently, with snapshots', async () => {
    const w = await world();
    const a = await w.item();
    await w.assign(a.id, w.empId);
    await w.item({ id: a.id, title: 'Renamed later' }); // before generation: snapshot takes the new title
    await w.asEmployee();
    const first = await w.s.checklists.myChecklist();
    const again = await w.s.checklists.myChecklist();
    expect(first).toHaveLength(1);
    expect(again.map((o) => o.id)).toEqual(first.map((o) => o.id));
    expect(first[0]).toMatchObject({ title: 'Renamed later', status: 'pending', isRequired: true, date: '2026-12-16' });
    // editing afterwards never rewrites the snapshot
    await w.asAdmin();
    await w.item({ id: a.id, title: 'Third name', isRequired: false });
    await w.asEmployee();
    expect((await w.s.checklists.myChecklist())[0]).toMatchObject({ title: 'Renamed later', isRequired: true });
  });

  it('nothing is generated on a holiday or a day off, nor for paused items, nor when not due', async () => {
    for (const [date, label] of [['2026-12-19', 'holiday'], ['2026-12-20', 'sunday']] as const) {
      const w = await world(at(date, '10:00'));
      const a = await w.item();
      await w.assign(a.id, w.empId);
      await w.asEmployee();
      expect(await w.s.checklists.myChecklist(), label).toEqual([]);
    }
    const w = await world();
    const paused = await w.item({ status: 'paused' });
    const notDue = await w.item({ title: 'Mondays', recurrence: { kind: 'weekly', day: 1 } });
    for (const i of [paused, notDue]) await w.assign(i.id, w.empId);
    await w.asEmployee();
    expect(await w.s.checklists.myChecklist()).toEqual([]);
  });

  it('a required pending item blocks check-out; completing it unblocks', async () => {
    const w = await world();
    const a = await w.item();
    await w.assign(a.id, w.empId);
    await w.asEmployee();
    await w.punch('check_in');
    const err = await w.punch('check_out').catch((e) => e);
    expect(err).toMatchObject({ code: 'CONFLICT' });
    expect(err.blockedItems).toHaveLength(1);
    expect(err.blockedItems[0]).toMatchObject({ type: 'checklist', title: 'Open the shutters' });
    const [occ] = await w.s.checklists.myChecklist();
    expect((await w.s.checklists.complete(occ!.id, true)).status).toBe('completed');
    expect(await w.punch('check_out')).toMatchObject({ eventType: 'check_out' });
  });

  it('optional items never block', async () => {
    const w = await world();
    const a = await w.item({ isRequired: false });
    await w.assign(a.id, w.empId);
    await w.asEmployee();
    await w.punch('check_in');
    expect(await w.punch('check_out')).toMatchObject({ eventType: 'check_out' });
  });

  it('exception check-out needs 3+ characters, records one pending exception with the blockers', async () => {
    const w = await world();
    const a = await w.item();
    const b = await w.item({ title: 'Count the till' });
    for (const i of [a, b]) await w.assign(i.id, w.empId);
    await w.asEmployee();
    await w.punch('check_in');
    await expect(w.punch('check_out', { exceptionReason: 'ab' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const out = await w.punch('check_out', { exceptionReason: 'Family emergency' });
    expect(out.eventType).toBe('check_out');
    await w.asAdmin();
    const ex = await w.s.checklists.listExceptions();
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ attendanceEventId: out.id, reason: 'Family emergency', status: 'pending', employeeName: 'Demo Employee' });
    expect(ex[0]!.blockedItems.map((x) => x.title)).toEqual(['Count the till', 'Open the shutters']);

    // management decides it once; rejecting needs a note; employees cannot decide
    await expect(w.s.checklists.decideException({ id: ex[0]!.id, approve: false, note: ' ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const done = await w.s.checklists.decideException({ id: ex[0]!.id, approve: true, note: 'Fine' });
    expect(done).toMatchObject({ status: 'approved', decisionNote: 'Fine' });
    expect(done.decidedAt).toBeTruthy();
    await expect(w.s.checklists.decideException({ id: ex[0]!.id, approve: false, note: 'No' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(w.s.checklists.decideException({ id: 'nope', approve: true })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await w.s.audit.list()).some((a) => a.action === 'attendance.early_checkout_accepted')).toBe(true);
    await w.asEmployee();
    await expect(w.s.checklists.decideException({ id: ex[0]!.id, approve: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('an exception reason on a check-out with nothing blocking records no exception; on check-in it is ignored', async () => {
    const w = await world();
    await w.asEmployee();
    await w.punch('check_in', { exceptionReason: 'not needed' });
    await w.punch('check_out', { exceptionReason: 'not needed' });
    await w.asAdmin();
    expect(await w.s.checklists.listExceptions()).toEqual([]);
  });

  it('undo works until the check-out, then is refused; waived and other days are protected', async () => {
    const w = await world();
    const a = await w.item();
    await w.assign(a.id, w.empId);
    await w.asEmployee();
    const [occ] = await w.s.checklists.myChecklist();
    await w.s.checklists.complete(occ!.id, true);
    expect((await w.s.checklists.complete(occ!.id, false)).status).toBe('pending');
    await w.s.checklists.complete(occ!.id, true);
    await w.punch('check_in');
    await w.punch('check_out');
    await expect(w.s.checklists.complete(occ!.id, false)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(w.s.checklists.complete('missing', true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    w.setTime(at('2026-12-17', '09:05'));
    await expect(w.s.checklists.complete(occ!.id, true)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('unassigning waives today\'s pending item so it no longer blocks; assignment is idempotent', async () => {
    const w = await world();
    const a = await w.item();
    await w.assign(a.id, w.empId);
    await w.assign(a.id, w.empId);
    expect(await w.s.checklists.listAssignments()).toHaveLength(1);
    await w.asEmployee();
    await w.s.checklists.myChecklist();
    await w.punch('check_in');
    await w.asAdmin();
    await w.s.checklists.setAssignment({ itemId: a.id, employeeId: w.empId, assigned: false });
    expect(await w.s.checklists.listAssignments()).toEqual([]);
    await w.asEmployee();
    const [occ] = await w.s.checklists.myChecklist();
    expect(occ!.status).toBe('waived');
    await expect(w.s.checklists.complete(occ!.id, true)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await w.punch('check_out')).toMatchObject({ eventType: 'check_out' });
  });

  it('ensureDay generates for everyone scheduled, only within 31 days back; management only', async () => {
    const w = await world();
    const a = await w.item();
    await w.assign(a.id, w.empId);
    expect(await w.s.checklists.ensureDay('2026-12-16')).toBe(1);
    expect(await w.s.checklists.ensureDay('2026-12-16')).toBe(0);
    expect(await w.s.checklists.ensureDay('2026-12-14')).toBe(0); // before the assignment started: nothing is back-filled
    expect(await w.s.checklists.ensureDay('2026-12-13')).toBe(0); // a Sunday
    await expect(w.s.checklists.ensureDay('2026-12-17')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.checklists.ensureDay('2026-10-01')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.checklists.ensureDay('garbage')).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await w.s.checklists.listOccurrences({ date: '2026-12-16' })).toHaveLength(1);
    await w.asEmployee();
    await expect(w.s.checklists.ensureDay('2026-12-16')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.s.checklists.listOccurrences()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.s.checklists.listExceptions()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('management cannot use the employee endpoints', async () => {
    const w = await world();
    await expect(w.s.checklists.myChecklist()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.s.checklists.complete('x', true)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('returned data is a copy: mutating it cannot change stored state', async () => {
    const w = await world();
    const a = await w.item();
    await w.assign(a.id, w.empId);
    await w.asEmployee();
    const [occ] = await w.s.checklists.myChecklist();
    occ!.status = 'completed';
    expect((await w.s.checklists.myChecklist())[0]!.status).toBe('pending');
  });
});

describe('seeded fuzz: checklist invariants', () => {
  // small deterministic PRNG so failures reproduce
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}: check-out succeeds iff no required item is pending (or an exception reason is given)`, async () => {
      const r = rng(seed);
      const w = await world();
      const items = [];
      for (let i = 0; i < 4; i++) {
        const it = await w.item({ title: `Item ${i}`, isRequired: r() < 0.6 });
        items.push(it);
        await w.assign(it.id, w.empId);
      }
      await w.asEmployee();
      const occ = await w.s.checklists.myChecklist();
      await w.punch('check_in');
      for (const o of occ) if (r() < 0.5) await w.s.checklists.complete(o.id, true);
      const now = await w.s.checklists.myChecklist();
      const pendingRequired = now.filter((o) => o.isRequired && o.status === 'pending');
      const useReason = r() < 0.5;
      const res = await w.punch('check_out', useReason ? { exceptionReason: 'Fuzz reason' } : {}).catch((e) => e);
      if (pendingRequired.length > 0 && !useReason) {
        expect(res).toMatchObject({ code: 'CONFLICT' });
        expect(res.blockedItems.map((b: { id: string }) => b.id).sort()).toEqual(pendingRequired.map((o) => o.id).sort());
      } else {
        expect(res.eventType).toBe('check_out');
        await w.asAdmin();
        expect((await w.s.checklists.listExceptions()).length).toBe(pendingRequired.length > 0 ? 1 : 0);
      }
    });
  }
});

describe('Supabase mappers for checklists', () => {
  it('parses blocked items safely', () => {
    expect(parseBlockedItems('[{"type":"checklist","id":"a","title":"T"}]')).toEqual([{ type: 'checklist', id: 'a', title: 'T' }]);
    expect(parseBlockedItems(null)).toEqual([]);
    expect(parseBlockedItems('not json')).toEqual([]);
    expect(parseBlockedItems('{"id":"a"}')).toEqual([]);
    expect(parseBlockedItems('[{"id":1,"title":"x"},null,"s"]')).toEqual([]);
  });
  it('maps 55006 to a CONFLICT carrying the blockers; other codes keep their mapping', () => {
    const e = mapAttendanceError({ code: '55006', message: 'Complete first', details: '[{"id":"x","title":"Y"}]' });
    expect(e).toMatchObject({ code: 'CONFLICT', message: 'Complete first' });
    expect(e.blockedItems).toEqual([{ type: 'checklist', id: 'x', title: 'Y' }]);
    expect(mapAttendanceError({ code: '55006', message: 'm' }).blockedItems).toEqual([]);
  });
  it('maps rows: time trimmed to HH:MM, names joined', () => {
    expect(toChecklistItem({ id: 'i', title: 't', instructions: null, recurrence_rule: { kind: 'daily' }, target_time: '09:30:00', is_required: true, status: 'active', version: 2 }))
      .toMatchObject({ targetTime: '09:30', version: 2, recurrence: { kind: 'daily' } });
    expect(toOccurrence({ id: 'o', item_id: 'i', employee_id: 'e', scheduled_date: '2026-12-16', title_snapshot: 'T', required_snapshot: false, target_time_snapshot: null, status: 'pending', completed_at: null, employee: { full_name: 'Asha' } }))
      .toMatchObject({ employeeName: 'Asha', isRequired: false, targetTime: null });
    expect(toException({ id: 'x', attendance_event_id: 'a', employee_id: 'e', reason: 'r', blocked_items: null as never, status: 'pending', created_at: 'now' }).blockedItems).toEqual([]);
  });
});
