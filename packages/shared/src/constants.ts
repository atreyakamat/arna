// Confirmed business rules (docs/product-scope.md, docs/decisions-and-open-items.md).
export const APP_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_GEOFENCE_RADIUS_M = 100;
export const MAX_GEOFENCE_RADIUS_M = 1000;
export const GPS_RETRY_COUNT = 1;
export const LATE_GRACE_MINUTES = 15;
export const MAX_REPORT_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_MIME = ['image/jpeg', 'image/png', 'application/pdf'] as const;

/** Up to this day, a task anyone in management adds or changes shows the same day (0073). */
export const INSTANT_TASKS_UNTIL = '2026-12-31';

/** Whether a manager's task added or changed on `today` shows today: always, for Admin and Super Users (0075). */
export const taskStartsToday = (role: string | undefined, today: string): boolean => today <= INSTANT_TASKS_UNTIL || role === 'admin' || role === 'super_user';

/** Lets staff add daily, monthly and as-required tasks for themselves in the app; a manager approves each (0083). Set to false and publish an update to switch it off. */
export const STAFF_CAN_ADD_DAILY_TASKS: boolean = true;
