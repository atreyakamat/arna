import { z } from 'zod';
import { APP_ROLES, DEFAULT_GEOFENCE_RADIUS_M, LATE_GRACE_MINUTES, MAX_GEOFENCE_RADIUS_M } from '@arna/shared';
import { phoneE164Schema } from './schemas';

/** Calendar date in Asia/Kolkata, as YYYY-MM-DD. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
  }, 'Invalid calendar date');

/** 24h wall-clock time, HH:MM. */
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

/** 0 = Sunday ... 6 = Saturday. */
export const weekdaySchema = z.number().int().min(0).max(6);

export const passwordSchema = z
  .string()
  .min(6, 'At least 6 characters')
  .max(72, 'At most 72 characters')
  .regex(/[A-Z]/, 'Include an uppercase letter')
  .regex(/[a-z]/, 'Include a lowercase letter')
  .regex(/[^A-Za-z0-9]/, 'Include a symbol');
/** The same rules as passwordSchema, as a checklist the UI can tick off while the user types. */
export const passwordChecks = (password: string): { label: string; ok: boolean }[] => [
  { label: 'At least 6 characters', ok: password.length >= 6 },
  { label: 'An uppercase letter', ok: /[A-Z]/.test(password) },
  { label: 'A lowercase letter', ok: /[a-z]/.test(password) },
  { label: 'A symbol (for example ! @ # -)', ok: /[^A-Za-z0-9]/.test(password) },
];

/** Turns a validation failure into one readable sentence instead of a raw JSON dump. */
export const validationMessage = (error: unknown): string => {
  if (error instanceof z.ZodError) {
    const msgs = [...new Set(error.issues.map((i) => i.message))];
    return msgs.length ? msgs.join('. ') + '.' : 'Please check the details and try again.';
  }
  return error instanceof Error ? error.message : 'Please check the details and try again.';
};

export const PASSWORD_RULES_HINT = 'At least 6 characters, with an uppercase letter, a lowercase letter and a symbol.';

export const profileSchema = z.object({
  id: z.string().min(1),
  phone: phoneE164Schema,
  fullName: z.string().trim().min(1),
  role: z.enum(APP_ROLES),
  mustChangePassword: z.boolean(),
  isActive: z.boolean(),
});
export type Profile = z.infer<typeof profileSchema>;

export const workplaceInputSchema = z.object({
  name: z.string().trim().min(1),
  address: z.string().trim().optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  geofenceRadiusM: z.number().int().positive().max(MAX_GEOFENCE_RADIUS_M, 'Radius can be at most 1000 m').default(DEFAULT_GEOFENCE_RADIUS_M),
});
export type WorkplaceInput = z.input<typeof workplaceInputSchema>;
export const workplaceSchema = workplaceInputSchema.extend({
  id: z.string().min(1),
  isActive: z.boolean(),
});
export type Workplace = z.infer<typeof workplaceSchema>;

/** v1: overnight shifts are not supported, so end must be after start on the same day. */
export const shiftInputSchema = z
  .object({
    name: z.string().trim().min(1),
    startTime: timeSchema,
    endTime: timeSchema,
    graceMinutes: z.number().int().min(0).max(60).default(LATE_GRACE_MINUTES),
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
});
export type EmployeeDetailsInput = z.input<typeof employeeDetailsSchema>;
export type EmployeeDetails = z.output<typeof employeeDetailsSchema>;
export const EMPTY_EMPLOYEE_DETAILS: EmployeeDetails = {
  employeeCode: null, jobTitle: null, department: null, joinedOn: null, employmentStatus: 'working',
};
