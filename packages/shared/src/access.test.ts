import { describe, expect, it } from 'vitest';
import { canAccessWebArea, canUseWeb, mobileTabsFor } from './access';
import { istDate } from '@arna/business-logic';

describe('access', () => {
  it('web is management only', () => {
    expect(canUseWeb('admin')).toBe(true);
    expect(canUseWeb('super_user')).toBe(true);
    expect(canUseWeb('employee')).toBe(false);
    expect(canAccessWebArea('employee', 'employees')).toBe(false);
    expect(canAccessWebArea('super_user', 'schedules')).toBe(true);
  });
  it('mobile tabs differ by role', () => {
    expect(mobileTabsFor('employee')).toEqual(['today', 'workplaces', 'profile']);
    expect(mobileTabsFor('admin')).toContain('employees');
    expect(mobileTabsFor('employee')).not.toContain('employees');
  });
});

describe('istDate', () => {
  it('rolls over at IST midnight, not UTC', () => {
    expect(istDate(new Date('2026-01-11T18:29:00Z'))).toBe('2026-01-11'); // 23:59 IST
    expect(istDate(new Date('2026-01-11T18:31:00Z'))).toBe('2026-01-12'); // 00:01 IST
  });
});
