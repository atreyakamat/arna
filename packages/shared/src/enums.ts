// Mirrors the Postgres enums in supabase/migrations/0001_initial_schema.sql.
export const APP_ROLES = ['admin', 'super_user', 'employee'] as const;
export type AppRole = (typeof APP_ROLES)[number];

export const ATTENDANCE_EVENT_TYPES = ['check_in', 'check_out'] as const;
export type AttendanceEventType = (typeof ATTENDANCE_EVENT_TYPES)[number];

export const ATTENDANCE_VERIFICATIONS = [
  'verified',
  'unverified_gps_unavailable',
  'outside_geofence',
  'permission_denied',
  'manual_correction',
  'automatic',
] as const;
export type AttendanceVerification = (typeof ATTENDANCE_VERIFICATIONS)[number];

export const TASK_STATUSES = [
  'open',
  'in_progress',
  'submitted_for_approval',
  'completed',
  'changes_requested',
  'closed',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const MANAGEMENT_ROLES: readonly AppRole[] = ['admin', 'super_user'];
export const isManagement = (role: AppRole) => MANAGEMENT_ROLES.includes(role);
