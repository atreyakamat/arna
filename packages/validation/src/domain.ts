import { z } from 'zod';
import { APP_ROLES, DEFAULT_GEOFENCE_RADIUS_M, LATE_GRACE_MINUTES, MAX_GEOFENCE_RADIUS_M } from '@arna/shared';
import { phoneE164Schema } from './schemas';

/** Calendar date in Asia/Kolkata, as YYYY-MM-DD. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date from the calendar')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
  }, 'That date does not exist. Choose it from the calendar');

/** 24h wall-clock time, HH:MM. */
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

/** 0 = Sunday ... 6 = Saturday. */
export const weekdaySchema = z.number().int().min(0).max(6);

const COMMON = new Set((
  'password passw0rd pass123 password1 password12 password123 admin admin123 administrator welcome welcome1 welcome123 ' +
  'letmein login qwerty qwerty123 qwertyuiop asdfgh asdfghjkl zxcvbn zxcvbnm iloveyou monkey dragon football cricket ' +
  'india india123 goa goa123 arna arna123 abc123 abcd1234 changeme changeme1 secret secret1 test test123 ' +
  'temp temp123 user user123 employee employee1 manager master shadow sunshine princess superman batman hello hello123 ' +
  'holiday freedom whatever trustno1 starwars computer internet mobile phone111 phone123'
).split(' '));
const LEET: Record<string, string> = { '@': 'a', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '$': 's', '!': 'i', '7': 't' };

/**
 * Stand-in for "leaked password protection", which the free Supabase plan does not offer: refuses the most common
 * passwords (also with obvious letter-to-symbol swaps and trailing digits), and repeated characters.
 * It is a floor, not a breach check; the real check needs the paid plan.
 */
export function isCommonPassword(password: string): boolean {
  const lower = password.toLowerCase();
  const swapped = [...lower].map((c) => LEET[c] ?? c).join('').replace(/[^a-z0-9]/g, '');
  const letters = lower.replace(/[^a-z0-9]/g, '');
  const trimmed = (x: string) => x.replace(/\d+$/, '');
  const candidates = [letters, swapped, trimmed(letters), trimmed(swapped)];
  if (candidates.some((c) => c.length > 0 && COMMON.has(c))) return true;
  if (/^(.)\1+$/.test(letters)) return true;
  return false;
}

export const passwordSchema = z
  .string()
  .min(6, 'At least 6 characters')
  .max(72, 'At most 72 characters')
  .regex(/[A-Z]/, 'Include an uppercase letter')
  .regex(/[a-z]/, 'Include a lowercase letter')
  .regex(/[0-9]/, 'Include a number')
  .regex(/[^A-Za-z0-9]/, 'Include a symbol')
  .refine((p) => !isCommonPassword(p), 'That password is too easy to guess. Choose something less common');
/** The same rules as passwordSchema, as a checklist the UI can tick off while the user types. */
export const passwordChecks = (password: string): { label: string; ok: boolean }[] => [
  { label: 'At least 6 characters', ok: password.length >= 6 },
  { label: 'An uppercase letter', ok: /[A-Z]/.test(password) },
  { label: 'A lowercase letter', ok: /[a-z]/.test(password) },
  { label: 'A number', ok: /[0-9]/.test(password) },
  { label: 'A symbol (for example ! @ # -)', ok: /[^A-Za-z0-9]/.test(password) },
  { label: 'Not a common password', ok: password.length > 0 && !isCommonPassword(password) },
];

/** Turns a validation failure into one readable sentence instead of a raw JSON dump. */
export const validationMessage = (error: unknown): string => {
  if (error instanceof z.ZodError) {
    const msgs = [...new Set(error.issues.map((i) => i.message))];
    return msgs.length ? msgs.join('. ') + '.' : 'Please check the details and try again.';
  }
  return error instanceof Error ? error.message : 'Please check the details and try again.';
};

export const PASSWORD_RULES_HINT = 'At least 6 characters, with an uppercase letter, a lowercase letter, a number and a symbol.';

export const profileSchema = z.object({
  id: z.string().min(1),
  phone: phoneE164Schema,
  fullName: z.string().trim().min(1),
  role: z.enum(APP_ROLES),
  mustChangePassword: z.boolean(),
  isActive: z.boolean(),
  /** When the account was created (ISO). Attendance statistics start counting absences from this day. */
  createdAt: z.string().optional(),
});
export type Profile = z.infer<typeof profileSchema>;

export const workplaceInputSchema = z.object({
  name: z.string().trim().min(1),
  address: z.string().trim().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  geofenceRadiusM: z.number().int().positive().max(MAX_GEOFENCE_RADIUS_M, 'Radius can be at most 1000 m').default(DEFAULT_GEOFENCE_RADIUS_M),
  /** Minutes after the shift start before a check-in here is late (0043). Null = use the shift's grace. */
  graceMinutes: z.number().int().min(0, 'Grace must be 0 to 60 minutes').max(60, 'Grace must be 0 to 60 minutes').nullable().optional(),
  /** 0057: staff at a property send requests; an office does not. Missing = property. */
  kind: z.enum(['property', 'office']).optional(),
});
export type WorkplaceInput = z.input<typeof workplaceInputSchema>;
export const workplaceSchema = workplaceInputSchema.extend({
  id: z.string().min(1),
  isActive: z.boolean(),
});
export type Workplace = z.infer<typeof workplaceSchema>;

/** No unpaid break is taken off (0069). The stored field stays so older records and apps still read. */
export const DEFAULT_BREAK_MINUTES = 0;
/** Lateness grace for a new workplace (0043). */
export const DEFAULT_WORKPLACE_GRACE_MINUTES = 15;

/** v1: overnight shifts are not supported, so end must be after start on the same day. */
export const shiftInputSchema = z
  .object({
    name: z.string().trim().min(1),
    startTime: timeSchema,
    endTime: timeSchema,
    graceMinutes: z.number().int().min(0).max(60).default(LATE_GRACE_MINUTES),
    /** Unpaid break in minutes (0043). A shift of 5 hours or less has none. */
    breakMinutes: z.number().int().min(0, 'The break must be 0 to 240 minutes').max(240, 'The break must be 0 to 240 minutes').default(DEFAULT_BREAK_MINUTES),
  })
  .refine((s) => s.endTime > s.startTime, {
    message: 'Shift must end after it starts (overnight shifts are not supported in v1)',
    path: ['endTime'],
  });
export type ShiftInput = z.input<typeof shiftInputSchema>;
export type Shift = z.infer<typeof shiftInputSchema> & { id: string };

/** One weekly-pattern row. A weekday with no row is a weekly off. */
export const weeklyEntrySchema = z.object({
  weekday: weekdaySchema,
  shiftId: z.string().min(1),
});
export type WeeklyEntry = z.infer<typeof weeklyEntrySchema>;

export const employeeScheduleRowSchema = weeklyEntrySchema.extend({
  employeeId: z.string().min(1),
  validFrom: isoDateSchema,
  validTo: isoDateSchema.nullable(),
});
export type EmployeeScheduleRow = z.infer<typeof employeeScheduleRowSchema>;

export const holidaySchema = z.object({ date: isoDateSchema, name: z.string().trim().min(1) });
export type Holiday = z.infer<typeof holidaySchema>;

/** A date-specific change: either a day off, or a specific shift. */
export const scheduleOverrideSchema = z
  .object({
    employeeId: z.string().min(1),
    date: isoDateSchema,
    isOff: z.boolean(),
    shiftId: z.string().min(1).nullable(),
  })
  .refine((o) => (o.isOff ? o.shiftId === null : o.shiftId !== null), {
    message: 'An override is either a day off (no shift) or a working day (with a shift)',
  });
export type ScheduleOverride = z.infer<typeof scheduleOverrideSchema>;

export const EMPLOYMENT_STATUSES = ['working', 'on_leave', 'left'] as const;
export const EMPLOYMENT_STATUS_LABEL: Record<(typeof EMPLOYMENT_STATUSES)[number], string> = {
  working: 'Working',
  on_leave: 'On leave',
  left: 'Left the company',
};
/** Optional text: blank becomes null so the database never stores empty strings. */
const optionalText = (max: number) =>
  z.string().trim().max(max, `At most ${max} characters`).transform((v) => (v === '' ? null : v)).nullable();

/** A plain email address, stored in lower case. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(120, 'Keep the email under 120 characters')
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'Enter a valid email address, like name@example.com');

/** Email or empty text (= remove it). */
export const optionalEmailSchema = z.union([emailSchema, z.literal('')]);

/** How a person works. Fixed: follows a shift and is measured against it. Flexible: no schedule; Arna records the hours they work. */
export const SCHEDULE_MODES = ['fixed', 'flexible'] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];
export const SCHEDULE_MODE_LABEL: Record<ScheduleMode, string> = { fixed: 'Fixed schedule', flexible: 'Flexible hours' };

/** Work details kept per employee. Access is still controlled by is_active, not by this status. */
export const employeeDetailsSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,30}$|^$/, 'Use letters, numbers, dot, dash or underscore (max 30)')
    .transform((v) => (v === '' ? null : v))
    .nullable(),
  jobTitle: optionalText(80),
  department: optionalText(80),
  joinedOn: z
    .union([isoDateSchema, z.literal('')])
    .transform((v) => (v === '' ? null : v))
    .nullable(),
  employmentStatus: z.enum(EMPLOYMENT_STATUSES),
  /** Left out = keep what is stored (fixed for a new person). Changing it is the Admin's call once a person has attendance. */
  scheduleMode: z.enum(SCHEDULE_MODES).optional(),
  /** Optional. Left out (undefined) = keep what is stored; empty text = remove it. */
  contactEmail: z
    .union([emailSchema, z.literal('')])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === '' ? null : v))
    .nullable()
    .optional(),
});
export const departmentNameSchema = z.string().trim().min(1, 'Enter a department name').max(80, 'Keep it under 80 characters');
export type EmployeeDetailsInput = z.input<typeof employeeDetailsSchema>;
export type EmployeeDetails = z.output<typeof employeeDetailsSchema>;
export const EMPTY_EMPLOYEE_DETAILS: EmployeeDetails = {
  employeeCode: null, jobTitle: null, department: null, joinedOn: null, employmentStatus: 'working', scheduleMode: 'fixed', contactEmail: null,
};

// ---------- attendance [SOW 3.1-3.5] ----------
/** What the phone observed: coordinates obtained, GPS off / no fix after the retry, or permission refused. */
export const GPS_STATES = ['ok', 'unavailable', 'denied'] as const;
export type GpsState = (typeof GPS_STATES)[number];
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

export const recordAttendanceSchema = z
  .object({
    workplaceId: z.string().min(1),
    eventType: z.enum(ATTENDANCE_EVENT_TYPES),
    gpsState: z.enum(GPS_STATES),
    latitude: z.number().min(-90).max(90).nullable().default(null),
    longitude: z.number().min(-180).max(180).nullable().default(null),
    accuracyM: z.number().min(0).max(100_000).nullable().default(null),
    reason: z.string().trim().max(500).nullable().default(null),
    /** Needed only to check out while required checklist items are pending (an exception checkout). */
    exceptionReason: z.string().trim().max(500).nullable().default(null),
    /** Optional free note at check-out: anything management should know (what is left, an update, a problem). */
    note: z.string().trim().max(1000).nullable().default(null),
    /** Generated once per tap and re-sent on retries, so a retry can never create a second record. */
    idempotencyKey: z.string().min(8).max(100),
    /** Offline (0036): when the phone saved the tap, by the phone's clock. Null for a tap sent straight away. */
    capturedAt: z.string().datetime({ offset: true }).nullable().default(null),
    /** Offline: the phone's clock at the moment of sending, so the server can measure how far off it is. */
    deviceNow: z.string().datetime({ offset: true }).nullable().default(null),
    /** Offline: the phone saw its clock being set back while the app was open. */
    clockChanged: z.boolean().default(false),
    /** 0045: Android says the position came from a fake-location app. Only flags the record; never trusted as proof either way. */
    mocked: z.boolean().default(false),
  })
  .refine((v) => v.gpsState !== 'ok' || (v.latitude !== null && v.longitude !== null), {
    message: 'Coordinates are required when GPS is available',
    path: ['latitude'],
  })
  .refine((v) => v.capturedAt === null || v.deviceNow !== null, {
    message: "The phone's current time is needed with a saved check-in",
    path: ['deviceNow'],
  });
export type RecordAttendanceInput = z.input<typeof recordAttendanceSchema>;

export interface AttendanceEvent {
  id: string;
  employeeId: string;
  workplaceId: string | null;
  eventType: AttendanceEventType;
  /** ISO 8601 UTC instant, set by the server. */
  occurredAt: string;
  /** IST calendar date of the event. */
  istDate: string;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  distanceM: number | null;
  verification: AttendanceVerification;
  reason: string | null;
  reviewRequired: boolean;
  isLate: boolean;
  /** Snapshot of the shift in force when the employee checked in (null on a day off / non-first check-in). */
  shiftId: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  graceMinutes: number | null;
  /** Set when management has reviewed an exception. */
  reviewedAt: string | null;
  reviewNote: string | null;
  /** 0045: accepted (looked at, counts) or rejected ("Don't count": left out of hours, pay and reports). Null: not looked at, counts. */
  reviewOutcome: 'accepted' | 'rejected' | null;
  /** What the employee typed at check-out (check-outs only). */
  note: string | null;
  /** Saved on the phone with no network and sent later (0036). occurredAt is then the phone time moved onto the server clock. */
  recordedOffline: boolean;
  /** Offline only: the phone's own clock when the tap was saved. */
  deviceCapturedAt: string | null;
  /** Offline only: server clock minus phone clock at sending, in seconds (positive = phone was slow). */
  clockOffsetSeconds: number | null;
  /** When the server received it. Equals occurredAt for a tap sent straight away. */
  receivedAt: string;
}

export interface AttendanceFilter {
  employeeId?: string;
  workplaceId?: string;
  /** Inclusive IST dates, YYYY-MM-DD. */
  from?: string;
  to?: string;
  verification?: AttendanceVerification;
  lateOnly?: boolean;
  reviewOnly?: boolean;
}

export const CORRECTION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type CorrectionStatus = (typeof CORRECTION_STATUSES)[number];

export const requestCorrectionSchema = z.object({
  /** The record being corrected, or null for a missed punch. */
  attendanceEventId: z.string().min(1).nullable().default(null),
  eventType: z.enum(ATTENDANCE_EVENT_TYPES),
  /** ISO 8601 instant the employee says it should have been. */
  requestedTime: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(3, 'Please give a short reason').max(500),
});
export type RequestCorrectionInput = z.input<typeof requestCorrectionSchema>;

export const decideCorrectionSchema = z.object({
  id: z.string().min(1),
  approve: z.boolean(),
  note: z.string().trim().max(500).nullable().default(null),
});
export type DecideCorrectionInput = z.input<typeof decideCorrectionSchema>;

export interface AttendanceCorrection {
  id: string;
  employeeId: string;
  employeeName: string | null;
  attendanceEventId: string | null;
  requestedEventType: AttendanceEventType;
  requestedTime: string;
  reason: string;
  status: CorrectionStatus;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

// ---------- notifications (0014) ----------
export interface AppNotification {
  id: string;
  title: string;
  body: string;
  /** 'attendance' | 'attendance_early' | 'assigned_item' | 'assigned_item_done' | 'reminder' | 'general' */
  kind: string;
  /** The attendance record it is about, when it is about one. */
  entityId: string | null;
  /** Outside the area, no GPS, late or left early: counted, but worth a look. */
  flagged: boolean;
  readAt: string | null;
  createdAt: string;
}

// ---------- checklists [SOW 4.1, 4.2] ----------
export const checklistRecurrenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily') }).strict(),
  z
    .object({
      kind: z.literal('weekdays'),
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    })
    .strict()
    .refine((v) => new Set(v.days).size === v.days.length, { message: 'Each weekday can appear only once' }),
  z.object({ kind: z.literal('weekly'), day: z.number().int().min(0).max(6) }).strict(),
  z.object({ kind: z.literal('monthly'), day: z.number().int().min(1).max(31) }).strict(),
  /** Never on the list by itself: a manager sends it to people's list for today when it is needed (0041). */
  z.object({ kind: z.literal('as_required') }).strict(),
]);
export type ChecklistRecurrence = z.infer<typeof checklistRecurrenceSchema>;

/** The four task types people see (0041). Daily and Monthly and As required are checklist rules; One-time is an assigned item. */
export const TASK_TYPES = ['daily', 'as_required', 'one_time', 'monthly'] as const;
export type TaskType = (typeof TASK_TYPES)[number];
export const TASK_TYPE_LABEL: Record<TaskType, string> = { daily: 'Daily', as_required: 'As required', one_time: 'One-time', monthly: 'Monthly' };
/** Which type a checklist rule is: daily, weekdays and weekly rules are all "Daily" (they repeat on set days). */
export function taskTypeOfRule(r: ChecklistRecurrence): Exclude<TaskType, 'one_time'> {
  return r.kind === 'monthly' ? 'monthly' : r.kind === 'as_required' ? 'as_required' : 'daily';
}

export const CHECKLIST_ITEM_STATUSES = ['active', 'paused', 'inactive'] as const;
export type ChecklistItemStatus = (typeof CHECKLIST_ITEM_STATUSES)[number];

export const checklistItemInputSchema = z.object({
  /** Present when editing. Edits apply from the next generated day; past occurrences keep their snapshot. */
  id: z.string().min(1).nullable().default(null),
  title: z.string().trim().min(1, 'Please enter a title').max(120),
  instructions: z.string().trim().max(500).nullable().default(null),
  recurrence: checklistRecurrenceSchema,
  targetTime: timeSchema.nullable().default(null),
  isRequired: z.boolean().default(true),
  status: z.enum(CHECKLIST_ITEM_STATUSES).default('active'),
});
export type ChecklistItemInput = z.input<typeof checklistItemInputSchema>;

/** Subtasks (0066): trimmed, blanks and repeats dropped. The same rules as clean_steps() in the database. */
export const stepsSchema = z
  .array(z.string().trim().max(120, 'Keep each subtask under 120 characters'))
  .transform((v) => [...new Set(v.filter(Boolean))])
  .refine((v) => v.length <= 30, 'A task can have up to 30 subtasks');

/** One task on one person's own checklist (0060). */
export const personTaskSchema = z.object({
  employeeId: z.string().min(1),
  /** null = a new task. */
  itemId: z.string().min(1).nullable().default(null),
  title: z.string().trim().min(1, 'Please enter a title').max(120),
  instructions: z.string().trim().max(500).nullable().default(null),
  /** Left out = keep the ones it has. */
  steps: stepsSchema.optional(),
  recurrence: checklistRecurrenceSchema.default({ kind: 'daily' }),
  targetTime: timeSchema.nullable().default(null),
  isRequired: z.boolean().default(true),
  /** Only while adding a new person: their first tasks are on from today. Every other change starts tomorrow. */
  first: z.boolean().default(false),
});
export type PersonTaskInput = z.input<typeof personTaskSchema>;

/** What a task said for one person, before or after a change. */
export interface TaskSnapshot {
  title: string;
  instructions: string | null;
  recurrence: ChecklistRecurrence;
  targetTime: string | null;
  isRequired: boolean;
  steps?: string[];
}

/** One entry in the record of changes to a person's checklist (0060). */
export interface TaskChange {
  id: string;
  /** ISO 8601 UTC instant. */
  at: string;
  actorName: string;
  action: 'add' | 'edit' | 'delete';
  before: TaskSnapshot | null;
  after: TaskSnapshot | null;
  /** First day the change applies (IST). */
  effectiveOn: string;
}

export interface ChecklistItem {
  /** Set for a task written for one person; null or absent for a shared duty. */
  ownerId?: string | null;
  id: string;
  title: string;
  instructions: string | null;
  steps?: string[];
  recurrence: ChecklistRecurrence;
  targetTime: string | null;
  isRequired: boolean;
  status: ChecklistItemStatus;
  version: number;
}

export const CHECKLIST_OCCURRENCE_STATUSES = ['pending', 'completed', 'waived'] as const;
export type ChecklistOccurrenceStatus = (typeof CHECKLIST_OCCURRENCE_STATUSES)[number];

export interface ChecklistOccurrence {
  id: string;
  itemId: string;
  employeeId: string;
  employeeName: string | null;
  /** IST calendar date. */
  date: string;
  /** Snapshots taken when the day was generated: later edits to the item never change these. */
  title: string;
  isRequired: boolean;
  targetTime: string | null;
  status: ChecklistOccurrenceStatus;
  completedAt: string | null;
  /** Where the line came from (0041): the item's schedule, a monthly duty, or sent "as required" by a manager. */
  source: ChecklistOccurrenceSource;
  /** The description and subtasks as they were that day (0066); stepsDone holds the ticked ones. */
  instructions?: string | null;
  steps?: string[];
  stepsDone?: string[];
  /** The monthly task day's optional line (0060): source is 'as_required', so it is never counted as missed. */
  extra?: boolean;
}
export const CHECKLIST_OCCURRENCE_SOURCES = ['schedule', 'monthly', 'as_required'] as const;
export type ChecklistOccurrenceSource = (typeof CHECKLIST_OCCURRENCE_SOURCES)[number];

/** A monthly duty due in the next 7 days (0041). It can be ticked early; it then shows as done on its due day. */
export interface UpcomingMonthly {
  itemId: string;
  title: string;
  /** The day it lands on the list: the due date, or the person's last working day before it. */
  dueDate: string;
  isRequired: boolean;
  targetTime: string | null;
  status: ChecklistOccurrenceStatus;
}

/** One task a person has, whether or not it is due now (0081). */
export interface MyTask {
  itemId: string;
  title: string;
  instructions: string | null;
  recurrence: ChecklistRecurrence;
  /** Monthly only: this month's day for it. */
  dueDate: string | null;
  /** When it was done: this month for a monthly task, today for the others. */
  doneAt: string | null;
  /** A tick made today can be removed. */
  canUndo: boolean;
}

/** Result of sending an "as required" item: sent, skipped because the person does not work today, or already had it. */
export interface SendAsRequiredResult {
  sent: number;
  notWorking: number;
  already: number;
}

export interface BlockedItem {
  /** 'checklist' = a recurring duty; 'task' = a one-time task or follow-up someone gave the person (0022). */
  type: 'checklist' | 'task';
  id: string;
  title: string;
}

export interface CheckoutException {
  id: string;
  attendanceEventId: string;
  employeeId: string;
  employeeName: string | null;
  reason: string;
  blockedItems: BlockedItem[];
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  /** Set once management has accepted or rejected the early check-out. */
  decisionNote?: string | null;
  decidedAt?: string | null;
}

export interface ChecklistAssignment {
  /** First day it can show on the person's list. */
  startsOn?: string;
  itemId: string;
  employeeId: string;
  /** This person's own settings for the item (0022). null = use the item's own setting. Effective from the next day. */
  recurrence: ChecklistRecurrence | null;
  targetTime: string | null;
  isRequired: boolean | null;
}

export const assignmentOptionsSchema = z.object({
  itemId: z.string().min(1),
  employeeId: z.string().min(1),
  recurrence: checklistRecurrenceSchema.nullable().default(null),
  targetTime: timeSchema.nullable().default(null),
  isRequired: z.boolean().nullable().default(null),
});
export type AssignmentOptionsInput = z.input<typeof assignmentOptionsSchema>;

// ---------- one-time tasks, follow-ups and information (0022) ----------
export const ASSIGNED_ITEM_KINDS = ['task', 'follow_up', 'info'] as const;
export type AssignedItemKind = (typeof ASSIGNED_ITEM_KINDS)[number];
export const ASSIGNED_ITEM_KIND_LABEL: Record<AssignedItemKind, string> = { task: 'Task', follow_up: 'Follow-up', info: 'Information' };
export const ASSIGNED_ITEM_STATUSES = ['open', 'accepted', 'in_progress', 'submitted', 'changes_requested', 'done', 'cancelled'] as const;
export type AssignedItemStatus = (typeof ASSIGNED_ITEM_STATUSES)[number];
/** Plain words for each state (SOW 5.3). "Cancelled" is shown as closed by management. */
export const ASSIGNED_ITEM_STATUS_LABEL: Record<AssignedItemStatus, string> = {
  open: 'Not started',
  accepted: 'Accepted',
  in_progress: 'In progress',
  submitted: 'Waiting for approval',
  changes_requested: 'Changes asked',
  done: 'Done',
  cancelled: 'Closed by management',
};
/** Still the employee's to work on (counts as something to do). */
export function isItemActive(status: AssignedItemStatus): boolean {
  return status === 'open' || status === 'accepted' || status === 'in_progress' || status === 'changes_requested';
}
/** Not finished and not closed: still shows in the "open" lists, including tasks waiting for approval. */
export function isItemUnfinished(status: AssignedItemStatus): boolean {
  return status !== 'done' && status !== 'cancelled';
}
/**
 * Whether an unfinished required item stops today's normal check-out: only if it is due today, or was given today without a
 * date. Older unfinished items are carried forward (shown as not done) but no longer block (SOW 5.4).
 */
export function itemBlocksCheckout(
  x: { status: AssignedItemStatus; isRequired: boolean; dueDate: string | null; createdAt: string },
  today: string,
): boolean {
  if (!x.isRequired || !isItemActive(x.status)) return false;
  if (x.dueDate !== null) return x.dueDate === today;
  return istDateOf(x.createdAt) === today;
}
function istDateOf(iso: string): string {
  return new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export const assignedItemInputSchema = z.object({
  kind: z.enum(ASSIGNED_ITEM_KINDS),
  title: z.string().trim().min(1, 'Please enter a title').max(120, 'Keep the title under 120 characters'),
  details: z.string().trim().max(1000, 'Keep the details under 1000 characters').nullable().default(null),
  assigneeIds: z.array(z.string().min(1)).min(1, 'Choose at least one person').max(200),
  /** Optional deadline (IST date). Open required items that are due (or have no date) block check-out. */
  dueDate: isoDateSchema.nullable().default(null),
  /** Must be finished (or a reason given) before check-out. Information is never required. */
  isRequired: z.boolean().default(true),
  /** Urgent items are shown first and labelled in the notification. */
  priority: z.enum(['normal', 'high']).default('normal'),
  /** One-time tasks and follow-ups only: when finished, management approves it or asks for changes. */
  requiresApproval: z.boolean().default(false),
  steps: stepsSchema.optional(),
});
export type AssignedItemInput = z.input<typeof assignedItemInputSchema>;

/** A task a person adds for themselves (0071). */
export const ownTaskSchema = assignedItemInputSchema.pick({ title: true, details: true, dueDate: true });
export type OwnTaskInput = z.input<typeof ownTaskSchema>;

/** A daily, monthly or as-required task a person adds for themselves (0076); it waits for a manager (0083). */
export const ownDailyTaskSchema = z.object({
  title: z.string().trim().min(1, 'Please enter a title').max(120),
  instructions: z.string().trim().max(500).nullable().default(null),
  /** which list it goes on; monthly also needs the day */
  kind: z.enum(['daily', 'monthly', 'as_required']).default('daily'),
  day: z.number().int().min(1).max(31).nullable().default(null),
}).refine((v) => v.kind !== 'monthly' || v.day !== null, { message: 'Choose a day of the month, 1 to 31', path: ['day'] });
export type OwnDailyTaskInput = z.input<typeof ownDailyTaskSchema>;

/** A task a person asked to add to their own checklist (0083). It is on no list until a manager approves it. */
export interface OwnTaskRequest {
  id: string;
  employeeId: string;
  employeeName: string | null;
  title: string;
  instructions: string | null;
  recurrence: ChecklistRecurrence;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

/** What management may change on a task after giving it (0058). */
export const assignedItemEditSchema = assignedItemInputSchema
  .pick({ title: true, details: true, dueDate: true, priority: true, isRequired: true, steps: true })
  .extend({ id: z.string().min(1) });
export type AssignedItemEdit = z.input<typeof assignedItemEditSchema>;

/** A request from staff at a property to the office people tagged for it (0057). It is a one-time task underneath. */
export interface SiteRequest {
  id: string;
  box: 'sent' | 'received';
  title: string;
  details: string | null;
  status: AssignedItemStatus;
  createdAt: string;
  completedAt: string | null;
  site: string;
  requester: string;
  /** Null while nobody has taken it. */
  holder: string | null;
}

export interface AssignedItem {
  /** Set on a property request: the property it came from (0057). */
  sourceWorkplaceId?: string | null;
  id: string;
  kind: AssignedItemKind;
  title: string;
  details: string | null;
  steps?: string[];
  stepsDone?: string[];
  assigneeId: string;
  assigneeName: string | null;
  assignedById: string;
  assignedByName: string | null;
  dueDate: string | null;
  isRequired: boolean;
  priority: 'normal' | 'high';
  status: AssignedItemStatus;
  completedAt: string | null;
  completedNote: string | null;
  createdAt: string;
  requiresApproval: boolean;
  submittedAt: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** SOW 5.6: the task this follow-up belongs to (null for a task on its own). */
  parentItemId: string | null;
  /** SOW 5.5: reminders and overdue chasing for this task (on by default). */
  followUpEnabled: boolean;
  /** How many days after the deadline the person is still chased, 0 to 7 (default 3). */
  maxOverdueReminders: number;
}

/** One change of state on a task (who, when, from, to, note). */
export interface AssignedItemEvent {
  id: number;
  itemId: string;
  actorId: string | null;
  actorName: string | null;
  fromStatus: AssignedItemStatus | null;
  toStatus: AssignedItemStatus;
  note: string | null;
  at: string;
}

export const decideItemSchema = z
  .object({
    id: z.string().min(1),
    approve: z.boolean(),
    note: z.string().trim().max(500, 'Keep the note under 500 characters').nullable().default(null),
  })
  .refine((v) => v.approve || (v.note !== null && v.note.length > 0), { message: 'Say what needs to change', path: ['note'] });
export type DecideItemInput = z.input<typeof decideItemSchema>;

export const MAX_OVERDUE_REMINDERS = 7;
export const setFollowUpSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean(),
  maxOverdueReminders: z.number().int('Use a whole number').min(0, 'Use 0 to 7').max(MAX_OVERDUE_REMINDERS, 'Use 0 to 7'),
});
export type SetFollowUpInput = z.input<typeof setFollowUpSchema>;

/** A linked follow-up task: same person as the original task. */
export const followUpTaskSchema = z.object({
  parentId: z.string().min(1),
  title: z.string().trim().min(1, 'Please enter a title').max(120, 'Keep the title under 120 characters'),
  details: z.string().trim().max(1000, 'Keep the details under 1000 characters').nullable().default(null),
  dueDate: isoDateSchema.nullable().default(null),
  isRequired: z.boolean().default(true),
});
export type FollowUpTaskInput = z.input<typeof followUpTaskSchema>;

/** The two sides of a link: the task this one follows up, and the follow-ups created from it. */
export interface AssignedItemLinks { parent: AssignedItem | null; followUps: AssignedItem[] }

export interface ItemMessage {
  id: string;
  itemId: string;
  authorId: string;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export const postItemMessageSchema = z.object({
  itemId: z.string().min(1),
  body: z.string().trim().min(1, 'Write a message').max(1000, 'Keep the message under 1000 characters'),
});
export type PostItemMessageInput = z.input<typeof postItemMessageSchema>;

// ---------- photos on tasks (0031) ----------
export const PHOTO_MAX_BYTES = 6 * 1024 * 1024;
export const PHOTO_MAX_PER_TASK = 5;
export const PHOTO_KEEP_DAYS = 30;
const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;

/** File extension for an allowed photo type, or null. */
export const photoExtension = (contentType: string): 'jpg' | 'png' | 'webp' | null =>
  PHOTO_TYPES[contentType.toLowerCase() as keyof typeof PHOTO_TYPES] ?? null;

/** Plain-language reason a photo cannot be used, or null when it is fine. */
export function checkPhoto(p: { size: number; contentType: string }): string | null {
  if (!Number.isInteger(p.size) || p.size < 1) return 'This photo is empty';
  if (p.size > PHOTO_MAX_BYTES) return 'Photos can be at most 6 MB';
  if (!photoExtension(p.contentType)) return 'Only JPEG, PNG or WebP photos';
  return null;
}

// ---------- SOW 6.1 employee daily work report ----------
export const REPORT_MAX_FILES = 5;
export const REPORT_MAX_BYTES = 6 * 1024 * 1024; // same as task photos (Atreya, 19 Dec)
/** Report files are deleted this many days after they are added; the written report stays. */
export const REPORT_KEEP_DAYS = 30;
const REPORT_TYPES = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' } as const;

/** Storage extension for an allowed report file type, or null. */
export const reportFileExtension = (contentType: string): 'jpg' | 'png' | 'pdf' | null =>
  REPORT_TYPES[contentType.toLowerCase() as keyof typeof REPORT_TYPES] ?? null;

/** Plain-language reason a report file cannot be used, or null when it is fine. */
export function checkReportFile(p: { size: number; contentType: string }): string | null {
  if (!Number.isInteger(p.size) || p.size < 1) return 'This file is empty';
  if (p.size > REPORT_MAX_BYTES) return 'Files can be at most 6 MB';
  if (!reportFileExtension(p.contentType)) return 'Only JPG, PNG or PDF files';
  return null;
}

/** The first day a report's files are deleted, as "16 Jan 2027" in IST; null when it has no files. */
export function reportFilesDeletionDay(files: readonly { expiresAt: string }[]): string | null {
  if (files.length === 0) return null;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
    .format(new Date(Math.min(...files.map((f) => Date.parse(f.expiresAt)))));
}

/** A file name that is safe to store and show: no folders, no control characters, at most 100 characters. */
export function cleanReportFileName(name: string, contentType: string): string {
  const base = name.replace(/[\u0000-\u001f\u007f]/g, '').split(/[\\/]/).pop()!.replace(/^\.+/, '').trim();
  const ext = reportFileExtension(contentType) ?? 'pdf';
  if (!base) return `attachment.${ext}`;
  if (base.length <= 100) return base;
  const dot = base.lastIndexOf('.');
  const tail = dot > 0 && base.length - dot <= 8 ? base.slice(dot) : '';
  return base.slice(0, 100 - tail.length) + tail;
}

export const dailyReportInputSchema = z.object({
  workDone: z.string().trim().min(1, 'Say what you got done today').max(2000, 'Keep it under 2000 characters'),
  issues: z.string().trim().max(1000, 'Keep it under 1000 characters').nullish().transform((v) => (v ? v : null)),
  remarks: z.string().trim().max(1000, 'Keep it under 1000 characters').nullish().transform((v) => (v ? v : null)),
});
export type DailyReportInput = z.input<typeof dailyReportInputSchema>;

export interface ReportFile {
  id: string;
  reportId: string;
  path: string;
  name: string;
  sizeBytes: number;
  contentType: string;
  createdAt: string;
  /** When the file is deleted (30 days after it was added). */
  expiresAt: string;
}
export interface EmployeeReport {
  id: string;
  employeeId: string;
  employeeName: string | null;
  reportDate: string;
  workDone: string;
  issues: string | null;
  remarks: string | null;
  submittedAt: string;
  updatedAt: string;
  attachments: ReportFile[];
}

export interface TaskPhoto {
  id: string;
  itemId: string;
  uploaderId: string;
  path: string;
  sizeBytes: number;
  contentType: string;
  createdAt: string;
  expiresAt: string;
}

export const completeAssignedItemSchema = z.object({
  id: z.string().min(1),
  note: z.string().trim().max(500, 'Keep the note under 500 characters').nullable().default(null),
});

// ---------- leave (0023; a change request, not in SOW v1.1) ----------
/** Leave must start at least this many days after today (IST). */
export const LEAVE_NOTICE_DAYS = 3;
export const LEAVE_MAX_DAYS = 31;
export const LEAVE_TYPES = ['casual', 'sick'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_TYPE_LABEL: Record<LeaveType, string> = { casual: 'Casual leave', sick: 'Sick leave' };
export const leaveRequestSchema = z.object({
  startDate: isoDateSchema,
  endDate: isoDateSchema,
  reason: z.string().trim().min(3, 'Please say why').max(500, 'Keep the reason under 500 characters'),
  /** Casual needs 3 days notice; sick can start today (0043). */
  leaveType: z.enum(LEAVE_TYPES).default('casual'),
});
export type LeaveRequestInput = z.input<typeof leaveRequestSchema>;
export const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName: string | null;
  startDate: string;
  endDate: string;
  reason: string;
  status: LeaveStatus;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  leaveType: LeaveType;
  /** Set on approval: days counted against the allowance, and days beyond it (unpaid). */
  paidDays: number;
  unpaidDays: number;
}
/** Leave left this year. leaveType 'any' = one shared pool of casual and sick. */
export interface LeaveBalance {
  employeeId?: string;
  leaveType: LeaveType | 'any';
  allowance: number;
  used: number;
  remaining: number;
}

// ---------- work reports (0033): Admin and Super User only ----------
export const WORK_DAY_STATUSES = ['complete', 'partial', 'not_done', 'absent', 'not_in_yet', 'no_duties', 'off', 'leave', 'holiday'] as const;
export type WorkDayStatus = (typeof WORK_DAY_STATUSES)[number];
export const WORK_DAY_STATUS_LABEL: Record<WorkDayStatus, string> = {
  complete: 'All done', partial: 'Some done', not_done: 'Nothing done', absent: 'Absent', not_in_yet: 'Not in yet',
  no_duties: 'No duties', off: 'Day off', leave: 'On leave', holiday: 'Holiday',
};

/** One person, one day: did they come, and did they finish their list and the tasks due that day. */
export interface DailyReportRow {
  employeeId: string;
  fullName: string;
  employeeCode: string | null;
  department: string | null;
  shiftName: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  dayKind: 'working' | 'leave' | 'holiday' | 'off';
  firstIn: string | null;
  lastOut: string | null;
  isLate: boolean;
  checkoutNote: string | null;
  /** A check-in or check-out that day was saved on the phone and sent later (0036). */
  sentLater: boolean;
  checklistDue: number;
  /** Ticked on the day. */
  checklistDone: number;
  /** Ticked on a later day ("not done yesterday", ticked late). */
  checklistDoneLate: number;
  /** Ticked on the day and by its target time (if it has one). */
  checklistOnTime: number;
  tasksDue: number;
  tasksDone: number;
  /** Duties and tasks not finished that day. */
  missed: string[];
  status: WorkDayStatus;
}

export interface MonthlyReportRow {
  employeeId: string;
  fullName: string;
  employeeCode: string | null;
  department: string | null;
  workingDays: number;
  presentDays: number;
  lateDays: number;
  absentDays: number;
  completeDays: number;
  partialDays: number;
  notDoneDays: number;
  checklistDue: number;
  checklistDone: number;
  checklistDoneLate: number;
  checklistOnTime: number;
  checklistMissed: number;
  tasksGiven: number;
  followUpsGiven: number;
  infoGiven: number;
  doneOnTime: number;
  doneLate: number;
  stillOpen: number;
  awaitingApproval: number;
  closedByManagement: number;
}

/** One person and one recurring duty over a month: how it repeats and how often it was missed. */
export interface ChecklistBreakdownRow {
  employeeId: string;
  fullName: string;
  itemId: string;
  title: string;
  recurrence: ChecklistRecurrence | null;
  isRequired: boolean;
  due: number;
  done: number;
  doneLate: number;
  missed: number;
}

/** One task on one day, with the time it was ticked. completedAt is null when it was not done. */
export interface TaskLogRow {
  id: string;
  employeeId: string;
  fullName: string;
  date: string;
  title: string;
  kind: 'daily' | 'monthly' | 'as_required' | 'one_time';
  completedAt: string | null;
}

/** A one-time task or follow-up given in the month. onTime is null until it is done. */
export interface MonthlyTaskRow {
  id: string;
  employeeId: string;
  fullName: string;
  kind: 'task' | 'follow_up';
  title: string;
  dueDate: string | null;
  status: AssignedItemStatus;
  requiresApproval: boolean;
  completedAt: string | null;
  onTime: boolean | null;
}

/** First day of the month for a YYYY-MM-DD or YYYY-MM value. */
export const monthStart = (m: string): string => `${m.slice(0, 7)}-01`;

/** How a duty repeats, in plain words. */
export function describeRecurrence(r: ChecklistRecurrence | null): string {
  if (!r) return 'Daily';
  if (r.kind === 'daily') return 'Daily';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  if (r.kind === 'weekdays') return r.days.length === 7 ? 'Daily' : [...r.days].sort((a, b) => a - b).map((d) => names[d]).join(', ');
  if (r.kind === 'weekly') return `Weekly, ${names[r.day]}`;
  if (r.kind === 'as_required') return 'As required';
  return `Monthly, day ${r.day}`;
}

// ---------- pay (0042; a change request: the SOW lists payroll as out of scope unless separately agreed) ----------
/** Money is whole paise everywhere (₹1 = 100 paise). */
export const PAY_MIN_PAISE = 100;
export const PAY_MAX_PAISE = 10_000_000;
export const DEFAULT_ADJUSTMENT_PAISE = 20_000;

/** A day's pay = monthly salary / this many days; 0 = the days in that pay period. */
export const SALARY_DAY_BASES = [30, 26, 0] as const;
export type SalaryDayBasis = (typeof SALARY_DAY_BASES)[number];
export const SALARY_DAY_BASIS_LABEL: Record<SalaryDayBasis, string> = { 30: '30 days', 26: '26 working days', 0: 'Days in the pay period' };
/** Quick amounts on the incentive buttons. */
export const INCENTIVE_QUICK_RUPEES = [200, 500, 1000] as const;

export interface PaySettings {
  /** The amount of a new penalty (₹200 to start). Incentives are chosen each time. */
  adjustmentPaise: number;
  dayBasis: SalaryDayBasis;
  /** Paid leave a year. Split into casual and sick only when both of those are set. */
  annualLeaveDays: number;
  casualLeaveDays: number | null;
  sickLeaveDays: number | null;
  /** Who is told when the pay dates change (0085): everyone, or only the test person (nobody when none is chosen). */
  noticeEveryone: boolean;
  noticeTestPersonId: string | null;
}
/** The pay period a day falls in, and the change that is waiting, if any (0085). */
export interface PayPeriod {
  start: string;
  end: string;
  /** The days of a whole period; more than the period's own only in the short one after a change. */
  fullDays: number;
  /** The day of the month periods start on, 1 to 31. */
  startDay: number;
  next: { from: string; startDay: number } | null;
}
export const setPayCycleSchema = z.object({
  startDay: z.number({ error: 'Enter a day from 1 to 31' }).int('Enter a day from 1 to 31').min(1, 'Enter a day from 1 to 31').max(31, 'Enter a day from 1 to 31'),
  /** The first day on the new dates, as the screen showed it: in the running period to start now, or the day after it ends. */
  from: isoDateSchema,
});
export type SetPayCycleInput = z.input<typeof setPayCycleSchema>;
export const setPayNoticeSchema = z.object({ everyone: z.boolean(), testPersonId: z.string().min(1).nullable() });
export type SetPayNoticeInput = z.input<typeof setPayNoticeSchema>;
export const paySettingsInputSchema = z.object({
  penaltyRupees: z.number().refine(Number.isFinite, 'Enter an amount').transform((r) => Math.round(r * 100))
    .refine((p) => p >= 100 && p <= 10_000_000, 'Enter a penalty between ₹1 and ₹1,00,000').optional(),
  dayBasis: z.union([z.literal(30), z.literal(26), z.literal(0)]).optional(),
  annualLeaveDays: z.number().int().min(0).max(60, 'At most 60 days').optional(),
  splitLeave: z.boolean().optional(),
  casualLeaveDays: z.number().int().min(0).max(60, 'At most 60 days').optional(),
  sickLeaveDays: z.number().int().min(0).max(60, 'At most 60 days').optional(),
}).refine((v) => !v.splitLeave || (v.casualLeaveDays !== undefined && v.sickLeaveDays !== undefined), {
  message: 'Give the casual and the sick days', path: ['casualLeaveDays'],
});
export type PaySettingsInput = z.input<typeof paySettingsInputSchema>;

// ---------- team scorecard (0086) ----------
const percent = z.number({ error: 'Enter a number' }).int('Use whole numbers').min(0, 'Between 0 and 100').max(100, 'Between 0 and 100');
const highIsGood = z.object({ good: percent, watch: percent }).refine((l) => l.watch <= l.good, { message: 'Watch must not be above Good', path: ['watch'] });
/** Good and Watch for each number on the scorecard. Hours are "percent short of their own shift", so there Watch is the larger one. */
export const scorecardLevelsSchema = z.object({
  attendance: highIsGood, onTime: highIsGood, tasks: highIsGood, checklist: highIsGood,
  hours: z.object({ good: percent, watch: percent }).refine((l) => l.watch > l.good, { message: 'Watch must be more than Good for hours', path: ['watch'] }),
});
export type ScorecardLevelsInput = z.input<typeof scorecardLevelsSchema>;

export const PAY_BASES = ['monthly', 'hourly'] as const;
export type PayBasis = (typeof PAY_BASES)[number];
export interface PayRate {
  id: string;
  employeeId: string;
  basis: PayBasis;
  /** The monthly salary, or the rate for one hour. */
  amountPaise: number;
  /** IST date the rate applies from (inclusive). */
  effectiveFrom: string;
  setByName: string | null;
  createdAt: string;
}
const rupeesToPaise = z.number().refine(Number.isFinite, 'Enter an amount')
  .transform((r) => Math.round(r * 100))
  .refine((p) => p >= PAY_MIN_PAISE && p <= PAY_MAX_PAISE, 'Enter an amount between ₹1 and ₹1,00,000');
export const setPayRateSchema = z.object({
  employeeId: z.string().min(1),
  basis: z.enum(PAY_BASES).default('monthly'),
  /** Rupees (a month's salary or an hour's rate), up to 2 decimals (stored as paise). */
  rupees: z.number().refine(Number.isFinite, 'Enter an amount')
    .transform((r) => Math.round(r * 100))
    .refine((p) => p >= PAY_MIN_PAISE && p <= 100_000_000, 'Enter an amount between ₹1 and ₹10,00,000'),
  effectiveFrom: isoDateSchema,
});
export type SetPayRateInput = z.input<typeof setPayRateSchema>;
export const adjustmentAmountSchema = rupeesToPaise;

export const PAY_ADJUSTMENT_KINDS = ['penalty', 'incentive'] as const;
export type PayAdjustmentKind = (typeof PAY_ADJUSTMENT_KINDS)[number];
export const PAY_ADJUSTMENT_STATUSES = ['pending', 'accepted', 'disputed', 'upheld', 'given', 'cancelled'] as const;
export type PayAdjustmentStatus = (typeof PAY_ADJUSTMENT_STATUSES)[number];
export const PAY_ADJUSTMENT_STATUS_LABEL: Record<PayAdjustmentStatus, string> = {
  pending: 'Waiting for a signature',
  accepted: 'Signed',
  disputed: 'Refused',
  // (only in months closed before signing existed)
  upheld: 'Not signed',
  given: 'Given',
  cancelled: 'Cancelled',
};
/** Counts in salary: an incentive once given, a penalty only once the employee has signed for it. */
export const adjustmentCounts = (a: Pick<PayAdjustment, 'kind' | 'status' | 'signature'>): boolean =>
  a.kind === 'incentive' ? a.status === 'given' : a.status === 'accepted' && a.signature !== null;

/** The employee's own acceptance of a penalty. Written once, never changed. */
export interface PenaltySignature {
  signedName: string;
  signedAt: string;
  /** The words they agreed to, with the amount, the day and the reason. */
  statement: string;
}

export interface PayAdjustment {
  id: string;
  employeeId: string;
  employeeName: string | null;
  kind: PayAdjustmentKind;
  amountPaise: number;
  /** IST date it is about. Decides which pay period it is in. */
  workDate: string;
  reason: string;
  occurrenceId: string | null;
  itemId: string | null;
  status: PayAdjustmentStatus;
  raisedById: string;
  raisedByName: string | null;
  createdAt: string;
  respondedAt: string | null;
  disputeReason: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  signature: PenaltySignature | null;
}
const reasonText = z.string().trim().min(3, 'Write a reason (at least 3 characters)').max(500, 'Keep it under 500 characters');
export const raiseAdjustmentSchema = z.object({
  employeeId: z.string().min(1),
  kind: z.enum(PAY_ADJUSTMENT_KINDS),
  workDate: isoDateSchema,
  reason: reasonText,
  occurrenceId: z.string().min(1).nullable().default(null),
  itemId: z.string().min(1).nullable().default(null),
  /** Rupees. Required for an incentive (typed or a quick amount); a penalty uses the setting when left empty. */
  rupees: rupeesToPaise.nullable().default(null),
}).refine((v) => v.kind !== 'incentive' || v.rupees !== null, { message: 'Choose or type the amount', path: ['rupees'] });
export type RaiseAdjustmentInput = z.input<typeof raiseAdjustmentSchema>;
/** What was on the screen goes back with the signature, so nobody signs for something else. */
export const signPenaltySchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, 'Type your full name to sign').max(200),
  amountPaise: z.number().int().positive(),
  workDate: isoDateSchema,
  reason: z.string().min(1),
});
export type SignPenaltyInput = z.input<typeof signPenaltySchema>;
/** "asha  NAIK " signs for "Asha Naik": capitals and extra spaces do not matter (sign_penalty() checks the same way). */
export const sameName = (typed: string, own: string): boolean => {
  const plain = (x: string) => x.trim().replace(/\s+/g, ' ').toLowerCase();
  return plain(typed) !== '' && plain(typed) === plain(own);
};
export const refusePenaltySchema = z.object({
  id: z.string().min(1),
  reason: z.string().trim().min(3, 'Say why you do not agree (at least 3 characters)').max(500, 'Keep it under 500 characters'),
});
export type RefusePenaltyInput = z.input<typeof refusePenaltySchema>;
/** askAgain puts it to the person once more with the note; it still counts only if they sign. Otherwise it is cancelled. */
export const decideDisputeSchema = z.object({ id: z.string().min(1), askAgain: z.boolean(), note: reasonText });
export type DecideDisputeInput = z.input<typeof decideDisputeSchema>;
export const cancelAdjustmentSchema = z.object({ id: z.string().min(1), note: reasonText });
export type CancelAdjustmentInput = z.input<typeof cancelAdjustmentSchema>;

/** One person's salary for a month. Same shape for the live draft and a finalised snapshot. */
export interface SalaryLine {
  employeeId: string;
  fullName: string;
  employeeCode: string | null;
  /** Pay in force on the last day counted (month end, or today). Null when no pay is set. */
  basis: PayBasis | null;
  amountPaise: number | null;
  /** A day's pay = monthly salary / dayBasis. */
  dayBasis: number;
  daysPresent: number;
  /** Working days with no check-in (past days, from the day the person started). */
  absentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  /** absent + unpaid leave + days before the person started: each takes a day's pay off a monthly salary. */
  unpaidDays: number;
  /** Closed working days with half the shift's hours or less: each takes half a day's pay off a monthly salary. */
  halfDays: number;
  lateDays: number;
  workedMinutes: number;
  overtimeMinutes: number;
  /** Check-ins never checked out: those sessions count 0 until a manager fixes them with a correction. */
  openSessions: number;
  /** Days worked with no pay set: those days count 0. */
  missingRateDays: number;
  /** How many times the pay changed inside the month. */
  rateChanges: number;
  deductionPaise: number;
  basePaise: number;
  incentivePaise: number;
  incentives: number;
  penaltyPaise: number;
  penalties: number;
  /** Penalties the person has not signed: not counted. */
  pendingPenalties: number;
  totalPaise: number;
}
export interface SalaryMonth {
  /** First and last day of the pay period. */
  month: string;
  end: string;
  status: 'draft' | 'final';
  finalisedAt: string | null;
  finalisedByName: string | null;
  /** Set when the month was finalised before and reopened (the latest reopening). */
  reopenedAt: string | null;
  reopenReason: string | null;
  lines: SalaryLine[];
}
/** An employee's own finalised salary line, with its month. */
export interface MySalary extends SalaryLine {
  month: string;
}

// ---------- tickets (0044; a change request): an employee raises something, management answers and closes it ----------
export const TICKET_STATUSES = ['open', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export interface Ticket {
  id: string;
  employeeId: string;
  employeeName: string | null;
  title: string;
  details: string | null;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  closedByName: string | null;
  closedAt: string | null;
  closingNote: string | null;
}
export interface TicketMessage {
  id: string;
  ticketId: string;
  authorId: string;
  authorName: string | null;
  body: string;
  createdAt: string;
}
export const raiseTicketSchema = z.object({
  title: z.string().trim().min(1, 'Say what it is about').max(120, 'Keep the title under 120 characters'),
  details: z.string().trim().max(1000, 'Keep the details under 1000 characters').nullable().default(null),
});
export type RaiseTicketInput = z.input<typeof raiseTicketSchema>;
export const ticketMessageSchema = z.object({
  ticketId: z.string().min(1),
  body: z.string().trim().min(1, 'Write a message').max(1000, 'Keep it under 1000 characters'),
});
export type TicketMessageInput = z.input<typeof ticketMessageSchema>;
export const closeTicketSchema = z.object({
  id: z.string().min(1),
  note: z.string().trim().max(500, 'Keep the note under 500 characters').nullable().default(null),
});
export type CloseTicketInput = z.input<typeof closeTicketSchema>;
