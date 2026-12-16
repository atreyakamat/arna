import { isManagement, type AppRole } from './enums';

/** Web is for management only (docs/product-scope.md). Employees are mobile-only. */
export const canUseWeb = (role: AppRole) => isManagement(role);

export type WebArea = 'employees' | 'workplaces' | 'schedules' | 'audit';
export const WEB_AREAS: readonly WebArea[] = ['employees', 'workplaces', 'schedules', 'audit'];

export type MobileTab = 'today' | 'employees' | 'workplaces' | 'profile';
/** Tabs shown on mobile per role. */
export function mobileTabsFor(role: AppRole): readonly MobileTab[] {
  return isManagement(role) ? ['employees', 'workplaces', 'profile'] : ['today', 'workplaces', 'profile'];
}

export function canAccessWebArea(role: AppRole, area: WebArea): boolean {
  return canUseWeb(role) && WEB_AREAS.includes(area);
}
