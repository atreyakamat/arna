import { describe, expect, it } from 'vitest';
import { addDays, resolveDay, weekdayOf, type ScheduleInputs } from './schedule';
import { scheduleOverrideSchema, shiftInputSchema, isoDateSchema } from '@arna/validation';

const base = (over: Partial<ScheduleInputs> = {}): ScheduleInputs => ({
  employeeId: 'e1',
  weekly: [1, 2, 3, 4, 5].map((weekday) => ({
    employeeId: 'e1', weekday, shiftId: 'day', validFrom: '2026-01-01', validTo: null,
  })),
  holidays: [],
  overrides: [],
  ...over,
});

describe('weekdayOf', () => {
  it('2026-01-12 is Monday, 2026-01-11 is Sunday', () => {
    expect(weekdayOf('2026-01-12')).toBe(1);
    expect(weekdayOf('2026-01-11')).toBe(0);
  });
});

describe('resolveDay', () => {
  it('working weekday from weekly pattern', () => {
    expect(resolveDay('2026-01-12', base())).toEqual({ kind: 'working', shiftId: 'day', source: 'weekly' });
  });
  it('weekday without a row is a weekly off', () => {
    expect(resolveDay('2026-01-11', base())).toEqual({ kind: 'off', reason: 'weekly_off' });
  });
  it('a public holiday is an ordinary working day', () => {
    const r = resolveDay('2026-01-12', base({ holidays: [{ date: '2026-01-12', name: 'X' }] }));
    expect(r).toMatchObject({ kind: 'working', source: 'weekly' });
  });
  it('override day-off beats weekly', () => {
    const r = resolveDay('2026-01-12', base({ overrides: [{ employeeId: 'e1', date: '2026-01-12', isOff: true, shiftId: null }] }));
    expect(r).toEqual({ kind: 'off', reason: 'override' });
  });
  it('override working shift beats holiday and weekly off', () => {
    const o = [{ employeeId: 'e1', date: '2026-01-11', isOff: false, shiftId: 'late' }];
    expect(resolveDay('2026-01-11', base({ overrides: o }))).toEqual({ kind: 'working', shiftId: 'late', source: 'override' });
    const h = [{ date: '2026-01-11', name: 'H' }];
    expect(resolveDay('2026-01-11', base({ overrides: o, holidays: h }))).toMatchObject({ kind: 'working', source: 'override' });
  });
  it("another employee's override is ignored", () => {
    const o = [{ employeeId: 'e2', date: '2026-01-12', isOff: true, shiftId: null }];
    expect(resolveDay('2026-01-12', base({ overrides: o }))).toMatchObject({ kind: 'working' });
  });
  it('respects validFrom/validTo and picks the latest validFrom', () => {
    const weekly = [
      { employeeId: 'e1', weekday: 1, shiftId: 'old', validFrom: '2026-01-01', validTo: '2026-01-31' },
      { employeeId: 'e1', weekday: 1, shiftId: 'new', validFrom: '2026-02-01', validTo: null },
    ];
    expect(resolveDay('2026-01-26', base({ weekly }))).toMatchObject({ shiftId: 'old' }); // Monday
    expect(resolveDay('2026-02-02', base({ weekly }))).toMatchObject({ shiftId: 'new' }); // Monday
    expect(resolveDay('2025-12-29', base({ weekly }))).toMatchObject({ kind: 'off' }); // before any row
  });
});

describe('domain validation', () => {
  it('rejects overnight shifts and equal times', () => {
    expect(shiftInputSchema.safeParse({ name: 'N', startTime: '22:00', endTime: '06:00' }).success).toBe(false);
    expect(shiftInputSchema.safeParse({ name: 'N', startTime: '09:00', endTime: '09:00' }).success).toBe(false);
  });
  it('accepts a day shift and defaults grace to 10', () => {
    const s = shiftInputSchema.parse({ name: 'Day', startTime: '09:00', endTime: '18:00' });
    expect(s.graceMinutes).toBe(10);
  });
  it('rejects invalid dates', () => {
    expect(isoDateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(isoDateSchema.safeParse('2026-02-28').success).toBe(true);
  });
  it('override must be off XOR have a shift', () => {
    expect(scheduleOverrideSchema.safeParse({ employeeId: 'e', date: '2026-01-01', isOff: true, shiftId: 's' }).success).toBe(false);
    expect(scheduleOverrideSchema.safeParse({ employeeId: 'e', date: '2026-01-01', isOff: false, shiftId: null }).success).toBe(false);
  });
});

describe('addDays', () => {
  it('crosses month and year boundaries and goes backwards', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
});
