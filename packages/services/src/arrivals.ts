import type { AppNotification } from '@arna/validation';

/**
 * Picks out the notifications that arrived while the app was open, for the on-screen pop-up. The first list it
 * sees is what was already there, so signing in never replays old news.
 */
export function createArrivals() {
  let seen: Set<string> | null = null;
  return (list: AppNotification[]): AppNotification[] => {
    if (!seen) { seen = new Set(list.map((n) => n.id)); return []; }
    const known = seen;
    const fresh = list.filter((n) => !known.has(n.id));
    fresh.forEach((n) => known.add(n.id));
    return fresh.filter((n) => !n.readAt).reverse();
  };
}

export type WebNoticeRoute = '/today' | '/tasks' | '/leave' | '/attendance' | '/performance' | '/employees' | '/checklists';

/** Where a tapped pop-up goes on the web dashboard. */
export function webRouteForNotification(kind: string): WebNoticeRoute {
  if (kind.startsWith('leave')) return '/leave';
  if (kind.startsWith('correction')) return '/attendance';
  if (kind.startsWith('pay')) return '/performance';
  if (kind.startsWith('password')) return '/employees';
  if (/^(assigned_item|item_message|task_|site_request)/.test(kind)) return '/tasks';
  if (kind.startsWith('own_')) return '/checklists';
  return '/today';
}
