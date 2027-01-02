import { isManagement, type AppRole } from './enums';

/** Web is for management only (docs/product-scope.md). Employees are mobile-only. */
export const canUseWeb = (role: AppRole) => isManagement(role);

export type WebArea = 'today' | 'insights' | 'reports' | 'people' | 'employees' | 'attendance' | 'checklists' | 'tasks' | 'leave' | 'tickets' | 'performance' | 'pay' | 'workplaces' | 'schedules' | 'audit' | 'settings';
export const WEB_AREAS: readonly WebArea[] = ['today', 'insights', 'reports', 'people', 'employees', 'attendance', 'checklists', 'tasks', 'leave', 'tickets', 'performance', 'pay', 'workplaces', 'schedules', 'audit', 'settings'];

export type MobileTab = 'today' | 'tasks' | 'history' | 'workplaces' | 'profile' | 'overview' | 'work' | 'people' | 'salary';
/** Tabs shown on mobile per role (the ones with a button; must match the Tabs in apps/mobile/app/(employee|management)/_layout.tsx). */
export function mobileTabsFor(role: AppRole): readonly MobileTab[] {
  return isManagement(role)
    ? ['overview', 'work', 'people', 'salary']
    : ['today', 'tasks', 'history', 'workplaces', 'profile'];
}

/** The four places a manager works in, and the pages inside each. Everything that is set once sits behind the gear. */
export type WebSection = 'today' | 'tasks' | 'people' | 'pay' | 'settings';
export const WEB_SECTIONS: Record<WebSection, { home: WebArea; /** Shown as links at the top of the section. */ pages: readonly WebArea[]; /** Reached from inside a page. */ inside: readonly WebArea[] }> = {
  today: { home: 'today', pages: ['today', 'attendance'], inside: [] },
  tasks: { home: 'tasks', pages: ['tasks', 'checklists', 'reports'], inside: ['tickets'] },
  people: { home: 'people', pages: ['people', 'employees', 'leave'], inside: ['insights', 'performance'] },
  pay: { home: 'pay', pages: [], inside: [] },
  settings: { home: 'settings', pages: [], inside: ['workplaces', 'schedules', 'audit'] },
};
export function webSectionOf(area: string): WebSection | null {
  return (Object.keys(WEB_SECTIONS) as WebSection[]).find((s) => {
    const x = WEB_SECTIONS[s];
    return x.home === area || ([...x.pages, ...x.inside] as string[]).includes(area);
  }) ?? null;
}

/** The audit log is the Admin's own record of who changed what, including what Super Users did, so only the Admin reads it. */
export const ADMIN_ONLY_WEB_AREAS: readonly WebArea[] = ['audit'];

export function canAccessWebArea(role: AppRole, area: WebArea): boolean {
  if (!canUseWeb(role) || !WEB_AREAS.includes(area)) return false;
  return ADMIN_ONLY_WEB_AREAS.includes(area) ? role === 'admin' : true;
}

/**
 * Admin and Super Users have the same powers over accounts. The one protected account is the Admin (the owner):
 * only the Admin can change it. Employees manage nobody.
 */
export function canManageAccount(caller: AppRole, target: AppRole): boolean {
  return (caller === 'admin' || caller === 'super_user') && (caller === 'admin' || target !== 'admin');
}

/**
 * Sign-in level changes (20 Dec 2026, abuse test): deactivating or reactivating an account, resetting a password or
 * two-step sign-in, and adding a Super User. The Admin does these for anyone; a Super User only for employees, so one
 * Super User cannot lock out another or quietly add more managers.
 */
export function canManageLogin(caller: AppRole, target: AppRole): boolean {
  return caller === 'admin' || (caller === 'super_user' && target === 'employee');
}

export const ADMIN_ONLY_LOGIN = 'Only the Admin can do this for a Super User or the Admin';

export type AppRoute = 'sign-in' | 'change-password' | 'mfa' | 'employee' | 'management';

/**
 * Which part of the mobile app a session may see. Order matters: password change comes before MFA,
 * and nothing else is reachable until both are done. Used by the router guards.
 */
export function appRouteFor(
  session: { role: AppRole; mustChangePassword: boolean; mfa: 'not_required' | 'enrol_required' | 'verify_required' | 'verified' } | null,
): AppRoute {
  if (!session) return 'sign-in';
  // Auth refuses a new password on a two-step account until the code is in, so the code comes first
  if (session.mfa === 'verify_required') return 'mfa';
  if (session.mustChangePassword) return 'change-password';
  if (session.mfa === 'enrol_required') return 'mfa';
  return isManagement(session.role) ? 'management' : 'employee';
}

/**
 * A deleted account keeps its row, because past attendance and pay point at it, but its phone number is replaced by one
 * starting +910. No Indian mobile number starts with 0, so the real number is free again and the two cannot clash.
 */
export const isDeletedAccount = (p: { phone: string }) => p.phone.startsWith('+910');
