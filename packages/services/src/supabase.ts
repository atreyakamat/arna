import type { SupabaseClient } from '@supabase/supabase-js';
import {
  holidaySchema,
  isoDateSchema,
  normalisePhone,
  passwordSchema,
  scheduleOverrideSchema,
  shiftInputSchema,
  workplaceInputSchema,
  createEmployeeSchema, accountEditSchema,
  type EmployeeScheduleRow,
  type Holiday,
  type Profile,
  type ScheduleOverride,
  type AttendanceEvent,
  recordAttendanceSchema,
  requestCorrectionSchema,
  decideCorrectionSchema,
  type AttendanceCorrection,
  type Shift,
  type Workplace,
  validationMessage,
  employeeDetailsSchema,
  optionalEmailSchema,
  departmentNameSchema,
  EMPTY_EMPLOYEE_DETAILS,
  type EmployeeDetails,
  checklistItemInputSchema,
  assignedItemInputSchema, ownTaskSchema, ownDailyTaskSchema,
  assignedItemEditSchema,
  setFollowUpSchema,
  followUpTaskSchema,
  assignmentOptionsSchema,
  personTaskSchema,
  completeAssignedItemSchema,
  decideItemSchema,
  isItemUnfinished,
  type AssignedItemEvent,
  type AssignedItem,
  type ItemMessage,
  type TaskPhoto,
  checkPhoto,
  checkReportFile,
  REPORT_KEEP_DAYS,
  cleanReportFileName,
  dailyReportInputSchema,
  reportFileExtension,
  type EmployeeReport,
  type ReportFile,
  photoExtension,
  postItemMessageSchema,
  type LeaveRequest,
  leaveRequestSchema,
  type ChecklistItem,
  type ChecklistOccurrence,
  type ChecklistRecurrence,
  type ChecklistItemStatus,
  type CheckoutException,
  type AppNotification,
  type BlockedItem,
  type DailyReportRow,
  type MonthlyReportRow,
  type ChecklistBreakdownRow,
  type MonthlyTaskRow,
  monthStart,
  setPayRateSchema,
  paySettingsInputSchema,
  setPayCycleSchema,
  setPayNoticeSchema,
  raiseTicketSchema,
  ticketMessageSchema,
  closeTicketSchema,
  type Ticket,
  type TicketMessage,
  type PayPeriod,
  type PaySettings,
  type LeaveBalance,
  raiseAdjustmentSchema,
  signPenaltySchema,
  refusePenaltySchema,
  decideDisputeSchema,
  cancelAdjustmentSchema,
  type TaskSnapshot,
  type UpcomingMonthly,
  type MyTask,
  type OwnTaskRequest,
  type PayAdjustment,
  type PayRate,
  type SalaryLine,
  type SalaryMonth,
  type MySalary, type TaskLogRow, scorecardLevelsSchema
} from '@arna/validation';
import { ADMIN_ONLY_LOGIN, canManageLogin, isManagement, type AppRole } from '@arna/shared';
import { DEFAULT_SCORECARD_LEVELS, istDate, resolveDay, type ScorecardLevels, type DayHours, type SalaryDay, type DayKind, type LeaveKind, addDays, payPeriodAt } from '@arna/business-logic';
import { ServiceError, type AppErrorEntry, type AuditEntry, type ProvisionEmployeeInput, type Services, type Session, type StatementPerson, type TeamDay } from './types';
import type { KeyValueStore } from './offlineQueue';
import { sortTaskLog } from './taskLog';

/**
 * Supabase-backed Services. The browser/app only ever holds the public (publishable) key: every
 * read and write below runs as the signed-in user and is enforced by RLS and the database triggers.
 * Account creation and other service-role work goes through the Edge Functions.
 */

/** Internal login ID for a phone number (ADR-002 option B). Never shown to users. */
export const loginIdFor = (phoneE164: string) => `${phoneE164.replace('+', '')}@phone.arna.internal`;

type DbError = { code?: string; message?: string; details?: string | null; status?: number } | null | undefined;

/** Plain-language text for constraints a person can realistically hit. Anything else gets a generic line, never raw SQL. */
const CONSTRAINT_TEXT: Record<string, string> = {
  profiles_phone_e164_key: 'That phone number is already registered',
  profiles_single_admin: 'There is only one Admin account',
  employee_details_code_uniq: 'That employee code is already used',
  employee_details_employee_code_check: 'Use letters, numbers, dot, dash or underscore for the employee code (max 30)',
  departments_name_ci: 'That department already exists',
  departments_pkey: 'That department already exists',
  employee_details_department_fk: 'That department could not be saved. Choose it again from the list.',
  holidays_pkey: 'A holiday already exists on that date',
  shifts_same_day: 'The shift must end after it starts',
  workplaces_geofence_radius_m_check: 'The allowed distance must be between 1 and 1000 metres',
  workplaces_radius_max: 'The allowed distance must be between 1 and 1000 metres',
};
const constraintOf = (message?: string) => message?.match(/constraint "([^"]+)"/)?.[1];
/** A raw Postgres message ("violates ... constraint") must never reach a screen; our own RAISE messages are written for people. */
const isRawPostgres = (message?: string) => !message || /violates .*constraint|duplicate key|invalid input syntax|null value in column/i.test(message);

/** Maps a Postgres/PostgREST/Auth error to a ServiceError without leaking internals. */
// ---------- work reports (0033) ----------
type DailyRow = {
  employee_id: string; full_name: string; employee_code: string | null; department: string | null;
  shift_name: string | null; shift_start: string | null; shift_end: string | null; day_kind: DailyReportRow['dayKind'];
  first_in: string | null; last_out: string | null; is_late: boolean; checkout_note: string | null; sent_later?: boolean;
  checklist_due: number; checklist_done: number; checklist_done_late: number; checklist_on_time: number;
  tasks_due: number; tasks_done: number; missed: string[] | null; status: DailyReportRow['status'];
};
export const toDailyRow = (r: DailyRow): DailyReportRow => ({
  employeeId: r.employee_id, fullName: r.full_name, employeeCode: r.employee_code, department: r.department,
  shiftName: r.shift_name, shiftStart: hhmm(r.shift_start), shiftEnd: hhmm(r.shift_end), dayKind: r.day_kind,
  firstIn: r.first_in, lastOut: r.last_out, isLate: r.is_late, checkoutNote: r.checkout_note, sentLater: r.sent_later ?? false,
  checklistDue: r.checklist_due, checklistDone: r.checklist_done, checklistDoneLate: r.checklist_done_late, checklistOnTime: r.checklist_on_time,
  tasksDue: r.tasks_due, tasksDone: r.tasks_done, missed: r.missed ?? [], status: r.status,
});
const snakeToCamel = (k: string) => k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
/** Report rows are flat numbers and names: the column names map one to one. */
export const camelRow = <T>(r: Record<string, unknown>): T =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [snakeToCamel(k), v])) as T;

/**
 * A request that got no answer (no signal) comes back from the client with no database code, only the browser's or
 * phone's fetch failure. Every read and write must say "No internet" for it, never "Something went wrong".
 */
const NO_ANSWER = /network request failed|failed to fetch|fetch failed|load failed|networkerror/i;

export function mapDbError(error: NonNullable<DbError>): ServiceError {
  if (!error.code && NO_ANSWER.test(error.message ?? '')) return new ServiceError('OFFLINE', 'No connection');
  const known = CONSTRAINT_TEXT[constraintOf(error.message) ?? ''];
  switch (error.code) {
    case '42501':
      return new ServiceError('FORBIDDEN', 'You do not have permission to do that');
    case 'PGRST116':
      return new ServiceError('NOT_FOUND', 'Not found');
    case '23505':
    case '23P01':
      return new ServiceError('CONFLICT', known ?? 'That conflicts with something that already exists');
    case '23514':
    case '22023':
    case '22P02':
    case '23503':
      return new ServiceError('VALIDATION', known ?? (isRawPostgres(error.message) ? 'Some of that information is not valid. Check the fields and try again.' : error.message!));
    default:
      return new ServiceError('UNAVAILABLE', 'Something went wrong. Please try again.');
  }
}

interface AttendanceRow {
  id: string; employee_id: string; workplace_id: string | null; event_type: AttendanceEvent['eventType']; occurred_at: string;
  ist_date: string; latitude: number | null; longitude: number | null; location_accuracy_m: number | null;
  distance_from_workplace_m: number | null; verification: AttendanceEvent['verification']; exception_reason: string | null;
  review_required: boolean; is_late: boolean; shift_id: string | null; shift_start: string | null; shift_end: string | null;
  shift_grace_minutes: number | null; reviewed_at?: string | null; review_note?: string | null; review_outcome?: 'accepted' | 'rejected' | null; checkout_note?: string | null;
  recorded_offline?: boolean; device_captured_at?: string | null; clock_offset_seconds?: number | null; received_at?: string | null;
}
const ATTENDANCE_COLS = 'id, employee_id, workplace_id, event_type, occurred_at, ist_date, latitude, longitude, location_accuracy_m, distance_from_workplace_m, verification, exception_reason, review_required, is_late, shift_id, shift_start, shift_end, shift_grace_minutes, reviewed_at, review_note, review_outcome, checkout_note, recorded_offline, device_captured_at, clock_offset_seconds, received_at, seq';
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
export const toAttendance = (r: AttendanceRow): AttendanceEvent => ({
  id: r.id, employeeId: r.employee_id, workplaceId: r.workplace_id, eventType: r.event_type, occurredAt: r.occurred_at,
  istDate: r.ist_date, latitude: r.latitude, longitude: r.longitude, accuracyM: r.location_accuracy_m,
  distanceM: r.distance_from_workplace_m, verification: r.verification, reason: r.exception_reason,
  reviewRequired: r.review_required, isLate: r.is_late, shiftId: r.shift_id, shiftStart: hhmm(r.shift_start),
  shiftEnd: hhmm(r.shift_end), graceMinutes: r.shift_grace_minutes,
  reviewedAt: r.reviewed_at ?? null, reviewNote: r.review_note ?? null, reviewOutcome: r.review_outcome ?? null, note: r.checkout_note ?? null,
  recordedOffline: r.recorded_offline ?? false, deviceCapturedAt: r.device_captured_at ?? null,
  clockOffsetSeconds: r.clock_offset_seconds ?? null, receivedAt: r.received_at ?? r.occurred_at,
});
interface CorrectionRow {
  id: string; employee_id: string; attendance_event_id: string | null; requested_event_type: AttendanceCorrection['requestedEventType'];
  requested_time: string; reason: string; status: AttendanceCorrection['status']; decision_note: string | null;
  decided_at: string | null; created_at: string; employee?: { full_name: string } | null;
}
export const toCorrection = (r: CorrectionRow): AttendanceCorrection => ({
  id: r.id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null, attendanceEventId: r.attendance_event_id,
  requestedEventType: r.requested_event_type, requestedTime: r.requested_time, reason: r.reason, status: r.status,
  decisionNote: r.decision_note, decidedAt: r.decided_at, createdAt: r.created_at,
});
const CORRECTION_COLS = 'id, employee_id, attendance_event_id, requested_event_type, requested_time, reason, status, decision_note, decided_at, created_at, employee:profiles!attendance_corrections_employee_id_fkey(full_name)';

type ChecklistItemRow = { steps?: string[];
  id: string; title: string; instructions: string | null; recurrence_rule: ChecklistRecurrence;
  target_time: string | null; is_required: boolean; status: ChecklistItemStatus; version: number; owner_id?: string | null;
};
const CHECKLIST_ITEM_COLS = 'id, title, instructions, recurrence_rule, target_time, is_required, status, version, owner_id, steps';
export const toChecklistItem = (r: ChecklistItemRow): ChecklistItem => ({
  id: r.id, title: r.title, instructions: r.instructions, recurrence: r.recurrence_rule, targetTime: hhmm(r.target_time),
  isRequired: r.is_required, status: r.status, version: r.version, ownerId: r.owner_id ?? null, steps: r.steps ?? [],
});
type OccurrenceRow = {
  id: string; item_id: string; employee_id: string; scheduled_date: string; title_snapshot: string;
  required_snapshot: boolean; target_time_snapshot: string | null; status: ChecklistOccurrence['status'];
  completed_at: string | null; employee?: { full_name: string } | null; source?: ChecklistOccurrence['source']; extra?: boolean; instructions?: string | null; steps?: string[]; steps_done?: string[];
};
const OCCURRENCE_COLS = 'id, item_id, employee_id, scheduled_date, title_snapshot, required_snapshot, target_time_snapshot, status, completed_at, source, extra, instructions, steps, steps_done';
export const toOccurrence = (r: OccurrenceRow): ChecklistOccurrence => ({
  id: r.id, itemId: r.item_id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null, date: r.scheduled_date,
  title: r.title_snapshot, isRequired: r.required_snapshot, targetTime: hhmm(r.target_time_snapshot), status: r.status, completedAt: r.completed_at,
  source: r.source ?? 'schedule', ...(r.extra ? { extra: true } : {}),
  instructions: r.instructions ?? null, steps: r.steps ?? [], stepsDone: r.steps_done ?? [],
});
type UpcomingRow = { item_id: string; title: string; due_date: string; is_required: boolean; target_time: string | null; status: UpcomingMonthly['status'] | null };
export const toUpcoming = (r: UpcomingRow): UpcomingMonthly => ({
  itemId: r.item_id, title: r.title, dueDate: r.due_date, isRequired: r.is_required, targetTime: hhmm(r.target_time), status: r.status ?? 'pending',
});

// ---------- pay (0042) ----------
type PayRateRow = { id: string; employee_id: string; basis: PayRate['basis']; amount_paise: number; effective_from: string; created_at: string; setter?: { full_name: string } | null };
const PAY_RATE_COLS = 'id, employee_id, basis, amount_paise, effective_from, created_at';
export const toPayRate = (r: PayRateRow): PayRate => ({
  id: r.id, employeeId: r.employee_id, basis: r.basis, amountPaise: Number(r.amount_paise), effectiveFrom: r.effective_from,
  setByName: r.setter?.full_name ?? null, createdAt: r.created_at,
});
interface StatementRow {
  employee_id: string; full_name: string; employee_code: string | null; job_title: string | null; workplace_name: string | null;
  started: string; employment_status: 'working' | 'on_leave' | 'left'; schedule_mode: 'fixed' | 'flexible'; is_active: boolean; last_attended: string | null;
  work_date: string; day_kind: DayKind; leave_type: LeaveKind | null; leave_paid: boolean | null; paid_minutes: number;
  worked_minutes: number; first_in: string | null; open_session: boolean;
}
type PaySettingsRow = { adjustment_paise: number; salary_day_basis: number; annual_leave_days: number; casual_leave_days: number | null; sick_leave_days: number | null; notice_everyone?: boolean; notice_test_person?: string | null };
export const toPaySettings = (r: PaySettingsRow | null): PaySettings => ({
  adjustmentPaise: Number(r?.adjustment_paise ?? 20_000), dayBasis: (r?.salary_day_basis ?? 0) as PaySettings['dayBasis'],
  annualLeaveDays: r?.annual_leave_days ?? 15, casualLeaveDays: r?.casual_leave_days ?? null, sickLeaveDays: r?.sick_leave_days ?? null,
  noticeEveryone: r?.notice_everyone ?? false, noticeTestPersonId: r?.notice_test_person ?? null,
});
type ScorecardRow = Record<`${'attendance' | 'on_time' | 'tasks' | 'checklist' | 'hours'}_${'good' | 'watch'}`, number>;
const SCORECARD_COLS = 'attendance_good, attendance_watch, on_time_good, on_time_watch, tasks_good, tasks_watch, checklist_good, checklist_watch, hours_good, hours_watch';
const toScorecardLevels = (r: ScorecardRow): ScorecardLevels => ({
  attendance: { good: r.attendance_good, watch: r.attendance_watch }, onTime: { good: r.on_time_good, watch: r.on_time_watch },
  tasks: { good: r.tasks_good, watch: r.tasks_watch }, checklist: { good: r.checklist_good, watch: r.checklist_watch },
  hours: { good: r.hours_good, watch: r.hours_watch },
});
/** The database has not had migration 0086 yet: no such table (42P01, PGRST205) or function (42883, PGRST202). */
const NOT_THERE_YET = new Set(['42P01', 'PGRST205', '42883', 'PGRST202']);
type PayPeriodRow = { period_start: string; period_end: string; full_days: number; start_day: number; next_from: string | null; next_start_day: number | null };
type DayRow = {
  work_date: string; day_kind: DayHours['kind']; leave_type: DayHours['leaveType']; leave_paid: boolean | null; paid_minutes: number;
  worked_minutes: number; first_in: string | null; last_out: string | null; late_in: boolean; late_out: boolean;
  short_minutes: number; overtime_minutes: number; open_session: boolean; auto_out?: boolean; open_since?: string | null;
};
export const toDayHours = (r: DayRow): DayHours => ({
  date: r.work_date, kind: r.day_kind, leaveType: r.leave_type, leavePaid: r.leave_paid, paidMinutes: r.paid_minutes,
  workedMinutes: r.worked_minutes, firstIn: r.first_in, lastOut: r.last_out, lateIn: r.late_in, lateOut: r.late_out,
  shortMinutes: r.short_minutes, overtimeMinutes: r.overtime_minutes, openSession: r.open_session,
  autoOut: r.auto_out ?? false, openSince: r.open_since ?? null,
});
export const toTeamDay = (r: DayRow & { employee_id: string; full_name: string }): TeamDay => ({ ...toDayHours(r), employeeId: r.employee_id, fullName: r.full_name });
type SalaryDayRow = {
  work_date: string; kind: SalaryDay['kind']; leave_type: SalaryDay['leaveType']; basis: SalaryDay['basis']; rate_paise: number | null;
  day_paise: number | string | null; change_paise: number | string; worked_minutes: number; overtime_minutes: number; first_in: string | null;
  last_out: string | null; late_in: boolean; open_session: boolean; auto_out: boolean;
};
export const toSalaryDay = (r: SalaryDayRow): SalaryDay => ({
  date: r.work_date, kind: r.kind, leaveType: r.leave_type, basis: r.basis, ratePaise: r.rate_paise === null ? null : Number(r.rate_paise),
  dayPaise: r.day_paise === null ? null : Number(r.day_paise), changePaise: Number(r.change_paise), workedMinutes: r.worked_minutes,
  overtimeMinutes: r.overtime_minutes, firstIn: r.first_in, lastOut: r.last_out, lateIn: r.late_in, openSession: r.open_session, autoOut: r.auto_out,
});
type SignatureRow = { signed_name: string; signed_at: string; statement: string };
type PayAdjustmentRow = {
  id: string; employee_id: string; kind: PayAdjustment['kind']; amount_paise: number; work_date: string; reason: string;
  occurrence_id: string | null; item_id: string | null; status: PayAdjustment['status']; raised_by: string; created_at: string;
  responded_at: string | null; dispute_reason: string | null; decided_at: string | null; decision_note: string | null;
  employee?: { full_name: string } | null; raiser?: { full_name: string } | null; decider?: { full_name: string } | null;
  signature?: SignatureRow | SignatureRow[] | null;
};
const PAY_ADJ_COLS = 'id, employee_id, kind, amount_paise, work_date, reason, occurrence_id, item_id, status, raised_by, created_at, responded_at, dispute_reason, decided_at, decision_note, signature:penalty_signatures(signed_name, signed_at, statement)';
const PAY_ADJ_NAMES = 'employee:profiles!pay_adjustments_employee_id_fkey(full_name), raiser:profiles!pay_adjustments_raised_by_fkey(full_name), decider:profiles!pay_adjustments_decided_by_fkey(full_name)';
/** One signature per penalty; some versions of the API hand a single linked row over as a list. */
const oneOf = <T>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);
const toSignature = (r: SignatureRow | null) => (r ? { signedName: r.signed_name, signedAt: r.signed_at, statement: r.statement } : null);
export const toPayAdjustment = (r: PayAdjustmentRow): PayAdjustment => ({
  id: r.id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null, kind: r.kind, amountPaise: Number(r.amount_paise),
  workDate: r.work_date, reason: r.reason, occurrenceId: r.occurrence_id, itemId: r.item_id, status: r.status,
  raisedById: r.raised_by, raisedByName: r.raiser?.full_name ?? null, createdAt: r.created_at, respondedAt: r.responded_at,
  disputeReason: r.dispute_reason, decidedByName: r.decider?.full_name ?? null, decidedAt: r.decided_at, decisionNote: r.decision_note,
  signature: toSignature(oneOf(r.signature)),
});
type SalaryLineRow = {
  employee_id: string; full_name: string; employee_code: string | null; basis: SalaryLine['basis']; amount_paise: number | null; day_basis: number;
  days_present: number; absent_days: number; paid_leave_days: number; unpaid_leave_days: number; unpaid_days: number; late_days: number;
  worked_minutes: number; overtime_minutes: number; open_sessions: number; missing_rate_days: number; rate_changes: number;
  deduction_paise: number | string; base_paise: number | string; incentive_paise: number | string; incentives: number;
  penalty_paise: number | string; penalties: number; pending_penalties: number; total_paise: number | string; half_days?: number; month?: string;
};
const SALARY_LINE_COLS = 'employee_id, full_name, employee_code, basis, amount_paise, day_basis, days_present, absent_days, paid_leave_days, unpaid_leave_days, unpaid_days, late_days, worked_minutes, overtime_minutes, open_sessions, missing_rate_days, rate_changes, deduction_paise, base_paise, incentive_paise, incentives, penalty_paise, penalties, pending_penalties, total_paise, half_days';
export const toSalaryLine = (r: SalaryLineRow): SalaryLine => ({
  employeeId: r.employee_id, fullName: r.full_name, employeeCode: r.employee_code, basis: r.basis,
  amountPaise: r.amount_paise === null ? null : Number(r.amount_paise), dayBasis: r.day_basis, daysPresent: r.days_present,
  absentDays: r.absent_days, paidLeaveDays: r.paid_leave_days, unpaidLeaveDays: r.unpaid_leave_days, unpaidDays: r.unpaid_days, halfDays: r.half_days ?? 0,
  lateDays: r.late_days, workedMinutes: r.worked_minutes, overtimeMinutes: r.overtime_minutes, openSessions: r.open_sessions,
  missingRateDays: r.missing_rate_days, rateChanges: r.rate_changes, deductionPaise: Number(r.deduction_paise), basePaise: Number(r.base_paise),
  incentivePaise: Number(r.incentive_paise), incentives: r.incentives, penaltyPaise: Number(r.penalty_paise), penalties: r.penalties,
  pendingPenalties: r.pending_penalties, totalPaise: Number(r.total_paise),
});
type ExceptionRow = {
  id: string; attendance_event_id: string; employee_id: string; reason: string; blocked_items: BlockedItem[];
  status: CheckoutException['status']; created_at: string; employee?: { full_name: string } | null;
  decision_note?: string | null; decided_at?: string | null;
};
export const toException = (r: ExceptionRow): CheckoutException => ({
  id: r.id, attendanceEventId: r.attendance_event_id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null,
  reason: r.reason, blockedItems: r.blocked_items ?? [], status: r.status, createdAt: r.created_at,
  decisionNote: r.decision_note ?? null, decidedAt: r.decided_at ?? null,
});

type AssignedRow = { steps?: string[]; steps_done?: string[];
  id: string; kind: AssignedItem['kind']; title: string; details: string | null; assignee_id: string; assigned_by: string;
  due_date: string | null; is_required: boolean; priority?: 'normal' | 'high'; status: AssignedItem['status']; completed_at: string | null;
  completed_note: string | null; created_at: string; source_workplace_id?: string | null;
  requires_approval?: boolean; submitted_at?: string | null; decided_at?: string | null; decision_note?: string | null;
  parent_item_id?: string | null; follow_up_enabled?: boolean; max_overdue_reminders?: number;
  assignee?: { full_name: string } | null; giver?: { full_name: string } | null;
};
const ASSIGNED_COLS = 'id, kind, title, details, assignee_id, assigned_by, due_date, is_required, priority, status, completed_at, completed_note, created_at, requires_approval, submitted_at, decided_at, decision_note, parent_item_id, follow_up_enabled, max_overdue_reminders, source_workplace_id, steps, steps_done';
export const toAssignedItem = (r: AssignedRow): AssignedItem => ({
  id: r.id, kind: r.kind, title: r.title, details: r.details, assigneeId: r.assignee_id, assigneeName: r.assignee?.full_name ?? null,
  assignedById: r.assigned_by, assignedByName: r.giver?.full_name ?? null, dueDate: r.due_date, isRequired: r.is_required, priority: r.priority ?? 'normal',
  status: r.status, completedAt: r.completed_at, completedNote: r.completed_note, createdAt: r.created_at,
  requiresApproval: r.requires_approval ?? false, submittedAt: r.submitted_at ?? null, decidedAt: r.decided_at ?? null, decisionNote: r.decision_note ?? null,
  parentItemId: r.parent_item_id ?? null, followUpEnabled: r.follow_up_enabled ?? true, maxOverdueReminders: r.max_overdue_reminders ?? 3,
  sourceWorkplaceId: r.source_workplace_id ?? null,
  steps: r.steps ?? [], stepsDone: r.steps_done ?? [],
});

type SiteRequestRow = { id: string; box: 'sent' | 'received'; title: string; details: string | null; status: AssignedItem['status']; created_at: string; completed_at: string | null; site: string; requester: string; holder: string | null };
type ItemEventRow = { id: number; item_id: string; actor_id: string | null; from_status: AssignedItem['status'] | null; to_status: AssignedItem['status']; note: string | null; at: string; actor?: { full_name: string } | null };
export const toItemEvent = (r: ItemEventRow): AssignedItemEvent => ({
  id: Number(r.id), itemId: r.item_id, actorId: r.actor_id, actorName: r.actor?.full_name ?? null, fromStatus: r.from_status, toStatus: r.to_status, note: r.note, at: r.at,
});

type PhotoRow = { id: string; item_id: string; uploader_id: string; path: string; size_bytes: number; content_type: string; created_at: string; expires_at: string };
export const toTaskPhoto = (r: PhotoRow): TaskPhoto => ({
  id: r.id, itemId: r.item_id, uploaderId: r.uploader_id, path: r.path, sizeBytes: r.size_bytes, contentType: r.content_type, createdAt: r.created_at, expiresAt: r.expires_at,
});
type ReportFileRow = { id: string; report_id: string; storage_path: string; original_filename: string; mime_type: string; size_bytes: number; created_at: string; expires_at?: string | null };
type ReportRow = {
  id: string; employee_id: string; report_date: string; work_summary: string; issues_blockers: string | null; remarks: string | null;
  submitted_at: string; updated_at: string; employee?: { full_name: string } | null; report_attachments?: ReportFileRow[] | null;
};
export const toReportFile = (r: ReportFileRow): ReportFile => ({
  id: r.id, reportId: r.report_id, path: r.storage_path, name: r.original_filename, sizeBytes: Number(r.size_bytes), contentType: r.mime_type, createdAt: r.created_at,
  expiresAt: r.expires_at ?? new Date(Date.parse(r.created_at) + REPORT_KEEP_DAYS * 86_400_000).toISOString(),
});
export const toEmployeeReport = (r: ReportRow): EmployeeReport => ({
  id: r.id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null, reportDate: r.report_date, workDone: r.work_summary,
  issues: r.issues_blockers, remarks: r.remarks, submittedAt: r.submitted_at, updatedAt: r.updated_at,
  attachments: (r.report_attachments ?? []).map(toReportFile).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
});
const REPORT_COLS = 'id, employee_id, report_date, work_summary, issues_blockers, remarks, submitted_at, updated_at, report_attachments(id, report_id, storage_path, original_filename, mime_type, size_bytes, created_at, expires_at)';
const PHOTO_COLS = 'id, item_id, uploader_id, path, size_bytes, content_type, created_at, expires_at';
const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
/** Random lowercase UUID v4 (works where crypto.randomUUID does not exist, e.g. older phones). */
const photoId = () => (globalThis.crypto?.randomUUID?.() ?? `${hex(8)}-${hex(4)}-4${hex(3)}-${'89ab'[Math.floor(Math.random() * 4)]}${hex(3)}-${hex(12)}`).toLowerCase();

type TicketRow = {
  id: string; employee_id: string; title: string; details: string | null; status: Ticket['status']; created_at: string; updated_at: string;
  closed_at: string | null; closing_note: string | null; employee?: { full_name: string } | null; closer?: { full_name: string } | null;
};
const TICKET_COLS = 'id, employee_id, title, details, status, created_at, updated_at, closed_at, closing_note';
const TICKET_NAMES = 'employee:profiles!tickets_employee_id_fkey(full_name), closer:profiles!tickets_closed_by_fkey(full_name)';
export const toTicket = (r: TicketRow): Ticket => ({
  id: r.id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null, title: r.title, details: r.details, status: r.status,
  createdAt: r.created_at, updatedAt: r.updated_at, closedByName: r.closer?.full_name ?? null, closedAt: r.closed_at, closingNote: r.closing_note,
});
type TicketMessageRow = { id: string; ticket_id: string; author_id: string; body: string; created_at: string; author?: { full_name: string } | null };
export const toTicketMessage = (r: TicketMessageRow): TicketMessage => ({
  id: r.id, ticketId: r.ticket_id, authorId: r.author_id, authorName: r.author?.full_name ?? null, body: r.body, createdAt: r.created_at,
});
type ItemMessageRow = { id: string; item_id: string; author_id: string; body: string; created_at: string; author?: { full_name: string } | null };
export const toItemMessage = (r: ItemMessageRow): ItemMessage => ({
  id: r.id, itemId: r.item_id, authorId: r.author_id, authorName: r.author?.full_name ?? null, body: r.body, createdAt: r.created_at,
});

type LeaveRow = {
  id: string; employee_id: string; start_date: string; end_date: string; reason: string; status: LeaveRequest['status'];
  decided_at: string | null; decision_note: string | null; created_at: string;
  leave_type: LeaveRequest['leaveType']; paid_days: number; unpaid_days: number;
  employee?: { full_name: string } | null; decider?: { full_name: string } | null;
};
const LEAVE_COLS = 'id, employee_id, start_date, end_date, reason, status, decided_at, decision_note, created_at, leave_type, paid_days, unpaid_days';
export const toLeave = (r: LeaveRow): LeaveRequest => ({
  id: r.id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null, startDate: r.start_date, endDate: r.end_date,
  reason: r.reason, status: r.status, decidedByName: r.decider?.full_name ?? null, decidedAt: r.decided_at, decisionNote: r.decision_note, createdAt: r.created_at,
  leaveType: r.leave_type ?? 'casual', paidDays: r.paid_days ?? 0, unpaidDays: r.unpaid_days ?? 0,
});
type OwnTaskRow = {
  id: string; employee_id: string; title: string; instructions: string | null; recurrence_rule: OwnTaskRequest['recurrence'];
  status: OwnTaskRequest['status']; created_at: string; decided_at: string | null; decision_note: string | null;
  employee?: { full_name: string } | null; decider?: { full_name: string } | null;
};
const OWN_TASK_COLS = 'id, employee_id, title, instructions, recurrence_rule, status, created_at, decided_at, decision_note';
const toOwnTask = (r: OwnTaskRow): OwnTaskRequest => ({
  id: r.id, employeeId: r.employee_id, employeeName: r.employee?.full_name ?? null, title: r.title, instructions: r.instructions,
  recurrence: r.recurrence_rule, status: r.status, createdAt: r.created_at, decidedByName: r.decider?.full_name ?? null,
  decidedAt: r.decided_at, decisionNote: r.decision_note,
});
type BalanceRow = { employee_id?: string; leave_type: LeaveBalance['leaveType']; allowance: number; used: number; remaining: number };
const toBalance = (r: BalanceRow): LeaveBalance => ({
  ...(r.employee_id ? { employeeId: r.employee_id } : {}), leaveType: r.leave_type, allowance: r.allowance, used: r.used, remaining: r.remaining,
});

type NotificationRow = {
  id: string; title: string; body: string; kind: string; entity_id: string | null; flagged: boolean; read_at: string | null; created_at: string;
};
export const toNotification = (r: NotificationRow): AppNotification => ({
  id: r.id, title: r.title, body: r.body, kind: r.kind, entityId: r.entity_id, flagged: r.flagged, readAt: r.read_at, createdAt: r.created_at,
});

/** The database puts the blocking items in the error detail as JSON; anything unreadable yields an empty list. */
export function parseBlockedItems(details: string | null | undefined): BlockedItem[] {
  if (!details) return [];
  try {
    const v: unknown = JSON.parse(details);
    if (!Array.isArray(v)) return [];
    return v.flatMap((x) =>
      x && typeof x === 'object' && typeof (x as BlockedItem).id === 'string' && typeof (x as BlockedItem).title === 'string'
        ? [{ type: (x as BlockedItem).type === 'task' ? ('task' as const) : ('checklist' as const), id: (x as BlockedItem).id, title: (x as BlockedItem).title }]
        : [],
    );
  } catch {
    return [];
  }
}
/** record_attendance and the checklist RPCs raise their own plain-language messages; show them (they never contain secrets). */
export function mapAttendanceError(error: NonNullable<DbError>): ServiceError {
  switch (error.code) {
    case '55006':
      return new ServiceError('CONFLICT', error.message ?? 'Required checklist items are pending', parseBlockedItems(error.details));
    case '23505':
    case '55000':
    case 'P0002':
      return new ServiceError(error.code === 'P0002' ? 'NOT_FOUND' : 'CONFLICT', error.message ?? 'That is not possible right now');
    case '23514':
    case '22023':
      return mapDbError(error);
    case '42501':
      return new ServiceError('FORBIDDEN', error.message?.includes('assigned') ? error.message : 'You do not have permission to do that');
    default:
      return mapDbError(error);
  }
}

/**
 * A request that never got an answer (no network, or the connection dropped) comes back with status 0. That is OFFLINE,
 * which the phone treats as "keep it and send later"; anything the server answered keeps its own meaning.
 */
export function rpcError(res: { status: number; error: NonNullable<DbError> }): ServiceError {
  if (res.status === 0) return new ServiceError('OFFLINE', 'No connection');
  return mapAttendanceError(res.error);
}

const check = <T>(res: { data: T | null; error: DbError }): T => {
  if (res.error) throw mapDbError(res.error);
  return res.data as T;
};

const parse = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ServiceError) throw e;
    throw new ServiceError('VALIDATION', validationMessage(e));
  }
};

// ---- row mappers (snake_case rows -> domain types) ----
interface ProfileRow { id: string; phone_e164: string; full_name: string; role: AppRole; must_change_password: boolean; is_active: boolean; created_at?: string }
export const toProfile = (r: ProfileRow): Profile => ({
  id: r.id, phone: r.phone_e164, fullName: r.full_name, role: r.role,
  mustChangePassword: r.must_change_password, isActive: r.is_active,
  ...(r.created_at ? { createdAt: r.created_at } : {}),
});
interface DetailsRow { employee_code: string | null; job_title: string | null; department: string | null; joined_on: string | null; employment_status: EmployeeDetails['employmentStatus']; schedule_mode?: 'fixed' | 'flexible'; contact_email?: string | null }
export const toDetails = (r: DetailsRow): EmployeeDetails => ({
  employeeCode: r.employee_code, jobTitle: r.job_title, department: r.department, joinedOn: r.joined_on, employmentStatus: r.employment_status, scheduleMode: r.schedule_mode ?? 'fixed', contactEmail: r.contact_email ?? null,
});
interface WorkplaceRow { id: string; name: string; address: string | null; latitude: number; longitude: number; geofence_radius_m: number; is_active: boolean; grace_minutes: number | null; kind?: 'property' | 'office' }
export const toWorkplace = (r: WorkplaceRow): Workplace => ({
  id: r.id, name: r.name, ...(r.address ? { address: r.address } : {}),
  latitude: r.latitude, longitude: r.longitude, geofenceRadiusM: r.geofence_radius_m, isActive: r.is_active, graceMinutes: r.grace_minutes ?? null, kind: r.kind ?? 'property',
});
interface ShiftRow { id: string; name: string; start_time: string; end_time: string; grace_minutes: number; break_minutes: number }
export const toShift = (r: ShiftRow): Shift => ({
  id: r.id, name: r.name, startTime: r.start_time.slice(0, 5), endTime: r.end_time.slice(0, 5), graceMinutes: r.grace_minutes,
  breakMinutes: r.break_minutes ?? 0,
});
interface WeeklyRow { employee_id: string; weekday: number; shift_id: string; valid_from: string; valid_to: string | null }
export const toWeekly = (r: WeeklyRow): EmployeeScheduleRow => ({
  employeeId: r.employee_id, weekday: r.weekday, shiftId: r.shift_id, validFrom: r.valid_from, validTo: r.valid_to,
});
interface OverrideRow { employee_id: string; override_date: string; is_off: boolean; shift_id: string | null }
export const toOverride = (r: OverrideRow): ScheduleOverride => ({
  employeeId: r.employee_id, date: r.override_date, isOff: r.is_off, shiftId: r.shift_id,
});

const PROFILE_COLS = 'id, phone_e164, full_name, role, must_change_password, is_active, created_at';
const WORKPLACE_COLS = 'id, name, address, latitude, longitude, geofence_radius_m, is_active, grace_minutes, kind';
const SHIFT_COLS = 'id, name, start_time, end_time, grace_minutes, break_minutes';

/** Tables whose changes should refresh screens. Must match the 0018 publication. */
/** Splits ids into groups, so a filter on many people stays well inside the request size limit. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The API returns at most 1000 rows a request: asks page by page until a short page, so nothing is silently cut. */
export async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: DbError }>, size = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const rows = check<T[]>(await page(from, from + size - 1));
    out.push(...rows);
    if (rows.length < size) return out;
  }
}

export const LIVE_TABLES = [
  'property_managers', 'attendance_events', 'attendance_corrections', 'password_reset_requests', 'assigned_item_messages', 'checkout_exceptions', 'notifications', 'checklist_occurrences', 'assigned_items', 'leave_requests', 'pay_adjustments', 'tickets', 'ticket_messages', 'own_task_requests',
  'profiles', 'employee_details', 'departments', 'workplaces', 'employee_workplaces', 'employee_schedules', 'schedule_overrides',
] as const;

export interface SupabaseServicesOptions {
  /** Clock, injectable for tests (ms since epoch). */
  now?: () => number;
  /**
   * The phone's secure storage. When given, the last good session is kept there so the app can open with no signal
   * (offline check-in on a cold start). It only decides which screens show: every request still needs the real sign-in.
   */
  offlineStore?: KeyValueStore;
}

/** Where the last good session is kept on the phone (one per phone: a new sign-in replaces it). */
export const LAST_SESSION_KEY = 'arna_last_session';
interface SavedSession { authUserId: string; session: Session }

export function createSupabaseServices(client: SupabaseClient, opts: SupabaseServicesOptions = {}): Services {
  const now = opts.now ?? (() => Date.now());
  let session: Session | null = null;
  let pendingFactorId: string | null = null;
  /** True while the session in use came from the phone's copy because there was no signal. */
  let restoredOffline = false;
  const store = opts.offlineStore;

  const saveLast = async (authUserId: string, s: Session) => {
    try { await store?.setItem(LAST_SESSION_KEY, JSON.stringify({ authUserId, session: s } satisfies SavedSession)); } catch { /* best effort */ }
  };
  const forgetLast = async () => {
    try { await store?.removeItem(LAST_SESSION_KEY); } catch { /* best effort */ }
  };
  const readLast = async (): Promise<SavedSession | null> => {
    try {
      const raw = await store?.getItem(LAST_SESSION_KEY);
      if (!raw) return null;
      const v = JSON.parse(raw) as Partial<SavedSession>;
      const s = v.session;
      const ok = typeof v.authUserId === 'string' && s && typeof s.profileId === 'string' && typeof s.role === 'string'
        && typeof s.mustChangePassword === 'boolean' && typeof s.mfa === 'string';
      return ok ? (v as SavedSession) : null;
    } catch { return null; }
  };

  /** Builds our Session from the Auth session + profile + MFA assurance level. */
  /** The signed-in auth user seen by the last buildSession, even when its profile could not be read. */
  let lastAuthUserId: string | null = null;
  const buildSession = async (): Promise<Session | null> => {
    lastAuthUserId = null;
    const { data, error: authError } = await client.auth.getSession();
    // No signal while the saved sign-in needs renewing: say so, and keep the person signed in.
    if (authError?.name === 'AuthRetryableFetchError') throw new ServiceError('OFFLINE', 'No connection');
    const user = data.session?.user;
    if (!user) {
      restoredOffline = false;
      await forgetLast();
      return (session = null);
    }
    lastAuthUserId = user.id;
    const { data: p, error, status } = await client.from('profiles').select(PROFILE_COLS).eq('auth_user_id', user.id).maybeSingle();
    // A request that failed says nothing about the account: never sign someone out because of it.
    if (error) throw status === 0 ? new ServiceError('OFFLINE', 'No connection') : mapDbError(error);
    // No active profile = not provisioned (or deactivated): nobody outside the database gets in.
    if (!p || !p.is_active) {
      restoredOffline = false;
      await forgetLast();
      await client.auth.signOut();
      return (session = null);
    }
    let mfa: Session['mfa'] = 'not_required';
    if (isManagement(p.role as AppRole)) {
      const { data: aal } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      mfa = aal?.currentLevel === 'aal2' ? 'verified' : aal?.nextLevel === 'aal2' ? 'verify_required' : 'enrol_required';
    }
    session = { profileId: p.id, role: p.role as AppRole, mustChangePassword: p.must_change_password, mfa };
    restoredOffline = false;
    await saveLast(user.id, session);
    return session;
  };

  /** Calls an Edge Function and turns its JSON error body into a ServiceError. */
  const callFunction = async <T>(name: string, body: Record<string, unknown>): Promise<T> => {
    const { data, error } = await client.functions.invoke(name, { body });
    if (error) {
      let code = 'INTERNAL';
      let message: string | undefined;
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') {
        const b = (await ctx.json().catch(() => null)) as { error?: string; message?: string } | null;
        code = b?.error ?? code;
        message = b?.message;
      }
      switch (code) {
        case 'UNAUTHENTICATED': throw new ServiceError('UNAUTHENTICATED');
        case 'PASSWORD_CHANGE_REQUIRED': throw new ServiceError('PASSWORD_CHANGE_REQUIRED');
        case 'MFA_REQUIRED': throw new ServiceError('MFA_REQUIRED');
        case 'FORBIDDEN': throw new ServiceError('FORBIDDEN', message);
        case 'NOT_FOUND': throw new ServiceError('NOT_FOUND', message);
        case 'CONFLICT': throw new ServiceError('CONFLICT', message);
        case 'VALIDATION': throw new ServiceError('VALIDATION', message);
        default: throw new ServiceError('UNAVAILABLE', 'Something went wrong. Please try again.');
      }
    }
    return data as T;
  };

  const requireReady = (): Session => {
    if (!session) throw new ServiceError('UNAUTHENTICATED');
    if (session.mustChangePassword) throw new ServiceError('PASSWORD_CHANGE_REQUIRED');
    if (session.mfa === 'enrol_required' || session.mfa === 'verify_required') throw new ServiceError('MFA_REQUIRED');
    return session;
  };
  const requireAdmin = (): Session => {
    const s = requireReady();
    if (s.role !== 'admin') throw new ServiceError('FORBIDDEN', 'Only the Admin can do this');
    return s;
  };
  const requireManagement = (): Session => {
    const s = requireReady();
    if (!isManagement(s.role)) throw new ServiceError('FORBIDDEN', 'Management only');
    return s;
  };

  const loadScheduleInputs = async (employeeId: string) => {
    const [w, h, o] = await Promise.all([
      client.from('employee_schedules').select('employee_id, weekday, shift_id, valid_from, valid_to').eq('employee_id', employeeId),
      client.from('holidays').select('holiday_date, name'),
      client.from('schedule_overrides').select('employee_id, override_date, is_off, shift_id').eq('employee_id', employeeId),
    ]);
    return {
      weekly: check<WeeklyRow[]>(w).map(toWeekly),
      holidays: check<{ holiday_date: string; name: string }[]>(h).map((x) => ({ date: x.holiday_date, name: x.name })),
      overrides: check<OverrideRow[]>(o).map(toOverride),
    };
  };

  // Live changes: one Realtime channel; row-level security decides which rows a person is told about.
  const liveListeners = new Set<() => void>();
  let channel: ReturnType<SupabaseClient['channel']> | null = null;
  const startLive = () => {
    if (channel) return;
    let ch = client.channel('arna-live');
    for (const table of LIVE_TABLES) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => liveListeners.forEach((l) => l()));
    channel = ch.subscribe();
  };
  const stopLive = () => { if (channel) { void client.removeChannel(channel); channel = null; } };

  /** Any day, or YYYY-MM for the 1st. */
  const payDate = (d: string): string => parse(() => isoDateSchema.parse(typeof d === 'string' && d.length === 7 ? `${d}-01` : d));
  const loadPayPeriod = async (date: string): Promise<PayPeriod> => {
    const res = await client.rpc('pay_period', { p_date: date });
    // a database without 0085 yet has calendar months only
    if (res.error?.code === 'PGRST202') return { ...payPeriodAt([{ effectiveFrom: '2000-01-01', startDay: 1 }], date), startDay: 1, next: null };
    if (res.error) throw mapAttendanceError(res.error);
    const r = (res.data as PayPeriodRow[])[0];
    if (!r) throw new ServiceError('NOT_FOUND', 'No pay period covers this date');
    return {
      start: r.period_start, end: r.period_end, fullDays: r.full_days, startDay: r.start_day,
      next: r.next_from !== null && r.next_start_day !== null ? { from: r.next_from, startDay: r.next_start_day } : null,
    };
  };
  /** The finalised snapshot of the pay period a day falls in when there is one, otherwise the live draft. */
  const loadSalaryMonth = async (date: string): Promise<SalaryMonth> => {
    const { start: m0, end } = await loadPayPeriod(date);
    const runs = check<{ id: string; status: 'final' | 'reopened'; finalised_at: string; reopened_at: string | null; reopen_reason: string | null; finaliser?: { full_name: string } | null }[]>(
      (await client.from('salary_runs')
        .select('id, status, finalised_at, reopened_at, reopen_reason, finaliser:profiles!salary_runs_finalised_by_fkey(full_name)')
        .eq('month', m0).order('finalised_at', { ascending: false }).limit(20)) as never,
    );
    const final = runs.find((r) => r.status === 'final');
    const reopened = runs.find((r) => r.status === 'reopened' && r.reopened_at);
    const base = { month: m0, end, reopenedAt: reopened?.reopened_at ?? null, reopenReason: reopened?.reopen_reason ?? null };
    if (final) {
      const lines = check<SalaryLineRow[]>(
        (await client.from('salary_lines').select(SALARY_LINE_COLS).eq('run_id', final.id).order('full_name').limit(1000)) as never,
      ).map(toSalaryLine);
      return { ...base, status: 'final', finalisedAt: final.finalised_at, finalisedByName: final.finaliser?.full_name ?? null, lines } satisfies SalaryMonth;
    }
    const res = await client.rpc('salary_draft', { p_month: m0 });
    if (res.error) throw mapAttendanceError(res.error);
    return { ...base, status: 'draft', finalisedAt: null, finalisedByName: null, lines: (res.data as SalaryLineRow[]).map(toSalaryLine) } satisfies SalaryMonth;
  };

  return {
    live: {
      subscribe(listener) {
        liveListeners.add(listener);
        startLive();
        return () => { liveListeners.delete(listener); if (liveListeners.size === 0) stopLive(); };
      },
    },
    auth: {
      persistsSession: true,
      async requestPasswordReset(phone) {
        let normalised: string;
        try { normalised = normalisePhone(phone); } catch { return; }
        // Signed out, so this goes straight to the public function. The answer is always "ok"; a network failure is the only error.
        const { error } = await client.functions.invoke('request-password-reset', { body: { phone: normalised } });
        if (error) throw new ServiceError('UNAVAILABLE', 'Could not send the request. Check your connection and try again.');
      },
      async signIn(phone, password) {
        const { error } = await client.auth.signInWithPassword({ email: loginIdFor(normalisePhone(phone)), password });
        // Same error for unknown phone, wrong password and deactivated users: no account probing.
        if (error) throw new ServiceError('INVALID_CREDENTIALS');
        const s = await buildSession();
        if (!s) throw new ServiceError('INVALID_CREDENTIALS');
        return { ...s };
      },
      async signOut() {
        session = null;
        pendingFactorId = null;
        restoredOffline = false;
        await forgetLast();
        await client.auth.signOut();
      },
      async restore() {
        try {
          const s = await buildSession();
          return s ? { ...s } : null;
        } catch (e) {
          // No signal on a cold start: open with the copy kept on the phone, so a check-in can still be saved and sent
          // later. Only the same person's copy is used, and the server still checks the real sign-in on every request.
          if (!(e instanceof ServiceError) || e.code !== 'OFFLINE') throw e;
          const saved = await readLast();
          if (!saved || (lastAuthUserId && lastAuthUserId !== saved.authUserId)) throw e;
          session = { ...saved.session };
          restoredOffline = true;
          return { ...session };
        }
      },
      wasRestoredOffline: () => restoredOffline,
      getSession: () => (session ? { ...session } : null),
      async changePassword(newPassword) {
        if (!session) throw new ServiceError('UNAUTHENTICATED');
        parse(() => passwordSchema.parse(newPassword));
        const { error } = await client.auth.updateUser({ password: newPassword });
        if (error) {
          // Auth rejects re-using the current password and weak passwords.
          throw new ServiceError('VALIDATION', 'Choose a different password that follows the rules');
        }
        // The database clears must_change_password when the password really changes.
        const s = await buildSession();
        if (!s) throw new ServiceError('UNAUTHENTICATED');
        return { ...s };
      },
      async startMfaEnrolment() {
        if (!session) throw new ServiceError('UNAUTHENTICATED');
        if (session.mustChangePassword) throw new ServiceError('PASSWORD_CHANGE_REQUIRED');
        if (!isManagement(session.role)) throw new ServiceError('FORBIDDEN', 'MFA applies to management accounts');
        if (session.mfa !== 'enrol_required') throw new ServiceError('CONFLICT', 'MFA is already set up');
        // Drop any half-finished enrolment so the user can start again cleanly.
        const { data: factors } = await client.auth.mfa.listFactors();
        for (const f of factors?.all ?? []) {
          if (f.factor_type === 'totp' && f.status === 'unverified') await client.auth.mfa.unenroll({ factorId: f.id });
        }
        const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Arna ${now()}`, issuer: 'Arna' });
        if (error || !data) throw new ServiceError('UNAVAILABLE', 'Could not start two-factor setup');
        pendingFactorId = data.id;
        return { secret: data.totp.secret, otpauthUri: data.totp.uri };
      },
      async confirmMfaEnrolment(code) {
        if (!session) throw new ServiceError('UNAUTHENTICATED');
        if (!pendingFactorId) throw new ServiceError('VALIDATION', 'Start MFA enrolment first');
        const { error } = await client.auth.mfa.challengeAndVerify({ factorId: pendingFactorId, code: code.trim() });
        if (error) throw new ServiceError('VALIDATION', 'That code is incorrect');
        pendingFactorId = null;
        const s = await buildSession();
        if (!s) throw new ServiceError('UNAUTHENTICATED');
        return { ...s };
      },
      async verifyMfa(code) {
        if (!session) throw new ServiceError('UNAUTHENTICATED');
        const { data: factors } = await client.auth.mfa.listFactors();
        const factor = factors?.totp?.find((f) => f.status === 'verified');
        if (!factor) throw new ServiceError('VALIDATION', 'MFA verification is not pending');
        const { error } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
        if (error) throw new ServiceError('VALIDATION', 'That code is incorrect');
        const s = await buildSession();
        if (!s) throw new ServiceError('UNAUTHENTICATED');
        return { ...s };
      },
    },

    employees: {
      async list() {
        requireManagement();
        return (await allPages<ProfileRow>((from, to) => client.from('profiles').select(PROFILE_COLS).order('full_name').order('id').range(from, to) as never)).map(toProfile);
      },
      async get(id) {
        requireReady();
        return toProfile(check<ProfileRow>(await client.from('profiles').select(PROFILE_COLS).eq('id', id).single()));
      },
      async provision(input: ProvisionEmployeeInput) {
        requireManagement();
        const parsed = parse(() => createEmployeeSchema.parse(input));
        if (parsed.role === 'admin') throw new ServiceError('VALIDATION', 'There is only one Admin account');
        if (!canManageLogin(requireManagement().role, parsed.role as AppRole)) throw new ServiceError('FORBIDDEN', 'Only the Admin can add a Super User');
        const out = await callFunction<{ profile: Profile; temporaryPassword: string }>('provision-user', {
          fullName: parsed.fullName, phone: parsed.phone, role: parsed.role,
        });
        return out;
      },
      async setActive(id, active) {
        const s = requireManagement();
        if (id === s.profileId && !active) throw new ServiceError('VALIDATION', 'You cannot deactivate yourself');
        return (await callFunction<{ profile: Profile }>('admin-user-ops', { action: 'set_active', id, active })).profile;
      },
      async updateAccount(id, input) {
        requireAdmin();
        const v = parse(() => accountEditSchema.parse(input));
        return (await callFunction<{ profile: Profile }>('admin-user-ops', { action: 'update', id, fullName: v.fullName, phone: v.phone, role: v.role })).profile;
      },
      async remove(id) {
        requireAdmin();
        await callFunction('admin-user-ops', { action: 'delete', id });
      },
      async resetPassword(id) {
        requireAdmin();
        return callFunction<{ profile: Profile; temporaryPassword: string }>('admin-user-ops', { action: 'reset_password', id });
      },
      async getDetails(id) {
        requireReady();
        const { data, error } = await client
          .from('employee_details')
          .select('employee_code, job_title, department, joined_on, employment_status, schedule_mode, contact_email')
          .eq('employee_id', id)
          .maybeSingle();
        if (error) throw mapDbError(error);
        return data ? toDetails(data as DetailsRow) : { ...EMPTY_EMPLOYEE_DETAILS };
      },
      async listDetails() {
        requireManagement();
        const rows = await allPages<DetailsRow & { employee_id: string }>((from, to) =>
          client.from('employee_details').select('employee_id, employee_code, job_title, department, joined_on, employment_status, schedule_mode, contact_email').order('employee_id').range(from, to) as never);
        return Object.fromEntries(rows.map((r) => [r.employee_id, toDetails(r)]));
      },
      async saveDetails(id, input) {
        requireManagement();
        const p = parse(() => employeeDetailsSchema.parse(input));
        const { data, error } = await client
          .from('employee_details')
          .upsert(
            { employee_id: id, employee_code: p.employeeCode, job_title: p.jobTitle, department: p.department, joined_on: p.joinedOn, employment_status: p.employmentStatus, ...(p.scheduleMode !== undefined ? { schedule_mode: p.scheduleMode } : {}), ...(p.contactEmail !== undefined ? { contact_email: p.contactEmail } : {}) },
            { onConflict: 'employee_id' },
          )
          .select('employee_code, job_title, department, joined_on, employment_status, schedule_mode, contact_email')
          .single();
        if (error) {
          if (error.code === '23505') throw new ServiceError('CONFLICT', 'That employee code is already used');
          if (error.code === '23503') throw new ServiceError('VALIDATION', 'Could not save the department');
          throw mapDbError(error);
        }
        return toDetails(data as DetailsRow);
      },
      async setMyEmail(email) {
        requireReady();
        const clean = parse(() => optionalEmailSchema.parse(email ?? ''));
        const { data, error } = await client.rpc('set_my_contact_email', { p_email: clean });
        if (error) throw mapDbError(error);
        return (data as string | null) ?? null;
      },
      async resetMfa(id) {
        const s = requireManagement();
        const target = toProfile(check<ProfileRow>(await client.from('profiles').select(PROFILE_COLS).eq('id', id).single()));
        if (!canManageLogin(s.role, target.role)) throw new ServiceError('FORBIDDEN', ADMIN_ONLY_LOGIN);
        return (await callFunction<{ profile: Profile }>('admin-user-ops', { action: 'reset_mfa', id })).profile;
      },
    },

    departments: {
      async list() {
        requireManagement();
        return check<{ name: string }[]>(await client.from('departments').select('name').order('name')).map((r) => r.name);
      },
      async create(name) {
        const s = requireManagement();
        const clean = parse(() => departmentNameSchema.parse(name));
        const { error } = await client.from('departments').insert({ name: clean, created_by: s.profileId });
        if (error && error.code !== '23505') throw mapDbError(error);
        // already there under another letter case: hand back the stored spelling
        const row = check<{ name: string }[]>(await client.from('departments').select('name').ilike('name', clean.replace(/[%_\\]/g, '\\$&')));
        return row[0]?.name ?? clean;
      },
    },

    workplaces: {
      async list() {
        requireReady();
        return check<WorkplaceRow[]>(await client.from('workplaces').select(WORKPLACE_COLS).order('name')).map(toWorkplace);
      },
      async create(input) {
        requireManagement();
        const p = parse(() => workplaceInputSchema.parse(input));
        const row = check<WorkplaceRow>(
          await client.from('workplaces')
            .insert({ name: p.name, address: p.address ?? null, latitude: p.latitude, longitude: p.longitude, geofence_radius_m: p.geofenceRadiusM, grace_minutes: p.graceMinutes ?? null, kind: p.kind ?? 'property' })
            .select(WORKPLACE_COLS).single(),
        );
        return toWorkplace(row);
      },
      async update(id, patch) {
        requireManagement();
        const cur = check<WorkplaceRow>(await client.from('workplaces').select(WORKPLACE_COLS).eq('id', id).single());
        const { isActive, ...rest } = patch;
        const merged = parse(() => workplaceInputSchema.parse({ ...toWorkplace(cur), ...rest }));
        const row = check<WorkplaceRow>(
          await client.from('workplaces')
            .update({
              name: merged.name, address: merged.address ?? null, latitude: merged.latitude, longitude: merged.longitude,
              geofence_radius_m: merged.geofenceRadiusM, is_active: isActive ?? cur.is_active, grace_minutes: merged.graceMinutes ?? null, kind: merged.kind ?? 'property',
            })
            .eq('id', id).select(WORKPLACE_COLS).single(),
        );
        return toWorkplace(row);
      },
      async assign(employeeId, workplaceId) {
        requireManagement();
        const { error } = await client.from('employee_workplaces').insert({ employee_id: employeeId, workplace_id: workplaceId });
        // Assigning twice is harmless.
        if (error && error.code !== '23505') throw mapDbError(error);
      },
      async unassign(employeeId, workplaceId) {
        requireManagement();
        const { error } = await client.from('employee_workplaces').delete().eq('employee_id', employeeId).eq('workplace_id', workplaceId);
        if (error) throw mapDbError(error);
      },
      async listAssignments() {
        requireManagement();
        return (await allPages<{ employee_id: string; workplace_id: string }>((from, to) =>
          client.from('employee_workplaces').select('employee_id, workplace_id').order('employee_id').order('workplace_id').range(from, to) as never)
        ).map((r) => ({ employeeId: r.employee_id, workplaceId: r.workplace_id }));
      },
      async listForEmployee(employeeId) {
        requireReady();
        const links = check<{ workplace_id: string }[]>(
          await client.from('employee_workplaces').select('workplace_id').eq('employee_id', employeeId),
        );
        if (links.length === 0) return [];
        return check<WorkplaceRow[]>(
          await client.from('workplaces').select(WORKPLACE_COLS).in('id', links.map((l) => l.workplace_id)),
        ).map(toWorkplace);
      },
    },

    attendance: {
      async record(input) {
        requireReady();
        const v = parse(() => recordAttendanceSchema.parse(input));
        const res = await client.rpc('record_attendance', {
          p_workplace_id: v.workplaceId, p_event_type: v.eventType, p_gps_state: v.gpsState,
          p_latitude: v.latitude, p_longitude: v.longitude, p_accuracy_m: v.accuracyM,
          p_reason: v.reason, p_idempotency_key: v.idempotencyKey, p_exception_reason: v.exceptionReason, p_note: v.note,
          p_captured_at: v.capturedAt, p_device_now: v.deviceNow, p_clock_changed: v.clockChanged, p_mocked: v.mocked,
        });
        if (res.error) throw rpcError(res);
        return toAttendance(res.data as AttendanceRow);
      },
      async listMine(range) {
        const s = requireReady();
        let q = client.from('attendance_events').select(ATTENDANCE_COLS).eq('employee_id', s.profileId);
        if (range?.from) q = q.gte('ist_date', range.from);
        if (range?.to) q = q.lte('ist_date', range.to);
        return check<AttendanceRow[]>(await q.order('seq', { ascending: false }).limit(500)).map(toAttendance);
      },
      async list(filter = {}) {
        requireManagement();
        const build = () => {
        let q = client.from('attendance_events').select(ATTENDANCE_COLS);
        if (filter.employeeId) q = q.eq('employee_id', filter.employeeId);
        if (filter.workplaceId) q = q.eq('workplace_id', filter.workplaceId);
        if (filter.from) q = q.gte('ist_date', filter.from);
        if (filter.to) q = q.lte('ist_date', filter.to);
        if (filter.verification) q = q.eq('verification', filter.verification);
        if (filter.lateOnly) q = q.eq('is_late', true);
        if (filter.reviewOnly) q = q.eq('review_required', true);
        return q.order('seq', { ascending: false });
        };
        // a date range is read in full (a month of everyone is more than one page); without one, the latest 1000
        const rows = filter.from
          ? await allPages<AttendanceRow>((from, to) => build().range(from, to) as never)
          : check<AttendanceRow[]>(await build().limit(1000));
        return rows.map(toAttendance);
      },

      async requestCorrection(input) {
        requireReady();
        const v = parse(() => requestCorrectionSchema.parse(input));
        const res = await client.rpc('request_correction', {
          p_event_id: v.attendanceEventId, p_event_type: v.eventType, p_requested_time: v.requestedTime, p_reason: v.reason,
        });
        if (res.error) throw mapAttendanceError(res.error);
        return toCorrection(res.data as CorrectionRow);
      },
      async listMyCorrections() {
        const s = requireReady();
        return check<CorrectionRow[]>(
          (await client.from('attendance_corrections').select(CORRECTION_COLS).eq('employee_id', s.profileId)
            .order('created_at', { ascending: false }).limit(200)) as never,
        ).map(toCorrection);
      },
      async listCorrections(filter = {}) {
        requireManagement();
        let q = client.from('attendance_corrections').select(CORRECTION_COLS);
        if (filter.status) q = q.eq('status', filter.status);
        return check<CorrectionRow[]>((await q.order('created_at', { ascending: false }).limit(500)) as never).map(toCorrection);
      },
      async decideCorrection(input) {
        requireManagement();
        const v = parse(() => decideCorrectionSchema.parse(input));
        const res = await client.rpc('decide_correction', { p_id: v.id, p_approve: v.approve, p_note: v.note });
        if (res.error) throw mapAttendanceError(res.error);
        return toCorrection(res.data as CorrectionRow);
      },
      async reviewEvent(eventId, note, accept = true) {
        requireManagement();
        const res = await client.rpc('review_attendance', { p_event_id: eventId, p_note: note ?? null, p_accept: accept });
        if (res.error) throw mapAttendanceError(res.error);
        return toAttendance(res.data as AttendanceRow);
      },
    },

    checklists: {
      async saveItem(input) {
        requireManagement();
        const v = parse(() => checklistItemInputSchema.parse(input));
        const res = await client.rpc('save_checklist_item', {
          p_id: v.id, p_title: v.title, p_instructions: v.instructions, p_recurrence: v.recurrence,
          p_target_time: v.targetTime, p_required: v.isRequired, p_status: v.status,
        });
        if (res.error) throw mapAttendanceError(res.error);
        return toChecklistItem(res.data as ChecklistItemRow);
      },
      async listItems() {
        requireManagement();
        // every page: each edit of a person's task keeps the older version, so the list only grows
        return (await allPages<ChecklistItemRow>((from, to) =>
          client.from('checklist_items').select(CHECKLIST_ITEM_COLS).order('title').order('id').range(from, to) as never)
        ).map(toChecklistItem);
      },
      async setAssignment({ itemId, employeeId, assigned }) {
        requireManagement();
        const res = await client.rpc('set_checklist_assignment', { p_item: itemId, p_employee: employeeId, p_assigned: assigned });
        if (res.error) throw mapAttendanceError(res.error);
      },
      async tickStep(occurrenceId, step, done) {
        requireReady();
        const res = await client.rpc('tick_checklist_step', { p_occurrence: occurrenceId, p_step: step, p_done: done });
        if (res.error) throw mapAttendanceError(res.error);
        return toOccurrence(res.data as OccurrenceRow);
      },
      async addMyDailyTask(input) {
        requireReady();
        const v = parse(() => ownDailyTaskSchema.parse(input));
        const res = await client.rpc('create_own_daily_task', { p_title: v.title, p_instructions: v.instructions, p_kind: v.kind, p_day: v.kind === 'monthly' ? v.day : null });
        if (res.error) throw rpcError(res);
        return res.data as string;
      },
      async listMyOwnTaskRequests() {
        const s = requireReady();
        return check<OwnTaskRow[]>(
          (await client.from('own_task_requests').select(OWN_TASK_COLS).eq('employee_id', s.profileId).order('created_at', { ascending: false }).limit(100)) as never,
        ).map(toOwnTask);
      },
      async listOwnTaskRequests(filter = {}) {
        requireManagement();
        let q = client.from('own_task_requests')
          .select(`${OWN_TASK_COLS}, employee:profiles!own_task_requests_employee_id_fkey!inner(full_name, is_active), decider:profiles!own_task_requests_decided_by_fkey(full_name)`)
          .eq('employee.is_active', true);
        if (filter.status) q = q.eq('status', filter.status);
        return check<OwnTaskRow[]>((await q.order('created_at').limit(500)) as never).map(toOwnTask);
      },
      async decideOwnTask(input) {
        requireManagement();
        const v = parse(() => decideCorrectionSchema.parse(input));
        const res = await client.rpc('decide_own_task', { p_id: v.id, p_approve: v.approve, p_note: v.note });
        if (res.error) throw rpcError(res);
      },
      async savePersonTask(input) {
        requireManagement();
        const v = parse(() => personTaskSchema.parse(input));
        const res = await client.rpc('save_person_task', {
          p_employee: v.employeeId, p_item: v.itemId, p_title: v.title, p_instructions: v.instructions, p_recurrence: v.recurrence,
          p_target_time: v.targetTime, p_required: v.isRequired, p_first: v.first, p_steps: v.steps,
        });
        if (res.error) throw rpcError(res); // no answer at all reads as "No internet"
        return res.data as string;
      },
      async removePersonTask({ employeeId, itemId }) {
        requireManagement();
        const res = await client.rpc('remove_person_task', { p_employee: employeeId, p_item: itemId });
        if (res.error) throw rpcError(res); // no answer at all reads as "No internet"
      },
      async listTaskChanges(employeeId) {
        requireManagement();
        return check<{ id: string; at: string; action: 'add' | 'edit' | 'delete'; before: TaskSnapshot | null; after: TaskSnapshot | null; effective_on: string; actor: { full_name: string } | null }[]>(
          (await client.from('checklist_changes')
            .select('id, at, action, before, after, effective_on, actor:profiles!checklist_changes_actor_id_fkey(full_name)')
            .eq('employee_id', employeeId).order('at', { ascending: false }).limit(200)) as never,
        ).map((r) => ({ id: r.id, at: r.at, action: r.action, before: r.before, after: r.after, effectiveOn: r.effective_on, actorName: r.actor?.full_name ?? 'System' }));
      },
      async listAssignments() {
        requireManagement();
        return (await allPages<{ item_id: string; employee_id: string; starts_on: string; recurrence_override: ChecklistRecurrence | null; target_time_override: string | null; required_override: boolean | null }>((from, to) =>
          client.from('checklist_assignments')
            .select('item_id, employee_id, starts_on, recurrence_override, target_time_override, required_override').eq('is_active', true)
            .order('item_id').order('employee_id').range(from, to) as never)
        ).map((r) => ({
          itemId: r.item_id, employeeId: r.employee_id, startsOn: r.starts_on, recurrence: r.recurrence_override,
          targetTime: r.target_time_override ? r.target_time_override.slice(0, 5) : null, isRequired: r.required_override,
        }));
      },
      async listPersonTasks(employeeId) {
        requireManagement();
        return (await allPages<{ item_id: string; employee_id: string; starts_on: string; recurrence_override: ChecklistRecurrence | null; target_time_override: string | null; required_override: boolean | null; item: ChecklistItemRow }>((from, to) =>
          client.from('checklist_assignments')
            .select(`item_id, employee_id, starts_on, recurrence_override, target_time_override, required_override, item:checklist_items!inner(${CHECKLIST_ITEM_COLS})`)
            .eq('employee_id', employeeId).eq('is_active', true).order('item_id').range(from, to) as never)
        ).map((r) => ({
          item: toChecklistItem(r.item),
          assignment: {
            itemId: r.item_id, employeeId: r.employee_id, startsOn: r.starts_on, recurrence: r.recurrence_override,
            targetTime: r.target_time_override ? r.target_time_override.slice(0, 5) : null, isRequired: r.required_override,
          },
        }));
      },
      async setAssignmentOptions(input) {
        requireManagement();
        const v = parse(() => assignmentOptionsSchema.parse(input));
        const res = await client.rpc('set_checklist_assignment_options', {
          p_item: v.itemId, p_employee: v.employeeId, p_rule: v.recurrence, p_time: v.targetTime, p_required: v.isRequired,
        });
        if (res.error) throw mapAttendanceError(res.error);
      },
      async copyAssignments({ fromEmployeeId, toEmployeeId }) {
        requireManagement();
        const res = await client.rpc('copy_checklist_assignments', { p_from: fromEmployeeId, p_to: toEmployeeId });
        if (res.error) throw mapAttendanceError(res.error);
        return Number(res.data ?? 0);
      },
      async ensureDay(date) {
        requireManagement();
        const d = parse(() => isoDateSchema.parse(date));
        const res = await client.rpc('ensure_checklist_day', { p_date: d });
        if (res.error) throw mapAttendanceError(res.error);
        return Number(res.data ?? 0);
      },
      async listOccurrences(filter = {}) {
        requireManagement();
        const query = () => {
          let q = client.from('checklist_occurrences')
            .select(`${OCCURRENCE_COLS}, employee:profiles!checklist_occurrences_employee_id_fkey(full_name)`);
          if (filter.date) q = q.eq('scheduled_date', filter.date);
          if (filter.employeeId) q = q.eq('employee_id', filter.employeeId);
          return q.order('scheduled_date', { ascending: false }).order('title_snapshot').order('id');
        };
        // one day is read in full (200 people with 10 duties each is two pages); without a day, the latest 1000
        const rows = filter.date
          ? await allPages<OccurrenceRow>((from, to) => query().range(from, to) as never)
          : check<OccurrenceRow[]>((await query().limit(1000)) as never);
        return rows.map(toOccurrence);
      },
      async myChecklist() {
        requireReady();
        const res = await client.rpc('my_checklist');
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as OccurrenceRow[]).map(toOccurrence).sort((a, b) => a.title.localeCompare(b.title));
      },
      async complete(occurrenceId, done) {
        requireReady();
        const res = await client.rpc('complete_checklist_item', { p_occurrence: occurrenceId, p_done: done });
        if (res.error) throw mapAttendanceError(res.error);
        return toOccurrence(res.data as OccurrenceRow);
      },
      async myMissed() {
        requireReady();
        const res = await client.rpc('my_missed_checklist');
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as OccurrenceRow[]).map(toOccurrence);
      },
      async completeMissed(occurrenceId) {
        requireReady();
        const res = await client.rpc('complete_missed_checklist_item', { p_occurrence: occurrenceId });
        if (res.error) throw mapAttendanceError(res.error);
        return toOccurrence(res.data as OccurrenceRow);
      },
      async sendAsRequired({ itemId, employeeIds }) {
        requireManagement();
        const res = await client.rpc('send_as_required', { p_item: itemId, p_employees: [...new Set(employeeIds)] });
        if (res.error) throw mapAttendanceError(res.error);
        const v = res.data as { sent: number; notWorking: number; already: number };
        return { sent: Number(v.sent), notWorking: Number(v.notWorking), already: Number(v.already) };
      },
      async myUpcoming() {
        requireReady();
        const res = await client.rpc('my_upcoming_monthly');
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as UpcomingRow[]).map(toUpcoming);
      },
      async completeEarly(itemId, done) {
        requireReady();
        const res = await client.rpc('complete_monthly_early', { p_item: itemId, p_done: done });
        if (res.error) throw mapAttendanceError(res.error);
        const o = toOccurrence(res.data as OccurrenceRow);
        return { itemId: o.itemId, title: o.title, dueDate: o.date, isRequired: o.isRequired, targetTime: o.targetTime, status: o.status };
      },
      async myAllTasks() {
        requireReady();
        const res = await client.rpc('my_all_tasks');
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as { item_id: string; title: string; instructions: string | null; recurrence: MyTask['recurrence']; due_date: string | null; done_at: string | null; can_undo: boolean }[])
          .map((r) => ({ itemId: r.item_id, title: r.title, instructions: r.instructions, recurrence: r.recurrence, dueDate: r.due_date, doneAt: r.done_at, canUndo: r.can_undo }));
      },
      async tickMyTask(itemId, done) {
        requireReady();
        const res = await client.rpc('tick_my_task', { p_item: itemId, p_done: done });
        if (res.error) throw mapAttendanceError(res.error);
      },
      async listExceptions(range) {
        requireManagement();
        const query = () => client.from('checkout_exceptions')
          .select('id, attendance_event_id, employee_id, reason, blocked_items, status, created_at, decision_note, decided_at, employee:profiles!checkout_exceptions_employee_id_fkey(full_name)')
          .order('created_at', { ascending: false });
        const rows = range
          ? await allPages<ExceptionRow>((from, to) => query().gte('created_at', `${range.from}T00:00:00+05:30`).order('id').range(from, to) as never)
          : check<ExceptionRow[]>((await query().limit(200)) as never);
        return rows.map(toException);
      },
      async decideException(input) {
        requireManagement();
        const v = parse(() => decideCorrectionSchema.parse(input));
        const res = await client.rpc('decide_checkout_exception', { p_id: v.id, p_approve: v.approve, p_note: v.note ?? null });
        if (res.error) throw mapAttendanceError(res.error);
        return toException(res.data as ExceptionRow);
      },
    },

    requests: {
      async site() {
        requireReady();
        const res = await client.rpc('my_request_site', {});
        const row = check<{ workplace_id: string; name: string }[]>(res as never)[0];
        return row ? { id: row.workplace_id, name: row.name } : null;
      },
      async send(note) {
        requireReady();
        const res = await client.rpc('create_site_request', { p_note: note });
        if (res.error) throw mapAttendanceError(res.error);
        return { id: (res.data as { id: string }).id };
      },
      async list() {
        requireReady();
        const res = await client.rpc('site_requests', {});
        return check<SiteRequestRow[]>(res as never).map((r) => ({
          id: r.id, box: r.box, title: r.title, details: r.details, status: r.status, createdAt: r.created_at,
          completedAt: r.completed_at, site: r.site, requester: r.requester, holder: r.holder,
        }));
      },
      async managers() {
        requireManagement();
        return check<{ workplace_id: string; employee_id: string }[]>(await client.from('property_managers').select('workplace_id, employee_id'))
          .map((r) => ({ workplaceId: r.workplace_id, employeeId: r.employee_id }));
      },
      async tag(workplaceId, employeeId) {
        requireManagement();
        const { error } = await client.from('property_managers').insert({ workplace_id: workplaceId, employee_id: employeeId });
        if (error && error.code !== '23505') throw mapAttendanceError(error);
      },
      async untag(workplaceId, employeeId) {
        requireManagement();
        const { error } = await client.from('property_managers').delete().eq('workplace_id', workplaceId).eq('employee_id', employeeId);
        if (error) throw mapDbError(error);
      },
    },

    assigned: {
      async addMine(input) {
        requireReady();
        const v = parse(() => ownTaskSchema.parse(input));
        const res = await client.rpc('create_own_task', { p_title: v.title, p_details: v.details, p_due: v.dueDate });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async tickStep(id, step, done) {
        requireReady();
        const res = await client.rpc('tick_assigned_step', { p_id: id, p_step: step, p_done: done });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async create(input) {
        requireManagement();
        const v = parse(() => assignedItemInputSchema.parse(input));
        const res = await client.rpc('create_assigned_items', {
          p_kind: v.kind, p_title: v.title, p_details: v.details, p_assignees: [...new Set(v.assigneeIds)],
          p_due: v.dueDate, p_required: v.isRequired, p_priority: v.priority, p_requires_approval: v.requiresApproval, p_steps: v.steps,
        });
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as AssignedRow[]).map(toAssignedItem);
      },
      async list(filter = {}) {
        requireManagement();
        const query = () => {
          let q = client.from('assigned_items')
            .select(`${ASSIGNED_COLS}, assignee:profiles!assigned_items_assignee_id_fkey(full_name), giver:profiles!assigned_items_assigned_by_fkey(full_name)`);
          if (filter.employeeId) q = q.eq('assignee_id', filter.employeeId);
          if (filter.status) q = q.eq('status', filter.status);
          return q.order('created_at', { ascending: false }).order('id');
        };
        const latest = check<AssignedRow[]>((await query().limit(1000)) as never);
        // a full page means older ones exist: unfinished work must never drop off the list because it is old
        if (latest.length >= 1000 && !filter.status) {
          const seen = new Set(latest.map((r) => r.id));
          const open = await allPages<AssignedRow>((from, to) => query().not('status', 'in', '(done,cancelled)').range(from, to) as never);
          latest.push(...open.filter((r) => !seen.has(r.id)));
        }
        return latest.map(toAssignedItem);
      },
      async listMine() {
        requireReady();
        const rows = check<AssignedRow[]>(
          (await client.from('assigned_items')
            .select(`${ASSIGNED_COLS}, giver:profiles!assigned_items_assigned_by_fkey(full_name)`)
            .neq('status', 'cancelled').is('source_workplace_id', null).order('created_at', { ascending: false }).limit(300)) as never,
        ).map(toAssignedItem);
        const open = rows.filter((x) => isItemUnfinished(x.status))
          .sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.createdAt.localeCompare(b.createdAt));
        const done = rows.filter((x) => x.status === 'done')
          .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')).slice(0, 20);
        return [...open, ...done];
      },
      async complete(input) {
        requireReady();
        const v = parse(() => completeAssignedItemSchema.parse(input));
        const res = await client.rpc('complete_assigned_item', { p_id: v.id, p_note: v.note });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async accept(id) {
        requireReady();
        const res = await client.rpc('accept_assigned_item', { p_id: id });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async start(id) {
        requireReady();
        const res = await client.rpc('start_assigned_item', { p_id: id });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async decide(input) {
        requireManagement();
        const v = parse(() => decideItemSchema.parse(input));
        const res = await client.rpc('decide_assigned_item', { p_id: v.id, p_approve: v.approve, p_note: v.note });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async history(itemId) {
        requireReady();
        return check<ItemEventRow[]>(
          (await client.from('assigned_item_events').select('id, item_id, actor_id, from_status, to_status, note, at, actor:profiles!assigned_item_events_actor_id_fkey(full_name)')
            .eq('item_id', itemId).order('id', { ascending: true }).limit(200)) as never,
        ).map(toItemEvent);
      },
      async photos(itemId) {
        requireReady();
        return check<PhotoRow[]>(
          (await client.from('task_photos').select(PHOTO_COLS).eq('item_id', itemId).order('created_at', { ascending: true }).limit(20)) as never,
        ).map(toTaskPhoto);
      },
      async addPhoto(input) {
        requireReady();
        const size = input.data instanceof Blob ? input.data.size : input.data.byteLength;
        const bad = checkPhoto({ size, contentType: input.contentType });
        if (bad) throw new ServiceError('VALIDATION', bad);
        const type = input.contentType.toLowerCase();
        const path = `${input.itemId}/${photoId()}.${photoExtension(type)}`;
        const up = await client.storage.from('task-photos').upload(path, input.data, { contentType: type, upsert: false });
        if (up.error) throw new ServiceError('FORBIDDEN', 'The photo could not be uploaded. Check the connection and that the task is still open.');
        const res = await client.rpc('register_task_photo', { p_item_id: input.itemId, p_path: path, p_size: size, p_type: type });
        if (res.error) {
          await client.storage.from('task-photos').remove([path]); // do not leave an unregistered file behind
          throw mapAttendanceError(res.error);
        }
        return toTaskPhoto(res.data as PhotoRow);
      },
      async photoUrl(path) {
        requireReady();
        const res = await client.storage.from('task-photos').createSignedUrl(path, 3600);
        if (res.error || !res.data?.signedUrl) throw new ServiceError('NOT_FOUND', 'Photo not found');
        return res.data.signedUrl;
      },
      async photoStorage() {
        requireManagement();
        const res = await client.rpc('photo_storage_usage');
        if (res.error) throw mapAttendanceError(res.error);
        const r = (Array.isArray(res.data) ? res.data[0] : res.data) as { used_bytes: number; limit_bytes: number; photos: number };
        return { usedBytes: Number(r.used_bytes), limitBytes: Number(r.limit_bytes), photos: Number(r.photos) };
      },
      async setFollowUp(input) {
        requireManagement();
        const v = parse(() => setFollowUpSchema.parse(input));
        const res = await client.rpc('set_item_followup', { p_id: v.id, p_enabled: v.enabled, p_max_overdue: v.maxOverdueReminders });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async createFollowUp(input) {
        requireManagement();
        const v = parse(() => followUpTaskSchema.parse(input));
        const res = await client.rpc('create_follow_up_item', {
          p_parent: v.parentId, p_title: v.title, p_details: v.details, p_due: v.dueDate, p_required: v.isRequired,
        });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async links(itemId) {
        requireReady();
        const sel = `${ASSIGNED_COLS}, assignee:profiles!assigned_items_assignee_id_fkey(full_name), giver:profiles!assigned_items_assigned_by_fkey(full_name)`;
        const { data: item, error } = await client.from('assigned_items').select(ASSIGNED_COLS).eq('id', itemId).maybeSingle();
        if (error) throw mapAttendanceError(error);
        if (!item) throw new ServiceError('NOT_FOUND', 'Task not found');
        const x = item as unknown as AssignedRow;
        const parent = x.parent_item_id
          ? check<AssignedRow | null>((await client.from('assigned_items').select(sel).eq('id', x.parent_item_id).maybeSingle()) as never)
          : null;
        const kids = check<AssignedRow[]>((await client.from('assigned_items').select(sel).eq('parent_item_id', itemId).order('created_at', { ascending: true })) as never);
        return { parent: parent ? toAssignedItem(parent) : null, followUps: kids.map(toAssignedItem) };
      },
      async update(input) {
        requireManagement();
        const v = parse(() => assignedItemEditSchema.parse(input));
        const res = await client.rpc('update_assigned_item', { p_id: v.id, p_title: v.title, p_details: v.details, p_due_date: v.dueDate, p_priority: v.priority, p_required: v.isRequired, p_steps: v.steps });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async cancel(id) {
        requireManagement();
        const res = await client.rpc('cancel_assigned_item', { p_id: id });
        if (res.error) throw mapAttendanceError(res.error);
        return toAssignedItem(res.data as AssignedRow);
      },
      async messages(itemId) {
        requireReady();
        const { data: item } = await client.from('assigned_items').select('id').eq('id', itemId).maybeSingle();
        if (!item) throw new ServiceError('NOT_FOUND', 'Task not found');
        const rows = check<ItemMessageRow[]>(
          (await client.from('assigned_item_messages').select('id, item_id, author_id, body, created_at, author:profiles!assigned_item_messages_author_id_fkey(full_name)')
            .eq('item_id', itemId).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(200)) as never,
        );
        return rows.map(toItemMessage);
      },
      async postMessage(input) {
        requireReady();
        const v = parse(() => postItemMessageSchema.parse(input));
        const res = await client.rpc('post_item_message', { p_item_id: v.itemId, p_body: v.body });
        if (res.error) throw mapAttendanceError(res.error);
        return toItemMessage(res.data as ItemMessageRow);
      },
    },

    pay: {
      async settings() {
        requireReady();
        return toPaySettings(check<PaySettingsRow | null>((await client.from('pay_settings').select('*').maybeSingle()) as never));
      },
      async setSettings(input) {
        requireManagement();
        const v = parse(() => paySettingsInputSchema.parse(input));
        const res = await client.rpc('set_pay_settings', {
          p_penalty_paise: v.penaltyRupees ?? null, p_day_basis: v.dayBasis ?? null, p_annual_leave: v.annualLeaveDays ?? null,
          p_casual_leave: v.casualLeaveDays ?? null, p_sick_leave: v.sickLeaveDays ?? null, p_split_leave: v.splitLeave ?? null,
        });
        if (res.error) throw mapAttendanceError(res.error);
        return toPaySettings(res.data as PaySettingsRow);
      },
      async period(date) {
        requireManagement();
        return loadPayPeriod(payDate(date ?? istDate(new Date())));
      },
      async setCycle(input) {
        requireAdmin();
        const v = parse(() => setPayCycleSchema.parse(input));
        const res = await client.rpc('set_pay_cycle', { p_start_day: v.startDay, p_from: v.from });
        if (res.error) throw mapAttendanceError(res.error);
        const r = (res.data as { period_start: string; period_end: string; full_days: number; told: number }[])[0]!;
        return { start: r.period_start, end: r.period_end, fullDays: r.full_days, told: r.told };
      },
      async setNotice(input) {
        requireAdmin();
        const v = parse(() => setPayNoticeSchema.parse(input));
        const res = await client.rpc('set_pay_notice', { p_everyone: v.everyone, p_test_person: v.testPersonId });
        if (res.error) throw mapAttendanceError(res.error);
        return toPaySettings(res.data as PaySettingsRow);
      },
      async listRates(employeeId) {
        requireReady();
        let q = client.from('pay_rates').select(`${PAY_RATE_COLS}, setter:profiles!pay_rates_set_by_fkey(full_name)`);
        if (employeeId) q = q.eq('employee_id', employeeId);
        return check<PayRateRow[]>((await q.order('effective_from', { ascending: false }).limit(1000)) as never).map(toPayRate);
      },
      async setRate(input) {
        requireManagement();
        const v = parse(() => setPayRateSchema.parse(input));
        const res = await client.rpc('set_pay_rate', { p_employee: v.employeeId, p_basis: v.basis, p_amount_paise: v.rupees, p_from: v.effectiveFrom });
        if (res.error) throw mapAttendanceError(res.error);
        return toPayRate(res.data as PayRateRow);
      },
      async listAdjustments(filter = {}) {
        requireManagement();
        let q = client.from('pay_adjustments').select(`${PAY_ADJ_COLS}, ${PAY_ADJ_NAMES}`);
        if (filter.month) {
          const m0 = monthStart(filter.month);
          const d = new Date(`${m0}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0);
          q = q.gte('work_date', m0).lte('work_date', d.toISOString().slice(0, 10));
        }
        if (filter.from) q = q.gte('work_date', payDate(filter.from));
        if (filter.to) q = q.lte('work_date', payDate(filter.to));
        if (filter.employeeId) q = q.eq('employee_id', filter.employeeId);
        if (filter.status) q = q.eq('status', filter.status);
        return check<PayAdjustmentRow[]>((await q.order('work_date', { ascending: false }).order('created_at', { ascending: false }).limit(1000)) as never).map(toPayAdjustment);
      },
      async myAdjustments() {
        const s = requireReady();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a salary');
        return check<PayAdjustmentRow[]>(
          (await client.from('pay_adjustments').select(PAY_ADJ_COLS).eq('employee_id', s.profileId)
            .order('work_date', { ascending: false }).order('created_at', { ascending: false }).limit(200)) as never,
        ).map(toPayAdjustment);
      },
      async raise(input) {
        requireManagement();
        const v = parse(() => raiseAdjustmentSchema.parse(input));
        const res = await client.rpc('raise_pay_adjustment', {
          p_employee: v.employeeId, p_kind: v.kind, p_date: v.workDate, p_reason: v.reason, p_occurrence: v.occurrenceId, p_item: v.itemId,
          p_amount_paise: v.rupees,
        });
        if (res.error) throw mapAttendanceError(res.error);
        return toPayAdjustment(res.data as PayAdjustmentRow);
      },
      async sign(input) {
        requireReady();
        const v = parse(() => signPenaltySchema.parse(input));
        const res = await client.rpc('sign_penalty', {
          p_id: v.id, p_signed_name: v.name, p_amount_paise: v.amountPaise, p_work_date: v.workDate, p_reason: v.reason,
        });
        if (res.error) throw rpcError({ status: res.status, error: res.error });
        return check<PayAdjustmentRow[]>((await client.from('pay_adjustments').select(PAY_ADJ_COLS).eq('id', v.id).limit(1)) as never).map(toPayAdjustment)[0]!;
      },
      async refuse(input) {
        requireReady();
        const v = parse(() => refusePenaltySchema.parse(input));
        const res = await client.rpc('respond_penalty', { p_id: v.id, p_accept: false, p_reason: v.reason });
        if (res.error) throw mapAttendanceError(res.error);
        return toPayAdjustment(res.data as PayAdjustmentRow);
      },
      async decideDispute(input) {
        requireManagement();
        const v = parse(() => decideDisputeSchema.parse(input));
        const res = await client.rpc('decide_penalty_dispute', { p_id: v.id, p_uphold: v.askAgain, p_note: v.note });
        if (res.error) throw mapAttendanceError(res.error);
        return toPayAdjustment(res.data as PayAdjustmentRow);
      },
      async cancel(input) {
        requireManagement();
        const v = parse(() => cancelAdjustmentSchema.parse(input));
        const res = await client.rpc('cancel_pay_adjustment', { p_id: v.id, p_note: v.note });
        if (res.error) throw mapAttendanceError(res.error);
        return toPayAdjustment(res.data as PayAdjustmentRow);
      },
      async salaryMonth(date) {
        requireManagement();
        return loadSalaryMonth(payDate(date));
      },
      async salaryDays(employeeId, date) {
        requireManagement();
        const res = await client.rpc('salary_by_day', { p_employee: employeeId, p_month: payDate(date) });
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as SalaryDayRow[]).map(toSalaryDay);
      },
      async monthlyStatement(date) {
        requireManagement();
        const { start: m0, end } = await loadPayPeriod(payDate(date));
        // one row per person per day, so more than about 30 people is more than one page
        const rows = await allPages<StatementRow>((from, to) => client.rpc('monthly_statement', { p_month: m0 }).range(from, to) as never);
        const people: StatementPerson[] = [];
        const byId = new Map<string, StatementPerson>();
        for (const r of rows) {
          let person = byId.get(r.employee_id);
          if (!person) {
            person = {
              employeeId: r.employee_id, fullName: r.full_name, employeeCode: r.employee_code, jobTitle: r.job_title,
              workplaceName: r.workplace_name, started: r.started, employmentStatus: r.employment_status, scheduleMode: r.schedule_mode, isActive: r.is_active,
              lastAttended: r.last_attended, days: [],
            };
            byId.set(r.employee_id, person);
            people.push(person);
          }
          person.days.push({
            date: r.work_date, kind: r.day_kind, leaveType: r.leave_type, leavePaid: r.leave_paid, paidMinutes: r.paid_minutes,
            workedMinutes: r.worked_minutes, firstIn: r.first_in, openSession: r.open_session,
          });
        }
        return { month: m0, end, today: istDate(new Date()), people };
      },
      async finalise(date) {
        requireManagement();
        const m0 = payDate(date);
        const res = await client.rpc('finalise_salary_month', { p_month: m0 });
        if (res.error) throw mapAttendanceError(res.error);
        return loadSalaryMonth(m0);
      },
      async reopen(date, reason) {
        requireManagement();
        const m0 = payDate(date);
        const res = await client.rpc('reopen_salary_month', { p_month: m0, p_reason: reason });
        if (res.error) throw mapAttendanceError(res.error);
        return loadSalaryMonth(m0);
      },
      async mySalary() {
        const s = requireReady();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a salary');
        return check<(SalaryLineRow & { month: string })[]>(
          (await client.from('salary_lines').select(`month, ${SALARY_LINE_COLS}`).eq('employee_id', s.profileId)
            .order('month', { ascending: false }).limit(36)) as never,
        ).map((r): MySalary => ({ ...toSalaryLine(r), month: r.month }));
      },
    },

    tickets: {
      async raise(input) {
        requireReady();
        const v = parse(() => raiseTicketSchema.parse(input));
        const res = await client.rpc('raise_ticket', { p_title: v.title, p_details: v.details || null });
        if (res.error) throw mapAttendanceError(res.error);
        return toTicket(res.data as TicketRow);
      },
      async listMine() {
        const s = requireReady();
        return check<TicketRow[]>(
          (await client.from('tickets').select(`${TICKET_COLS}, ${TICKET_NAMES}`).eq('employee_id', s.profileId).order('created_at', { ascending: false }).limit(100)) as never,
        ).map(toTicket);
      },
      async list(filter = {}) {
        requireManagement();
        let q = client.from('tickets').select(`${TICKET_COLS}, ${TICKET_NAMES}`);
        if (filter.status) q = q.eq('status', filter.status);
        const rows = check<TicketRow[]>((await q.order('updated_at', { ascending: false }).limit(300)) as never).map(toTicket);
        return rows.sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed') || b.updatedAt.localeCompare(a.updatedAt));
      },
      async messages(ticketId) {
        requireReady();
        return check<TicketMessageRow[]>(
          (await client.from('ticket_messages').select('id, ticket_id, author_id, body, created_at, author:profiles!ticket_messages_author_id_fkey(full_name)')
            .eq('ticket_id', ticketId).order('created_at', { ascending: true }).limit(500)) as never,
        ).map(toTicketMessage);
      },
      async post(input) {
        requireReady();
        const v = parse(() => ticketMessageSchema.parse(input));
        const res = await client.rpc('post_ticket_message', { p_ticket: v.ticketId, p_body: v.body });
        if (res.error) throw mapAttendanceError(res.error);
        return toTicketMessage(res.data as TicketMessageRow);
      },
      async close(input) {
        requireManagement();
        const v = parse(() => closeTicketSchema.parse(input));
        const res = await client.rpc('close_ticket', { p_ticket: v.id, p_note: v.note || null });
        if (res.error) throw mapAttendanceError(res.error);
        return toTicket(res.data as TicketRow);
      },
    },

    leave: {
      async request(input) {
        requireReady();
        const v = parse(() => leaveRequestSchema.parse(input));
        const res = await client.rpc('request_leave', { p_start: v.startDate, p_end: v.endDate, p_reason: v.reason, p_type: v.leaveType });
        if (res.error) throw mapAttendanceError(res.error);
        return toLeave(res.data as LeaveRow);
      },
      async listMine() {
        requireReady();
        return check<LeaveRow[]>(
          (await client.from('leave_requests').select(LEAVE_COLS).order('start_date', { ascending: false }).limit(100)) as never,
        ).map(toLeave);
      },
      async list(filter = {}) {
        requireManagement();
        let q = client.from('leave_requests')
          .select(`${LEAVE_COLS}, employee:profiles!leave_requests_employee_id_fkey(full_name), decider:profiles!leave_requests_decided_by_fkey(full_name)`);
        if (filter.status) q = q.eq('status', filter.status);
        return check<LeaveRow[]>((await q.order('start_date', { ascending: false }).limit(500)) as never).map(toLeave);
      },
      async decide(input) {
        requireManagement();
        const v = parse(() => decideCorrectionSchema.parse(input));
        const res = await client.rpc('decide_leave', { p_id: v.id, p_approve: v.approve, p_note: v.note ?? null });
        if (res.error) throw mapAttendanceError(res.error);
        return toLeave(res.data as LeaveRow);
      },
      async cancel(id) {
        requireReady();
        const res = await client.rpc('cancel_leave', { p_id: id });
        if (res.error) throw mapAttendanceError(res.error);
        return toLeave(res.data as LeaveRow);
      },
      async balance() {
        requireReady();
        const res = await client.rpc('my_leave_balance');
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as BalanceRow[]).map(toBalance);
      },
      async balances(year) {
        requireManagement();
        const res = await client.rpc('leave_balances', { p_year: year });
        if (res.error) throw mapAttendanceError(res.error);
        return (res.data as BalanceRow[]).map(toBalance);
      },
    },

    audit: {
      async list() {
        requireManagement();
        const rows = check<
          { id: string; created_at: string; actor_id: string | null; action: string; entity_type: string; entity_id: string | null; summary: string | null; actor: { full_name: string } | null }[]
        >(
          (await client.from('audit_logs')
            .select('id, created_at, actor_id, action, entity_type, entity_id, summary, actor:profiles(full_name)')
            .order('created_at', { ascending: false }).limit(500)) as never,
        );
        return rows.map<AuditEntry>((r) => ({
          id: r.id, at: r.created_at, actorId: r.actor_id ?? '', actorName: r.actor?.full_name ?? 'System',
          action: r.action, entityType: r.entity_type, entityId: r.entity_id, summary: r.summary ?? r.action,
        }));
      },
    },

    appErrors: {
      async report(input) {
        if (!session) return; // signed-out callers cannot report (no database function is open to them)
        try {
          await client.rpc('report_app_error', {
            p_app: input.app, p_message: input.message, p_stack: input.stack ?? null, p_screen: input.screen ?? null,
            p_app_version: input.appVersion ?? null, p_platform: input.platform ?? null,
          });
        } catch {
          // reporting must never break the app
        }
      },
      async list() {
        requireAdmin();
        const rows = check<
          { id: string; first_at: string; last_at: string; times: number; app: 'web' | 'phone'; app_version: string | null; platform: string | null;
            screen: string | null; message: string; stack: string | null; person: { full_name: string } | null }[]
        >(
          (await client.from('app_errors')
            .select('id, first_at, last_at, times, app, app_version, platform, screen, message, stack, person:profiles(full_name)')
            .order('last_at', { ascending: false }).limit(300)) as never,
        );
        return rows.map<AppErrorEntry>((r) => ({
          id: r.id, firstAt: r.first_at, lastAt: r.last_at, times: r.times, personName: r.person?.full_name ?? null, app: r.app,
          appVersion: r.app_version, platform: r.platform, screen: r.screen, message: r.message, stack: r.stack,
        }));
      },
    },

    employeeReports: {
      async submit(input) {
        const s = requireReady();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees write a daily report');
        const v = parse(() => dailyReportInputSchema.parse(input));
        const res = await client.rpc('submit_daily_report', { p_work: v.workDone, p_issues: v.issues, p_remarks: v.remarks });
        if (res.error) throw mapAttendanceError(res.error);
        const row = res.data as { id: string };
        const full = check<ReportRow>((await client.from('daily_reports').select(REPORT_COLS).eq('id', row.id).single()) as never);
        return toEmployeeReport(full);
      },
      async mine() {
        const s = requireReady();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees write a daily report');
        const rows = check<ReportRow[]>((await client.from('daily_reports').select(REPORT_COLS).order('report_date', { ascending: false }).limit(31)) as never);
        return rows.map(toEmployeeReport);
      },
      async listForDate(date) {
        requireManagement();
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ServiceError('VALIDATION', 'Choose a date');
        const rows = check<ReportRow[]>((await client.from('daily_reports')
          .select(`${REPORT_COLS}, employee:profiles!daily_reports_employee_id_fkey(full_name)`).eq('report_date', date).limit(1000)) as never);
        return rows.map(toEmployeeReport).sort((a, b) => (a.employeeName ?? '').localeCompare(b.employeeName ?? ''));
      },
      async addFile(input) {
        const s = requireReady();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only the employee adds files to their report');
        const size = input.data instanceof Blob ? input.data.size : input.data.byteLength;
        const bad = checkReportFile({ size, contentType: input.contentType });
        if (bad) throw new ServiceError('VALIDATION', bad);
        const type = input.contentType.toLowerCase();
        const path = `${input.reportId}/${photoId()}.${reportFileExtension(type)}`;
        const up = await client.storage.from('report-files').upload(path, input.data, { contentType: type === 'image/jpg' ? 'image/jpeg' : type, upsert: false });
        if (up.error) throw new ServiceError('FORBIDDEN', 'The file could not be uploaded. Check the connection, that it is today\'s report and that there are fewer than 5 files.');
        const res = await client.rpc('register_report_file', {
          p_report: input.reportId, p_path: path, p_name: cleanReportFileName(input.name, type), p_size: size, p_type: type,
        });
        if (res.error) {
          await client.storage.from('report-files').remove([path]); // never leave an unregistered file behind
          throw mapAttendanceError(res.error);
        }
        return toReportFile(res.data as ReportFileRow);
      },
      async removeFile(fileId) {
        requireReady();
        const res = await client.rpc('remove_report_file', { p_file: fileId });
        if (res.error) throw mapAttendanceError(res.error);
        await client.storage.from('report-files').remove([res.data as string]);
      },
      async fileUrl(path) {
        requireReady();
        const res = await client.storage.from('report-files').createSignedUrl(path, 600);
        if (res.error || !res.data?.signedUrl) throw new ServiceError('NOT_FOUND', 'File not found');
        return res.data.signedUrl;
      },
    },

    reports: {
      async daily(date) {
        requireReady();
        const res = await client.rpc('daily_work_report', { p_date: date });
        if (res.error) throw mapDbError(res.error);
        return (res.data as DailyRow[]).map(toDailyRow);
      },
      async monthly(month) {
        requireReady();
        const res = await client.rpc('monthly_work_report', { p_month: monthStart(month) });
        if (res.error) throw mapDbError(res.error);
        return (res.data as Record<string, unknown>[]).map((r) => camelRow<MonthlyReportRow>(r));
      },
      async checklistBreakdown(month) {
        requireReady();
        const rows = await allPages<Record<string, unknown>>((from, to) =>
          client.rpc('monthly_checklist_breakdown', { p_month: monthStart(month) }).order('full_name').order('missed', { ascending: false }).order('title').order('employee_id').order('item_id').range(from, to) as never);
        return rows.map((r) => camelRow<ChecklistBreakdownRow>(r));
      },
      async tasks(month) {
        requireReady();
        const rows = await allPages<Record<string, unknown>>((from, to) =>
          client.rpc('monthly_task_list', { p_month: monthStart(month) }).order('full_name').order('id').range(from, to) as never);
        return rows.map((r) => camelRow<MonthlyTaskRow>(r));
      },
      async taskLog(from, to) {
        requireManagement();
        const f = parse(() => isoDateSchema.parse(from));
        const t = parse(() => isoDateSchema.parse(to));
        if (t < f || Date.parse(t) - Date.parse(f) > 30 * 86_400_000) throw new ServiceError('VALIDATION', 'Choose at most 31 days');
        type Name = { full_name: string } | null;
        type Line = { id: string; employee_id: string; scheduled_date: string; title_snapshot: string; status: string; completed_at: string | null; source: string | null; extra: boolean | null; employee: Name; item: { recurrence_rule: { kind: string } } | null };
        type Once = { id: string; assignee_id: string; title: string; completed_at: string; assignee: Name };
        const lines = await allPages<Line>((a, b) => client.from('checklist_occurrences')
          .select('id, employee_id, scheduled_date, title_snapshot, status, completed_at, source, extra, employee:profiles!checklist_occurrences_employee_id_fkey(full_name), item:checklist_items(recurrence_rule)')
          .gte('scheduled_date', f).lte('scheduled_date', t).neq('status', 'waived').order('id').range(a, b) as never);
        const once = await allPages<Once>((a, b) => client.from('assigned_items')
          .select('id, assignee_id, title, completed_at, assignee:profiles!assigned_items_assignee_id_fkey(full_name)')
          .neq('kind', 'info').eq('status', 'done').gte('completed_at', `${f}T00:00:00+05:30`).lt('completed_at', `${addDays(t, 1)}T00:00:00+05:30`).order('id').range(a, b) as never);
        const kindOf = (r: Line): TaskLogRow['kind'] => (r.source === 'as_required' ? 'as_required' : r.item?.recurrence_rule.kind === 'monthly' ? 'monthly' : 'daily');
        return sortTaskLog([
          ...lines.filter((r) => r.status === 'completed' || (r.source !== 'as_required' && !r.extra)).map((r) => ({
            id: r.id, employeeId: r.employee_id, fullName: r.employee?.full_name ?? '', date: r.scheduled_date, title: r.title_snapshot, kind: kindOf(r), completedAt: r.completed_at,
          })),
          ...once.map((r) => ({
            id: r.id, employeeId: r.assignee_id, fullName: r.assignee?.full_name ?? '', date: istDate(new Date(r.completed_at)), title: r.title, kind: 'one_time' as const, completedAt: r.completed_at,
          })),
        ]);
      },
      async employeeDays(employeeId, from, to) {
        requireReady();
        const res = await client.rpc('employee_days', { p_employee: employeeId, p_from: from, p_to: to });
        if (res.error) throw mapDbError(res.error);
        return (res.data as DayRow[]).map(toDayHours);
      },
      async teamHours(from, to) {
        requireManagement();
        const rows = await allPages<DayRow & { employee_id: string; full_name: string }>((a, b) => client.rpc('team_hours', { p_from: from, p_to: to }).range(a, b) as never);
        return rows.map(toTeamDay);
      },
      async scorecardLevels() {
        requireManagement();
        const res = await client.from('scorecard_settings').select(SCORECARD_COLS).maybeSingle();
        // the scorecard works before the database update, with the starting levels
        if (res.error && NOT_THERE_YET.has(res.error.code)) return structuredClone(DEFAULT_SCORECARD_LEVELS);
        const row = check<ScorecardRow | null>(res as never);
        return row ? toScorecardLevels(row) : structuredClone(DEFAULT_SCORECARD_LEVELS);
      },
      async setScorecardLevels(input) {
        requireManagement();
        const v = parse(() => scorecardLevelsSchema.parse(input));
        const res = await client.rpc('set_scorecard_levels', {
          p_attendance_good: v.attendance.good, p_attendance_watch: v.attendance.watch, p_on_time_good: v.onTime.good, p_on_time_watch: v.onTime.watch,
          p_tasks_good: v.tasks.good, p_tasks_watch: v.tasks.watch, p_checklist_good: v.checklist.good, p_checklist_watch: v.checklist.watch,
          p_hours_good: v.hours.good, p_hours_watch: v.hours.watch,
        });
        if (res.error && NOT_THERE_YET.has(res.error.code)) throw new ServiceError('UNAVAILABLE', 'These levels cannot be changed until the database is updated');
        if (res.error) throw mapAttendanceError(res.error);
        return toScorecardLevels(res.data as ScorecardRow);
      },
    },
    passwordResets: {
      async list() {
        requireAdmin();
        const rows = check<{ id: string; employee_id: string; status: 'pending' | 'done' | 'dismissed'; requested_at: string; decided_at: string | null;
          profiles: { full_name: string; phone_e164: string } | null }[]>(
          (await client.from('password_reset_requests')
            .select('id, employee_id, status, requested_at, decided_at, profiles!password_reset_requests_employee_id_fkey(full_name, phone_e164)')
            .order('requested_at', { ascending: false }).limit(100)) as never);
        return rows.map((r) => ({
          id: r.id, employeeId: r.employee_id, employeeName: r.profiles?.full_name ?? 'Unknown', employeePhone: r.profiles?.phone_e164 ?? '',
          status: r.status, requestedAt: r.requested_at, decidedAt: r.decided_at,
        }));
      },
      async dismiss(id) {
        requireAdmin();
        const res = await client.rpc('dismiss_password_reset', { p_id: id });
        if (res.error) throw mapAttendanceError(res.error);
      },
    },

    notifications: {
      async listMine(filter = {}) {
        requireReady();
        const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
        let q = client.from('notifications')
          .select('id, title, body, kind, entity_id, flagged, read_at, created_at')
          .order('created_at', { ascending: false }).limit(limit);
        if (filter.flaggedOnly) q = q.eq('flagged', true);
        return check<NotificationRow[]>((await q) as never).map(toNotification);
      },
      async markRead(ids) {
        requireReady();
        const res = await client.rpc('mark_notifications_read', { p_ids: ids });
        if (res.error) throw mapAttendanceError(res.error);
        return Number(res.data ?? 0);
      },
      async registerPushToken(token, platform) {
        requireReady();
        const res = await client.rpc('register_push_token', { p_token: token, p_platform: platform });
        if (res.error) throw mapAttendanceError(res.error);
      },
      async unregisterPushToken(token) {
        const res = await client.rpc('unregister_push_token', { p_token: token });
        if (res.error) throw mapAttendanceError(res.error);
      },
      async dispatchPush() {
        // Best effort: the in-app list already has the notification; a missed push is picked up by the next call.
        try { await client.functions.invoke('push-dispatch', { body: {} }); } catch { /* ignore */ }
      },
    },

    schedules: {
      async listShifts() {
        requireReady();
        return check<ShiftRow[]>(await client.from('shifts').select(SHIFT_COLS).eq('is_active', true).order('start_time')).map(toShift);
      },
      async createShift(input) {
        requireManagement();
        const p = parse(() => shiftInputSchema.parse(input));
        return toShift(
          check<ShiftRow>(
            await client.from('shifts')
              .insert({ name: p.name, start_time: p.startTime, end_time: p.endTime, grace_minutes: p.graceMinutes, break_minutes: p.breakMinutes })
              .select(SHIFT_COLS).single(),
          ),
        );
      },
      async updateShift(id, input) {
        requireManagement();
        const p = parse(() => shiftInputSchema.parse(input));
        const rows = check<ShiftRow[]>(
          await client.from('shifts')
            .update({ name: p.name, start_time: p.startTime, end_time: p.endTime, grace_minutes: p.graceMinutes, break_minutes: p.breakMinutes })
            .eq('id', id).eq('is_active', true).select(SHIFT_COLS),
        );
        if (rows.length === 0) throw new ServiceError('NOT_FOUND', 'Shift not found');
        return toShift(rows[0]!);
      },
      async removeShift(id) {
        requireManagement();
        const today = istDate(new Date(now()));
        const [sched, over] = await Promise.all([
          client.from('employee_schedules').select('employee_id').eq('shift_id', id).or(`valid_to.is.null,valid_to.gte.${today}`),
          client.from('schedule_overrides').select('employee_id').eq('shift_id', id).gte('override_date', today),
        ]);
        const users = new Set([...check<{ employee_id: string }[]>(sched), ...check<{ employee_id: string }[]>(over)].map((r) => r.employee_id));
        if (users.size > 0) {
          throw new ServiceError('CONFLICT', `This shift is still used by ${users.size} ${users.size === 1 ? 'person' : 'people'}. Change their work days first`);
        }
        // never deleted: past attendance and schedules point at it
        const rows = check<{ id: string }[]>(await client.from('shifts').update({ is_active: false }).eq('id', id).eq('is_active', true).select('id'));
        if (rows.length === 0) throw new ServiceError('NOT_FOUND', 'Shift not found');
      },
      async setWeekly(employeeId, entries, validFrom) {
        requireManagement();
        parse(() => isoDateSchema.parse(validFrom));
        if (validFrom <= istDate(new Date(now()))) {
          throw new ServiceError('VALIDATION', 'A schedule change takes effect from tomorrow at the earliest');
        }
        const days = new Set<number>();
        for (const e of entries) {
          if (days.has(e.weekday)) throw new ServiceError('VALIDATION', 'Duplicate weekday');
          days.add(e.weekday);
        }
        const rows = check<WeeklyRow[]>(
          await client.rpc('set_weekly_schedule', { p_employee: employeeId, p_entries: entries, p_valid_from: validFrom }),
        );
        return rows.map(toWeekly);
      },
      async listWeekly(employeeId) {
        requireReady();
        return check<WeeklyRow[]>(
          await client.from('employee_schedules').select('employee_id, weekday, shift_id, valid_from, valid_to').eq('employee_id', employeeId),
        ).map(toWeekly);
      },
      async listHolidays() {
        requireReady();
        return check<{ holiday_date: string; name: string }[]>(
          await client.from('holidays').select('holiday_date, name').order('holiday_date'),
        ).map((r) => ({ date: r.holiday_date, name: r.name }));
      },
      async addHoliday(holiday) {
        requireManagement();
        const h = parse(() => holidaySchema.parse(holiday));
        const { error } = await client.from('holidays').insert({ holiday_date: h.date, name: h.name });
        if (error) {
          if (error.code === '23505') throw new ServiceError('CONFLICT', 'A holiday already exists on that date');
          throw mapDbError(error);
        }
        return h as Holiday;
      },
      async updateHoliday(date, holiday) {
        requireManagement();
        const h = parse(() => holidaySchema.parse(holiday));
        const { data, error } = await client.from('holidays').update({ holiday_date: h.date, name: h.name }).eq('holiday_date', date).select('holiday_date');
        if (error) {
          if (error.code === '23505') throw new ServiceError('CONFLICT', 'A holiday already exists on that date');
          throw mapDbError(error);
        }
        if (!data || data.length === 0) throw new ServiceError('NOT_FOUND', 'Holiday not found');
        return h as Holiday;
      },
      async removeHoliday(date) {
        requireManagement();
        const { error } = await client.from('holidays').delete().eq('holiday_date', date);
        if (error) throw mapDbError(error);
      },
      async listOverrides(employeeId) {
        requireReady();
        return check<OverrideRow[]>(
          await client.from('schedule_overrides').select('employee_id, override_date, is_off, shift_id').eq('employee_id', employeeId).order('override_date'),
        ).map(toOverride);
      },
      async setOverride(override) {
        requireManagement();
        const o = parse(() => scheduleOverrideSchema.parse(override));
        const { error } = await client.from('schedule_overrides').upsert(
          { employee_id: o.employeeId, override_date: o.date, is_off: o.isOff, shift_id: o.shiftId },
          { onConflict: 'employee_id,override_date' },
        );
        if (error) throw mapDbError(error);
        return o;
      },
      async removeOverride(employeeId, date) {
        requireManagement();
        const { error } = await client.from('schedule_overrides').delete().eq('employee_id', employeeId).eq('override_date', date);
        if (error) throw mapDbError(error);
      },
      async resolve(employeeId, date) {
        requireReady();
        parse(() => isoDateSchema.parse(date));
        const inputs = await loadScheduleInputs(employeeId);
        return resolveDay(date, { employeeId, ...inputs });
      },
      async listInputsFor(employeeIds) {
        requireReady();
        const ids = [...new Set(employeeIds)];
        const groups = chunk(ids, 100);
        const [w, o, h] = await Promise.all([
          Promise.all(groups.map((g) => allPages<WeeklyRow>((from, to) =>
            client.from('employee_schedules').select('employee_id, weekday, shift_id, valid_from, valid_to').in('employee_id', g)
              .order('employee_id').order('weekday').order('valid_from').range(from, to)))),
          Promise.all(groups.map((g) => allPages<OverrideRow>((from, to) =>
            client.from('schedule_overrides').select('employee_id, override_date, is_off, shift_id').in('employee_id', g)
              .order('override_date').order('employee_id').range(from, to)))),
          client.from('holidays').select('holiday_date, name').order('holiday_date'),
        ]);
        return {
          weekly: w.flat().map(toWeekly),
          overrides: o.flat().map(toOverride).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
          holidays: check<{ holiday_date: string; name: string }[]>(h).map((x) => ({ date: x.holiday_date, name: x.name })),
        };
      },
    },
  };
}
