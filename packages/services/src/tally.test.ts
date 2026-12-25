import { describe, expect, it } from 'vitest';
import { attendanceHeatmap, checkoutTally } from './tally';

const occ = (title: string, status: string, source = 'schedule') => ({ title, status, source }) as never;
const item = (title: string, status: string, extra: Record<string, unknown> = {}) =>
  ({ title, status, kind: 'task', dueDate: null, completedAt: null, submittedAt: null, ...extra }) as never;

describe('check-out tally', () => {
  it('counts done and not done; unticked "as required" and waived lines are left out', () => {
    const t = checkoutTally(
      [occ('Open', 'completed'), occ('Sweep', 'pending'), occ('Spill', 'pending', 'as_required'), occ('Mop', 'completed', 'as_required'), occ('Old', 'waived')],
      [], '2026-12-23');
    expect(t).toEqual({ done: 2, notDone: 1, left: ['Sweep'] });
  });
  it('adds one-time jobs: finished today counts as done; due or undated open ones as not done', () => {
    const t = checkoutTally([], [
      item('Pump', 'done', { completedAt: '2026-12-23T05:00:00Z' }),
      item('Yesterday', 'done', { completedAt: '2026-12-22T05:00:00Z' }),
      item('Sent', 'submitted', { submittedAt: '2026-12-23T05:00:00Z' }),
      item('Sign', 'open'), item('Later', 'open', { dueDate: '2026-12-30' }), item('Late', 'accepted', { dueDate: '2026-12-20' }),
      item('Notice', 'open', { kind: 'info' }), item('Dropped', 'cancelled'),
    ], '2026-12-23');
    expect(t).toEqual({ done: 2, notDone: 2, left: ['Sign', 'Late'] });
  });
});

describe('attendance heat map', () => {
  const ev = (istDate: string, eventType: string, isLate = false) => ({ istDate, eventType, isLate, occurredAt: `${istDate}T04:00:00Z` }) as never;
  it('gives whole Monday-to-Sunday weeks ending with this week, one state per day', () => {
    const weeks = attendanceHeatmap([ev('2026-12-21', 'check_in'), ev('2026-12-22', 'check_in', true), ev('2026-12-22', 'check_out')], '2026-12-23', 2);
    expect(weeks).toHaveLength(2);
    expect(weeks[0]![0]!.date).toBe('2026-12-14');
    expect(weeks[1]!.map((d) => d.state)).toEqual(['came', 'late', 'none', 'future', 'future', 'future', 'future']);
    // tapping a day shows when they checked in
    expect(weeks[1]![1]!.checkedInAt).toBeDefined();
    expect(weeks[1]![2]!.checkedInAt).toBeUndefined();
  });
});
