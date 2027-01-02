import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORECARD_LEVELS } from '@arna/business-logic';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadScorecard } from './scorecard';

const at = (iso: string) => Date.parse(iso);
async function setup() {
  let now = at('2026-12-07T09:00:00+05:30'); // a Monday
  const s = createInMemoryServices({ seed: 'full', now: () => now });
  const as = (who: 'admin' | 'employee') => s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  await as('admin');
  const [person] = (await s.employees.list()).filter((p) => p.role === 'employee');
  const [place] = await s.workplaces.list();
  let k = 0;
  const punch = async (iso: string, eventType: 'check_in' | 'check_out') => {
    now = at(iso);
    await as('employee');
    await s.attendance.record({ workplaceId: place!.id, eventType, gpsState: 'ok', latitude: place!.latitude, longitude: place!.longitude, accuracyM: 5, idempotencyKey: `score-key-${k += 1}` } as never);
  };
  return { s, as, punch, person: person!, clock: (iso: string) => { now = at(iso); return now; } };
}

describe('loadScorecard', () => {
  it('joins attendance, lateness, hours and tasks for each person', async () => {
    const { s, as, punch, person, clock } = await setup();
    await punch('2026-12-07T09:00:00+05:30', 'check_in');
    await punch('2026-12-07T18:00:00+05:30', 'check_out');
    await punch('2026-12-08T10:00:00+05:30', 'check_in'); // late
    await punch('2026-12-08T18:00:00+05:30', 'check_out');
    clock('2026-12-08T19:00:00+05:30');
    await as('admin');
    await s.assigned.create({ kind: 'task', title: 'Order towels', assigneeIds: [person.id], dueDate: '2026-12-09' });
    const nowMs = clock('2026-12-10T08:00:00+05:30'); // Wednesday the 9th passed with no check-in
    const board = await loadScorecard(s, { month: '2026-12', nowMs });
    expect(board.upto).toBe('2026-12-10');
    const [row] = board.rows;
    expect(row!.fullName).toBe('Demo Employee');
    expect(row!.card.numbers.attendance).toMatchObject({ part: 2, whole: 3 });
    expect(row!.card.numbers.onTime).toMatchObject({ part: 1, whole: 2, percent: 50 });
    expect(row!.card.numbers.hours).toMatchObject({ part: 17 * 60, whole: 18 * 60, percent: 94 });
    expect(row!.card.numbers.tasks).toMatchObject({ part: 0, whole: 1, percent: 0 });
    expect(row!.card.absentDates).toEqual(['2026-12-09']);
    expect(row!.card.colour).toBe('red');
  });
  it('leaves out checklist items that can still be ticked today', async () => {
    const { s, as, punch, person, clock } = await setup();
    await s.checklists.savePersonTask({ employeeId: person.id, title: 'Cash count', first: true });
    await punch('2026-12-07T09:00:00+05:30', 'check_in');
    const nowMs = clock('2026-12-07T11:00:00+05:30');
    await as('admin');
    const now = (await loadScorecard(s, { month: '2026-12', nowMs })).rows[0]!.card.numbers.checklist;
    expect(now).toMatchObject({ whole: 0, percent: null });
    const next = (await loadScorecard(s, { month: '2026-12', nowMs: clock('2026-12-08T08:00:00+05:30') })).rows[0]!.card.numbers.checklist;
    expect(next).toMatchObject({ part: 0, whole: 1 });
  });
  it('is for managers only, and not for a month that has not started', async () => {
    const { s, as, clock } = await setup();
    const nowMs = clock('2026-12-10T08:00:00+05:30');
    await expect(loadScorecard(s, { month: '2027-01', nowMs })).rejects.toMatchObject({ code: 'VALIDATION' });
    await as('employee');
    await expect(loadScorecard(s, { month: '2026-12', nowMs })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('scorecard levels', () => {
  it('start at the suggestion; a manager changes them for everyone and the change is logged', async () => {
    const { s } = await setup();
    expect(await s.reports.scorecardLevels()).toEqual(DEFAULT_SCORECARD_LEVELS);
    const next = { ...DEFAULT_SCORECARD_LEVELS, tasks: { good: 80, watch: 60 } };
    await s.reports.setScorecardLevels(next);
    expect((await s.reports.scorecardLevels()).tasks).toEqual({ good: 80, watch: 60 });
    expect((await s.audit.list()).some((a) => a.action === 'scorecard.levels')).toBe(true);
  });
  it('refuses levels that make no sense', async () => {
    const { s } = await setup();
    await expect(s.reports.setScorecardLevels({ ...DEFAULT_SCORECARD_LEVELS, tasks: { good: 60, watch: 80 } })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.reports.setScorecardLevels({ ...DEFAULT_SCORECARD_LEVELS, hours: { good: 10, watch: 5 } })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
