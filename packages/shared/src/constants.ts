// Confirmed business rules (docs/product-scope.md, docs/decisions-and-open-items.md).
export const APP_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_GEOFENCE_RADIUS_M = 100;
export const MAX_GEOFENCE_RADIUS_M = 1000;
export const GPS_RETRY_COUNT = 1;
export const LATE_GRACE_MINUTES = 15;
export const MAX_REPORT_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_MIME = ['image/jpeg', 'image/png', 'application/pdf'] as const;

/** Lets staff add daily tasks for themselves in the app (0072). Set to false and publish an update to switch it off. */
export const STAFF_CAN_ADD_DAILY_TASKS: boolean = true;
