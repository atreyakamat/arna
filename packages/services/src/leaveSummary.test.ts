import { describe, expect, it } from 'vitest';
import type { LeaveRequest } from '@arna/validation';
import { leaveSummary } from './leaveSummary';

const l = (id: string, over: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id, employeeId: 'e1', employeeName: 'E', startDate: '2026-03-02', endDate: '2026-03-02', reason: 'r', status: 'approved', decidedByName: null,
  decidedAt: null, decisionNote: null, createdAt: '', leaveType: 'casual', paidDays: 1, unpaidDays: 0, ...over,
});

describe('leave summary for approvals', () => {
  const ask = l('new', { status: 'pending', startDate: '2026-12-28', endDate: '2026-12-28', paidDays: 0 });
  it('adds up approved leave of the same person and year by type', () => {
    const all = [ask, l('a', { paidDays: 3 }), l('b', { leaveType: 'sick', paidDays: 0, unpaidDays: 1, startDate: '2026-05-04', endDate: '2026-05-04' }),
      l('old', { startDate: '2025-01-06' }), l('other', { employeeId: 'e2' }), l('no', { status: 'rejected' })];
    const s = leaveSummary(ask, all, [{ employeeId: 'e1', leaveType: 'any', allowance: 15, used: 3, remaining: 12 }]);
    expect(s.taken).toBe('Taken in 2026: 4 days (casual 3, sick 1), 1 of them unpaid');
    expect(s.left).toBe('Left: 12 of 15 days');
    expect(s.history[0]).toBe('2026-05-04, sick, 1 day');
    expect(s.history).toHaveLength(3);
  });
  it('shows casual and sick separately when split, and nothing taken for a new person', () => {
    const s = leaveSummary(ask, [ask], [{ employeeId: 'e1', leaveType: 'casual', allowance: 8, used: 0, remaining: 8 }, { employeeId: 'e1', leaveType: 'sick', allowance: 7, used: 0, remaining: 7 }]);
    expect(s.taken).toBe('Taken in 2026: 0 days (casual 0, sick 0)');
    expect(s.left).toBe('Left: casual 8 of 8, sick 7 of 7');
    expect(s.history).toEqual([]);
  });
});
