export interface PushRoute {
  path: '/today' | '/tasks' | '/pay' | '/leave' | '/history' | '/activity' | '/requests' | '/work' | '/work/own-tasks' | '/people/leave' | '/salary' | '/more/password-requests';
  params?: { item?: string; id?: string; tab?: string };
}

const TASK_KINDS = new Set(['assigned_item', 'item_message', 'assigned_item_done', 'assigned_item_submitted', 'assigned_item_changes', 'assigned_item_approved', 'task_followup', 'site_request', 'site_request_taken']);

const MANAGER_TASK_KINDS = new Set(['assigned_item', 'item_message', 'assigned_item_done', 'assigned_item_submitted', 'task_overdue', 'site_request_waiting']);
/** The screen where each other notice is answered. */
const EMPLOYEE_SCREENS: Record<string, PushRoute['path'] | undefined> = {
  pay_penalty: '/pay', pay_incentive: '/pay', pay_decision: '/pay', pay_period: '/pay', leave_decision: '/leave', own_task_decision: '/tasks', correction_decision: '/history', attendance_rejected: '/history',
};
const MANAGER_SCREENS: Record<string, PushRoute['path'] | undefined> = { leave_request: '/people/leave', correction_request: '/activity', own_daily_task: '/work/own-tasks' };

/** Where the phone goes when a notification (push or in-app) is tapped. Total: bad input falls back to the role's home screen. */
export function routeForNotification(role: 'admin' | 'super_user' | 'employee', kind: unknown, entityId: unknown): PushRoute {
  const k = typeof kind === 'string' ? kind : '';
  const id = typeof entityId === 'string' && entityId.length > 0 ? entityId : null;
  if (role === 'employee') {
    if (TASK_KINDS.has(k) && id) return { path: '/today', params: { item: id } };
    return { path: EMPLOYEE_SCREENS[k] ?? '/today' };
  }
  if (k === 'password_reset_request' && role === 'admin') return { path: '/more/password-requests' };
  if (MANAGER_TASK_KINDS.has(k)) return id ? { path: '/work', params: { item: id } } : { path: '/work' };
  if (k === 'pay_dispute') return { path: '/salary', params: { tab: 'money' } };
  return { path: MANAGER_SCREENS[k] ?? '/activity' };
}
