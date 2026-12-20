export interface PushRoute {
  path: '/today' | '/pay' | '/tickets' | '/activity' | '/more/tasks' | '/more/tickets' | '/more/password-requests';
  params?: { item: string };
}

/** Penalties, incentives and their decisions (0042) open the employee's Pay screen. */
const PAY_KINDS = new Set(['pay_penalty', 'pay_incentive', 'pay_decision']);
const TASK_KINDS = new Set(['assigned_item', 'item_message', 'assigned_item_done', 'assigned_item_submitted', 'assigned_item_changes', 'assigned_item_approved', 'task_followup']);

/** Where the phone goes when a notification (push or in-app) is tapped. Total: bad input falls back to the role's home screen. */
export function routeForNotification(role: 'admin' | 'super_user' | 'employee', kind: unknown, entityId: unknown): PushRoute {
  const k = typeof kind === 'string' ? kind : '';
  const id = typeof entityId === 'string' && entityId.length > 0 ? entityId : null;
  if (role === 'employee') {
    if (PAY_KINDS.has(k)) return { path: '/pay' };
    if (k === 'ticket_message' || k === 'ticket_closed') return id ? { path: '/tickets', params: { item: id } } : { path: '/tickets' };
    return TASK_KINDS.has(k) && id ? { path: '/today', params: { item: id } } : { path: '/today' };
  }
  if (k === 'password_reset_request' && role === 'admin') return { path: '/more/password-requests' };
  if (k === 'ticket' || k === 'ticket_message') return id ? { path: '/more/tickets', params: { item: id } } : { path: '/more/tickets' };
  if (k === 'item_message' || k === 'assigned_item_done' || k === 'assigned_item_submitted' || k === 'task_overdue') return id ? { path: '/more/tasks', params: { item: id } } : { path: '/more/tasks' };
  return { path: '/activity' };
}
