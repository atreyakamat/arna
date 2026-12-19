import { describe, expect, it } from 'vitest';
import { dayHours, daySessions, effectiveBreak, monthlyBase, shiftPaidMinutes, type HoursEvent } from './hours';

const D = '2026-11-05';
const at = (t: string, eventType: 'check_in' | 'check_out', isCorrection = false): HoursEvent => ({
  eventType, occurredAt: new Date(`${D}T${t}:00+05:30`).toISOString(), isCorrection,
});
const office = { startTime: '09:00', endTime: '18:00', graceMinutes: 10, breakMinutes: 60 };
const day = (events: HoursEvent[]) => dayHours({ date: D, kind: 'working', shift: office, events });
const flags = (events: HoursEvent[]) => {
  const h = day(events);
  return `${h.workedMinutes}/${+h.lateIn}/${+h.lateOut}/${h.shortMinutes}/${h.overtimeMinutes}/${+h.openSession}`;
};

// The same days as the database test "0043 hours per day" (supabase/tests/rls.sql).
describe('dayHours (mirrors attendance_days in 0043)', () => {
  it('9-13 and 14-18: the break was taken by signing out', () => {
    expect(flags([at('09:00', 'check_in'), at('13:00', 'check_out'), at('14:00', 'check_in'), at('18:00', 'check_out')])).toBe('480/0/0/0/0/0');
  });
  it('in at 9 and never out: counts 0 and is open', () => {
    expect(flags([at('09:00', 'check_in')])).toBe('0/0/0/0/0/1');
  });
  it('a corrected check-out wins', () => {
    expect(flags([at('09:00', 'check_in'), at('17:00', 'check_out'), at('18:00', 'check_out', true)])).toBe('480/0/0/0/0/0');
  });
  it('10 to 7: late in and late out, hours complete, no overtime', () => {
    expect(flags([at('10:00', 'check_in'), at('19:00', 'check_out')])).toBe('480/1/1/0/0/0');
  });
  it('9 to 8: two hours overtime', () => {
    expect(flags([at('09:00', 'check_in'), at('20:00', 'check_out')])).toBe('600/0/1/0/120/0');
  });
  it('10 to 6: late and an hour short', () => {
    expect(flags([at('10:00', 'check_in'), at('18:00', 'check_out')])).toBe('420/1/0/60/0/0');
  });
  it('9 to 1 only: no break taken off under 5 hours', () => {
    expect(flags([at('09:00', 'check_in'), at('13:00', 'check_out')])).toBe('240/0/0/240/0/0');
  });
  it('corrections win both ways and the unused break comes off', () => {
    const h = day([at('09:30', 'check_in'), at('18:00', 'check_out'), at('09:00', 'check_in', true), at('17:00', 'check_out', true)]);
    expect([h.workedMinutes, h.lateIn]).toEqual([420, false]);
  });
  it('the workplace grace on the check-in is used: 09:12 is on time with 15 minutes', () => {
    const ev = { ...at('09:12', 'check_in'), graceMinutes: 15 };
    expect(day([ev, at('18:00', 'check_out')]).lateIn).toBe(false);
    expect(day([{ ...ev, graceMinutes: 10 }, at('18:00', 'check_out')]).lateIn).toBe(true);
  });
  it('work on a day off is all overtime, with no break taken off', () => {
    const h = dayHours({ date: D, kind: 'off', shift: null, events: [at('10:00', 'check_in'), at('16:00', 'check_out')] });
    expect([h.workedMinutes, h.overtimeMinutes, h.paidMinutes, h.lateIn]).toEqual([360, 360, 0, false]);
  });
  it('a leave day carries its kind and whether it is paid', () => {
    const h = dayHours({ date: D, kind: 'leave', shift: null, leaveType: 'sick', leavePaid: false, events: [] });
    expect([h.leaveType, h.leavePaid, h.workedMinutes]).toEqual(['sick', false, 0]);
  });
  it('first and last times come from the corrected sessions', () => {
    const s = daySessions([at('09:00', 'check_in'), at('17:00', 'check_out'), at('18:00', 'check_out', true)]);
    expect([s.firstIn, s.lastOut]).toEqual([at('09:00', 'check_in').occurredAt, at('18:00', 'check_out').occurredAt]);
  });
});

describe('shift helpers', () => {
  it('paid minutes are the length minus the break', () => {
    expect(shiftPaidMinutes(office)).toBe(480);
  });
  it('a shift of 5 hours or less has no break', () => {
    expect(effectiveBreak('09:00', '14:00', 60)).toBe(0);
    expect(effectiveBreak('09:00', '14:01', 60)).toBe(60);
  });
});

describe('monthlyBase', () => {
  it('takes a day of pay off for each unpaid day', () => {
    expect(monthlyBase(3_000_000, 30, 12)).toEqual({ deductionPaise: 1_200_000, basePaise: 1_800_000 });
  });
  it('never goes below zero', () => {
    expect(monthlyBase(3_000_000, 26, 40)).toEqual({ deductionPaise: 3_000_000, basePaise: 0 });
  });
});
