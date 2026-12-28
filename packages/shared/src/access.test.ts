import { describe, expect, it } from 'vitest';
import { appRouteFor, canAccessWebArea, canUseWeb, mobileTabsFor } from './access';
import type { AppRole } from './enums';

describe('access', () => {
  it('web is management only', () => {
    expect(canUseWeb('admin')).toBe(true);
    expect(canUseWeb('super_user')).toBe(true);
    expect(canUseWeb('employee')).toBe(false);
    expect(canAccessWebArea('employee', 'employees')).toBe(false);
    expect(canAccessWebArea('super_user', 'schedules')).toBe(true);
    expect(canAccessWebArea('admin', 'reports')).toBe(true);
    expect(canAccessWebArea('super_user', 'reports')).toBe(true);
    // the audit log is the Admin's record of what everyone did, Super Users included
    expect(canAccessWebArea('admin', 'audit')).toBe(true);
    expect(canAccessWebArea('super_user', 'audit')).toBe(false);
    expect(canAccessWebArea('employee', 'audit')).toBe(false);
    expect(canAccessWebArea('employee', 'reports')).toBe(false);
  });
  it('mobile tabs differ by role', () => {
    expect(mobileTabsFor('employee')).toEqual(['today', 'tasks', 'history', 'workplaces', 'profile']);
    expect(mobileTabsFor('admin')).toEqual(['overview', 'activity', 'requests', 'reports', 'more']);
    expect(mobileTabsFor('employee')).not.toContain('activity');
  });
});


describe('appRouteFor (mobile route guards)', () => {
  const s = (role: AppRole, mustChangePassword = false, mfa: 'not_required' | 'enrol_required' | 'verify_required' | 'verified' = 'verified') => ({ role, mustChangePassword, mfa });
  it('signed out goes to sign-in', () => expect(appRouteFor(null)).toBe('sign-in'));
  it('password change comes before MFA', () => {
    expect(appRouteFor(s('admin', true, 'enrol_required'))).toBe('change-password');
    expect(appRouteFor(s('employee', true, 'not_required'))).toBe('change-password');
  });
  it('after a reset, an account that already has two-step sign-in enters the code first: the server refuses the new password without it', () => {
    expect(appRouteFor(s('super_user', true, 'verify_required'))).toBe('mfa');
    expect(appRouteFor(s('super_user', true, 'verified'))).toBe('change-password');
  });
  it('management must finish MFA before anything else', () => {
    expect(appRouteFor(s('super_user', false, 'enrol_required'))).toBe('mfa');
    expect(appRouteFor(s('admin', false, 'verify_required'))).toBe('mfa');
  });
  it('employees never reach management routes, management never the employee ones', () => {
    expect(appRouteFor(s('employee', false, 'not_required'))).toBe('employee');
    expect(appRouteFor(s('super_user'))).toBe('management');
    expect(appRouteFor(s('admin'))).toBe('management');
  });
});
