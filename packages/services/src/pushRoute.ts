export interface PushRoute {
  path: '/today' | '/tasks' | '/pay' | '/leave' | '/history' | '/activity' | '/requests' | '/more/tasks' | '/more/leave' | '/more/pay' | '/more/password-requests' | '/more/own-tasks';
  params?: { item?: string; id?: string };
}

const TASK_KINDS = new Set(['assigned_item', 'item_message', 'assigned_item_done', 'assigned_item_submitted', 'assigned_item_changes', 'assigned_item_approved', 'task_followup', 'site_request', 'site_request_taken']);

const MANAGER_TASK_KINDS = new Set(['assigned_item', 'item_message', 'assigned_item_done', 'assigned_item_submitted', 'task_overdue', 'site_request_waiting']);
/** The screen where each other notice is answered. */
const EMPLOYEE_SCREENS: Record<string, PushRoute['path'] | undefined> = {
  pay_penalty: '/pay', pay_incentive: '/pay', pay_decision: '/pay', pay_period: '/pay', leave_decision: '/leave', own_task_decision: '/tasks', correction_decision: '/history', attendance_rejected: '/history',
};
const MANAGER_SCREENS: Record<string, PushRoute['path'] | undefined> = { leave_request: '/more/leave', correction_request: '/activity', pay_dispute: '/more/pay', own_daily_task: '/more/own-tasks' };

/** Where the phone goes when a notification (push or in-app) is tapped. Total: bad input falls back to the role's home screen. */
export function routeForNotification(role: 'admin' | 'super_user' | 'employee', kind: unknown, entityId: unknown): PushRoute {
  const k = typeof kind === 'string' ? kind : '';
  const id = typeof entityId === 'string' && entityId.length > 0 ? entityId : null;
  if (role === 'employee') {
    if (TASK_KINDS.has(k) && id) return { path: '/today', params: { item: id } };
    return { path: EMPLOYEE_SCREENS[k] ?? '/today' };
  }
  if (k === 'password_reset_request' && role === 'admin') return { path: '/more/password-requests' };
  if (MANAGER_TASK_KINDS.has(k)) return id ? { path: '/more/tasks', params: { item: id } } : { path: '/more/tasks' };
  return { path: MANAGER_SCREENS[k] ?? '/activity' };
}
