import { describe, expect, it } from 'vitest';
import type { AttendanceEvent } from '@arna/validation';
import { buildFlagReport, flagPeriod, flagReportText } from './flagReport';

let n = 0;
const ev = (employeeId: string, date: string, eventType: 'check_in' | 'check_out', verification = 'verified', extra: Partial<AttendanceEvent> = {}) =>
  ({ id: `e${++n}`, employeeId, istDate: date, eventType, verification, isLate: false, reviewOutcome: null, ...extra }) as AttendanceEvent;
const people = [{ id: 'a', fullName: 'Asha' }, { id: 'b', fullName: 'Bala' }, { id: 'c', fullName: 'Chetan' }];

describe('flag report: who was inside, outside or unconfirmed', () => {
  it('the period is one day, Monday to Sunday, or the calendar month', () => {
    expect(flagPeriod('day', '2026-12-23')).toEqual({ from: '2026-12-23', to: '2026-12-23' });
    expect(flagPeriod('week', '2026-12-23')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(flagPeriod('week', '2026-12-27')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(flagPeriod('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('counts each person\'s days once: outside beats no location, which beats inside', () => {
    const rows = buildFlagReport([
      ev('a', '2026-12-21', 'check_in'), ev('a', '2026-12-21', 'check_out'),
      ev('a', '2026-12-22', 'check_in'), ev('a', '2026-12-22', 'check_out', 'outside_geofence'),
      ev('a', '2026-12-23', 'check_in', 'permission_denied'),
      ev('b', '2026-12-21', 'check_in', 'verified', { isLate: true }), ev('b', '2026-12-21', 'check_out', 'automatic'),
    ], people, [{ attendanceEventId: 'none', blockedItems: [] }]);
    const asha = rows.find((r) => r.name === 'Asha')!;
    expect(asha).toMatchObject({ daysIn: 3, inside: 1, outside: 1, noLocation: 1, autoOut: 0, late: 0 });
    expect(rows.find((r) => r.name === 'Bala')).toMatchObject({ daysIn: 1, inside: 1, autoOut: 1, late: 1 });
    expect(rows.some((r) => r.name === 'Chetan')).toBe(false); // never came in: nothing to say
  });

  it('records tasks left open at check-out, and puts people with the most to look at first', () => {
    const out = ev('b', '2026-12-21', 'check_out');
    const rows = buildFlagReport(
      [ev('a', '2026-12-21', 'check_in'), ev('b', '2026-12-21', 'check_in'), out],
      people, [{ attendanceEventId: out.id, blockedItems: [{ title: 'Close the till' }] }]);
    expect(rows.map((r) => r.name)).toEqual(['Bala', 'Asha']);
    expect(rows[0]!.tasksNotDone).toEqual([{ date: '2026-12-21', titles: ['Close the till'] }]);
  });

  it('a record a manager chose not to count is left out', () => {
    expect(buildFlagReport([ev('a', '2026-12-21', 'check_in', 'outside_geofence', { reviewOutcome: 'rejected' })], people, [])).toEqual([]);
  });

  it('shares as plain text', () => {
    const rows = buildFlagReport([ev('a', '2026-12-21', 'check_in', 'outside_geofence')], people, []);
    expect(flagReportText('2026-12-21', '2026-12-21', rows)).toContain('Asha: inside 0, outside 1');
    expect(flagReportText('2026-12-21', '2026-12-27', [])).toContain('Nobody checked in');
  });
});
