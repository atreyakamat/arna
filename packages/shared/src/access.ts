import { isManagement, type AppRole } from './enums';

/** Web is for management only (docs/product-scope.md). Employees are mobile-only. */
export const canUseWeb = (role: AppRole) => isManagement(role);

export type WebArea = 'today' | 'insights' | 'reports' | 'employees' | 'attendance' | 'checklists' | 'tasks' | 'leave' | 'tickets' | 'performance' | 'workplaces' | 'schedules' | 'audit';
export const WEB_AREAS: readonly WebArea[] = ['today', 'insights', 'reports', 'employees', 'attendance', 'checklists', 'tasks', 'leave', 'tickets', 'performance', 'workplaces', 'schedules', 'audit'];

export type MobileTab = 'today' | 'history' | 'workplaces' | 'profile' | 'overview' | 'activity' | 'requests' | 'reports' | 'more';
/** Tabs shown on mobile per role (must match the Tabs in apps/mobile/app/(employee|management)/_layout.tsx). */
export function mobileTabsFor(role: AppRole): readonly MobileTab[] {
  return isManagement(role)
    ? ['overview', 'activity', 'requests', 'reports', 'more']
    : ['today', 'history', 'workplaces', 'profile'];
}

export function canAccessWebArea(role: AppRole, area: WebArea): boolean {
  return canUseWeb(role) && WEB_AREAS.includes(area);
}

/**
 * Admin and Super Users have the same powers over accounts. The one protected account is the Admin (the owner):
 * only the Admin can change it. Employees manage nobody.
 */
export function canManageAccount(caller: AppRole, target: AppRole): boolean {
  return (caller === 'admin' || caller === 'super_user') && (caller === 'admin' || target !== 'admin');
}

export type AppRoute = 'sign-in' | 'change-password' | 'mfa' | 'employee' | 'management';

/**
 * Which part of the mobile app a session may see. Order matters: password change comes before MFA,
 * and nothing else is reachable until both are done. Used by the router guards.
 */
export function appRouteFor(
  session: { role: AppRole; mustChangePassword: boolean; mfa: 'not_required' | 'enrol_required' | 'verify_required' | 'verified' } | null,
): AppRoute {
  if (!session) return 'sign-in';
  if (session.mustChangePassword) return 'change-password';
  if (session.mfa === 'enrol_required' || session.mfa === 'verify_required') return 'mfa';
  return isManagement(session.role) ? 'management' : 'employee';
}
