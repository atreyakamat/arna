export interface PushRoute {
  path: '/today' | '/activity' | '/more/tasks' | '/more/password-requests';
  params?: { item: string };
}

const TASK_KINDS = new Set(['assigned_item', 'item_message', 'assigned_item_done', 'assigned_item_submitted', 'assigned_item_changes', 'assigned_item_approved', 'task_followup']);

/** Where the phone goes when a notification (push or in-app) is tapped. Total: bad input falls back to the role's home screen. */
export function routeForNotification(role: 'admin' | 'super_user' | 'employee', kind: unknown, entityId: unknown): PushRoute {
  const k = typeof kind === 'string' ? kind : '';
  const id = typeof entityId === 'string' && entityId.length > 0 ? entityId : null;
  if (role === 'employee') {
    return TASK_KINDS.has(k) && id ? { path: '/today', params: { item: id } } : { path: '/today' };
  }
  if (k === 'password_reset_request' && role === 'admin') return { path: '/more/password-requests' };
  if (k === 'item_message' || k === 'assigned_item_done' || k === 'assigned_item_submitted' || k === 'task_overdue') return id ? { path: '/more/tasks', params: { item: id } } : { path: '/more/tasks' };
  return { path: '/activity' };
}
