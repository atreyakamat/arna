import { isItemActive } from '@arna/validation';
import type { ReviewQueue } from './reviewQueue';
import type { TeamToday } from './teamToday';
import type { Services } from './types';

export type AttentionKey =
  | 'corrections' | 'leave' | 'own_tasks' | 'approvals' | 'disputes' | 'not_in' | 'overdue' | 'flagged' | 'reset_requests';

/** One thing on the management board that is waiting for someone to look at it, with where to open it. */
export interface AttentionItem {
  key: AttentionKey;
  count: number;
  title: string;
  detail: string;
  /** bad = someone is waiting on a decision; warn = worth a look today. */
  tone: 'bad' | 'warn';
  /** Web route (with its query string). */
  web: string;
  /** Phone route, or null when it is only handled on the web. */
  mobile: { pathname: string; params?: Record<string, string> } | null;
}

export interface AttentionContext { team: TeamToday; queue: ReviewQueue; flaggedCount: number }

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "Asha Naik", "Asha Naik and Rohan Desai", or "Asha Naik, Rohan Desai and 2 more". */
const names = (all: string[]): string => {
  const shown = all.length > 3 ? all.slice(0, 2) : all;
  const rest = all.length - shown.length;
  const last = rest > 0 ? `${rest} more` : shown.at(-1) ?? '';
  const before = rest > 0 ? shown : shown.slice(0, -1);
  return before.length > 0 ? `${before.join(', ')} and ${last}` : last;
};

/** Each source is read on its own: one that fails (or that this role may not read) leaves the rest of the board. */
async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try { return await p; } catch { return fallback; }
}

/**
 * What needs the manager's attention now, most urgent first: decisions people are waiting on (corrections, leave,
 * tasks staff want to add, finished tasks, penalty disputes), then today's attendance (not in yet, flagged) and overdue tasks.
 * Only rows with something in them are returned.
 */
export async function loadAttention(
  services: Services,
  // may still be loading: the lists below are fetched meanwhile
  board: AttentionContext | Promise<AttentionContext>,
): Promise<AttentionItem[]> {
  const [ctx, leave, ownTasks, items, disputes, resets] = await Promise.all([
    board,
    safe(services.leave.list({ status: 'pending' }), []),
    safe(services.checklists.listOwnTaskRequests({ status: 'pending' }), []),
    safe(services.assigned.list(), []),
    safe(services.pay.listAdjustments({ status: 'disputed' }), []),
    safe(services.passwordResets.list(), []),
  ]);
  const today = ctx.team.date;
  const waiting = items.filter((x) => x.status === 'submitted').length;
  const overdue = items.filter((x) => isItemActive(x.status) && x.dueDate !== null && x.dueDate < today).length;
  const openResets = resets.filter((r) => r.status === 'pending').length;
  const sickSoon = leave.filter((l) => l.leaveType === 'sick').length;
  const missing = ctx.team.rows.filter((r) => r.status === 'not_in').map((r) => r.employee.fullName);
  const notIn = missing.length;

  const all: AttentionItem[] = [
    { key: 'corrections', count: ctx.queue.total, tone: 'bad', title: n(ctx.queue.total, 'check-in correction to decide', 'check-in corrections to decide'),
      detail: 'Missed or wrong check-in or check-out times', web: '/attendance', mobile: { pathname: '/requests' } },
    { key: 'leave', count: leave.length, tone: 'bad', title: n(leave.length, 'leave request to decide', 'leave requests to decide'),
      detail: sickSoon ? `${n(sickSoon, 'is', 'are')} sick leave` : 'Casual leave', web: '/leave', mobile: { pathname: '/people/leave' } },
    { key: 'own_tasks', count: ownTasks.length, tone: 'bad', title: n(ownTasks.length, 'new task from staff to approve', 'new tasks from staff to approve'),
      detail: [...new Set(ownTasks.map((r) => r.employeeName ?? 'Employee'))].join(', '), web: '/checklists', mobile: { pathname: '/work/own-tasks' } },
    { key: 'approvals', count: waiting, tone: 'bad', title: n(waiting, 'finished task to approve', 'finished tasks to approve'),
      detail: 'Done and waiting for your OK', web: '/tasks', mobile: { pathname: '/work', params: { tab: 'approve' } } },
    { key: 'disputes', count: disputes.length, tone: 'bad', title: n(disputes.length, 'refused penalty', 'refused penalties'),
      detail: 'The person gave a reason: ask again or cancel', web: '/pay?tab=adjustments', mobile: { pathname: '/salary', params: { tab: 'money' } } },
    { key: 'reset_requests', count: openResets, tone: 'bad', title: n(openResets, 'password reset request', 'password reset requests'),
      detail: 'Someone cannot sign in', web: '/employees', mobile: { pathname: '/more/password-requests' } },
    { key: 'not_in', count: notIn, tone: 'warn', title: `${names(missing)} not in yet`,
      detail: 'Working today, with no check-in', web: '/today', mobile: { pathname: '/overview' } },
    { key: 'overdue', count: overdue, tone: 'warn', title: n(overdue, 'task past its deadline', 'tasks past their deadline'),
      detail: 'Given out and not finished', web: '/tasks', mobile: { pathname: '/work', params: { tab: 'open' } } },
    { key: 'flagged', count: ctx.flaggedCount, tone: 'warn', title: `${n(ctx.flaggedCount, 'check-in', 'check-ins')} flagged today`,
      detail: 'Late, outside the work area, no location or left early. Still counted.', web: '/attendance', mobile: { pathname: '/activity', params: { filter: 'flagged' } } },
  ];
  return all.filter((a) => a.count > 0);
}
