import type { LeaveBalance, LeaveRequest } from '@arna/validation';

export interface LeaveSummary {
  /** "Taken in 2026: 4 days (casual 3, sick 1)" plus unpaid days when there are any. */
  taken: string;
  /** "Left: 11 of 15 days" or per type when casual and sick are split. Null when the balance is not known. */
  left: string | null;
  /** This person's earlier approved leave, newest first. */
  history: string[];
}

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** What a manager needs to see before approving: how much this person has taken and has left in that year. */
export function leaveSummary(request: LeaveRequest, all: LeaveRequest[], balances: LeaveBalance[]): LeaveSummary {
  const year = request.startDate.slice(0, 4);
  const earlier = all
    .filter((l) => l.employeeId === request.employeeId && l.id !== request.id && l.status === 'approved')
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  const thisYear = earlier.filter((l) => l.startDate.startsWith(year));
  const sum = (list: LeaveRequest[]) => list.reduce((n, l) => n + l.paidDays + l.unpaidDays, 0);
  const casual = sum(thisYear.filter((l) => l.leaveType === 'casual'));
  const sick = sum(thisYear.filter((l) => l.leaveType === 'sick'));
  const unpaid = thisYear.reduce((n, l) => n + l.unpaidDays, 0);
  const mine = balances.filter((b) => b.employeeId === request.employeeId);
  return {
    taken: `Taken in ${year}: ${days(casual + sick)} (casual ${casual}, sick ${sick})${unpaid ? `, ${unpaid} of them unpaid` : ''}`,
    left: mine.length === 0 ? null
      : `Left: ${mine.map((b) => (b.leaveType === 'any' ? `${b.remaining} of ${b.allowance} days` : `${b.leaveType} ${b.remaining} of ${b.allowance}`)).join(', ')}`,
    history: earlier.slice(0, 5).map((l) => `${l.startDate}${l.endDate !== l.startDate ? ` to ${l.endDate}` : ''}, ${l.leaveType}, ${days(l.paidDays + l.unpaidDays)}`),
  };
}
