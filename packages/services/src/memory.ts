import { CHECKOUT_NEEDS_INTERNET } from './offlineQueue';
import {
  employeeScheduleRowSchema,
  holidaySchema,
  isoDateSchema,
  passwordSchema,
  scheduleOverrideSchema,
  shiftInputSchema,
  workplaceInputSchema,
  createEmployeeSchema, accountEditSchema,
  normalisePhone,
  type EmployeeScheduleRow,
  type Holiday,
  type Profile,
  type ScheduleOverride,
  type AttendanceEvent,
  recordAttendanceSchema,
  decideCorrectionSchema,
  checklistItemInputSchema,
  assignedItemInputSchema, ownTaskSchema, ownDailyTaskSchema, assignedItemEditSchema,
  setFollowUpSchema,
  followUpTaskSchema,
  assignmentOptionsSchema,
  personTaskSchema,
  completeAssignedItemSchema,
  decideItemSchema,
  isItemActive,
  isItemUnfinished,
  itemBlocksCheckout,
  type AssignedItemEvent,
  type AssignedItem,
  type ItemMessage,
  type TaskPhoto,
  checkPhoto,
  checkReportFile,
  cleanReportFileName,
  dailyReportInputSchema,
  reportFileExtension,
  REPORT_KEEP_DAYS,
  REPORT_MAX_FILES,
  type EmployeeReport,
  type ReportFile,
  photoExtension,
  PHOTO_KEEP_DAYS,
  PHOTO_MAX_PER_TASK,
  postItemMessageSchema,
  type LeaveRequest,
  type OwnTaskRequest,
  leaveRequestSchema,
  LEAVE_NOTICE_DAYS,
  LEAVE_MAX_DAYS,
  type ChecklistItem,
  type ChecklistOccurrence,
  type CheckoutException,
  type AppNotification,
  type BlockedItem,
  type Shift,
  type Workplace,
  validationMessage,
  employeeDetailsSchema,
  optionalEmailSchema,
  departmentNameSchema,
  EMPTY_EMPLOYEE_DETAILS,
  type EmployeeDetails,
  type DailyReportRow,
  type MonthlyReportRow,
  type ChecklistBreakdownRow,
  type MonthlyTaskRow,
  monthStart,
  type TaskChange,
  type TaskSnapshot,
  type UpcomingMonthly,
  type PayRate,
  type PayAdjustment,
  type SalaryLine,
  type SalaryMonth,
  type MySalary,
  DEFAULT_ADJUSTMENT_PAISE,
  setPayRateSchema,
  paySettingsInputSchema,
  scorecardLevelsSchema,
  setPayCycleSchema,
  setPayNoticeSchema,
  raiseTicketSchema,
  ticketMessageSchema,
  closeTicketSchema,
  type Ticket,
  type TicketMessage,
  type PaySettings,
  type LeaveType,
  type LeaveBalance,
  raiseAdjustmentSchema,
  signPenaltySchema,
  refusePenaltySchema,
  sameName,
  decideDisputeSchema,
  cancelAdjustmentSchema,
  adjustmentCounts, type TaskLogRow
} from '@arna/validation';
import { ADMIN_ONLY_LOGIN, canManageAccount, canManageLogin, isManagement, type AppRole, isDeletedAccount, taskStartsToday } from '@arna/shared';
import {
  addDays, attendanceNotificationText, NEW_HIRE_NOTE, decideGps, earlyCheckoutNotificationText, istDate, isLate, isChecklistDue, resolveDay, shiftStartInstant,
  monthlyEffectiveDue, monthlyNominalOnOrAfter, formatRupees,
  DEFAULT_SCORECARD_LEVELS, type ScorecardLevels,
  dayHours, salaryMonthDays, penaltyStatement, payPeriodAt, payPeriodFromNow, payPeriodTitle, datesBetween, type PayCycle, type SalaryDay, type DayHours, type DayKind, type DayShift,
} from '@arna/business-logic';
import {
  ServiceError,
  type AppErrorEntry,
  type AuditEntry,
  type ProvisionEmployeeInput,
  type Services,
  type Session,
  type StatementPerson,
} from './types';
import { sortTaskLog } from './taskLog';

/**
 * In-memory Services for development, demos and tests. It enforces the same role rules the
 * real backend must enforce (RLS + Edge Functions), so the UI can be built and the rules
 * ported to pgTAP later. NOT for production: passwords are held in plain text in memory.
 */
const NOT_SAVED = 'Not saved. Check your phone settings and try again.';
const TIMES_FIXED = 'Check-in and check-out times cannot be changed';
const CHECKED_OUT = 'You have checked out. Check in again to update your tasks.';
const NOT_CHECKED_IN = 'Check in first to update your tasks.';

export interface MemoryOptions {
  /**
   * Seed demo data. true = demo accounts only (default); 'full' = accounts plus a sample
   * workplace, shift, weekly schedule and holidays; false = empty. DEMO ONLY.
   */
  seed?: boolean | 'full';
  idGen?: () => string;
  /** Temp-password generator, injectable for tests. */
  tempPassword?: () => string;
  /** Enforce TOTP MFA for Admin/Super User. Default false (unit tests); the apps turn it on. */
  requireMfa?: boolean;
  /** Clock, injectable for tests (ms since epoch). */
  now?: () => number;
  /** How old a check-in saved on the phone may be when it arrives (mirrors app_config offline_max_hours, 0046). Default 24. */
  offlineMaxHours?: number;
  /** Tasks can be changed only while checked in (0069). Tests of other task rules switch this off. */
  requireCheckIn?: boolean;
}

const MFA_MAX_FAILURES = 5;

/**
 * MOCK TOTP: a deterministic 6-digit code from secret + 30 s window. It is NOT RFC 6238 and must
 * be replaced by Supabase MFA. It exists so the enrol/verify flow can be built and tested.
 */
export function mockTotpCode(secret: string, nowMs: number, stepSeconds = 30): string {
  const counter = Math.floor(nowMs / 1000 / stepSeconds);
  let h = 2166136261;
  for (const c of `${secret}:${counter}`) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return String(h % 1_000_000).padStart(6, '0');
}

export const DEMO_ACCOUNTS = {
  admin: { phone: '+919000000001', password: 'Demo-Admin-1' },
  superUser: { phone: '+919000000002', password: 'Demo-Super-1' },
  employee: { phone: '+919000000003', password: 'Demo-Emp-1234' },
} as const;

const DEFAULT_ID_GEN = (() => {
  let n = 0;
  return () => `id-${++n}`;
})();

const randomTempPassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 10; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return `${out}-Ka7`; // guarantees symbol, uppercase, lowercase and digit; unique per call
};

type StoredAttendance = AttendanceEvent & { idempotencyKey: string };
const stripKey = ({ idempotencyKey: _k, ...rest }: StoredAttendance): AttendanceEvent => rest;

export function createInMemoryServices(opts: MemoryOptions = {}): Services {
  const newId = opts.idGen ?? DEFAULT_ID_GEN;
  const newTemp = opts.tempPassword ?? randomTempPassword;
  const now = opts.now ?? (() => Date.now());
  const requireMfa = opts.requireMfa ?? false;
  const mfaSecrets = new Map<string, string>(); // confirmed enrolments
  const pendingMfa = new Map<string, string>(); // enrolment started, not confirmed
  const mfaFailures = new Map<string, number>();

  const profiles = new Map<string, Profile>();
  const passwords = new Map<string, string>();
  const workplaces = new Map<string, Workplace>();
  const assignments = new Set<string>(); // `${employeeId}|${workplaceId}`
  const shifts = new Map<string, Shift>();
  const weekly: EmployeeScheduleRow[] = [];
  const holidays = new Map<string, Holiday>();
  const overrides: ScheduleOverride[] = [];
  const attendance: StoredAttendance[] = [];
  /** Demo staff who count as having worked here before (so the sample employee is never "new to the job"). */
  const seasoned = new Set<string>();
  const checklistItems = new Map<string, ChecklistItem>();
  type StoredAssignment = {
    id: string; itemId: string; employeeId: string; startsOn: string; endsOn: string | null; active: boolean;
    /** This person's own settings; null = the item's (0022). */
    recurrence: ChecklistItem['recurrence'] | null; targetTime: string | null; isRequired: boolean | null;
  };
  const assignedItems: AssignedItem[] = [];
  const itemMessages: ItemMessage[] = [];
  const itemEvents: AssignedItemEvent[] = [];
  const logItem = (x: AssignedItem, from: AssignedItem['status'] | null, actorId: string | null, note: string | null) => {
    itemEvents.push({ id: itemEvents.length + 1, itemId: x.id, actorId, actorName: actorId ? profiles.get(actorId)?.fullName ?? null : null,
      fromStatus: from, toStatus: x.status, note, at: new Date(now()).toISOString() });
  };
  /** The signed-in employee's own task (not information). */
  const ownTask = (id: string): AssignedItem => {
    const s = requireSession();
    if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees work on tasks');
    const found = assignedItems.find((i) => i.id === id);
    if (found) claim(found, s);
    const x = found?.assigneeId === s.profileId ? found : undefined;
    if (!x) throw new ServiceError('NOT_FOUND', 'Item not found');
    if (x.kind === 'info') throw new ServiceError('VALIDATION', 'Information is only read');
    return x;
  };
  // property requests (0057)
  const managers: { workplaceId: string; employeeId: string }[] = [];
  const activeManagers = (workplaceId: string) => managers.filter((x) => x.workplaceId === workplaceId && profiles.get(x.employeeId)?.isActive).map((x) => x.employeeId);
  const isTagged = (x: AssignedItem, profileId: string) => managers.some((p) => p.workplaceId === x.sourceWorkplaceId && p.employeeId === profileId);
  /** Mirrors can_see_item(): management, the assignee, and for a request its sender and (while untaken) everyone tagged. */
  const canSee = (x: AssignedItem, s: Session): boolean => isManagement(s.role) || x.assigneeId === s.profileId
    || (!!x.sourceWorkplaceId && (x.assignedById === s.profileId || (x.status === 'open' && isTagged(x, s.profileId))));
  /** A tagged person acting on an untaken request makes it theirs. */
  const claim = (x: AssignedItem, s: Session): void => {
    if (!x.sourceWorkplaceId || x.status !== 'open' || x.assignedById === s.profileId || !isTagged(x, s.profileId)) return;
    x.assigneeId = s.profileId; x.assigneeName = profiles.get(s.profileId)?.fullName ?? null; x.status = 'accepted';
    logItem(x, 'open', s.profileId, null);
    addNotice(x.assignedById, 'site_request_taken', x.id, `${x.assigneeName} is on it: ${x.title}`, 'Open the request to see replies.');
  };
  /** The property this person is checked in at now, when someone is tagged for it. */
  const requestSite = (profileId: string): Workplace | null => {
    const today = istDate(new Date(now()));
    const last = attendance.filter((e) => e.employeeId === profileId && e.istDate === today)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
    const w = last?.eventType === 'check_in' && last.workplaceId ? workplaces.get(last.workplaceId) : undefined;
    return w && (w.kind ?? 'property') === 'property' && activeManagers(w.id).length > 0 ? w : null;
  };
  const taskPhotos: TaskPhoto[] = [];
  const employeeReports: EmployeeReport[] = [];
  const leaves: LeaveRequest[] = [];
  const ownTasks: OwnTaskRequest[] = []; // mirror 0083
  const tickets: (Ticket & { closedById: string | null })[] = [];
  const ticketMessages: TicketMessage[] = [];
  // pay (0042)
  let levels: ScorecardLevels = structuredClone(DEFAULT_SCORECARD_LEVELS);
  const paySettings: PaySettings = { adjustmentPaise: DEFAULT_ADJUSTMENT_PAISE, dayBasis: 0, annualLeaveDays: 15, casualLeaveDays: null, sickLeaveDays: null, noticeEveryone: false, noticeTestPersonId: null };
  /** Pay periods by calendar month until someone changes the day (0085). */
  let payCycles: PayCycle[] = [{ effectiveFrom: '2000-01-01', startDay: 1 }];
  const payRates: (PayRate & { setById: string })[] = [];
  const payAdjustments: PayAdjustment[] = [];
  type SalaryRun = { id: string; month: string; end: string; status: 'final' | 'reopened'; finalisedById: string; finalisedAt: string; reopenedAt: string | null; reopenReason: string | null; days: Map<string, SalaryDay[]>; lines: SalaryLine[] };
  const salaryRuns: SalaryRun[] = [];
  const leaveDays = new Map<string, string[]>(); // leave id -> the day-off overrides it created (`${employeeId}|${date}`)
  const leavePaid = new Map<string, boolean>(); // `${employeeId}|${date}` -> paid from the allowance (0043)
  const remindersSent = new Set<string>(); // `${check-in id}:${2-hour slot}`
  const checklistAssignments: StoredAssignment[] = [];
  const occurrences: ChecklistOccurrence[] = [];
  const occurrenceAssignment = new Map<string, string>(); // occurrence id -> assignment id
  const exceptions: CheckoutException[] = [];
  type StoredNotification = AppNotification & { recipientId: string };
  const notifications: StoredNotification[] = [];
  const pushTokens = new Map<string, string>(); // token -> profile id
  /** Same as the 0014 trigger: one notification per active Admin/Super User for each check-in/out. */
  const notifyAttendance = (ev: AttendanceEvent) => {
    const text = attendanceNotificationText({
      employeeName: profiles.get(ev.employeeId)?.fullName ?? 'Employee', eventType: ev.eventType, occurredAt: ev.occurredAt,
      workplaceName: ev.workplaceId ? workplaces.get(ev.workplaceId)?.name ?? null : null, verification: ev.verification,
      distanceM: ev.distanceM, isLate: ev.isLate, shiftStart: ev.shiftStart, reason: ev.reason,
    });
    for (const p of profiles.values()) {
      if (p.role === 'employee' || !p.isActive || p.id === ev.employeeId) continue;
      notifications.push({ id: newId(), recipientId: p.id, kind: 'attendance', entityId: ev.id, readAt: null, createdAt: ev.occurredAt, ...text });
    }
  };
  let session: Session | null = null;
  const auditLog: AuditEntry[] = [];
  const appErrors: (Omit<AppErrorEntry, 'personName'> & { profileId: string })[] = [];

  /** Append an audit entry. Never include secrets (passwords, MFA keys) in `summary`. */
  const audit = (actorId: string, action: string, entityType: string, entityId: string | null, summary: string) => {
    const actor = profiles.get(actorId);
    auditLog.push({
      id: newId(), at: new Date(now()).toISOString(), actorId,
      actorName: actor?.fullName ?? 'Unknown', action, entityType, entityId, summary,
    });
  };

  let codeSeq = 0;
  const MAX_PASSWORD_RESETS_PER_MONTH = 5;
  /** Same as the database: E-001, E-002 ... skipping codes already used. */
  const nextCode = (): string => {
    for (;;) {
      const c = `E-${String(++codeSeq).padStart(3, '0')}`;
      if (![...details.values()].some((d) => d.employeeCode?.toLowerCase() === c.toLowerCase())) return c;
    }
  };
  const addProfile = (p: Omit<Profile, 'id'>, password: string) => {
    const profile = { ...p, id: newId(), createdAt: p.createdAt ?? new Date(now()).toISOString() };
    profiles.set(profile.id, profile);
    passwords.set(profile.id, password);
    if (profile.role === 'employee') details.set(profile.id, { ...EMPTY_EMPLOYEE_DETAILS, employeeCode: nextCode() });
    return profile;
  };


  const isWorkingDay = (employeeId: string, date: string) =>
    resolveDay(date, { employeeId, weekly, holidays: [...holidays.values()], overrides }).kind === 'working';
  /** Mirrors checklist_due_for() (0041): a monthly duty on a day off lands on the person's last working day before it. */
  const dueFor = (employeeId: string, rule: ChecklistItem['recurrence'], date: string): boolean =>
    rule.kind === 'monthly'
      ? monthlyEffectiveDue(monthlyNominalOnOrAfter(rule.day, date), (d) => isWorkingDay(employeeId, d)) === date
      : isChecklistDue(rule, date);
  /** Mirrors generate_checklist_occurrences(): only on a scheduled working day, idempotent per assignment and date. */
  /** An unticked "as required" item is never due and never missed. */
  const counts = (o: ChecklistOccurrence): boolean => o.source !== 'as_required' || o.status === 'completed';

  /** Mirrors 0068 and 0069: tasks can be changed only while checked in. */
  function assertDayOpen(profileId: string): void {
    const today = istDate(new Date(now()));
    const last = attendance.reduce<(typeof attendance)[number] | undefined>((found, e) => (e.employeeId === profileId && e.istDate === today ? e : found), undefined);
    if (last?.eventType === 'check_out') throw new ServiceError('CONFLICT', CHECKED_OUT);
    if (!last && opts.requireCheckIn !== false) throw new ServiceError('CONFLICT', NOT_CHECKED_IN);
  }

  function completeLine(occurrenceId: string, done: boolean): ChecklistOccurrence {
    const s = requireSession();
    if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees complete checklist items');
    const o = occurrences.find((x) => x.id === occurrenceId && x.employeeId === s.profileId);
    if (!o) throw new ServiceError('NOT_FOUND', 'Item not found');
    const today = istDate(new Date(now()));
    if (o.date !== today) throw new ServiceError('CONFLICT', "Only today's items can be changed");
    if (o.status === 'waived') throw new ServiceError('CONFLICT', 'This item was waived by management');
    if (done) {
      if (o.status !== 'completed') { assertDayOpen(s.profileId); o.status = 'completed'; o.completedAt = new Date(now()).toISOString(); o.stepsDone = [...(o.steps ?? [])]; }
    } else if (o.status === 'completed') {
      assertDayOpen(s.profileId);
      o.status = 'pending'; o.completedAt = null; o.stepsDone = [];
    }
    return clone(o);
  }

  const taskChanges: (TaskChange & { employeeId: string })[] = [];
  const snapshot = (i: ChecklistItem, a: { recurrence: ChecklistItem['recurrence'] | null; targetTime: string | null; isRequired: boolean | null }): TaskSnapshot => ({
    title: i.title, instructions: i.instructions, steps: i.steps ?? [], recurrence: a.recurrence ?? i.recurrence,
    targetTime: a.targetTime ?? i.targetTime, isRequired: a.isRequired ?? i.isRequired,
  });
  const recordChange = (employeeId: string, actorId: string, action: TaskChange['action'], before: TaskSnapshot | null, after: TaskSnapshot | null, effectiveOn: string) => {
    taskChanges.push({ id: newId(), employeeId, at: new Date(now()).toISOString(), actorName: profiles.get(actorId)?.fullName ?? 'System', action, before, after, effectiveOn });
  };
  const generateChecklist = (employeeId: string, date: string): number => {
    const day = resolveDay(date, { employeeId, weekly, holidays: [...holidays.values()], overrides });
    if (day.kind !== 'working') return 0;
    let made = 0;
    for (const a of checklistAssignments) {
      if (a.employeeId !== employeeId || a.startsOn > date || (a.endsOn !== null && a.endsOn < date)) continue;
      if (!a.active && a.endsOn === null) continue;
      const item = checklistItems.get(a.itemId);
      const rule = a.recurrence ?? item?.recurrence;
      if (!item || !rule || item.status !== 'active' || !dueFor(employeeId, rule, date)) continue;
      if (occurrences.some((o) => occurrenceAssignment.get(o.id) === a.id && o.date === date)) continue;
      if (rule.kind === 'monthly') {
        // already on another day of the same due window (ticked early, then the due day moved)
        const nominal = monthlyNominalOnOrAfter(rule.day, date);
        if (occurrences.some((o) => occurrenceAssignment.get(o.id) === a.id && o.date >= addDays(nominal, -7) && o.date <= nominal && (!o.extra || o.status === 'completed'))) continue;
        if (occurrences.some((o) => occurrenceAssignment.get(o.id) === a.id && o.extra && o.status === 'completed' && o.date <= nominal && o.date.slice(0, 7) === nominal.slice(0, 7))) continue;
      }
      const o: ChecklistOccurrence = {
        id: newId(), itemId: item.id, employeeId, employeeName: profiles.get(employeeId)?.fullName ?? null, date,
        title: item.title, isRequired: a.isRequired ?? item.isRequired, targetTime: a.targetTime ?? item.targetTime, status: 'pending', completedAt: null,
        instructions: item.instructions, steps: [...(item.steps ?? [])], stepsDone: [],
        source: rule.kind === 'monthly' ? 'monthly' : 'schedule',
      };
      occurrences.push(o);
      occurrenceAssignment.set(o.id, a.id);
      made++;
    }
    // the monthly task day: on the 15th every other monthly task gets an optional line too
    if (date.endsWith('-15')) {
      for (const a of checklistAssignments) {
        if (a.employeeId !== employeeId || a.startsOn > date || (a.endsOn !== null && a.endsOn < date) || (!a.active && a.endsOn === null)) continue;
        const item = checklistItems.get(a.itemId);
        if (item?.status !== 'active' || (a.recurrence ?? item.recurrence).kind !== 'monthly') continue;
        if (occurrences.some((o) => occurrenceAssignment.get(o.id) === a.id && (o.date === date || (o.status === 'completed' && o.date.slice(0, 7) === date.slice(0, 7))))) continue;
        const o: ChecklistOccurrence = {
          id: newId(), itemId: item.id, employeeId, employeeName: profiles.get(employeeId)?.fullName ?? null, date,
          title: item.title, isRequired: false, targetTime: a.targetTime ?? item.targetTime, status: 'pending', completedAt: null, source: 'as_required', extra: true,
          instructions: item.instructions, steps: [...(item.steps ?? [])], stepsDone: [],
        };
        occurrences.push(o);
        occurrenceAssignment.set(o.id, a.id);
        made++;
      }
    }
    return made;
  };


  /** Mirrors upcoming_monthly_for() (0041): monthly duties due after today and within 7 days. */
  const upcomingMonthlyFor = (employeeId: string, today: string) => {
    const out: { a: StoredAssignment; item: ChecklistItem; due: string; occ: ChecklistOccurrence | undefined }[] = [];
    for (const a of checklistAssignments) {
      if (a.employeeId !== employeeId) continue;
      const item = checklistItems.get(a.itemId);
      // a person's own task follows the next-day rule here too
      if (item?.ownerId ? a.startsOn > today || !(a.active || a.endsOn === today) : !a.active) continue;
      const rule = a.recurrence ?? item?.recurrence;
      if (item?.status !== 'active' || rule?.kind !== 'monthly') continue;
      const nominal = monthlyNominalOnOrAfter(rule.day, addDays(today, 1));
      const due = monthlyEffectiveDue(nominal, (d) => isWorkingDay(employeeId, d));
      if (!due || due <= today || due > addDays(today, 7) || a.startsOn > due || (a.endsOn !== null && a.endsOn < due && a.endsOn !== today)) continue;
      const inWindow = occurrences.filter((o) => occurrenceAssignment.get(o.id) === a.id && o.date >= addDays(nominal, -7) && o.date <= nominal)
        .sort((x, y) => Number(y.status === 'completed') - Number(x.status === 'completed') || y.date.localeCompare(x.date));
      const occ = inWindow[0];
      out.push({ a, item, due, occ });
    }
    return out.sort((x, y) => x.due.localeCompare(y.due) || x.item.title.localeCompare(y.item.title));
  };
  const toUpcoming = (u: ReturnType<typeof upcomingMonthlyFor>[number]): UpcomingMonthly => ({
    itemId: u.item.id, title: u.item.title, dueDate: u.due, isRequired: u.a.isRequired ?? u.item.isRequired,
    targetTime: u.a.targetTime ?? u.item.targetTime, status: u.occ?.status ?? 'pending',
  });
  /** Mirrors my_all_tasks() (0081). */
  const myAssignments = (employeeId: string, today: string) => checklistAssignments.flatMap((a) => {
    const item = checklistItems.get(a.itemId);
    if (a.employeeId !== employeeId || !a.active || item?.status !== 'active' || a.startsOn > today || (a.endsOn !== null && a.endsOn < today)) return [];
    return [{ a, item, rule: a.recurrence ?? item.recurrence }];
  });
  /** This month's line for a monthly task, today's for any other. */
  const myTaskLine = (employeeId: string, a: StoredAssignment, rule: ChecklistItem['recurrence'], today: string) => {
    let due: string | null = null;
    let from = today;
    let to = today;
    if (rule.kind === 'monthly') {
      const first = `${today.slice(0, 7)}-01`;
      const nominal = monthlyNominalOnOrAfter(rule.day, first);
      due = monthlyEffectiveDue(nominal, (d) => isWorkingDay(employeeId, d)) ?? nominal;
      from = due < first ? due : first;
      to = `${today.slice(0, 7)}-31`;
    }
    const occ = occurrences.filter((o) => occurrenceAssignment.get(o.id) === a.id && o.date >= from && o.date <= to)
      .sort((x, y) => Number(y.status === 'completed') - Number(x.status === 'completed') || Number(x.extra ?? false) - Number(y.extra ?? false) || y.date.localeCompare(x.date))[0];
    return { due, occ };
  };

  /** Mirrors notify_monthly_due() (0041, pg_cron): once a day inside work hours, from 7 days before, until ticked. */
  const monthlySent = new Set<string>();
  const createMonthlyReminders = () => {
    const nowMs = now();
    const today = istDate(new Date(nowMs));
    for (const p of profiles.values()) {
      if (p.role !== 'employee' || !p.isActive || !inWorkWindow(p.id, nowMs)) continue;
      for (const u of upcomingMonthlyFor(p.id, today)) {
        if ((u.occ?.status ?? 'pending') !== 'pending') continue;
        const key = `${u.a.id}:${u.due}:${today}`;
        if (monthlySent.has(key)) continue;
        monthlySent.add(key);
        const left = Math.round((Date.parse(`${u.due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
        notifications.push({ id: newId(), recipientId: p.id, kind: 'monthly_due', entityId: u.item.id, flagged: false, readAt: null, createdAt: new Date(nowMs).toISOString(),
          title: `Monthly task due ${u.due}: ${u.item.title}`,
          body: `"${u.item.title}" is due on ${u.due} (${left === 1 ? 'tomorrow' : `in ${left} days`}). You can tick it done early from your list.` });
      }
    }
  };

  /** What a person still has to do today: pending checklist items, open tasks/follow-ups due today or earlier, unread information. */
  const pendingThings = (employeeId: string, today: string): string[] => [
    ...occurrences.filter((o) => o.employeeId === employeeId && o.date === today && o.status === 'pending').map((o) => o.title).sort((a, b) => a.localeCompare(b)),
    ...assignedItems
      .filter((x) => x.assigneeId === employeeId && !x.sourceWorkplaceId && isItemActive(x.status) && (x.dueDate === null || x.dueDate <= today))
      .sort((a, b) => Number(a.kind === 'info') - Number(b.kind === 'info') || a.title.localeCompare(b.title))
      .map((x) => x.title),
  ];
  /** Mirrors in_work_window() (0034): inside today's shift, from 15 minutes before it starts until it ends. */
  const inWorkWindow = (employeeId: string, atMs: number): boolean => {
    const date = istDate(new Date(atMs));
    const day = resolveDay(date, { employeeId, weekly, holidays: [...holidays.values()], overrides });
    if (day.kind !== 'working') return false;
    const shift = shifts.get(day.shiftId);
    if (!shift) return false;
    const ist = new Date(atMs + 330 * 60_000);
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const toMins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    return mins >= toMins(shift.startTime) - 15 && mins <= toMins(shift.endTime);
  };
  /** Mirrors create_due_reminders() (0034, pg_cron every 5 minutes): a check-in prompt every 2 hours after check-in,
   *  only inside the person's own work hours, only while something is left. */
  const createDueReminders = () => {
    const nowMs = now();
    const today = istDate(new Date(nowMs));
    for (const p of profiles.values()) {
      if (p.role !== 'employee' || !p.isActive) continue;
      const todays = attendance.filter((e) => e.employeeId === p.id && e.istDate === today);
      const last = todays.at(-1);
      if (!last || last.eventType !== 'check_in') continue;
      const elapsed = nowMs - Date.parse(last.occurredAt);
      if (elapsed < 2 * 3_600_000) continue;
      const slot = Math.floor(elapsed / (2 * 3_600_000));
      const key = `${last.id}:${slot}`;
      if (remindersSent.has(key)) continue;
      if (!inWorkWindow(p.id, nowMs)) continue;
      generateChecklist(p.id, today);
      const things = pendingThings(p.id, today);
      if (things.length === 0) continue;
      remindersSent.add(key);
      notifications.push({
        id: newId(), recipientId: p.id, kind: 'reminder', entityId: last.id, flagged: false, readAt: null,
        createdAt: new Date(nowMs).toISOString(),
        title: `Quick check-in: ${things.length === 1 ? '1 thing left' : `${things.length} things left`}`,
        body: ('Open your list and tick what you have done. Left: ' + things.slice(0, 5).join(', ')
          + (things.length > 5 ? ` and ${things.length - 5} more` : '')).slice(0, 300),
      });
    }
  };
  /** Mirrors notify_task_followups() (0037, pg_cron every 5 minutes): a heads-up the day before a deadline, "due today",
   *  and up to N overdue reminders, only inside the person's own work hours, at most 5 a day per person. Management is told
   *  once when a task goes overdue. */
  const followupsSent = new Set<string>();
  const followupDayCount = new Map<string, number>();
  const overdueCount = new Map<string, number>(); // overdue reminders already sent per task
  const MAX_FOLLOWUPS_PER_DAY = 5;
  const createTaskFollowups = () => {
    const nowMs = now();
    const today = istDate(new Date(nowMs));
    const dayNumber = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);
    const ordered = [...assignedItems].sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || a.createdAt.localeCompare(b.createdAt));
    for (const x of ordered) {
      if (x.kind === 'info' || !x.dueDate || !x.followUpEnabled || !isItemActive(x.status)) continue;
      const p = profiles.get(x.assigneeId);
      if (!p || p.role !== 'employee' || !p.isActive || !inWorkWindow(p.id, nowMs)) continue;
      const left = dayNumber(x.dueDate) - dayNumber(today);
      const late = -left;
      const overdueSent = overdueCount.get(x.id) ?? 0;
      const stage = left === 1 ? 'soon' : left === 0 ? 'today' : late >= 1 && overdueSent < x.maxOverdueReminders ? 'overdue' : null;
      if (stage) {
        const key = `${x.id}:${stage}:${today}`;
        const dayKey = `${p.id}:${today}`;
        if (!followupsSent.has(key) && (followupDayCount.get(dayKey) ?? 0) < MAX_FOLLOWUPS_PER_DAY) {
          followupsSent.add(key);
          if (stage === 'overdue') overdueCount.set(x.id, overdueSent + 1);
          followupDayCount.set(dayKey, (followupDayCount.get(dayKey) ?? 0) + 1);
          const title = stage === 'soon' ? `Due tomorrow: ${x.title}` : stage === 'today' ? `Due today: ${x.title}` : `Overdue: ${x.title}`;
          const body = stage === 'overdue' ? `"${x.title}" was due ${x.dueDate}. Open it and finish it, or write why not.`
            : `"${x.title}" is due ${x.dueDate}.`;
          notifications.push({ id: newId(), recipientId: p.id, kind: 'task_followup', entityId: x.id, flagged: false, readAt: null, createdAt: new Date(nowMs).toISOString(), title, body });
        }
      }
      if (late >= 1 && !followupsSent.has(`${x.id}:esc`)) {
        followupsSent.add(`${x.id}:esc`);
        for (const m of profiles.values()) {
          if ((m.role === 'admin' || m.role === 'super_user') && m.isActive) {
            notifications.push({ id: newId(), recipientId: m.id, kind: 'task_overdue', entityId: x.id, flagged: true, readAt: null, createdAt: new Date(nowMs).toISOString(),
              title: `Overdue: ${x.title}`, body: `${p.fullName} has not finished "${x.title}" (due ${x.dueDate}).` });
          }
        }
      }
    }
  };
  type StoredResetRequest = { id: string; employeeId: string; status: 'pending' | 'done' | 'dismissed'; requestedAt: string; decidedAt: string | null };
  const resetRequests: StoredResetRequest[] = [];
  const addNotice = (recipientId: string, kind: string, entityId: string, title: string, body: string) => {
    notifications.push({ id: newId(), recipientId, kind, entityId, flagged: false, readAt: null, createdAt: new Date(now()).toISOString(), title, body });
  };


  // ---------- work reports (mirror 0033) ----------
  const istDay = (iso: string | null) => (iso ? istDate(new Date(iso)) : null);
  const istHhmm = (iso: string) => { const d = new Date(Date.parse(iso) + 330 * 60_000); return d.toISOString().slice(11, 16); };
  const monthEnd = (m0: string) => { const d = new Date(`${m0}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
  const checkReportMonth = (month: string) => {
    if (typeof month !== 'string' || !/^\d{4}-\d{2}/.test(month)) throw new ServiceError('VALIDATION', 'Choose a month in the last year');
    const today = istDate(new Date(now()));
    const m0 = monthStart(month);
    const earliest = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 13, 1)).toISOString().slice(0, 10);
    if (Number.isNaN(Date.parse(m0)) || m0 > today || m0 < earliest) throw new ServiceError('VALIDATION', 'Choose a month in the last year');
    return { m0, m1: monthEnd(m0), today };
  };
  /** Mirrors fill_checklist_days(): make lists for past working days nobody opened (last 62 days). */
  const fillChecklistDays = (from: string, to: string) => {
    const today = istDate(new Date(now()));
    const start = from > addDays(today, -62) ? from : addDays(today, -62);
    const end = to < today ? to : today;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      for (const p of profiles.values()) if (p.role === 'employee' && p.isActive) generateChecklist(p.id, d);
    }
  };
  const leaveOverrideKeys = () => new Set([...leaveDays.values()].flat());
  /** Mirrors work_day_rows(). */
  type WorkDayRow = Omit<DailyReportRow, 'fullName' | 'employeeCode' | 'department'> & { reportDate: string };
  const workDayRows = (from: string, to: string): WorkDayRow[] => {
    const onLeave = leaveOverrideKeys();
    const rows: WorkDayRow[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      for (const p of profiles.values()) {
        if (p.role !== 'employee' || !p.isActive) continue;
        const day = resolveDay(d, { employeeId: p.id, weekly, holidays: [...holidays.values()], overrides });
        const shift = day.kind === 'working' ? shifts.get(day.shiftId) ?? null : null;
        const dayKind: DailyReportRow['dayKind'] = shift ? 'working'
          : onLeave.has(`${p.id}|${d}`) ? 'leave'
          : [...holidays.values()].some((h) => h.date === d) ? 'holiday' : 'off';
        const ev = attendance.filter((e) => e.employeeId === p.id && e.istDate === d);
        const ins = ev.filter((e) => e.eventType === 'check_in');
        const outs = ev.filter((e) => e.eventType === 'check_out');
        const byTime = (a: string, b: string) => Date.parse(a) - Date.parse(b);
        const firstIn = ins.map((e) => e.occurredAt).sort(byTime)[0] ?? null;
        const lastOut = outs.map((e) => e.occurredAt).sort(byTime).at(-1) ?? null;
        const isLateDay = ins.some((e) => e.isLate);
        const checkoutNote = [...outs].reverse().find((e) => e.note)?.note ?? null;
        const sentLater = ev.some((e) => e.recordedOffline);
        const occ = occurrences.filter((o) => o.employeeId === p.id && o.date === d && o.status !== 'waived' && counts(o));
        const doneOnDay = (o: ChecklistOccurrence) => o.status === 'completed' && (istDay(o.completedAt) ?? '') <= d;
        const doneLater = (o: ChecklistOccurrence) => o.status === 'completed' && (istDay(o.completedAt) ?? '') > d;
        const cDone = occ.filter(doneOnDay).length;
        const cLate = occ.filter(doneLater).length;
        const cOnTime = occ.filter((o) => doneOnDay(o) && (o.targetTime === null || istHhmm(o.completedAt!) <= o.targetTime)).length;
        const tasks = assignedItems.filter((i) => i.assigneeId === p.id && !i.sourceWorkplaceId && i.kind !== 'info' && i.status !== 'cancelled' && i.dueDate === d);
        const taskDone = (i: AssignedItem) => (i.status === 'done' && (istDay(i.completedAt) ?? '') <= d) || (i.status === 'submitted' && (istDay(i.submittedAt) ?? '') <= d);
        const tDone = tasks.filter(taskDone).length;
        const missed = [
          ...occ.filter((o) => o.status === 'pending' || doneLater(o)).map((o) => o.title).sort((a, b) => a.localeCompare(b)),
          ...tasks.filter((i) => !taskDone(i)).map((i) => i.title).sort((a, b) => a.localeCompare(b)),
        ];
        const due = occ.length + tasks.length;
        const done = cDone + tDone;
        const status: DailyReportRow['status'] = !firstIn && dayKind !== 'working' ? dayKind
          : !firstIn ? (d === istDate(new Date(now())) && shift && (shift.endTime < shift.startTime || istHhmm(new Date(now()).toISOString()) <= shift.endTime.slice(0, 5)) ? 'not_in_yet' : 'absent')
          : due === 0 ? 'no_duties' : done === due ? 'complete' : done === 0 ? 'not_done' : 'partial';
        rows.push({
          employeeId: p.id, reportDate: d, shiftName: shift?.name ?? null, shiftStart: shift?.startTime ?? null, shiftEnd: shift?.endTime ?? null,
          dayKind, firstIn, lastOut, isLate: isLateDay, checkoutNote, sentLater, checklistDue: occ.length, checklistDone: cDone, checklistDoneLate: cLate,
          checklistOnTime: cOnTime, tasksDue: tasks.length, tasksDone: tDone, missed, status,
        });
      }
    }
    return rows;
  };
  const who = (id: string) => {
    const det = details.get(id);
    return { fullName: profiles.get(id)?.fullName ?? '', employeeCode: det?.employeeCode ?? null, department: det?.department ?? null };
  };
  const STATUS_ORDER = ['absent', 'not_in_yet', 'not_done', 'partial', 'complete', 'no_duties'];

  // ---------- pay helpers (mirror 0042) ----------
  const monthEndOf = (m0: string) => { const d = new Date(`${monthStart(m0)}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
  const periodAt = (date: string) => payPeriodAt(payCycles, date);
  const periodEndOf = (m0: string) => periodAt(m0).end;
  /** "14 Jan", or "14 Jan 2027": the words set_pay_cycle() writes. */
  const shortDay = (d: string, year = false) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(new Date(`${d}T00:00:00Z`)).replace('Sept', 'Sep');
  const finalRunAt = (date: string) => salaryRuns.find((r) => r.status === 'final' && r.month <= date && r.end >= date);
  const payLock = (date: string) => {
    const r = finalRunAt(date);
    if (!r) return;
    const staff = session?.role === 'employee'; // staff do not see the pay dates
    throw new ServiceError('CONFLICT', `Salary for ${staff ? payPeriodTitle(monthStart(date), monthEndOf(date)) : payPeriodTitle(r.month, r.end)} is finalised. Reopen it first.`);
  };
  /** Any day, or YYYY-MM for the 1st. Gives the first day of the pay period it is in. */
  const checkSalaryMonth = (date: string): string => {
    const bad = () => new ServiceError('VALIDATION', 'Choose a month in the last two years');
    if (typeof date !== 'string' || !/^\d{4}-\d{2}(-\d{2})?$/.test(date)) throw bad();
    const day = date.length === 7 ? `${date}-01` : date;
    const today = istDate(new Date(now()));
    const earliest = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 26, Number(today.slice(8, 10)))).toISOString().slice(0, 10);
    if (Number.isNaN(Date.parse(day)) || day < earliest) throw bad();
    const m0 = periodAt(day).start;
    if (m0 > today) throw bad();
    return m0;
  };
  // ---------- hours and leave (mirror 0043) ----------
  const leaveSplit = () => paySettings.casualLeaveDays !== null && paySettings.sickLeaveDays !== null;
  const leaveAllowance = (t: LeaveType) => (leaveSplit() ? (t === 'sick' ? paySettings.sickLeaveDays! : paySettings.casualLeaveDays!) : paySettings.annualLeaveDays);
  /** Approved leave on a day: its kind and whether that day is paid. */
  const leaveOn = (employeeId: string, date: string): { type: LeaveType; paid: boolean } | null => {
    const key = `${employeeId}|${date}`;
    for (const [id, keys] of leaveDays) {
      if (!keys.includes(key)) continue;
      const l = leaves.find((x) => x.id === id);
      if (l?.status === 'approved') return { type: l.leaveType, paid: leavePaid.get(key) ?? true };
    }
    return null;
  };
  const leaveUsed = (employeeId: string, year: string, t: LeaveType) => {
    let n = 0;
    for (const [id, keys] of leaveDays) {
      const l = leaves.find((x) => x.id === id);
      if (l?.status !== 'approved' || (leaveSplit() && l.leaveType !== t)) continue;
      n += keys.filter((k) => k.startsWith(`${employeeId}|${year}`) && leavePaid.get(k)).length;
    }
    return n;
  };
  const balancesFor = (employeeId: string, year: string): LeaveBalance[] =>
    (leaveSplit() ? (['casual', 'sick'] as const) : (['any'] as const)).map((t) => {
      const kind: LeaveType = t === 'any' ? 'casual' : t;
      const used = leaveUsed(employeeId, year, kind);
      return { leaveType: t, allowance: leaveAllowance(kind), used, remaining: Math.max(0, leaveAllowance(kind) - used) };
    });
  /** Mirrors attendance_days() (0043): one row per date. */
  const daysFor = (employeeId: string, from: string, to: string): DayHours[] => {
    const out: DayHours[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const lv = leaveOn(employeeId, date);
      const ov = overrides.find((o) => o.employeeId === employeeId && o.date === date);
      let kind: DayKind;
      let shift: DayShift | null = null;
      if (lv) kind = 'leave';
      else if (!ov && holidays.has(date)) kind = 'holiday';
      else {
        const r = resolveDay(date, { employeeId, weekly, holidays: [...holidays.values()], overrides });
        const sh = r.kind === 'working' ? shifts.get(r.shiftId) : undefined;
        if (sh) { kind = 'working'; shift = { startTime: sh.startTime, endTime: sh.endTime, graceMinutes: sh.graceMinutes, breakMinutes: sh.breakMinutes }; }
        else kind = 'off';
      }
      const events = attendance.filter((e) => e.employeeId === employeeId && e.istDate === date && e.reviewOutcome !== 'rejected')
        .map((e) => ({ eventType: e.eventType, occurredAt: e.occurredAt, isCorrection: e.verification === 'manual_correction', graceMinutes: e.graceMinutes,
          isAutomatic: e.verification === 'automatic', isFirstEver: (e.reason ?? '').includes('New to the job') }));
      out.push(dayHours({ date, kind, shift, leaveType: lv?.type ?? null, leavePaid: lv?.paid ?? null, events }));
    }
    return out;
  };
  /** Mirrors salary_day_rows() (0082): the month, day by day, up to today. */
  const salaryDaysFor = (employeeId: string, m0: string) => {
    const today = istDate(new Date(now()));
    const { end: m1, fullDays } = periodAt(m0);
    const created = istDate(new Date(profiles.get(employeeId)?.createdAt ?? 0));
    return salaryMonthDays({
      dates: datesBetween(m0, m1), fullDays, today, created, started: details.get(employeeId)?.joinedOn ?? created, dayBasis: paySettings.dayBasis,
      hours: daysFor(employeeId, m0, m1 < today ? m1 : today), rates: payRates.filter((r) => r.employeeId === employeeId),
    });
  };
  /** Mirrors salary_lines_for() (0082): each line is the sum of its days. */
  const salaryLinesFor = (m0: string): SalaryLine[] => {
    const today = istDate(new Date(now()));
    const { end: m1, fullDays } = periodAt(m0);
    const upto = m1 < today ? m1 : today;
    const lines: SalaryLine[] = [];
    for (const p of profiles.values()) {
      if (p.role !== 'employee') continue;
      const hasEvents = attendance.some((e) => e.employeeId === p.id && e.istDate >= m0 && e.istDate <= m1);
      const adj = payAdjustments.filter((x) => x.employeeId === p.id && x.workDate >= m0 && x.workDate <= m1);
      if (!p.isActive && !hasEvents && adj.length === 0) continue;
      const { days: all, monthPaise, basis, amountPaise } = salaryDaysFor(p.id, m0);
      const days = all.filter((d) => d.date <= upto);
      const count = (...kinds: SalaryDay['kind'][]) => days.filter((d) => kinds.includes(d.kind)).length;
      const moved = days.reduce((t, d) => t + d.changePaise, 0);
      const deductionPaise = basis === 'monthly' ? 0 - moved : 0;
      const basePaise = monthPaise + moved;
      // days this line does not pay: worked with no pay set, or on the other basis
      const missingRateDays = days.filter((d) => (basis !== 'monthly' && d.workedMinutes > 0 && d.basis === null)
        || (d.kind !== 'before_start' && d.basis !== null && d.basis !== basis && (basis === 'monthly' || d.workedMinutes > 0))).length;
      const counted = adj.filter((x) => adjustmentCounts(x));
      const inc = counted.filter((x) => x.kind === 'incentive');
      const pen = counted.filter((x) => x.kind === 'penalty');
      const incentivePaise = inc.reduce((t, x) => t + x.amountPaise, 0);
      const penaltyPaise = pen.reduce((t, x) => t + x.amountPaise, 0);
      lines.push({
        employeeId: p.id, fullName: p.fullName, employeeCode: details.get(p.id)?.employeeCode ?? null,
        basis, amountPaise, dayBasis: paySettings.dayBasis === 0 ? fullDays : paySettings.dayBasis,
        daysPresent: days.filter((d) => d.firstIn !== null).length, absentDays: count('absent'),
        paidLeaveDays: count('paid_leave'), unpaidLeaveDays: count('unpaid_leave'), unpaidDays: count('absent', 'unpaid_leave', 'before_start'), halfDays: count('half_day'),
        lateDays: days.filter((d) => d.lateIn).length,
        workedMinutes: days.reduce((t, d) => t + d.workedMinutes, 0), overtimeMinutes: days.reduce((t, d) => t + d.overtimeMinutes, 0),
        openSessions: days.filter((d) => d.openSession && d.date < today).length,
        missingRateDays, rateChanges: payRates.filter((r) => r.employeeId === p.id && r.effectiveFrom > m0 && r.effectiveFrom <= upto).length,
        deductionPaise, basePaise, incentivePaise, incentives: inc.length, penaltyPaise, penalties: pen.length,
        pendingPenalties: adj.filter((x) => x.kind === 'penalty' && x.status !== 'cancelled' && x.signature === null).length,
        totalPaise: basePaise + incentivePaise - penaltyPaise,
      });
    }
    return lines.sort((a, b) => a.fullName.localeCompare(b.fullName) || a.employeeId.localeCompare(b.employeeId));
  };
  const salaryMonthOf = (m0: string): SalaryMonth => {
    const runs = salaryRuns.filter((r) => r.month === m0);
    const final = runs.find((r) => r.status === 'final');
    const reopened = [...runs].reverse().find((r) => r.status === 'reopened');
    const base = { month: m0, end: runs.at(-1)?.end ?? periodEndOf(m0), reopenedAt: reopened?.reopenedAt ?? null, reopenReason: reopened?.reopenReason ?? null };
    if (final) return clone({ ...base, status: 'final', finalisedAt: final.finalisedAt, finalisedByName: profiles.get(final.finalisedById)?.fullName ?? null, lines: final.lines });
    return { ...base, status: 'draft', finalisedAt: null, finalisedByName: null, lines: salaryLinesFor(m0) };
  };

  // ---- guards ----
  const requireSession = (): Session => {
    if (!session) throw new ServiceError('UNAUTHENTICATED');
    if (session.mustChangePassword) throw new ServiceError('PASSWORD_CHANGE_REQUIRED');
    if (session.mfa === 'enrol_required' || session.mfa === 'verify_required') {
      throw new ServiceError('MFA_REQUIRED');
    }
    const p = profiles.get(session.profileId);
    if (!p || !p.isActive) {
      session = null;
      throw new ServiceError('UNAUTHENTICATED');
    }
    return session;
  };
  const requireManagement = (): Session => {
    const s = requireSession();
    if (!isManagement(s.role)) throw new ServiceError('FORBIDDEN', 'Management only');
    return s;
  };
  const requireAdmin = (): Session => {
    const s = requireSession();
    if (s.role !== 'admin') throw new ServiceError('FORBIDDEN', 'Only the Admin can do this');
    return s;
  };
  const requireSelfOrManagement = (employeeId: string): Session => {
    const s = requireSession();
    if (!isManagement(s.role) && s.profileId !== employeeId) throw new ServiceError('FORBIDDEN');
    return s;
  };
  /** Reports as people see them: files past their 30 days are gone (the written report stays), like the database policy. */
  const liveFiles = (list: EmployeeReport[]): EmployeeReport[] =>
    clone(list).map((r) => ({ ...r, attachments: r.attachments.filter((a) => Date.parse(a.expiresAt) > now()) }));
  const mustFind = <T>(v: T | undefined, what: string): T => {
    if (v === undefined) throw new ServiceError('NOT_FOUND', `${what} not found`);
    return v;
  };
  const parse = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      throw new ServiceError('VALIDATION', validationMessage(e));
    }
  };
  const clone = <T>(v: T): T => structuredClone(v);
  const details = new Map<string, EmployeeDetails>();
  const departments = new Map<string, string>(); // lower-case -> name

  if (opts.seed !== false) {
    addProfile(
      { phone: DEMO_ACCOUNTS.admin.phone, fullName: 'Demo Admin', role: 'admin', mustChangePassword: false, isActive: true },
      DEMO_ACCOUNTS.admin.password,
    );
    addProfile(
      { phone: DEMO_ACCOUNTS.superUser.phone, fullName: 'Demo Super User', role: 'super_user', mustChangePassword: false, isActive: true },
      DEMO_ACCOUNTS.superUser.password,
    );
    const emp = addProfile(
      { phone: DEMO_ACCOUNTS.employee.phone, fullName: 'Demo Employee', role: 'employee', mustChangePassword: false, isActive: true },
      DEMO_ACCOUNTS.employee.password,
    );
    if (opts.seed === 'full') {
      const w: Workplace = {
        id: newId(), name: 'Demo Shop (sample)', address: 'Sample address, Goa',
        latitude: 15.5937, longitude: 73.8081, geofenceRadiusM: 200, isActive: true,
      };
      workplaces.set(w.id, w);
      assignments.add(`${emp.id}|${w.id}`);
      seasoned.add(emp.id);
      const day: Shift = { id: newId(), name: 'Day', startTime: '09:00', endTime: '18:00', graceMinutes: 10, breakMinutes: 0 };
      shifts.set(day.id, day);
      for (const weekday of [1, 2, 3, 4, 5, 6]) {
        weekly.push({ employeeId: emp.id, weekday, shiftId: day.id, validFrom: '2026-01-01', validTo: null });
      }
      for (const h of [
        { date: '2026-01-26', name: 'Republic Day' },
        { date: '2026-08-15', name: 'Independence Day' },
        { date: '2026-12-19', name: 'Goa Liberation Day' },
      ]) holidays.set(h.date, h);
    }
  }

  const mfaCodeOk = (profileId: string, secret: string, code: string): boolean => {
    if ((mfaFailures.get(profileId) ?? 0) >= MFA_MAX_FAILURES) {
      throw new ServiceError('FORBIDDEN', 'Too many incorrect codes. Sign in again.');
    }
    const t = now();
    const ok = [0, -30_000].some((drift) => mockTotpCode(secret, t + drift) === code.trim());
    mfaFailures.set(profileId, ok ? 0 : (mfaFailures.get(profileId) ?? 0) + 1);
    return ok;
  };
  const mfaSession = (): Session => {
    if (!session) throw new ServiceError('UNAUTHENTICATED');
    if (session.mustChangePassword && session.mfa !== 'verify_required') throw new ServiceError('PASSWORD_CHANGE_REQUIRED');
    if (!isManagement(session.role)) throw new ServiceError('FORBIDDEN', 'MFA applies to management accounts');
    return session;
  };

  const liveListeners = new Set<() => void>();
  const svc: Services = {
    live: { subscribe(l) { liveListeners.add(l); return () => void liveListeners.delete(l); } },
    auth: {
      persistsSession: false,
      async requestPasswordReset(phone) {
        let normalised: string;
        try { normalised = normalisePhone(phone); } catch { return; }
        const p = [...profiles.values()].find((x) => x.phone === normalised);
        if (!p || !p.isActive) return;
        if (resetRequests.some((r) => r.employeeId === p.id && r.status === 'pending')) return;
        const month = istDate(new Date(now())).slice(0, 7);
        if (resetRequests.filter((r) => r.employeeId === p.id && istDate(new Date(r.requestedAt)).slice(0, 7) === month).length >= MAX_PASSWORD_RESETS_PER_MONTH) return;
        const req: StoredResetRequest = { id: newId(), employeeId: p.id, status: 'pending', requestedAt: new Date(now()).toISOString(), decidedAt: null };
        resetRequests.push(req);
        for (const a of profiles.values()) {
          if (a.role !== 'admin' || !a.isActive) continue;
          notifications.push({
            id: newId(), recipientId: a.id, kind: 'password_reset_request', entityId: req.id, flagged: true, readAt: null,
            createdAt: req.requestedAt, title: 'Password reset request', body: `${p.fullName} needs a new sign-in code.`,
          });
        }
      },
      async signIn(phone, password) {
        const normalised = normalisePhone(phone);
        const p = [...profiles.values()].find((x) => x.phone === normalised);
        // Same error for unknown phone, wrong password and deactivated users: no account probing.
        if (!p || !p.isActive || passwords.get(p.id) !== password) {
          throw new ServiceError('INVALID_CREDENTIALS');
        }
        mfaFailures.set(p.id, 0);
        const mfa: Session['mfa'] =
          requireMfa && isManagement(p.role) ? (mfaSecrets.has(p.id) ? 'verify_required' : 'enrol_required') : 'not_required';
        session = { profileId: p.id, role: p.role, mustChangePassword: p.mustChangePassword, mfa };
        audit(p.id, 'auth.sign_in', 'profile', p.id, 'Signed in');
        return { ...session };
      },
      async signOut() {
        session = null;
      },
      async restore() {
        return session ? { ...session } : null;
      },
      getSession: () => (session ? { ...session } : null),
      async changePassword(newPassword) {
        if (!session) throw new ServiceError('UNAUTHENTICATED');
        parse(() => passwordSchema.parse(newPassword));
        if (passwords.get(session.profileId) === newPassword) {
          throw new ServiceError('VALIDATION', 'New password must differ from the current one');
        }
        const p = mustFind(profiles.get(session.profileId), 'Profile');
        passwords.set(p.id, newPassword);
        profiles.set(p.id, { ...p, mustChangePassword: false });
        session = { ...session, mustChangePassword: false };
        audit(p.id, 'auth.password_changed', 'profile', p.id, 'Changed password');
        return { ...session };
      },
      async startMfaEnrolment() {
        const sess = mfaSession();
        if (sess.mfa !== 'enrol_required') throw new ServiceError('CONFLICT', 'MFA is already set up');
        const p = mustFind(profiles.get(sess.profileId), 'Profile');
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        let secret = '';
        for (let i = 0; i < 16; i++) secret += alphabet[Math.floor(Math.random() * alphabet.length)];
        pendingMfa.set(p.id, secret);
        return { secret, otpauthUri: `otpauth://totp/Arna:${encodeURIComponent(p.phone)}?secret=${secret}&issuer=Arna` };
      },
      async confirmMfaEnrolment(code) {
        const sess = mfaSession();
        const secret = pendingMfa.get(sess.profileId);
        if (sess.mfa !== 'enrol_required' || !secret) throw new ServiceError('VALIDATION', 'Start MFA enrolment first');
        if (!mfaCodeOk(sess.profileId, secret, code)) throw new ServiceError('VALIDATION', 'That code is incorrect');
        mfaSecrets.set(sess.profileId, secret);
        pendingMfa.delete(sess.profileId);
        audit(sess.profileId, 'auth.mfa_enrolled', 'profile', sess.profileId, 'Enrolled two-factor authentication');
        session = { ...sess, mfa: 'verified' };
        return { ...session };
      },
      async verifyMfa(code) {
        const sess = mfaSession();
        const secret = mfaSecrets.get(sess.profileId);
        if (sess.mfa !== 'verify_required' || !secret) throw new ServiceError('VALIDATION', 'MFA verification is not pending');
        if (!mfaCodeOk(sess.profileId, secret, code)) throw new ServiceError('VALIDATION', 'That code is incorrect');
        session = { ...sess, mfa: 'verified' };
        return { ...session };
      },
    },

    employees: {
      async list() {
        requireManagement();
        return clone([...profiles.values()]);
      },
      async get(id) {
        requireSelfOrManagement(id);
        return clone(mustFind(profiles.get(id), 'Employee'));
      },
      async provision(input: ProvisionEmployeeInput) {
        const s = requireManagement();
        const parsed = parse(() => createEmployeeSchema.parse(input));
        if (parsed.role === 'admin') throw new ServiceError('VALIDATION', 'There is only one Admin account');
        if (!canManageLogin(s.role, parsed.role as AppRole)) throw new ServiceError('FORBIDDEN', 'Only the Admin can add a Super User');
        if ([...profiles.values()].some((p) => p.phone === parsed.phone)) {
          throw new ServiceError('CONFLICT', 'Phone number already registered');
        }
        const temporaryPassword = newTemp();
        const profile = addProfile(
          { phone: parsed.phone, fullName: parsed.fullName, role: parsed.role as AppRole, mustChangePassword: true, isActive: true },
          temporaryPassword,
        );
        audit(s.profileId, 'employee.create', 'profile', profile.id, `Created ${parsed.role} account for ${profile.fullName}`);
        return { profile: clone(profile), temporaryPassword };
      },
      async setActive(id, active) {
        const s = requireManagement();
        const p = mustFind(profiles.get(id), 'Employee');
        if (id === s.profileId && !active) throw new ServiceError('VALIDATION', 'You cannot deactivate yourself');
        if (!canManageLogin(s.role, p.role)) throw new ServiceError('FORBIDDEN', ADMIN_ONLY_LOGIN);
        if (isDeletedAccount(p)) throw new ServiceError('VALIDATION', 'This account was deleted');
        const next = { ...p, isActive: active };
        profiles.set(id, next);
        audit(s.profileId, active ? 'employee.reactivate' : 'employee.deactivate', 'profile', id, `${active ? 'Reactivated' : 'Deactivated'} ${p.fullName}`);
        return clone(next);
      },
      async updateAccount(id, input) {
        const s = requireAdmin();
        const v = parse(() => accountEditSchema.parse(input));
        const p = mustFind(profiles.get(id), 'Employee');
        if (isDeletedAccount(p)) throw new ServiceError('VALIDATION', 'This account was deleted');
        if ((p.role === 'admin') !== (v.role === 'admin')) throw new ServiceError('VALIDATION', "The Admin's role cannot be changed, and there is only one Admin");
        if ([...profiles.values()].some((x) => x.id !== id && x.phone === v.phone)) throw new ServiceError('CONFLICT', 'Phone number already registered');
        const next = { ...p, fullName: v.fullName, phone: v.phone, role: v.role as AppRole };
        profiles.set(id, next);
        audit(s.profileId, 'employee.update_account', 'profile', id, `Changed the account of ${next.fullName}`);
        return clone(next);
      },
      async remove(id) {
        const s = requireAdmin();
        const p = mustFind(profiles.get(id), 'Employee');
        if (p.role === 'admin') throw new ServiceError('FORBIDDEN', 'The Admin account cannot be deleted');
        if (isDeletedAccount(p)) throw new ServiceError('VALIDATION', 'This account was deleted');
        if (p.isActive) throw new ServiceError('VALIDATION', 'Deactivate the account first');
        profiles.set(id, { ...p, phone: `+910${String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000_000).padStart(9, '0')}`, mustChangePassword: true });
        passwords.delete(id);
        const d = details.get(id);
        if (d) details.set(id, { ...d, contactEmail: null });
        for (const key of assignments) if (key.startsWith(`${id}|`)) assignments.delete(key);
        for (const [token, owner] of pushTokens) if (owner === id) pushTokens.delete(token);
        for (let i = managers.length - 1; i >= 0; i--) if (managers[i]!.employeeId === id) managers.splice(i, 1);
        audit(s.profileId, 'employee.delete', 'profile', id, `Deleted the account of ${p.fullName}`);
      },
      async resetPassword(id) {
        const s = requireAdmin();
        const p = mustFind(profiles.get(id), 'Employee');
        if (isDeletedAccount(p)) throw new ServiceError('VALIDATION', 'This account was deleted');
        if (!canManageAccount(s.role, p.role)) {
          throw new ServiceError('FORBIDDEN', 'Only the Admin can change the Admin account');
        }
        const month = istDate(new Date(now())).slice(0, 7);
        const used = auditLog.filter((a) => a.action === 'employee.reset_password' && a.entityId === id && istDate(new Date(a.at)).slice(0, 7) === month).length;
        if (used >= MAX_PASSWORD_RESETS_PER_MONTH) {
          throw new ServiceError('CONFLICT', `${p.fullName} has already had ${MAX_PASSWORD_RESETS_PER_MONTH} password resets this month. Try again next month.`);
        }
        const temporaryPassword = newTemp();
        passwords.set(id, temporaryPassword);
        const next = { ...p, mustChangePassword: true };
        profiles.set(id, next);
        audit(s.profileId, 'employee.reset_password', 'profile', id, `Reset password for ${p.fullName}`);
        for (const r of resetRequests) {
          if (r.employeeId === id && r.status === 'pending') { r.status = 'done'; r.decidedAt = new Date(now()).toISOString(); }
        }
        return { profile: clone(next), temporaryPassword };
      },
      async getDetails(id) {
        requireSelfOrManagement(id);
        mustFind(profiles.get(id), 'Employee');
        return clone(details.get(id) ?? EMPTY_EMPLOYEE_DETAILS);
      },
      async listDetails() {
        requireManagement();
        return clone(Object.fromEntries(details));
      },
      async saveDetails(id, input) {
        const s = requireManagement();
        const p = mustFind(profiles.get(id), 'Employee');
        if (!canManageAccount(s.role, p.role)) {
          throw new ServiceError('FORBIDDEN', 'Only the Admin can change the Admin account');
        }
        const parsed = parse(() => employeeDetailsSchema.parse(input));
        if (parsed.department) {
          // same as the database: a new name creates the department, a known one keeps its stored spelling
          const key = parsed.department.toLowerCase();
          if (!departments.has(key)) departments.set(key, parsed.department);
          parsed.department = departments.get(key)!;
        }
        if (!parsed.employeeCode) parsed.employeeCode = nextCode(); // every person keeps an ID
        if (parsed.employeeCode) {
          for (const [other, d] of details) {
            if (other !== id && d.employeeCode?.toLowerCase() === parsed.employeeCode.toLowerCase()) {
              throw new ServiceError('CONFLICT', 'That employee code is already used');
            }
          }
        }
        const keepEmail = details.get(id)?.contactEmail ?? null;
        // Fixed or flexible (0052). Same rules as the database: never flexible while a schedule is in force, and once a person
        // has a schedule or attendance only the Admin can change how they work (it rewrites how their past days read).
        const wasMode = details.get(id)?.scheduleMode ?? 'fixed';
        const nextMode = parsed.scheduleMode ?? wasMode;
        if (nextMode !== wasMode) {
          const today = istDate(new Date(now()));
          if (nextMode === 'flexible' && weekly.some((r) => r.employeeId === id && (r.validTo === null || r.validTo >= today))) {
            throw new ServiceError('VALIDATION', 'Remove their schedule first: a person with flexible hours has none');
          }
          const history = attendance.some((e) => e.employeeId === id) || weekly.some((r) => r.employeeId === id && r.validFrom <= today);
          if (history && s.role !== 'admin') {
            throw new ServiceError('FORBIDDEN', 'This person already has attendance or a schedule, so only the Admin can change how they work');
          }
        }
        const stored: EmployeeDetails = { ...parsed, scheduleMode: nextMode, contactEmail: parsed.contactEmail === undefined ? keepEmail : parsed.contactEmail };
        details.set(id, stored);
        audit(s.profileId, 'employee.update_details', 'profile', id, `Updated work details for ${p.fullName}`);
        return clone(stored);
      },
      async setMyEmail(email) {
        const s = requireSession();
        const clean = parse(() => optionalEmailSchema.parse(email ?? ''));
        const cur = details.get(s.profileId) ?? { ...EMPTY_EMPLOYEE_DETAILS };
        const next = clean === '' ? null : clean;
        details.set(s.profileId, { ...cur, contactEmail: next });
        audit(s.profileId, 'employee.update_details', 'profile', s.profileId, 'Updated own contact email');
        return next;
      },
      async resetMfa(id) {
        const s = requireManagement();
        const p = mustFind(profiles.get(id), 'Employee');
        if (!canManageLogin(s.role, p.role)) throw new ServiceError('FORBIDDEN', ADMIN_ONLY_LOGIN);
        mfaSecrets.delete(id);
        pendingMfa.delete(id);
        audit(s.profileId, 'employee.reset_mfa', 'profile', id, `Reset two-factor authentication for ${p.fullName}`);
        return clone(p);
      },
    },

    workplaces: {
      async list() {
        const s = requireSession();
        const all = [...workplaces.values()];
        if (isManagement(s.role)) return clone(all);
        return clone(all.filter((w) => w.isActive && assignments.has(`${s.profileId}|${w.id}`)));
      },
      async create(input) {
        const s = requireManagement();
        const parsed = parse(() => workplaceInputSchema.parse(input));
        const w: Workplace = { ...parsed, id: newId(), isActive: true };
        workplaces.set(w.id, w);
        audit(s.profileId, 'workplace.create', 'workplace', w.id, `Created workplace ${w.name} (${w.geofenceRadiusM} m)`);
        return clone(w);
      },
      async update(id, patch) {
        const s = requireManagement();
        const cur = mustFind(workplaces.get(id), 'Workplace');
        const { isActive, ...rest } = patch;
        const merged = parse(() => workplaceInputSchema.parse({ ...cur, ...rest }));
        const next: Workplace = { ...merged, id, isActive: isActive ?? cur.isActive };
        workplaces.set(id, next);
        audit(s.profileId, 'workplace.update', 'workplace', id, `Updated workplace ${next.name} (${next.geofenceRadiusM} m${next.isActive ? '' : ', inactive'})`);
        return clone(next);
      },
      async assign(employeeId, workplaceId) {
        const s = requireManagement();
        const e = mustFind(profiles.get(employeeId), 'Employee');
        if (e.role !== 'employee') throw new ServiceError('VALIDATION', 'Only employees are assigned to workplaces');
        mustFind(workplaces.get(workplaceId), 'Workplace');
        assignments.add(`${employeeId}|${workplaceId}`);
        audit(s.profileId, 'workplace.assign', 'workplace', workplaceId, `Assigned ${e.fullName} to ${mustFind(workplaces.get(workplaceId), 'Workplace').name}`);
      },
      async unassign(employeeId, workplaceId) {
        const s = requireManagement();
        if (assignments.delete(`${employeeId}|${workplaceId}`)) {
          audit(s.profileId, 'workplace.unassign', 'workplace', workplaceId, `Unassigned ${profiles.get(employeeId)?.fullName ?? employeeId} from ${workplaces.get(workplaceId)?.name ?? workplaceId}`);
        }
      },
      async listAssignments() {
        requireManagement();
        return [...assignments].map((k) => {
          const [employeeId, workplaceId] = k.split('|') as [string, string];
          return { employeeId, workplaceId };
        });
      },
      async listForEmployee(employeeId) {
        requireSelfOrManagement(employeeId);
        return clone([...workplaces.values()].filter((w) => assignments.has(`${employeeId}|${w.id}`)));
      },
    },

    attendance: {
      async record(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees record attendance');
        const v = parse(() => recordAttendanceSchema.parse(input));
        const mine = attendance.filter((e) => e.employeeId === s.profileId);
        const again = mine.find((e) => e.idempotencyKey === v.idempotencyKey);
        if (again) return clone(stripKey(again)); // a retried request returns the original
        if (v.gpsState === 'denied') throw new ServiceError('CONFLICT', NOT_SAVED);
        const serverMs = now();
        // Offline (mirrors 0036): move the phone time onto the server clock by the gap seen at sending; flag what looks odd.
        const offline = v.capturedAt !== null;
        if (offline && v.eventType === 'check_out') throw new ServiceError('CONFLICT', CHECKOUT_NEEDS_INTERNET);
        let nowMs = serverMs;
        let offsetS: number | null = null;
        const clockNotes: string[] = [];
        if (offline) {
          const gapMs = serverMs - Date.parse(v.deviceNow!);
          const captured = Date.parse(v.capturedAt!);
          offsetS = Math.round(gapMs / 1000);
          nowMs = captured + gapMs;
          if (Math.abs(offsetS) > 300) clockNotes.push(`Phone clock was ${Math.round(Math.abs(offsetS) / 60)} min off (automatic)`);
          if (v.clockChanged || captured > Date.parse(v.deviceNow!) + 60_000 || nowMs > serverMs) {
            clockNotes.push('Phone clock was changed (automatic)');
            nowMs = Math.min(nowMs, serverMs);
          }
          // Sent long after it was taken: the manager reviews it. The phone time alone cannot be trusted (it could be typed in).
          const lateMin = Math.round((serverMs - nowMs) / 60_000);
          if (serverMs - nowMs > 10 * 60_000) {
            const h = Math.round(lateMin / 60);
            const after = lateMin < 120 ? `${lateMin} min` : lateMin < 1440 ? `${h} h` : `${Math.round(lateMin / 1440)} day${Math.round(lateMin / 1440) === 1 ? '' : 's'}`;
            clockNotes.push(`Sent ${after} after it was taken (automatic)`);
          }
          const maxH = opts.offlineMaxHours ?? 24;
          if (nowMs < serverMs - maxH * 3_600_000) {
            throw new ServiceError('CONFLICT', `This was saved on the phone more than ${maxH} hours ago. Please tell your manager.`);
          }
          if (mine.some((e) => Date.parse(e.occurredAt) > nowMs)) {
            throw new ServiceError('CONFLICT', 'A newer check-in or check-out is already recorded. Please tell your manager.');
          }
        }
        const w = workplaces.get(v.workplaceId);
        if (!w || !w.isActive || !assignments.has(`${s.profileId}|${w.id}`)) {
          throw new ServiceError('FORBIDDEN', 'You are not assigned to this workplace');
        }
        const today = istDate(new Date(nowMs));
        // only today's events decide the open session (an approved correction for another day cannot change it)
        const last = mine.filter((e) => e.istDate === today).at(-1);
        if (v.eventType === 'check_in') {
          if (last && last.eventType === 'check_in') throw new ServiceError('CONFLICT', 'Already checked in');
        } else {
          if (!last || last.eventType !== 'check_in') throw new ServiceError('CONFLICT', 'No open check-in to close');
          if (last.workplaceId !== null && last.workplaceId !== v.workplaceId) throw new ServiceError('CONFLICT', 'Check out at the workplace you checked in to');
        }
        let blocked: BlockedItem[] = [];
        let exc = v.exceptionReason ? v.exceptionReason.trim() : '';
        if (v.eventType === 'check_out') {
          generateChecklist(s.profileId, today);
          blocked = occurrences
            .filter((o) => o.employeeId === s.profileId && o.date === today && o.isRequired && o.status === 'pending')
            .map((o) => ({ type: 'checklist' as const, id: o.id, title: o.title }))
            .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
          blocked = blocked.concat(
            assignedItems
              .filter((x) => x.assigneeId === s.profileId && itemBlocksCheckout(x, today))
              .map((x) => ({ type: 'task' as const, id: x.id, title: x.title }))
              .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)),
          );
          // the phone could not ask while offline; the manager sees it as an exception instead
          if (blocked.length > 0 && offline && exc.length < 3) exc = 'Checked out while offline (automatic)';
          if (blocked.length > 0 && exc.length < 3) {
            throw new ServiceError('CONFLICT', 'Complete your required items first, or check out as an exception with a reason', blocked);
          }
        }
        const d = decideGps({ gpsState: v.gpsState, latitude: v.latitude, longitude: v.longitude, accuracyM: v.accuracyM, workplace: w });
        const reason = v.reason && v.reason.trim().length > 0 ? v.reason.trim() : null;
        if (d.reasonRequired && (!reason || reason.length < 3)) throw new ServiceError('VALIDATION', 'A reason is required');
        // 0045: signs of a faked position only flag the record for a look; it still counts until a manager says otherwise
        if (v.gpsState === 'ok' && v.latitude !== null && v.longitude !== null) {
          if (v.mocked) clockNotes.push('Phone reported a fake-location app (automatic)');
          if (v.accuracyM === null || v.accuracyM <= 0) clockNotes.push('No GPS accuracy sent (automatic)');
          if (d.distanceM !== null && d.distanceM < 1) clockNotes.push('Position is exactly the workplace pin (automatic)');
          const same = mine.filter((e) => e.istDate < today && e.latitude === v.latitude && e.longitude === v.longitude)
            .sort((a, b) => b.istDate.localeCompare(a.istDate))[0];
          if (same) clockNotes.push(`Exactly the same position as on ${new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${same.istDate}T00:00:00Z`))} (automatic)`);
        }
        if (mine.some((e) => e.istDate === today && e.eventType === v.eventType)) clockNotes.push('More than once today (automatic)');
        if (v.eventType === 'check_out' && last && nowMs - Date.parse(last.occurredAt) < 5 * 60_000) clockNotes.push('Very short session (automatic)');
        let late = false;
        let newHire = false;
        let shift: Shift | undefined;
        if (v.eventType === 'check_in' && !mine.some((e) => e.istDate === today && e.eventType === 'check_in')) {
          const day = resolveDay(today, { employeeId: s.profileId, weekly, holidays: [...holidays.values()], overrides });
          if (day.kind === 'working') {
            shift = shifts.get(day.shiftId);
            // the workplace's grace replaces the shift's (0043)
            if (shift) late = isLate(new Date(nowMs), shiftStartInstant(today, shift.startTime), w.graceMinutes ?? shift.graceMinutes);
            // 0045: on time only by the time saved on the phone (which can be typed in)
            if (shift && offline && !late && isLate(new Date(serverMs), shiftStartInstant(today, shift.startTime), w.graceMinutes ?? shift.graceMinutes)) {
              clockNotes.push('On time only by the time saved on the phone (automatic)');
            }
          }
          // a person's very first check-in ever is allowed once, never counted late, and flagged for review
          if (!seasoned.has(s.profileId) && !mine.some((e) => e.eventType === 'check_in')) {
            newHire = late || !shift;
            if (newHire) late = false;
          }
        }
        const ev: StoredAttendance = {
          id: newId(), employeeId: s.profileId, workplaceId: w.id, eventType: v.eventType,
          occurredAt: new Date(nowMs).toISOString(), istDate: today,
          latitude: v.gpsState === 'ok' ? v.latitude : null, longitude: v.gpsState === 'ok' ? v.longitude : null,
          accuracyM: v.gpsState === 'ok' ? v.accuracyM : null, distanceM: d.distanceM,
          verification: d.verification,
          reason: d.reviewRequired || newHire || clockNotes.length > 0
            ? ([d.reviewRequired ? reason : null, newHire ? NEW_HIRE_NOTE : null, ...clockNotes].filter(Boolean).join('; ') || null) : null,
          reviewRequired: d.reviewRequired || newHire || clockNotes.length > 0,
          isLate: late, shiftId: shift?.id ?? null, shiftStart: shift?.startTime ?? null, shiftEnd: shift?.endTime ?? null,
          graceMinutes: shift ? w.graceMinutes ?? shift.graceMinutes : null, reviewedAt: null, reviewNote: null, reviewOutcome: null,
          note: v.eventType === 'check_out' && v.note && v.note.trim() ? v.note.trim() : null, idempotencyKey: v.idempotencyKey,
          recordedOffline: offline, deviceCapturedAt: offline ? v.capturedAt : null, clockOffsetSeconds: offsetS,
          receivedAt: new Date(serverMs).toISOString(),
        };
        attendance.push(ev);
        notifyAttendance(ev);
        if (blocked.length > 0) {
          exceptions.push({
            id: newId(), attendanceEventId: ev.id, employeeId: s.profileId,
            employeeName: profiles.get(s.profileId)?.fullName ?? null, reason: exc, blockedItems: blocked,
            status: 'pending', createdAt: ev.occurredAt,
          });
          for (const n of notifications.filter((x) => x.entityId === ev.id && x.kind === 'attendance')) {
            Object.assign(n, earlyCheckoutNotificationText(n, profiles.get(s.profileId)?.fullName ?? 'Employee', blocked.map((b) => b.title), exc), { kind: 'attendance_early' });
          }
        }
        return clone(stripKey(ev));
      },
      async listMine(range) {
        const s = requireSession();
        return clone(
          attendance
            .filter((e) => e.employeeId === s.profileId && (!range?.from || e.istDate >= range.from) && (!range?.to || e.istDate <= range.to))
            .map(stripKey).reverse(),
        );
      },
      async list(filter = {}) {
        requireManagement();
        return clone(
          attendance
            .filter((e) =>
              (!filter.employeeId || e.employeeId === filter.employeeId) &&
              (!filter.workplaceId || e.workplaceId === filter.workplaceId) &&
              (!filter.from || e.istDate >= filter.from) && (!filter.to || e.istDate <= filter.to) &&
              (!filter.verification || e.verification === filter.verification) &&
              (!filter.lateOnly || e.isLate) && (!filter.reviewOnly || e.reviewRequired))
            .map(stripKey).reverse(),
        );
      },

      async requestCorrection() {
        requireSession();
        throw new ServiceError('CONFLICT', TIMES_FIXED);
      },
      async listMyCorrections() {
        requireSession();
        return [];
      },
      async listCorrections() {
        requireManagement();
        return [];
      },
      async decideCorrection() {
        requireManagement();
        throw new ServiceError('CONFLICT', TIMES_FIXED);
      },
      async reviewEvent(eventId, note, accept = true) {
        const s = requireManagement();
        const e = attendance.find((x) => x.id === eventId);
        const clean = note && note.trim() ? note.trim().slice(0, 500) : null;
        if (accept) {
          if (!e || !e.reviewRequired || e.reviewedAt) throw new ServiceError('CONFLICT', 'Nothing to review (unknown, not flagged, or already reviewed)');
          e.reviewOutcome = 'accepted';
        } else {
          // 0045 "Don't count": left out of hours, pay, lateness and reports. The employee sees the note.
          if (!e) throw new ServiceError('CONFLICT', 'Nothing to review (unknown, not flagged, or already reviewed)');
          if (!clean || clean.length < 3) throw new ServiceError('VALIDATION', 'Say why it does not count (3-500 characters). The employee sees this.');
          if (e.verification === 'manual_correction') throw new ServiceError('CONFLICT', 'This time was added by an approved correction and cannot be set aside here');
          if (e.reviewOutcome === 'rejected') throw new ServiceError('CONFLICT', 'This one is already not counted');
          e.reviewOutcome = 'rejected';
          addNotice(e.employeeId, 'attendance_rejected', e.id, e.eventType === 'check_in' ? 'A check-in was not counted' : 'A check-out was not counted', clean);
        }
        e.reviewedAt = new Date(now()).toISOString();
        e.reviewNote = clean;
        audit(s.profileId, accept ? 'attendance.reviewed' : 'attendance.rejected', 'attendance_event', e.id,
          `${accept ? 'Reviewed' : 'Did not count'} ${e.verification} of ${profiles.get(e.employeeId)?.fullName ?? e.employeeId}`);
        return clone(stripKey(e));
      },
    },

    checklists: {
      async saveItem(input) {
        const s = requireManagement();
        const v = parse(() => checklistItemInputSchema.parse(input));
        const existing = v.id ? mustFind(checklistItems.get(v.id), 'Item') : undefined;
        const item: ChecklistItem = {
          id: existing?.id ?? newId(), title: v.title, instructions: v.instructions && v.instructions.length > 0 ? v.instructions : null,
          recurrence: v.recurrence, targetTime: v.targetTime, isRequired: v.isRequired, status: v.status,
          version: (existing?.version ?? 0) + 1,
        };
        // today's lists keep the old wording; the edit starts tomorrow
        if (existing) for (const a of checklistAssignments) if (a.itemId === existing.id && a.active) generateChecklist(a.employeeId, istDate(new Date(now())));
        checklistItems.set(item.id, item);
        audit(s.profileId, existing ? 'checklist.item_update' : 'checklist.item_create', 'checklist_item', item.id,
          existing ? `Updated checklist item "${item.title}" (v${item.version}, ${item.status})` : `Created checklist item "${item.title}"`);
        return clone(item);
      },
      async listItems() {
        requireManagement();
        return clone([...checklistItems.values()]);
      },
      async setAssignment({ itemId, employeeId, assigned }) {
        const s = requireManagement();
        const item = mustFind(checklistItems.get(itemId), 'Item');
        const emp = profiles.get(employeeId);
        if (!emp || emp.role !== 'employee' || !emp.isActive) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
        if (assigned && item.ownerId && item.ownerId !== employeeId) throw new ServiceError('CONFLICT', 'That task belongs to another person');
        const today = istDate(new Date(now()));
        if (assigned) {
          if (!checklistAssignments.some((a) => a.itemId === itemId && a.employeeId === employeeId && a.active)) {
            checklistAssignments.push({ id: newId(), itemId, employeeId, startsOn: addDays(today, 1), endsOn: null, active: true, recurrence: null, targetTime: null, isRequired: null }); // effective tomorrow
          }
          audit(s.profileId, 'checklist.assign', 'checklist_item', itemId, `Assigned "${item.title}" to ${emp.fullName} (from tomorrow)`);
        } else {
          for (const a of checklistAssignments) {
            if (a.itemId === itemId && a.employeeId === employeeId && a.active) { a.active = false; a.endsOn = a.startsOn > today ? null : today; }
          }
          audit(s.profileId, 'checklist.unassign', 'checklist_item', itemId, `Unassigned "${item.title}" from ${emp.fullName}`);
        }
      },
      async tickStep(occurrenceId, step, done) {
        const s = requireSession();
        const current = occurrences.find((x) => x.id === occurrenceId && x.employeeId === s.profileId);
        if (!current) throw new ServiceError('NOT_FOUND', 'Item not found');
        completeLine(occurrenceId, current.status === 'completed'); // the same date and waived checks
        if (!current.steps?.includes(step)) throw new ServiceError('NOT_FOUND', 'Subtask not found');
        const ticked = current.steps.filter((x) => (x === step ? done : current.stepsDone?.includes(x)));
        assertDayOpen(s.profileId);
        if (current.status === 'completed' && !done) completeLine(occurrenceId, false);
        current.stepsDone = ticked;
        if (current.status === 'pending' && ticked.length === current.steps.length) completeLine(occurrenceId, true);
        return clone(current);
      },
      async addMyDailyTask(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees add their own tasks');
        const v = parse(() => ownDailyTaskSchema.parse(input));
        assertDayOpen(s.profileId);
        if (ownTasks.some((r) => r.employeeId === s.profileId && r.status === 'pending' && r.recurrence.kind === v.kind && r.title.toLowerCase() === v.title.toLowerCase())) {
          throw new ServiceError('CONFLICT', 'You already added this. It is waiting for approval.');
        }
        const name = profiles.get(s.profileId)?.fullName ?? 'Employee';
        const r: OwnTaskRequest = {
          id: newId(), employeeId: s.profileId, employeeName: name, title: v.title, instructions: v.instructions || null,
          recurrence: v.kind === 'monthly' ? { kind: 'monthly', day: v.day! } : { kind: v.kind },
          status: 'pending', createdAt: new Date(now()).toISOString(), decidedByName: null, decidedAt: null, decisionNote: null,
        };
        ownTasks.push(r);
        const kind = v.kind === 'as_required' ? 'an as required' : `a ${v.kind}`;
        for (const p of profiles.values()) {
          if (p.isActive && isManagement(p.role)) addNotice(p.id, 'own_daily_task', s.profileId, `${name} wants to add ${kind} task: ${r.title}`, r.instructions ?? 'Approve it or say no');
        }
        audit(s.profileId, 'checklist.own_task_ask', 'own_task_request', r.id, `Asked for ${kind} task "${r.title}"`);
        return r.id;
      },
      async listMyOwnTaskRequests() {
        const s = requireSession();
        return clone(ownTasks.filter((r) => r.employeeId === s.profileId).reverse());
      },
      async listOwnTaskRequests(filter = {}) {
        requireManagement();
        return clone(ownTasks.filter((r) => profiles.get(r.employeeId)?.isActive && (!filter.status || r.status === filter.status)));
      },
      async decideOwnTask(input) {
        const s = requireManagement();
        const v = parse(() => decideCorrectionSchema.parse(input));
        const note = v.note && v.note.length > 0 ? v.note : null;
        const r = mustFind(ownTasks.find((x) => x.id === v.id), 'Request');
        if (r.status !== 'pending') throw new ServiceError('CONFLICT', 'Already decided');
        if (!v.approve && !note) throw new ServiceError('VALIDATION', 'Say why it was not approved');
        const today = istDate(new Date(now()));
        let starts = today;
        if (v.approve) {
          const emp = profiles.get(r.employeeId);
          if (!emp || emp.role !== 'employee' || !emp.isActive) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
          // someone who has left for the day can no longer do it today, so it must not count as left undone
          const last = attendance.reduce<(typeof attendance)[number] | undefined>((found, e) => (e.employeeId === r.employeeId && e.istDate === today ? e : found), undefined);
          if (last?.eventType === 'check_out') starts = addDays(today, 1);
          const item: ChecklistItem = {
            id: newId(), title: r.title, instructions: r.instructions, recurrence: r.recurrence, targetTime: null,
            isRequired: r.recurrence.kind !== 'as_required', status: 'active', version: 1, ownerId: r.employeeId, steps: [],
          };
          checklistItems.set(item.id, item);
          const a = { id: newId(), itemId: item.id, employeeId: r.employeeId, startsOn: starts, endsOn: null, active: true, recurrence: null, targetTime: null, isRequired: null };
          checklistAssignments.push(a);
          recordChange(r.employeeId, s.profileId, 'add', null, snapshot(item, a), starts);
          if (starts === today) generateChecklist(r.employeeId, today);
        }
        r.status = v.approve ? 'approved' : 'rejected';
        r.decidedByName = profiles.get(s.profileId)?.fullName ?? null;
        r.decidedAt = new Date(now()).toISOString();
        r.decisionNote = note;
        addNotice(r.employeeId, 'own_task_decision', r.id, `${v.approve ? 'Approved' : 'Not approved'}: ${r.title}`,
          note?.slice(0, 200) ?? (starts > today ? 'It is on your list from tomorrow' : 'It is on your list now'));
        audit(s.profileId, v.approve ? 'checklist.own_task_approve' : 'checklist.own_task_reject', 'own_task_request', r.id, `${v.approve ? 'Approved' : 'Said no to'} "${r.title}" for ${r.employeeName ?? 'employee'}`);
      },
      async savePersonTask(input) {
        const s = requireManagement();
        const v = parse(() => personTaskSchema.parse(input));
        const emp = profiles.get(v.employeeId);
        if (!emp || emp.role !== 'employee' || !emp.isActive) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
        const today = istDate(new Date(now()));
        const a = v.itemId === null ? undefined : checklistAssignments.find((x) => x.itemId === v.itemId && x.employeeId === v.employeeId && x.active);
        if (v.itemId !== null && !a) throw new ServiceError('NOT_FOUND', 'Item not found');
        const old = v.itemId === null ? undefined : mustFind(checklistItems.get(v.itemId), 'Item');
        const before = old && a ? snapshot(old, a) : null;
        const item: ChecklistItem = {
          id: newId(), title: v.title, instructions: v.instructions || null, recurrence: v.recurrence, targetTime: v.targetTime,
          isRequired: v.recurrence.kind !== 'as_required', status: 'active', version: (old?.version ?? 0) + 1, ownerId: v.employeeId,
          steps: v.steps ?? old?.steps ?? [],
        };
        // the old version runs to the end of today; one that never started is simply dropped
        const instant = taskStartsToday(s.role, today);
        const todays = a ? occurrences.filter((o) => occurrenceAssignment.get(o.id) === a.id && o.date === today) : [];
        const now_ = instant && (!a || (a.startsOn <= today && todays.every((o) => o.status !== 'completed')));
        let startsOn = now_ || (v.first && v.itemId === null) ? today : addDays(today, 1);
        if (a) {
          a.active = false;
          if (a.startsOn > today || (now_ && a.startsOn === today)) a.endsOn = null;
          else a.endsOn = now_ ? addDays(today, -1) : today;
          if (a.startsOn > startsOn) startsOn = a.startsOn;
        }
        checklistItems.set(item.id, item);
        const next = { id: newId(), itemId: item.id, employeeId: v.employeeId, startsOn, endsOn: null, active: true, recurrence: null, targetTime: null, isRequired: null };
        checklistAssignments.push(next);
        if (a) for (const o of occurrences) if (occurrenceAssignment.get(o.id) === a.id && o.date > today) { occurrenceAssignment.set(o.id, next.id); o.itemId = item.id; }
        if (now_) {
          for (const o of todays.filter((x) => x.status === 'pending')) {
            occurrenceAssignment.set(o.id, next.id);
            Object.assign(o, { itemId: item.id, title: item.title, isRequired: item.isRequired, targetTime: item.targetTime, instructions: item.instructions, steps: item.steps });
            if (item.recurrence.kind !== 'as_required' && !dueFor(v.employeeId, item.recurrence, today)) o.status = 'waived';
          }
        }
        recordChange(v.employeeId, s.profileId, a ? 'edit' : 'add', before, snapshot(item, next), startsOn);
        audit(s.profileId, a ? 'checklist.person_edit' : 'checklist.person_add', 'checklist_item', item.id,
          a ? `Changed "${item.title}" for ${emp.fullName}` : `Added "${item.title}" to ${emp.fullName}`);
        return item.id;
      },
      async removePersonTask({ employeeId, itemId }) {
        const s = requireManagement();
        const emp = profiles.get(employeeId);
        if (!emp || emp.role !== 'employee') throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
        const a = checklistAssignments.find((x) => x.itemId === itemId && x.employeeId === employeeId && x.active);
        if (!a) throw new ServiceError('NOT_FOUND', 'Item not found');
        const today = istDate(new Date(now()));
        const item = mustFind(checklistItems.get(itemId), 'Item');
        const before = snapshot(item, a);
        const lines = occurrences.filter((o) => o.employeeId === employeeId && o.itemId === itemId && o.date === today);
        const done = lines.some((o) => o.status === 'completed');
        a.active = false;
        a.endsOn = a.startsOn > today ? null : done ? today : a.startsOn === today ? null : addDays(today, -1);
        for (const o of lines) if (o.status === 'pending') o.status = 'waived';
        recordChange(employeeId, s.profileId, 'delete', before, null, done ? addDays(today, 1) : today);
        audit(s.profileId, 'checklist.person_remove', 'checklist_item', itemId, `Deleted "${item.title}" for ${emp.fullName}`);
      },
      async listTaskChanges(employeeId) {
        requireManagement();
        return clone(taskChanges.filter((c) => c.employeeId === employeeId).reverse().map(({ employeeId: _e, ...c }) => c));
      },
      async listAssignments() {
        requireManagement();
        return checklistAssignments.filter((a) => a.active).map((a) => ({
          itemId: a.itemId, employeeId: a.employeeId, startsOn: a.startsOn, recurrence: a.recurrence, targetTime: a.targetTime, isRequired: a.isRequired,
        }));
      },
      async listPersonTasks(employeeId) {
        requireManagement();
        return checklistAssignments.filter((a) => a.active && a.employeeId === employeeId).map((a) => ({
          item: clone(mustFind(checklistItems.get(a.itemId), 'Item')),
          assignment: { itemId: a.itemId, employeeId: a.employeeId, startsOn: a.startsOn, recurrence: a.recurrence, targetTime: a.targetTime, isRequired: a.isRequired },
        }));
      },
      async setAssignmentOptions(input) {
        const s = requireManagement();
        const v = parse(() => assignmentOptionsSchema.parse(input));
        const item = mustFind(checklistItems.get(v.itemId), 'Item');
        const emp = profiles.get(v.employeeId);
        if (!emp || emp.role !== 'employee' || !emp.isActive) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
        const today = istDate(new Date(now()));
        generateChecklist(v.employeeId, today); // freeze today's list with the old settings
        let a = checklistAssignments.find((x) => x.itemId === v.itemId && x.employeeId === v.employeeId && x.active);
        if (!a) {
          a = { id: newId(), itemId: v.itemId, employeeId: v.employeeId, startsOn: addDays(today, 1), endsOn: null, active: true, recurrence: null, targetTime: null, isRequired: null };
          checklistAssignments.push(a);
        }
        a.recurrence = v.recurrence; a.targetTime = v.targetTime; a.isRequired = v.isRequired;
        audit(s.profileId, 'checklist.assign_options', 'checklist_item', v.itemId,
          `Set own repeat/time/required for "${item.title}" on ${emp.fullName} (from tomorrow)`);
      },
      async copyAssignments({ fromEmployeeId, toEmployeeId }) {
        const s = requireManagement();
        if (fromEmployeeId === toEmployeeId) throw new ServiceError('VALIDATION', 'Choose two different people');
        const from = profiles.get(fromEmployeeId);
        const to = profiles.get(toEmployeeId);
        if (!from || from.role !== 'employee' || !to || to.role !== 'employee' || !to.isActive) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
        const today = istDate(new Date(now()));
        let n = 0;
        for (const a of checklistAssignments.filter((x) => x.employeeId === fromEmployeeId && x.active)) {
          const item = checklistItems.get(a.itemId);
          if (item?.status !== 'active') continue;
          if (checklistAssignments.some((x) => x.employeeId === toEmployeeId && x.active && (x.itemId === a.itemId
            || (item.ownerId && checklistItems.get(x.itemId)?.ownerId === toEmployeeId && checklistItems.get(x.itemId)?.title === item.title)))) continue;
          let itemId = a.itemId;
          if (item.ownerId) { itemId = newId(); checklistItems.set(itemId, { ...item, id: itemId, ownerId: toEmployeeId, version: 1 }); }
          checklistAssignments.push({ ...a, itemId, id: newId(), employeeId: toEmployeeId, startsOn: taskStartsToday(s.role, today) ? today : addDays(today, 1), endsOn: null, active: true });
          n++;
        }
        audit(s.profileId, 'checklist.copy', 'profile', toEmployeeId, `Copied ${n} duties from another person`);
        return n;
      },
      async ensureDay(date) {
        requireManagement();
        const d = parse(() => isoDateSchema.parse(date));
        const today = istDate(new Date(now()));
        const earliest = istDate(new Date(now() - 31 * 86_400_000));
        if (d > today || d < earliest) throw new ServiceError('VALIDATION', 'The date must be within the last 31 days and not in the future');
        let made = 0;
        for (const p of profiles.values()) if (p.role === 'employee' && p.isActive) made += generateChecklist(p.id, d);
        return made;
      },
      async listOccurrences(filter = {}) {
        requireManagement();
        return clone(
          occurrences
            .filter((o) => (!filter.date || o.date === filter.date) && (!filter.employeeId || o.employeeId === filter.employeeId))
            .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title)),
        );
      },
      async myChecklist() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a checklist');
        const today = istDate(new Date(now()));
        generateChecklist(s.profileId, today);
        return clone(occurrences.filter((o) => o.employeeId === s.profileId && o.date === today).sort((a, b) => a.title.localeCompare(b.title)));
      },
      async complete(occurrenceId, done) { return completeLine(occurrenceId, done); },
      async myMissed() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a checklist');
        const today = istDate(new Date(now()));
        for (let d = addDays(today, -7); d < today; d = addDays(d, 1)) generateChecklist(s.profileId, d);
        return clone(occurrences
          .filter((o) => o.employeeId === s.profileId && o.status === 'pending' && counts(o) && o.date < today && o.date >= addDays(today, -7))
          .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title)));
      },
      async completeMissed(occurrenceId) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees complete checklist items');
        const o = occurrences.find((x) => x.id === occurrenceId && x.employeeId === s.profileId);
        if (!o) throw new ServiceError('NOT_FOUND', 'Item not found');
        const today = istDate(new Date(now()));
        if (o.date >= today) throw new ServiceError('CONFLICT', "Use today's list for today's items");
        if (o.date < addDays(today, -7)) throw new ServiceError('CONFLICT', 'Only the last 7 days can be ticked late');
        if (o.status === 'waived') throw new ServiceError('CONFLICT', 'This item was waived by management');
        if (o.status !== 'completed') { assertDayOpen(s.profileId); o.status = 'completed'; o.completedAt = new Date(now()).toISOString(); }
        return clone(o);
      },
      async sendAsRequired({ itemId, employeeIds }) {
        const s = requireManagement();
        const ids = [...new Set(employeeIds)];
        if (ids.length === 0 || ids.length > 200) throw new ServiceError('VALIDATION', 'Choose 1-200 people');
        const item = mustFind(checklistItems.get(itemId), 'Item');
        if (item.recurrence.kind !== 'as_required') throw new ServiceError('VALIDATION', 'Only "as required" items can be sent');
        if (item.status !== 'active') throw new ServiceError('CONFLICT', 'This item is paused or stopped');
        const today = istDate(new Date(now()));
        const r = { sent: 0, notWorking: 0, already: 0 };
        for (const e of ids) {
          const emp = profiles.get(e);
          if (emp?.role !== 'employee' || !emp.isActive) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
          if (!isWorkingDay(e, today) && details.get(e)?.scheduleMode !== 'flexible') { r.notWorking++; continue; }
          let a = checklistAssignments.find((x) => x.itemId === itemId && x.employeeId === e && x.active);
          if (!a) {
            a = { id: newId(), itemId, employeeId: e, startsOn: today, endsOn: null, active: true, recurrence: null, targetTime: null, isRequired: null };
            checklistAssignments.push(a);
          }
          const assignment = a;
          if (occurrences.some((o) => occurrenceAssignment.get(o.id) === assignment.id && o.date === today)) { r.already++; continue; }
          const o: ChecklistOccurrence = {
            id: newId(), itemId, employeeId: e, employeeName: emp.fullName, date: today, title: item.title,
            isRequired: false, targetTime: a.targetTime ?? item.targetTime, status: 'pending', completedAt: null, source: 'as_required',
            instructions: item.instructions, steps: [...(item.steps ?? [])], stepsDone: [],
          };
          occurrences.push(o);
          occurrenceAssignment.set(o.id, a.id);
          addNotice(e, 'as_required', o.id, `Added to your list today: ${item.title}`, item.instructions?.slice(0, 200) ?? 'Open your list and tick it when it is done.');
          r.sent++;
        }
        audit(s.profileId, 'checklist.send_as_required', 'checklist_item', itemId,
          `Sent "${item.title}" to ${r.sent} people for today (${r.notWorking} not working, ${r.already} already had it)`);
        return r;
      },
      async myUpcoming() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a checklist');
        return upcomingMonthlyFor(s.profileId, istDate(new Date(now()))).map(toUpcoming);
      },
      async completeEarly(itemId, done) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees complete checklist items');
        const u = upcomingMonthlyFor(s.profileId, istDate(new Date(now()))).find((x) => x.item.id === itemId);
        if (!u) throw new ServiceError('CONFLICT', 'Only monthly tasks due in the next 7 days can be ticked early');
        assertDayOpen(s.profileId);
        let o = u.occ;
        if (!o) {
          if (!done) throw new ServiceError('CONFLICT', 'It is not ticked');
          o = {
            id: newId(), itemId, employeeId: s.profileId, employeeName: profiles.get(s.profileId)?.fullName ?? null, date: u.due, title: u.item.title,
            isRequired: u.a.isRequired ?? u.item.isRequired, targetTime: u.a.targetTime ?? u.item.targetTime, status: 'completed',
            completedAt: new Date(now()).toISOString(), source: 'monthly',
            instructions: u.item.instructions, steps: [...(u.item.steps ?? [])], stepsDone: [...(u.item.steps ?? [])],
          };
          occurrences.push(o);
          occurrenceAssignment.set(o.id, u.a.id);
        } else if (o.status === 'waived') {
          throw new ServiceError('CONFLICT', 'This item was waived by management');
        } else if (done && o.status === 'pending') {
          o.status = 'completed'; o.completedAt = new Date(now()).toISOString();
        } else if (!done && o.status === 'completed') {
          o.status = 'pending'; o.completedAt = null;
        }
        return toUpcoming({ ...u, occ: o });
      },
      async myAllTasks() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a checklist');
        const today = istDate(new Date(now()));
        return myAssignments(s.profileId, today).map(({ a, item, rule }) => {
          const { due, occ } = myTaskLine(s.profileId, a, rule, today);
          const done = occ?.status === 'completed' ? occ : undefined;
          return {
            itemId: item.id, title: item.title, instructions: item.instructions ?? null, recurrence: rule, dueDate: due,
            doneAt: done?.completedAt ?? null, canUndo: !!done?.completedAt && istDate(new Date(done.completedAt)) === today,
          };
        }).sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.title.localeCompare(b.title));
      },
      async tickMyTask(itemId, done) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees complete checklist items');
        const today = istDate(new Date(now()));
        const mine = myAssignments(s.profileId, today).find((x) => x.item.id === itemId);
        if (!mine) throw new ServiceError('NOT_FOUND', 'Item not found');
        const { a, item, rule } = mine;
        if (rule.kind !== 'monthly' && rule.kind !== 'as_required') throw new ServiceError('VALIDATION', 'Tick this task on today\'s list');
        assertDayOpen(s.profileId);
        const { due, occ } = myTaskLine(s.profileId, a, rule, today);
        const at = new Date(now()).toISOString();
        if (!done) {
          if (occ?.status !== 'completed') return;
          if (!occ.completedAt || istDate(new Date(occ.completedAt)) !== today) throw new ServiceError('CONFLICT', 'Only a tick made today can be removed');
          occ.status = 'pending'; occ.completedAt = null; occ.stepsDone = [];
        } else if (!occ) {
          const ahead = due !== null && due >= today;
          const o: ChecklistOccurrence = {
            id: newId(), itemId, employeeId: s.profileId, employeeName: profiles.get(s.profileId)?.fullName ?? null, date: ahead ? due : today,
            title: item.title, isRequired: ahead, targetTime: a.targetTime ?? item.targetTime, status: 'completed', completedAt: at,
            source: rule.kind, extra: rule.kind === 'monthly' && !ahead,
            instructions: item.instructions, steps: [...(item.steps ?? [])], stepsDone: [...(item.steps ?? [])],
          };
          occurrences.push(o);
          occurrenceAssignment.set(o.id, a.id);
        } else if (occ.status === 'waived') {
          throw new ServiceError('CONFLICT', 'This item was waived by management');
        } else if (occ.status === 'pending') {
          occ.status = 'completed'; occ.completedAt = at; occ.stepsDone = [...(occ.steps ?? [])];
        }
      },
      async listExceptions(range) {
        requireManagement();
        return clone([...exceptions].reverse().filter((x) => !range || istDate(new Date(x.createdAt)) >= range.from));
      },
      async decideException(input) {
        const s = requireManagement();
        const v = parse(() => decideCorrectionSchema.parse(input));
        const note = v.note && v.note.length > 0 ? v.note : null;
        if (!v.approve && !note) throw new ServiceError('VALIDATION', 'Say why it was rejected');
        const x = mustFind(exceptions.find((e) => e.id === v.id), 'Early check-out');
        if (x.status !== 'pending') throw new ServiceError('CONFLICT', 'Already decided');
        if (x.employeeId === s.profileId) throw new ServiceError('FORBIDDEN', 'You cannot decide your own check-out');
        x.status = v.approve ? 'approved' : 'rejected';
        x.decisionNote = note;
        x.decidedAt = new Date(now()).toISOString();
        audit(s.profileId, v.approve ? 'attendance.early_checkout_accepted' : 'attendance.early_checkout_rejected', 'checkout_exception', x.id,
          `${v.approve ? 'Accepted' : 'Rejected'} early check-out of ${x.employeeName ?? 'employee'}`);
        return clone(x);
      },
    },

    departments: {
      async list() {
        requireManagement();
        return [...departments.values()].sort((a, b) => a.localeCompare(b));
      },
      async create(name) {
        const s = requireManagement();
        const clean = parse(() => departmentNameSchema.parse(name));
        const existing = departments.get(clean.toLowerCase());
        if (existing) return existing;
        departments.set(clean.toLowerCase(), clean);
        audit(s.profileId, 'department.insert', 'department', null, `Department created: ${clean}`);
        return clean;
      },
    },

    requests: {
      async site() {
        const w = requestSite(requireSession().profileId);
        return w ? { id: w.id, name: w.name } : null;
      },
      async send(note) {
        const s = requireSession();
        const n = note.trim();
        if (n.length === 0 || n.length > 1000) throw new ServiceError('VALIDATION', 'Write 1 to 1000 characters');
        const w = requestSite(s.profileId);
        if (!w) throw new ServiceError('CONFLICT', 'Check in at a property to send a request');
        if (assignedItems.filter((x) => x.sourceWorkplaceId && x.assignedById === s.profileId && isItemActive(x.status)).length >= 10) {
          throw new ServiceError('CONFLICT', 'You already have 10 requests open');
        }
        const [first] = activeManagers(w.id);
        const me = profiles.get(s.profileId)?.fullName ?? null;
        const item: AssignedItem = {
          id: newId(), kind: 'task', title: n.slice(0, 120), details: n.length > 120 ? n : null, assigneeId: first!,
          assigneeName: profiles.get(first!)?.fullName ?? null, assignedById: s.profileId, assignedByName: me, dueDate: null,
          isRequired: false, priority: 'normal', status: 'open', completedAt: null, completedNote: null, createdAt: new Date(now()).toISOString(),
          requiresApproval: false, submittedAt: null, decidedAt: null, decisionNote: null, parentItemId: null,
          followUpEnabled: false, maxOverdueReminders: 3, sourceWorkplaceId: w.id,
        };
        assignedItems.push(item);
        logItem(item, null, s.profileId, null);
        for (const id of activeManagers(w.id)) addNotice(id, 'site_request', item.id, `Request from ${w.name}: ${item.title}`, `Sent by ${me}`);
        return { id: item.id };
      },
      async list() {
        const s = requireSession();
        return assignedItems
          .filter((x) => x.sourceWorkplaceId && x.status !== 'cancelled'
            && (x.assignedById === s.profileId || x.assigneeId === s.profileId || (x.status === 'open' && isTagged(x, s.profileId))))
          .reverse()
          .sort((a, b) => Number(isItemActive(b.status)) - Number(isItemActive(a.status)))
          .map((x) => ({
            id: x.id, box: x.assignedById === s.profileId ? 'sent' as const : 'received' as const, title: x.title, details: x.details,
            status: x.status, createdAt: x.createdAt, completedAt: x.completedAt, site: workplaces.get(x.sourceWorkplaceId!)?.name ?? '',
            requester: x.assignedByName ?? '', holder: x.status === 'open' ? null : x.assigneeName,
          }));
      },
      async managers() {
        requireManagement();
        return clone(managers);
      },
      async tag(workplaceId, employeeId) {
        requireManagement();
        if ((mustFind(workplaces.get(workplaceId), 'Workplace').kind ?? 'property') !== 'property') throw new ServiceError('VALIDATION', 'Only a property has people tagged to it');
        const p = profiles.get(employeeId);
        if (!p || p.role !== 'employee' || !p.isActive) throw new ServiceError('VALIDATION', 'Tag an active employee');
        if (!managers.some((x) => x.workplaceId === workplaceId && x.employeeId === employeeId)) managers.push({ workplaceId, employeeId });
      },
      async untag(workplaceId, employeeId) {
        requireManagement();
        const i = managers.findIndex((x) => x.workplaceId === workplaceId && x.employeeId === employeeId);
        if (i < 0) return;
        managers.splice(i, 1);
        const [next] = activeManagers(workplaceId);
        if (!next) return;
        for (const x of assignedItems) {
          if (x.sourceWorkplaceId === workplaceId && x.status === 'open' && x.assigneeId === employeeId) { x.assigneeId = next; x.assigneeName = profiles.get(next)?.fullName ?? null; }
        }
      },
    },

    assigned: {
      async addMine(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees add their own tasks');
        const v = parse(() => ownTaskSchema.parse(input));
        if (v.dueDate !== null && v.dueDate < istDate(new Date(now()))) throw new ServiceError('VALIDATION', 'The due date cannot be in the past');
        assertDayOpen(s.profileId);
        const name = profiles.get(s.profileId)?.fullName ?? null;
        const item: AssignedItem = {
          id: newId(), kind: 'task', title: v.title, details: v.details || null, assigneeId: s.profileId, assigneeName: name,
          assignedById: s.profileId, assignedByName: name, dueDate: v.dueDate, isRequired: false, priority: 'normal', status: 'open',
          completedAt: null, completedNote: null, createdAt: new Date(now()).toISOString(), requiresApproval: false, submittedAt: null,
          decidedAt: null, decisionNote: null, parentItemId: null, followUpEnabled: true, maxOverdueReminders: 3, steps: [], stepsDone: [],
        };
        assignedItems.push(item);
        logItem(item, null, s.profileId, null);
        for (const p of profiles.values()) {
          if (p.isActive && isManagement(p.role)) addNotice(p.id, 'assigned_item', item.id, `${name ?? 'Employee'} added a task: ${item.title}`, item.details ?? 'You can edit or delete it');
        }
        audit(s.profileId, 'assigned_item.add_own', 'assigned_item', item.id, `Added their own task "${item.title}"`);
        return clone(item);
      },
      async create(input) {
        const s = requireManagement();
        const v = parse(() => assignedItemInputSchema.parse(input));
        const today = istDate(new Date(now()));
        if (v.dueDate !== null && v.dueDate < today) throw new ServiceError('VALIDATION', 'The due date cannot be in the past');
        const ids = [...new Set(v.assigneeIds)];
        for (const id of ids) {
          const p = profiles.get(id);
          if (!p || p.role !== 'employee' || !p.isActive) throw new ServiceError('NOT_FOUND', 'Every person must be an active employee');
        }
        const base = v.kind === 'task' ? 'New task' : v.kind === 'follow_up' ? 'Follow-up' : 'For your information';
        const label = v.priority === 'high' ? `Urgent: ${base.toLowerCase()}` : base;
        const made: AssignedItem[] = [];
        for (const id of ids) {
          const item: AssignedItem = {
            id: newId(), kind: v.kind, title: v.title, details: v.details && v.details.length > 0 ? v.details : null,
            assigneeId: id, assigneeName: profiles.get(id)?.fullName ?? null, assignedById: s.profileId,
            assignedByName: profiles.get(s.profileId)?.fullName ?? null, dueDate: v.dueDate,
            isRequired: v.kind !== 'info', priority: v.priority, status: 'open', completedAt: null, completedNote: null,
            createdAt: new Date(now()).toISOString(),
            requiresApproval: v.kind === 'info' ? false : v.requiresApproval, submittedAt: null, decidedAt: null, decisionNote: null,
            parentItemId: null, followUpEnabled: true, maxOverdueReminders: 3,
            steps: v.kind === 'info' ? [] : [...(v.steps ?? [])], stepsDone: [],
          };
          assignedItems.push(item);
          logItem(item, null, s.profileId, null);
          made.push(item);
          addNotice(id, 'assigned_item', item.id, `${label}: ${item.title}`,
            [item.dueDate ? `Due ${item.dueDate}` : null, item.requiresApproval ? 'Needs approval when done' : null, item.details ? item.details.slice(0, 200) : null].filter(Boolean).join(' · '));
        }
        audit(s.profileId, 'assigned_item.create', 'assigned_item', null, `Gave ${v.kind} "${v.title}" to ${ids.length} people`);
        return clone(made);
      },
      async list(filter = {}) {
        requireManagement();
        return clone(
          assignedItems
            .filter((x) => (!filter.employeeId || x.assigneeId === filter.employeeId) && (!filter.status || x.status === filter.status))
            .reverse(),
        );
      },
      async listMine() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have tasks');
        createDueReminders();
        createTaskFollowups();
        const mine = assignedItems.filter((x) => x.assigneeId === s.profileId && x.status !== 'cancelled' && !x.sourceWorkplaceId);
        const open = mine.filter((x) => isItemUnfinished(x.status))
          .sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.createdAt.localeCompare(b.createdAt));
        const done = mine.filter((x) => x.status === 'done').sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')).slice(0, 20);
        return clone([...open, ...done]);
      },
      async tickStep(id, step, done) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees finish tasks');
        const x = assignedItems.find((i) => i.id === id && i.assigneeId === s.profileId);
        if (!x?.steps?.includes(step)) throw new ServiceError('NOT_FOUND', 'Item not found');
        if (!isItemActive(x.status)) throw new ServiceError('CONFLICT', 'This task can no longer be changed');
        assertDayOpen(s.profileId);
        x.stepsDone = x.steps.filter((k) => (k === step ? done : x.stepsDone?.includes(k)));
        return clone(x);
      },
      async complete(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees finish tasks');
        const v = parse(() => completeAssignedItemSchema.parse(input));
        const found = assignedItems.find((i) => i.id === v.id);
        if (found) claim(found, s);
        const x = found?.assigneeId === s.profileId ? found : undefined;
        if (!x) throw new ServiceError('NOT_FOUND', 'Item not found');
        if (x.status === 'cancelled') throw new ServiceError('CONFLICT', 'This was cancelled by management');
        if (x.kind !== 'info' && isItemActive(x.status)) assertDayOpen(s.profileId);
        if (isItemActive(x.status) && x.requiresApproval) {
          const from = x.status;
          x.stepsDone = [...(x.steps ?? [])];
          x.status = 'submitted'; x.submittedAt = new Date(now()).toISOString(); x.completedNote = v.note && v.note.length > 0 ? v.note : null;
          logItem(x, from, s.profileId, x.completedNote);
          addNotice(x.assignedById, 'assigned_item_submitted', x.id, `${profiles.get(s.profileId)?.fullName ?? 'Employee'} asks for approval: ${x.title}`,
            x.completedNote ? `“${x.completedNote.slice(0, 200)}”` : 'Ready for your approval');
        } else if (isItemActive(x.status)) {
          const from = x.status;
          x.stepsDone = [...(x.steps ?? [])];
          x.status = 'done'; x.completedAt = new Date(now()).toISOString(); x.completedNote = v.note && v.note.length > 0 ? v.note : null;
          logItem(x, from, s.profileId, x.completedNote);
          if (x.assignedById !== s.profileId) {
            addNotice(x.assignedById, 'assigned_item_done', x.id,
              `${profiles.get(s.profileId)?.fullName ?? 'Employee'} ${x.kind === 'info' ? 'read' : 'finished'}: ${x.title}`,
              x.completedNote ? `“${x.completedNote.slice(0, 200)}”` : 'Done');
          }
        }
        return clone(x);
      },
      async accept(id) {
        const x = ownTask(id);
        if (x.status === 'cancelled') throw new ServiceError('CONFLICT', 'This was cancelled by management');
        if (x.status === 'open') { assertDayOpen(x.assigneeId!); x.status = 'accepted'; logItem(x, 'open', x.assigneeId, null); }
        return clone(x);
      },
      async start(id) {
        const x = ownTask(id);
        if (x.status === 'open' || x.status === 'accepted' || x.status === 'changes_requested') {
          assertDayOpen(x.assigneeId!);
          const from = x.status; x.status = 'in_progress'; logItem(x, from, x.assigneeId, null);
        } else if (x.status !== 'in_progress') throw new ServiceError('CONFLICT', 'This task is not open');
        return clone(x);
      },
      async decide(input) {
        const s = requireManagement();
        const v = parse(() => decideItemSchema.parse(input));
        const x = mustFind(assignedItems.find((i) => i.id === v.id), 'Item');
        if (x.kind === 'info') throw new ServiceError('VALIDATION', 'Information is only read');
        if (!(x.status === 'submitted' || (v.approve && isItemActive(x.status)))) throw new ServiceError('CONFLICT', 'This task is not waiting for approval');
        const from = x.status;
        const at = new Date(now()).toISOString();
        x.decidedAt = at; x.decisionNote = v.note && v.note.length > 0 ? v.note : null;
        if (v.approve) {
          x.status = 'done'; x.completedAt = x.submittedAt ?? at;
          addNotice(x.assigneeId, 'assigned_item_approved', x.id, `${from === 'submitted' ? 'Approved' : 'Marked done by management'}: ${x.title}`, x.decisionNote ? `“${x.decisionNote}”` : 'Well done');
        } else {
          x.status = 'changes_requested';
          addNotice(x.assigneeId, 'assigned_item_changes', x.id, `Changes needed: ${x.title}`, x.decisionNote ?? '');
        }
        logItem(x, from, s.profileId, x.decisionNote);
        audit(s.profileId, v.approve ? 'assigned_item.approve' : 'assigned_item.changes', 'assigned_item', x.id, `${v.approve ? 'Approved' : 'Asked for changes on'} "${x.title}"`);
        return clone(x);
      },
      async setFollowUp(input) {
        const s = requireManagement();
        const v = parse(() => setFollowUpSchema.parse(input));
        const x = mustFind(assignedItems.find((i) => i.id === v.id), 'Task');
        x.followUpEnabled = v.enabled;
        x.maxOverdueReminders = v.maxOverdueReminders;
        audit(s.profileId, 'assigned_item.followup', 'assigned_item', x.id, `Follow-ups ${v.enabled ? 'on' : 'off'} for "${x.title}" (overdue reminders: ${v.maxOverdueReminders})`);
        return clone(x);
      },
      async createFollowUp(input) {
        const s = requireManagement();
        const v = parse(() => followUpTaskSchema.parse(input));
        const parent = mustFind(assignedItems.find((i) => i.id === v.parentId), 'Task');
        const today = istDate(new Date(now()));
        if (v.dueDate !== null && v.dueDate < today) throw new ServiceError('VALIDATION', 'The due date cannot be in the past');
        const p = profiles.get(parent.assigneeId);
        if (!p || p.role !== 'employee' || !p.isActive) throw new ServiceError('NOT_FOUND', 'The person is no longer active');
        const item: AssignedItem = {
          id: newId(), kind: 'follow_up', title: v.title, details: v.details && v.details.length > 0 ? v.details : null,
          assigneeId: parent.assigneeId, assigneeName: p.fullName, assignedById: s.profileId,
          assignedByName: profiles.get(s.profileId)?.fullName ?? null, dueDate: v.dueDate, isRequired: v.isRequired, priority: parent.priority,
          status: 'open', completedAt: null, completedNote: null, createdAt: new Date(now()).toISOString(),
          requiresApproval: false, submittedAt: null, decidedAt: null, decisionNote: null,
          parentItemId: parent.id, followUpEnabled: true, maxOverdueReminders: 3,
        };
        assignedItems.push(item);
        logItem(item, null, s.profileId, null);
        addNotice(item.assigneeId, 'assigned_item', item.id, `Follow-up: ${item.title}`,
          [`Follows up "${parent.title}"`, item.dueDate ? `Due ${item.dueDate}` : null].filter(Boolean).join(' · '));
        audit(s.profileId, 'assigned_item.follow_up', 'assigned_item', item.id, `Follow-up "${item.title}" linked to "${parent.title}"`);
        return clone(item);
      },
      async links(itemId) {
        const s = requireSession();
        const x = assignedItems.find((i) => i.id === itemId);
        if (!x || (s.role === 'employee' && x.assigneeId !== s.profileId)) throw new ServiceError('NOT_FOUND', 'Task not found');
        const parent = x.parentItemId ? assignedItems.find((i) => i.id === x.parentItemId) ?? null : null;
        return clone({ parent, followUps: assignedItems.filter((i) => i.parentItemId === x.id) });
      },
      async history(itemId) {
        const s = requireSession();
        const x = assignedItems.find((i) => i.id === itemId);
        if (!x || (s.role === 'employee' && x.assigneeId !== s.profileId)) throw new ServiceError('NOT_FOUND', 'Task not found');
        return clone(itemEvents.filter((e) => e.itemId === itemId));
      },
      async messages(itemId) {
        const s = requireSession();
        const x = assignedItems.find((i) => i.id === itemId);
        if (!x) throw new ServiceError('NOT_FOUND', 'Task not found');
        if (!canSee(x, s)) throw new ServiceError('FORBIDDEN', 'Not your task');
        return clone(itemMessages.filter((m) => m.itemId === itemId));
      },
      async postMessage(input) {
        const s = requireSession();
        const x = assignedItems.find((i) => i.id === input.itemId);
        if (!x) throw new ServiceError('NOT_FOUND', 'Task not found');
        if (!canSee(x, s)) throw new ServiceError('FORBIDDEN', 'Not your task');
        const v = parse(() => postItemMessageSchema.parse(input));
        claim(x, s);
        if (x.status === 'cancelled') throw new ServiceError('CONFLICT', 'This task is closed');
        if (itemMessages.filter((m) => m.itemId === x.id).length >= 200) throw new ServiceError('CONFLICT', 'This conversation is full');
        const me = profiles.get(s.profileId);
        const msg: ItemMessage = { id: newId(), itemId: x.id, authorId: s.profileId, authorName: me?.fullName ?? null, body: v.body, createdAt: new Date(now()).toISOString() };
        itemMessages.push(msg);
        const other = s.profileId === x.assigneeId ? x.assignedById : x.assigneeId;
        if (other !== s.profileId) addNotice(other, 'item_message', x.id, `${me?.fullName ?? 'Someone'} on: ${x.title}`, v.body.slice(0, 200));
        if (x.sourceWorkplaceId) {
          const also = s.profileId === x.assignedById
            ? (x.status === 'open' ? activeManagers(x.sourceWorkplaceId).filter((id) => id !== x.assigneeId) : [])
            : (s.profileId !== x.assigneeId ? [x.assignedById] : []);
          for (const id of also) addNotice(id, 'item_message', x.id, `${me?.fullName ?? 'Someone'} on: ${x.title}`, v.body.slice(0, 200));
        }
        return clone(msg);
      },
      async photos(itemId) {
        const s = requireSession();
        const x = assignedItems.find((i) => i.id === itemId);
        if (!x) throw new ServiceError('NOT_FOUND', 'Task not found');
        if (!canSee(x, s)) throw new ServiceError('FORBIDDEN', 'Not your task');
        return clone(taskPhotos.filter((p) => p.itemId === itemId && Date.parse(p.expiresAt) > now()));
      },
      async addPhoto(input) {
        const s = requireSession();
        const x = assignedItems.find((i) => i.id === input.itemId);
        if (!x) throw new ServiceError('NOT_FOUND', 'Task not found');
        if (!canSee(x, s)) throw new ServiceError('FORBIDDEN', 'Not your task');
        claim(x, s);
        const size = input.data instanceof Blob ? input.data.size : input.data.byteLength;
        const bad = checkPhoto({ size, contentType: input.contentType });
        if (bad) throw new ServiceError('VALIDATION', bad);
        if (x.status === 'cancelled') throw new ServiceError('CONFLICT', 'This task is closed');
        if (taskPhotos.filter((p) => p.itemId === x.id && Date.parse(p.expiresAt) > now()).length >= PHOTO_MAX_PER_TASK) {
          throw new ServiceError('CONFLICT', `At most ${PHOTO_MAX_PER_TASK} photos per task`);
        }
        if (x.assigneeId === s.profileId && x.kind !== 'info' && isItemActive(x.status)) assertDayOpen(s.profileId);
        const id = newId();
        const created = now();
        const photo: TaskPhoto = {
          id, itemId: x.id, uploaderId: s.profileId, path: `${x.id}/${id}.${photoExtension(input.contentType)}`, sizeBytes: size,
          contentType: input.contentType.toLowerCase(), createdAt: new Date(created).toISOString(), expiresAt: new Date(created + PHOTO_KEEP_DAYS * 86_400_000).toISOString(),
        };
        taskPhotos.push(photo);
        const other = s.profileId === x.assigneeId ? x.assignedById : x.assigneeId;
        if (other !== s.profileId) addNotice(other, 'item_message', x.id, `${profiles.get(s.profileId)?.fullName ?? 'Someone'} added a photo: ${x.title}`, 'Open the task to see it.');
        return clone(photo);
      },
      async photoUrl(path) {
        const s = requireSession();
        const p = taskPhotos.find((x) => x.path === path && Date.parse(x.expiresAt) > now());
        const item = p && assignedItems.find((i) => i.id === p.itemId);
        if (!p || !item || !canSee(item, s)) throw new ServiceError('NOT_FOUND', 'Photo not found');
        return `memory://photos/${p.path}`;
      },
      async photoStorage() {
        requireManagement();
        const live = taskPhotos.filter((p) => Date.parse(p.expiresAt) > now());
        return { usedBytes: live.reduce((a, p) => a + p.sizeBytes, 0), limitBytes: 1_073_741_824, photos: live.length };
      },
      async update(input) {
        const s = requireManagement();
        const v = parse(() => assignedItemEditSchema.parse(input));
        const x = mustFind(assignedItems.find((i) => i.id === v.id), 'Item');
        if (x.sourceWorkplaceId || !['open', 'accepted', 'in_progress', 'changes_requested'].includes(x.status)) throw new ServiceError('CONFLICT', 'This task can no longer be changed');
        if (v.dueDate !== x.dueDate && v.dueDate !== null && v.dueDate < istDate(new Date(now()))) throw new ServiceError('VALIDATION', 'The deadline cannot be in the past');
        const next = { title: v.title, details: v.details || null, dueDate: v.dueDate, priority: v.priority, isRequired: x.kind !== 'info' && v.isRequired };
        const steps = x.kind === 'info' ? [] : (v.steps ?? x.steps ?? []);
        if (steps.join('\n') === (x.steps ?? []).join('\n') && (Object.keys(next) as (keyof typeof next)[]).every((k) => next[k] === x[k])) return clone(x);
        Object.assign(x, next, { steps, stepsDone: steps.filter((k) => x.stepsDone?.includes(k)) });
        addNotice(x.assigneeId, 'assigned_item', x.id, `Task changed: ${x.title}`, x.details ?? '');
        audit(s.profileId, 'assigned_item.edit', 'assigned_item', x.id, `Edited "${x.title}"`);
        return clone(x);
      },
      async cancel(id) {
        const s = requireManagement();
        const x = mustFind(assignedItems.find((i) => i.id === id), 'Item');
        if (isItemUnfinished(x.status)) {
          const from = x.status;
          x.status = 'cancelled'; x.decidedAt = new Date(now()).toISOString();
          logItem(x, from, s.profileId, null);
          audit(s.profileId, 'assigned_item.cancel', 'assigned_item', x.id, `Cancelled "${x.title}" for ${x.assigneeName ?? 'employee'}`);
        }
        return clone(x);
      },
    },

    pay: {
      async settings() {
        requireSession();
        return clone(paySettings);
      },
      async setSettings(input) {
        const s = requireManagement();
        const v = parse(() => paySettingsInputSchema.parse(input));
        if (v.splitLeave && v.casualLeaveDays! + v.sickLeaveDays! > 60) throw new ServiceError('VALIDATION', 'Casual and sick leave together must be 60 days or fewer');
        if (v.splitLeave === undefined && v.annualLeaveDays !== undefined && paySettings.casualLeaveDays !== null && paySettings.sickLeaveDays !== null) {
          throw new ServiceError('VALIDATION', 'Leave is split into casual and sick: change those, or stop splitting it');
        }
        if (v.penaltyRupees !== undefined) paySettings.adjustmentPaise = v.penaltyRupees;
        if (v.dayBasis !== undefined) paySettings.dayBasis = v.dayBasis;
        if (v.splitLeave) {
          paySettings.casualLeaveDays = v.casualLeaveDays!; paySettings.sickLeaveDays = v.sickLeaveDays!;
          paySettings.annualLeaveDays = v.casualLeaveDays! + v.sickLeaveDays!;
        } else {
          if (v.splitLeave === false) { paySettings.casualLeaveDays = null; paySettings.sickLeaveDays = null; }
          if (v.annualLeaveDays !== undefined) paySettings.annualLeaveDays = v.annualLeaveDays;
        }
        audit(s.profileId, 'pay.settings', 'pay_settings', null, `Pay settings: penalty ${formatRupees(paySettings.adjustmentPaise)}`);
        return clone(paySettings);
      },
      async period(date) {
        requireManagement();
        const today = istDate(new Date(now()));
        const day = date === undefined ? today : date.length === 7 ? `${date}-01` : date;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < addDays(today, -1100) || day > addDays(today, 400)) throw new ServiceError('VALIDATION', 'Choose a date in the last three years');
        const waiting = payCycles.find((c) => c.effectiveFrom > today);
        return { ...periodAt(day), startDay: payCycles.filter((c) => c.effectiveFrom <= day).at(-1)!.startDay, next: waiting ? { from: waiting.effectiveFrom, startDay: waiting.startDay } : null };
      },
      /** Mirrors set_pay_cycle() (0085). */
      async setCycle(input) {
        const s = requireAdmin();
        const v = parse(() => setPayCycleSchema.parse(input));
        const today = istDate(new Date(now()));
        const runningEnd = periodAt(today).end;
        const since = payPeriodFromNow(v.startDay, today).start;
        const atOnce = v.from === since;
        const from = atOnce ? since : addDays(runningEnd, 1);
        if (v.from !== from) throw new ServiceError('CONFLICT', 'The running pay period has changed. Open this page again and check the dates.');
        const present = payCycles.filter((c) => c.effectiveFrom <= today).at(-1)!.startDay;
        const waiting = payCycles.find((c) => c.effectiveFrom > today);
        if (v.startDay === (atOnce ? present : waiting?.startDay ?? present)) throw new ServiceError('CONFLICT', 'Pay periods already start on that day');
        if (atOnce && salaryRuns.some((r) => r.status === 'final' && r.end >= from)) throw new ServiceError('CONFLICT', `A closed pay period has days from ${shortDay(from, true)} on. Start with the next period instead.`);
        const kept = payCycles.filter((c) => c.effectiveFrom <= today && !(atOnce && c.effectiveFrom >= from));
        payCycles = v.startDay === present ? kept : [...kept, { effectiveFrom: from, startDay: v.startDay }];
        const next = periodAt(from);
        audit(s.profileId, 'pay.cycle', 'pay_settings', null, v.startDay === present ? `Took back the change of pay dates: pay periods still start on day ${present}`
          : `Pay periods start on day ${v.startDay} from ${from} (before: day ${present})`);
        const told = [...profiles.values()].filter((p) => p.isActive && p.id !== s.profileId
          && (paySettings.noticeEveryone || (p.id === paySettings.noticeTestPersonId && p.role === 'employee')));
        const [title, body] = v.startDay === present
          ? ['Pay dates stay as they are', `The change you were told about will not happen. After ${shortDay(runningEnd)} comes ${shortDay(next.start)} to ${shortDay(next.end, true)}.`]
          : atOnce ? ['Pay dates have changed', `Pay now runs from ${shortDay(next.start)} to ${shortDay(next.end, true)}. The period before it ended on ${shortDay(addDays(from, -1))}.`]
          : [`Pay dates change from ${shortDay(from)}`, `The present pay period still ends on ${shortDay(runningEnd)}. The next one is ${shortDay(next.start)} to ${shortDay(next.end, true)}.`];
        for (const p of told) {
          notifications.push({ id: newId(), recipientId: p.id, kind: 'pay_period', entityId: null, flagged: false, readAt: null, createdAt: new Date(now()).toISOString(), title: title!, body: body! });
        }
        return { ...next, told: told.length };
      },
      async setNotice(input) {
        const s = requireAdmin();
        const v = parse(() => setPayNoticeSchema.parse(input));
        const test = v.testPersonId === null ? null : profiles.get(v.testPersonId);
        if (v.testPersonId !== null && (test?.role !== 'employee' || !test.isActive)) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
        paySettings.noticeEveryone = v.everyone;
        paySettings.noticeTestPersonId = v.testPersonId;
        audit(s.profileId, 'pay.notice', 'pay_settings', null, `Changes of pay dates are told to ${v.everyone ? 'everyone' : test ? `${test.fullName} only` : 'nobody'}`);
        return clone(paySettings);
      },
      async listRates(employeeId) {
        const s = requireSession();
        const who = isManagement(s.role) ? employeeId : s.profileId;
        return clone(payRates.filter((r) => !who || r.employeeId === who)
          .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || a.employeeId.localeCompare(b.employeeId))
          .map(({ setById: _x, ...r }) => r));
      },
      async setRate(input) {
        const s = requireManagement();
        const v = parse(() => setPayRateSchema.parse(input));
        const emp = profiles.get(v.employeeId);
        if (!emp || emp.role !== 'employee') throw new ServiceError('NOT_FOUND', 'Employee not found');
        const today = istDate(new Date(now()));
        if (v.effectiveFrom > addDays(today, 366) || v.effectiveFrom < addDays(today, -730)) {
          throw new ServiceError('VALIDATION', 'Choose a start date within two years back and one year ahead');
        }
        const lastFinal = salaryRuns.filter((r) => r.status === 'final').map((r) => r.end).sort((a, b) => a.localeCompare(b)).at(-1);
        if (lastFinal && v.effectiveFrom <= lastFinal) {
          throw new ServiceError('CONFLICT', `Salary up to ${lastFinal} is finalised. Start the new pay after it, or reopen that period.`);
        }
        let r = payRates.find((x) => x.employeeId === v.employeeId && x.effectiveFrom === v.effectiveFrom);
        if (r) { r.basis = v.basis; r.amountPaise = v.rupees; r.setById = s.profileId; r.setByName = profiles.get(s.profileId)?.fullName ?? null; }
        else {
          r = { id: newId(), employeeId: v.employeeId, basis: v.basis, amountPaise: v.rupees, effectiveFrom: v.effectiveFrom, setById: s.profileId,
            setByName: profiles.get(s.profileId)?.fullName ?? null, createdAt: new Date(now()).toISOString() };
          payRates.push(r);
        }
        audit(s.profileId, 'pay.rate_set', 'profile', v.employeeId, `${v.basis === 'monthly' ? 'Monthly salary' : 'Hourly rate'} for ${emp.fullName} set to ${formatRupees(v.rupees)} from ${v.effectiveFrom}`);
        const { setById: _x, ...out } = r;
        return clone(out);
      },
      async listAdjustments(filter = {}) {
        requireManagement();
        const m0 = filter.month ? monthStart(filter.month) : null;
        return clone(payAdjustments
          .filter((x) => (!m0 || (x.workDate >= m0 && x.workDate <= monthEndOf(m0))) && (!filter.from || x.workDate >= filter.from) && (!filter.to || x.workDate <= filter.to) && (!filter.employeeId || x.employeeId === filter.employeeId) && (!filter.status || x.status === filter.status))
          .sort((a, b) => b.workDate.localeCompare(a.workDate) || b.createdAt.localeCompare(a.createdAt)));
      },
      async myAdjustments() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a salary');
        return clone(payAdjustments.filter((x) => x.employeeId === s.profileId)
          .sort((a, b) => b.workDate.localeCompare(a.workDate) || b.createdAt.localeCompare(a.createdAt)));
      },
      async raise(input) {
        const s = requireManagement();
        const v = parse(() => raiseAdjustmentSchema.parse(input));
        const today = istDate(new Date(now()));
        if (v.workDate > today || v.workDate < addDays(today, -62)) throw new ServiceError('VALIDATION', 'The date must be within the last 62 days and not in the future');
        const emp = profiles.get(v.employeeId);
        if (emp?.role !== 'employee' || !emp.isActive) throw new ServiceError('NOT_FOUND', 'Employee not found or inactive');
        if (v.employeeId === s.profileId) throw new ServiceError('FORBIDDEN', 'You cannot do this for yourself');
        payLock(v.workDate);
        if (v.occurrenceId && !occurrences.some((o) => o.id === v.occurrenceId && o.employeeId === v.employeeId)) throw new ServiceError('VALIDATION', "That duty is not this person's");
        if (v.itemId && !assignedItems.some((i) => i.id === v.itemId && i.assigneeId === v.employeeId)) throw new ServiceError('VALIDATION', "That task is not this person's");
        const x: PayAdjustment = {
          id: newId(), employeeId: v.employeeId, employeeName: emp.fullName, kind: v.kind, amountPaise: v.rupees ?? paySettings.adjustmentPaise, workDate: v.workDate, reason: v.reason,
          occurrenceId: v.occurrenceId, itemId: v.itemId, status: v.kind === 'penalty' ? 'pending' : 'given', raisedById: s.profileId,
          raisedByName: profiles.get(s.profileId)?.fullName ?? null, createdAt: new Date(now()).toISOString(), respondedAt: null, disputeReason: null,
          decidedByName: null, decidedAt: null, decisionNote: null, signature: null,
        };
        payAdjustments.push(x);
        const money = formatRupees(x.amountPaise);
        addNotice(x.employeeId, `pay_${x.kind}`, x.id, x.kind === 'penalty' ? `Penalty of ${money}: sign it if you agree` : `Incentive of ${money}`, `${x.workDate} · ${x.reason.slice(0, 200)}`);
        audit(s.profileId, `pay.${x.kind}`, 'pay_adjustment', x.id, `${x.kind === 'penalty' ? 'Penalty' : 'Incentive'} of ${money} for ${emp.fullName} on ${x.workDate}: ${x.reason.slice(0, 200)}`);
        return clone(x);
      },
      async sign(input) {
        const s = requireSession();
        const v = parse(() => signPenaltySchema.parse(input));
        const x = payAdjustments.find((a) => a.id === v.id && a.employeeId === s.profileId && a.kind === 'penalty');
        if (!x) throw new ServiceError('NOT_FOUND', 'Penalty not found');
        if (x.signature) throw new ServiceError('CONFLICT', 'You have already signed this');
        if (x.status !== 'pending') throw new ServiceError('CONFLICT', x.status === 'cancelled' ? 'This penalty was cancelled' : 'You have already answered this');
        payLock(x.workDate);
        if (v.amountPaise !== x.amountPaise || v.workDate !== x.workDate || v.reason !== x.reason) {
          throw new ServiceError('VALIDATION', 'This is not what was sent to you. Open it again and check it before you sign.');
        }
        const own = profiles.get(s.profileId)!.fullName;
        if (!sameName(v.name, own)) throw new ServiceError('VALIDATION', `Type your full name as it is in the app: ${own}`);
        const signedAt = new Date(now()).toISOString();
        x.signature = { signedName: v.name.replace(/\s+/g, ' '), signedAt, statement: penaltyStatement(x) };
        x.status = 'accepted';
        x.respondedAt = signedAt;
        audit(s.profileId, 'pay.penalty_signed', 'pay_adjustment', x.id, `Signed for a penalty of ${formatRupees(x.amountPaise)} on ${x.workDate}`);
        return clone(x);
      },
      async refuse(input) {
        const s = requireSession();
        const v = parse(() => refusePenaltySchema.parse(input));
        const x = payAdjustments.find((a) => a.id === v.id && a.employeeId === s.profileId && a.kind === 'penalty');
        if (!x) throw new ServiceError('NOT_FOUND', 'Penalty not found');
        if (x.status !== 'pending') throw new ServiceError('CONFLICT', 'You have already answered this');
        payLock(x.workDate);
        x.status = 'disputed';
        x.respondedAt = new Date(now()).toISOString();
        x.disputeReason = v.reason;
        const managers = [...profiles.values()].filter((m) => (m.role === 'admin' || m.role === 'super_user') && m.isActive);
        const others = managers.filter((m) => m.id !== x.raisedById);
        for (const m of others.length > 0 ? others : managers) {
          notifications.push({ id: newId(), recipientId: m.id, kind: 'pay_dispute', entityId: x.id, flagged: true, readAt: null, createdAt: new Date(now()).toISOString(),
            title: `${profiles.get(s.profileId)?.fullName ?? 'Employee'} disputes a penalty`, body: `${x.workDate} · "${v.reason.slice(0, 200)}"` });
        }
        audit(s.profileId, 'pay.penalty_disputed', 'pay_adjustment', x.id, `Disputed a penalty: ${v.reason.slice(0, 200)}`);
        return clone(x);
      },
      async decideDispute(input) {
        const s = requireManagement();
        const v = parse(() => decideDisputeSchema.parse(input));
        const x = mustFind(payAdjustments.find((a) => a.id === v.id && a.kind === 'penalty'), 'Penalty');
        if (x.status !== 'disputed') throw new ServiceError('CONFLICT', 'Only a disputed penalty can be decided');
        const otherManagers = [...profiles.values()].some((m) => (m.role === 'admin' || m.role === 'super_user') && m.isActive && m.id !== s.profileId);
        if (x.raisedById === s.profileId && otherManagers) throw new ServiceError('FORBIDDEN', 'Another manager decides, because you raised this penalty');
        payLock(x.workDate);
        x.status = v.askAgain ? 'pending' : 'cancelled';
        x.decidedByName = profiles.get(s.profileId)?.fullName ?? null;
        x.decidedAt = new Date(now()).toISOString();
        x.decisionNote = v.note;
        addNotice(x.employeeId, 'pay_decision', x.id, v.askAgain ? 'Your manager answered about a penalty' : 'Your penalty was cancelled', `${x.workDate} · ${v.note.slice(0, 200)}`);
        audit(s.profileId, v.askAgain ? 'pay.dispute_asked_again' : 'pay.dispute_cancelled', 'pay_adjustment', x.id, `${v.askAgain ? 'Asked again about' : 'Cancelled'} a disputed penalty: ${v.note.slice(0, 200)}`);
        return clone(x);
      },
      async cancel(input) {
        const s = requireManagement();
        const v = parse(() => cancelAdjustmentSchema.parse(input));
        const x = mustFind(payAdjustments.find((a) => a.id === v.id), 'Entry');
        if (x.status === 'cancelled') throw new ServiceError('CONFLICT', 'Already cancelled');
        payLock(x.workDate);
        x.status = 'cancelled';
        x.decidedByName = profiles.get(s.profileId)?.fullName ?? null;
        x.decidedAt = new Date(now()).toISOString();
        x.decisionNote = v.note;
        addNotice(x.employeeId, 'pay_decision', x.id, `Your ${x.kind} was cancelled`, `${x.workDate} · ${v.note.slice(0, 200)}`);
        audit(s.profileId, 'pay.cancelled', 'pay_adjustment', x.id, `Cancelled a ${x.kind}: ${v.note.slice(0, 200)}`);
        return clone(x);
      },
      async salaryMonth(date) {
        requireManagement();
        return salaryMonthOf(checkSalaryMonth(date));
      },
      async salaryDays(employeeId, month) {
        requireManagement();
        const m0 = checkSalaryMonth(month);
        if (profiles.get(employeeId)?.role !== 'employee') throw new ServiceError('NOT_FOUND', 'Employee not found');
        const run = salaryRuns.find((x) => x.month === m0 && x.status === 'final');
        return clone(run ? run.days.get(employeeId) ?? [] : salaryDaysFor(employeeId, m0).days);
      },
      /** Mirrors monthly_statement() (0048). */
      async monthlyStatement(month) {
        requireManagement();
        const m0 = checkSalaryMonth(month);
        const m1 = periodEndOf(m0);
        const people: StatementPerson[] = [];
        for (const p of profiles.values()) {
          if (p.role !== 'employee') continue;
          const own = attendance.filter((e) => e.employeeId === p.id);
          const inMonth = own.filter((e) => e.istDate >= m0 && e.istDate <= m1);
          if (!p.isActive && inMonth.length === 0) continue;
          const d = details.get(p.id);
          const counts = new Map<string, number>();
          for (const e of inMonth) if (e.workplaceId) counts.set(e.workplaceId, (counts.get(e.workplaceId) ?? 0) + 1);
          const top = [...counts.entries()].map(([id, n]) => ({ name: workplaces.get(id)?.name ?? '', n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))[0];
          const assigned = [...assignments].filter((k) => k.startsWith(`${p.id}|`)).map((k) => workplaces.get(k.split('|')[1] ?? '')?.name ?? '').sort((a, b) => a.localeCompare(b))[0];
          const lastDay = own.filter((e) => e.istDate <= m1).map((e) => e.istDate).sort((a, b) => a.localeCompare(b)).at(-1) ?? null;
          people.push({
            employeeId: p.id, fullName: p.fullName, employeeCode: d?.employeeCode ?? null, jobTitle: d?.jobTitle ?? null,
            workplaceName: top?.name ?? assigned ?? null, started: d?.joinedOn ?? istDate(new Date(p.createdAt ?? 0)),
            employmentStatus: d?.employmentStatus ?? 'working', scheduleMode: d?.scheduleMode ?? 'fixed', isActive: p.isActive, lastAttended: lastDay,
            days: daysFor(p.id, m0, m1).map((x) => ({
              date: x.date, kind: x.kind, leaveType: x.leaveType, leavePaid: x.leavePaid, paidMinutes: x.paidMinutes,
              workedMinutes: x.workedMinutes, firstIn: x.firstIn, openSession: x.openSession,
            })),
          });
        }
        people.sort((a, b) => (a.workplaceName === null ? 1 : 0) - (b.workplaceName === null ? 1 : 0)
          || (a.workplaceName ?? '').localeCompare(b.workplaceName ?? '') || a.fullName.localeCompare(b.fullName) || a.employeeId.localeCompare(b.employeeId));
        return clone({ month: m0, end: m1, today: istDate(new Date(now())), people });
      },
      async finalise(month) {
        const s = requireManagement();
        const m0 = checkSalaryMonth(month);
        const end = periodEndOf(m0);
        if (end >= istDate(new Date(now()))) throw new ServiceError('VALIDATION', 'A pay period can be finalised once it is over');
        if (salaryRuns.some((r) => r.month === m0 && r.status === 'final')) throw new ServiceError('CONFLICT', 'This pay period is already finalised');
        if (payAdjustments.some((x) => x.kind === 'penalty' && x.status !== 'cancelled' && x.signature === null && x.workDate >= m0 && x.workDate <= end)) {
          throw new ServiceError('CONFLICT', 'Some penalties for this pay period are not signed. Ask the person to sign, or cancel them.');
        }
        const run: SalaryRun = { id: newId(), month: m0, end, status: 'final', finalisedById: s.profileId, finalisedAt: new Date(now()).toISOString(),
          reopenedAt: null, reopenReason: null, lines: salaryLinesFor(m0),
          days: new Map([...profiles.values()].filter((p) => p.role === 'employee').map((p) => [p.id, salaryDaysFor(p.id, m0).days])) };
        salaryRuns.push(run);
        audit(s.profileId, 'pay.finalised', 'salary_run', run.id, `Finalised salary for ${payPeriodTitle(m0, end)}`);
        return salaryMonthOf(m0);
      },
      async reopen(month, reason) {
        const s = requireManagement();
        const why = (reason ?? '').trim();
        if (why.length < 3 || why.length > 500) throw new ServiceError('VALIDATION', 'Write a reason (3-500 characters)');
        const run = finalRunAt(month.length === 7 ? `${month}-01` : month);
        if (!run) throw new ServiceError('CONFLICT', 'This pay period is not finalised');
        run.status = 'reopened'; run.reopenedAt = new Date(now()).toISOString(); run.reopenReason = why;
        audit(s.profileId, 'pay.reopened', 'salary_run', run.id, `Reopened salary for ${payPeriodTitle(run.month, run.end)}: ${why.slice(0, 200)}`);
        return salaryMonthOf(run.month);
      },
      async mySalary() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have a salary');
        return clone(salaryRuns.filter((r) => r.status === 'final')
          .flatMap((r) => r.lines.filter((l) => l.employeeId === s.profileId).map((l): MySalary => ({ ...l, month: r.month })))
          .sort((a, b) => b.month.localeCompare(a.month)));
      },
    },

    leave: {
      async request(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees ask for leave');
        const v = parse(() => leaveRequestSchema.parse(input));
        const today = istDate(new Date(now()));
        if (v.endDate < v.startDate) throw new ServiceError('VALIDATION', 'The last day cannot be before the first day');
        if (v.leaveType === 'sick' && v.startDate < today) throw new ServiceError('VALIDATION', 'Sick leave can start today at the earliest');
        if (v.leaveType === 'casual' && v.startDate < addDays(today, LEAVE_NOTICE_DAYS)) {
          throw new ServiceError('VALIDATION', `Casual leave needs at least ${LEAVE_NOTICE_DAYS} days notice: the first day can be ${addDays(today, LEAVE_NOTICE_DAYS)} or later`);
        }
        const span = (Date.parse(`${v.endDate}T00:00:00Z`) - Date.parse(`${v.startDate}T00:00:00Z`)) / 86_400_000;
        if (span > LEAVE_MAX_DAYS - 1) throw new ServiceError('VALIDATION', `Leave can be at most ${LEAVE_MAX_DAYS} days at a time`);
        if (leaves.some((l) => l.employeeId === s.profileId && (l.status === 'pending' || l.status === 'approved') && l.startDate <= v.endDate && l.endDate >= v.startDate)) {
          throw new ServiceError('CONFLICT', 'You already have leave requested for some of these days');
        }
        const l: LeaveRequest = {
          id: newId(), employeeId: s.profileId, employeeName: profiles.get(s.profileId)?.fullName ?? null, startDate: v.startDate, endDate: v.endDate,
          reason: v.reason, status: 'pending', decidedByName: null, decidedAt: null, decisionNote: null, createdAt: new Date(now()).toISOString(),
          leaveType: v.leaveType, paidDays: 0, unpaidDays: 0,
        };
        leaves.push(l);
        const when = l.startDate === l.endDate ? l.startDate : `${l.startDate} to ${l.endDate}`;
        for (const p of profiles.values()) {
          if (p.role !== 'employee' && p.isActive) addNotice(p.id, 'leave_request', l.id, `${l.employeeName ?? 'Employee'} asked for ${l.leaveType} leave`, `${when} · “${l.reason.slice(0, 200)}”`);
        }
        return clone(l);
      },
      async listMine() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have leave requests');
        return clone(leaves.filter((l) => l.employeeId === s.profileId).reverse());
      },
      async list(filter = {}) {
        requireManagement();
        return clone(leaves.filter((l) => !filter.status || l.status === filter.status).reverse());
      },
      async decide(input) {
        const s = requireManagement();
        const v = parse(() => decideCorrectionSchema.parse(input));
        const note = v.note && v.note.length > 0 ? v.note : null;
        const l = mustFind(leaves.find((x) => x.id === v.id), 'Request');
        if (l.status !== 'pending') throw new ServiceError('CONFLICT', 'Already decided');
        if (!v.approve && !note) throw new ServiceError('VALIDATION', 'Say why it was rejected');
        const today = istDate(new Date(now()));
        // sick leave counts from its own first day (often approved after it starts); casual only from tomorrow
        const firstDay = l.leaveType === 'sick' ? l.startDate : (l.startDate > addDays(today, 1) ? l.startDate : addDays(today, 1));
        if (v.approve && l.endDate < firstDay) throw new ServiceError('CONFLICT', 'These days have already passed');
        if (v.approve && firstDay < today) payLock(firstDay);
        l.status = v.approve ? 'approved' : 'rejected';
        l.decidedByName = profiles.get(s.profileId)?.fullName ?? null;
        l.decidedAt = new Date(now()).toISOString();
        l.decisionNote = note;
        if (v.approve) {
          const made: string[] = [];
          const paidIn = new Map<string, number>(); // this request's own paid days, per year (it is not approved yet in the database)
          l.status = 'pending'; // (so leaveUsed below does not count this request twice)
          for (let d = firstDay; d <= l.endDate; d = addDays(d, 1)) {
            const day = resolveDay(d, { employeeId: l.employeeId, weekly, holidays: [...holidays.values()], overrides });
            if (day.kind !== 'working') continue;
            if (d <= today && attendance.some((e) => e.employeeId === l.employeeId && e.eventType === 'check_in' && e.istDate === d)) continue; // a day already worked stays a working day
            const yr = d.slice(0, 4);
            const paid = leaveUsed(l.employeeId, yr, l.leaveType) + (paidIn.get(yr) ?? 0) < leaveAllowance(l.leaveType);
            if (paid) paidIn.set(yr, (paidIn.get(yr) ?? 0) + 1);
            const i = overrides.findIndex((x) => x.employeeId === l.employeeId && x.date === d);
            const row = { employeeId: l.employeeId, date: d, isOff: true, shiftId: null } as ScheduleOverride;
            if (i >= 0) overrides[i] = row; else overrides.push(row);
            made.push(`${l.employeeId}|${d}`);
            leavePaid.set(`${l.employeeId}|${d}`, paid);
            if (paid) l.paidDays++; else l.unpaidDays++;
          }
          l.status = 'approved';
          leaveDays.set(l.id, made);
        }
        const when = l.startDate === l.endDate ? l.startDate : `${l.startDate} to ${l.endDate}`;
        const unpaidNote = v.approve && l.unpaidDays > 0 ? ` · ${l.unpaidDays} ${l.unpaidDays === 1 ? 'day is' : 'days are'} unpaid (no leave left)` : '';
        addNotice(l.employeeId, 'leave_decision', l.id, v.approve ? `Your ${l.leaveType} leave was approved` : `Your ${l.leaveType} leave was not approved`, `${when}${unpaidNote}${note ? ` · “${note.slice(0, 200)}”` : ''}`);
        audit(s.profileId, v.approve ? 'leave.approve' : 'leave.reject', 'leave_request', l.id, `${v.approve ? 'Approved' : 'Rejected'} leave of ${l.employeeName ?? 'employee'} (${when})`);
        return clone(l);
      },
      async cancel(id) {
        const s = requireSession();
        const mgmt = isManagement(s.role);
        const l = leaves.find((x) => x.id === id && (mgmt || x.employeeId === s.profileId));
        if (!l) throw new ServiceError('NOT_FOUND', 'Request not found');
        if (l.status !== 'pending' && l.status !== 'approved') throw new ServiceError('CONFLICT', 'This request is already closed');
        const today = istDate(new Date(now()));
        if (!mgmt && l.status === 'approved' && l.startDate <= today) throw new ServiceError('CONFLICT', 'This leave has already started: ask your manager');
        const wasApproved = l.status === 'approved';
        const kept: string[] = []; // days of this leave already taken: they stay leave (0061)
        for (const key of leaveDays.get(l.id) ?? []) {
          const [emp, date] = key.split('|');
          const worked = attendance.some((e) => e.employeeId === emp && e.eventType === 'check_in' && e.istDate === date);
          if (date! > today || (date === today && !worked)) {
            const i = overrides.findIndex((x) => x.employeeId === emp && x.date === date);
            if (i >= 0) overrides.splice(i, 1);
          } else kept.push(key);
        }
        if (kept.length > 0 && kept.length === leaveDays.get(l.id)?.length) throw new ServiceError('CONFLICT', 'These days have already been taken');
        if (kept.length > 0) {
          leaveDays.set(l.id, kept);
          l.endDate = kept.map((k) => k.split('|')[1]!).sort((a, b) => a.localeCompare(b)).at(-1)!;
          l.paidDays = kept.filter((k) => leavePaid.get(k)).length;
          l.unpaidDays = kept.length - l.paidDays;
        } else {
          leaveDays.delete(l.id);
          l.status = 'cancelled';
        }
        if (mgmt) {
          l.decidedByName = profiles.get(s.profileId)?.fullName ?? null; l.decidedAt = new Date(now()).toISOString();
          if (wasApproved) addNotice(l.employeeId, 'leave_decision', l.id, `Your ${l.leaveType} leave was ${kept.length > 0 ? 'shortened' : 'taken back'}`, kept.length > 0 ? `It now ends on ${l.endDate}` : 'These are working days again.');
        }
        return clone(l);
      },
      async balance() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have leave');
        return balancesFor(s.profileId, istDate(new Date(now())).slice(0, 4));
      },
      async balances(year) {
        requireManagement();
        if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new ServiceError('VALIDATION', 'Choose a year');
        return [...profiles.values()].filter((p) => p.role === 'employee' && p.isActive)
          .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id))
          .flatMap((p) => balancesFor(p.id, String(year)).map((b) => ({ ...b, employeeId: p.id })));
      },
    },

    tickets: {
      async raise(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees raise tickets');
        const v = parse(() => raiseTicketSchema.parse(input));
        if (tickets.filter((t) => t.employeeId === s.profileId && Date.parse(t.createdAt) > now() - 86_400_000).length >= 20) {
          throw new ServiceError('CONFLICT', 'Too many tickets today. Add to an open one instead.');
        }
        const at = new Date(now()).toISOString();
        const who = profiles.get(s.profileId)?.fullName ?? null;
        const t = { id: newId(), employeeId: s.profileId, employeeName: who, title: v.title, details: v.details || null, status: 'open' as const,
          createdAt: at, updatedAt: at, closedByName: null, closedAt: null, closingNote: null, closedById: null };
        tickets.push(t);
        for (const p of profiles.values()) {
          if (p.role !== 'employee' && p.isActive) addNotice(p.id, 'ticket', t.id, `${who ?? 'Employee'} raised a ticket`, `${t.title}${t.details ? ` · ${t.details}` : ''}`.slice(0, 300));
        }
        const { closedById: _c, ...out } = t;
        return clone(out);
      },
      async listMine() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees have tickets');
        return clone(tickets.filter((t) => t.employeeId === s.profileId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ closedById: _c, ...t }) => t));
      },
      async list(filter = {}) {
        requireManagement();
        return clone(tickets.filter((t) => !filter.status || t.status === filter.status)
          .sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed') || b.updatedAt.localeCompare(a.updatedAt))
          .map(({ closedById: _c, ...t }) => t));
      },
      async messages(ticketId) {
        const s = requireSession();
        const t = tickets.find((x) => x.id === ticketId && (isManagement(s.role) || x.employeeId === s.profileId));
        if (!t) throw new ServiceError('NOT_FOUND', 'Ticket not found');
        return clone(ticketMessages.filter((m) => m.ticketId === ticketId));
      },
      async post(input) {
        const s = requireSession();
        const v = parse(() => ticketMessageSchema.parse(input));
        const t = tickets.find((x) => x.id === v.ticketId && (isManagement(s.role) || x.employeeId === s.profileId));
        if (!t) throw new ServiceError('NOT_FOUND', 'Ticket not found');
        if (t.status !== 'open') throw new ServiceError('CONFLICT', 'This ticket is closed');
        const who = profiles.get(s.profileId)?.fullName ?? null;
        const m: TicketMessage = { id: newId(), ticketId: t.id, authorId: s.profileId, authorName: who, body: v.body, createdAt: new Date(now()).toISOString() };
        ticketMessages.push(m);
        t.updatedAt = m.createdAt;
        if (t.employeeId === s.profileId) {
          for (const p of profiles.values()) {
            if (p.role !== 'employee' && p.isActive && p.id !== s.profileId) addNotice(p.id, 'ticket_message', t.id, `${who ?? 'Employee'} wrote on a ticket`, `${t.title} · ${m.body}`.slice(0, 300));
          }
        } else {
          addNotice(t.employeeId, 'ticket_message', t.id, 'Reply on your ticket', `${t.title} · ${who ?? 'Manager'}: ${m.body}`.slice(0, 300));
        }
        return clone(m);
      },
      async close(input) {
        const s = requireManagement();
        const v = parse(() => closeTicketSchema.parse(input));
        const t = mustFind(tickets.find((x) => x.id === v.id), 'Ticket');
        if (t.status !== 'open') throw new ServiceError('CONFLICT', 'Already closed');
        t.status = 'closed'; t.closedById = s.profileId; t.closedByName = profiles.get(s.profileId)?.fullName ?? null;
        t.closedAt = new Date(now()).toISOString(); t.updatedAt = t.closedAt; t.closingNote = v.note || null;
        addNotice(t.employeeId, 'ticket_closed', t.id, 'Your ticket was closed', `${t.title}${t.closingNote ? ` · ${t.closingNote}` : ''}`.slice(0, 300));
        audit(s.profileId, 'ticket.closed', 'ticket', t.id, `Closed ticket "${t.title.slice(0, 120)}"${t.closingNote ? `: ${t.closingNote.slice(0, 200)}` : ''}`);
        const { closedById: _c, ...out } = t;
        return clone(out);
      },
    },

    audit: {
      async list() {
        requireManagement();
        return clone([...auditLog].reverse());
      },
    },

    appErrors: {
      async report(input) {
        const sess = session;
        if (!sess) return;
        const message = input.message.trim().slice(0, 500);
        if (!message) return;
        const screen = input.screen ? (input.screen.split(/[?#]/)[0] ?? '').slice(0, 200) : null;
        const t = now();
        const same = appErrors.find((e) => e.profileId === sess.profileId && e.app === input.app && e.screen === screen && e.message === message
          && t - Date.parse(e.lastAt) < 3_600_000);
        if (same) { same.times += 1; same.lastAt = new Date(t).toISOString(); return; }
        appErrors.push({
          id: newId(), profileId: sess.profileId, firstAt: new Date(t).toISOString(), lastAt: new Date(t).toISOString(), times: 1,
          app: input.app, appVersion: input.appVersion ?? null, platform: input.platform ?? null, screen, message,
          stack: input.stack ? input.stack.slice(0, 4000) : null,
        });
      },
      async list() {
        requireAdmin();
        return clone([...appErrors].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).map<AppErrorEntry>(({ profileId, ...e }) => ({
          ...e, personName: profiles.get(profileId)?.fullName ?? null,
        })));
      },
    },

    employeeReports: {
      async submit(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees write a daily report');
        const v = parse(() => dailyReportInputSchema.parse(input));
        const today = istDate(new Date(now()));
        const stamp = new Date(now()).toISOString();
        const existing = employeeReports.find((r) => r.employeeId === s.profileId && r.reportDate === today);
        if (existing) {
          existing.workDone = v.workDone; existing.issues = v.issues; existing.remarks = v.remarks; existing.updatedAt = stamp;
          return clone(existing);
        }
        const r: EmployeeReport = {
          id: newId(), employeeId: s.profileId, employeeName: profiles.get(s.profileId)?.fullName ?? null, reportDate: today,
          workDone: v.workDone, issues: v.issues, remarks: v.remarks, submittedAt: stamp, updatedAt: stamp, attachments: [],
        };
        employeeReports.push(r);
        return clone(r);
      },
      async mine() {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only employees write a daily report');
        return liveFiles(employeeReports.filter((r) => r.employeeId === s.profileId).sort((a, b) => b.reportDate.localeCompare(a.reportDate)).slice(0, 31));
      },
      async listForDate(date) {
        requireManagement();
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ServiceError('VALIDATION', 'Choose a date');
        return liveFiles(employeeReports.filter((r) => r.reportDate === date).sort((a, b) => (a.employeeName ?? '').localeCompare(b.employeeName ?? '')));
      },
      async addFile(input) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only the employee adds files to their report');
        const r = employeeReports.find((x) => x.id === input.reportId);
        if (!r) throw new ServiceError('NOT_FOUND', 'Report not found');
        if (r.employeeId !== s.profileId) throw new ServiceError('FORBIDDEN', 'Not your report');
        if (r.reportDate !== istDate(new Date(now()))) throw new ServiceError('CONFLICT', 'Only today\'s report can be changed');
        const size = input.data instanceof Blob ? input.data.size : input.data.byteLength;
        const bad = checkReportFile({ size, contentType: input.contentType });
        if (bad) throw new ServiceError('VALIDATION', bad);
        if (r.attachments.filter((a) => Date.parse(a.expiresAt) > now()).length >= REPORT_MAX_FILES) throw new ServiceError('CONFLICT', `At most ${REPORT_MAX_FILES} files per report`);
        const id = newId();
        const f: ReportFile = {
          id, reportId: r.id, path: `${r.id}/${id}.${reportFileExtension(input.contentType)}`, name: cleanReportFileName(input.name, input.contentType),
          sizeBytes: size, contentType: input.contentType.toLowerCase(), createdAt: new Date(now()).toISOString(),
          expiresAt: new Date(now() + REPORT_KEEP_DAYS * 86_400_000).toISOString(),
        };
        r.attachments.push(f);
        return clone(f);
      },
      async removeFile(fileId) {
        const s = requireSession();
        if (s.role !== 'employee') throw new ServiceError('FORBIDDEN', 'Only the employee changes their report');
        const r = employeeReports.find((x) => x.attachments.some((a) => a.id === fileId));
        if (!r || r.employeeId !== s.profileId) throw new ServiceError('NOT_FOUND', 'File not found');
        if (r.reportDate !== istDate(new Date(now()))) throw new ServiceError('CONFLICT', 'Only today\'s report can be changed');
        r.attachments = r.attachments.filter((a) => a.id !== fileId);
      },
      async fileUrl(path) {
        const s = requireSession();
        const r = employeeReports.find((x) => x.attachments.some((a) => a.path === path && Date.parse(a.expiresAt) > now()));
        if (!r || (s.role === 'employee' && r.employeeId !== s.profileId)) throw new ServiceError('NOT_FOUND', 'File not found');
        return `memory://report-files/${path}`;
      },
    },

    reports: {
      async daily(date) {
        requireManagement();
        const today = istDate(new Date(now()));
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || date < addDays(today, -366)) {
          throw new ServiceError('VALIDATION', 'Choose a day in the last year, up to today');
        }
        fillChecklistDays(date, date);
        const rank = (st: string) => { const i = STATUS_ORDER.indexOf(st); return i < 0 ? 5 : i; };
        return clone(workDayRows(date, date)
          .map(({ reportDate: _d, ...r }) => ({ ...r, ...who(r.employeeId) }) as DailyReportRow)
          .sort((a, b) => rank(a.status) - rank(b.status) || a.fullName.localeCompare(b.fullName)));
      },
      async monthly(month) {
        requireManagement();
        const { m0, m1, today } = checkReportMonth(month);
        const to = m1 < today ? m1 : today;
        fillChecklistDays(m0, to);
        const rows = workDayRows(m0, to);
        const items = assignedItems.filter((i) => { const c = istDay(i.createdAt)!; return c >= m0 && c <= m1; });
        const people = [...profiles.values()].filter((p) => p.role === 'employee' && (p.isActive || items.some((i) => i.assigneeId === p.id)));
        return clone(people.map((p): MonthlyReportRow => {
          const w = rows.filter((r) => r.employeeId === p.id);
          const it = items.filter((i) => i.assigneeId === p.id);
          const sum = (k: 'checklistDue' | 'checklistDone' | 'checklistDoneLate' | 'checklistOnTime') => w.reduce((n, r) => n + r[k], 0);
          const real = it.filter((i) => i.kind !== 'info');
          return {
            employeeId: p.id, ...who(p.id),
            workingDays: w.filter((r) => r.dayKind === 'working').length,
            presentDays: w.filter((r) => r.firstIn !== null).length,
            lateDays: w.filter((r) => r.isLate).length,
            absentDays: w.filter((r) => r.status === 'absent').length,
            completeDays: w.filter((r) => r.status === 'complete').length,
            partialDays: w.filter((r) => r.status === 'partial').length,
            notDoneDays: w.filter((r) => r.status === 'not_done').length,
            checklistDue: sum('checklistDue'), checklistDone: sum('checklistDone'), checklistDoneLate: sum('checklistDoneLate'),
            checklistOnTime: sum('checklistOnTime'),
            checklistMissed: sum('checklistDue') - sum('checklistDone') - sum('checklistDoneLate'),
            tasksGiven: it.filter((i) => i.kind === 'task').length,
            followUpsGiven: it.filter((i) => i.kind === 'follow_up').length,
            infoGiven: it.filter((i) => i.kind === 'info').length,
            doneOnTime: real.filter((i) => i.status === 'done' && (i.dueDate === null || (istDay(i.completedAt) ?? '') <= i.dueDate)).length,
            doneLate: real.filter((i) => i.status === 'done' && i.dueDate !== null && (istDay(i.completedAt) ?? '') > i.dueDate).length,
            stillOpen: real.filter((i) => isItemActive(i.status)).length,
            awaitingApproval: it.filter((i) => i.status === 'submitted').length,
            closedByManagement: it.filter((i) => i.status === 'cancelled').length,
          };
        }).sort((a, b) => a.fullName.localeCompare(b.fullName)));
      },
      async checklistBreakdown(month) {
        requireManagement();
        const { m0, m1, today } = checkReportMonth(month);
        const to = m1 < today ? m1 : today;
        fillChecklistDays(m0, to);
        const groups = new Map<string, ChecklistOccurrence[]>();
        for (const o of occurrences) {
          if (o.date < m0 || o.date > to || o.status === 'waived' || !counts(o)) continue;
          const k = `${o.employeeId}|${o.itemId}`;
          groups.set(k, [...(groups.get(k) ?? []), o]);
        }
        const out: ChecklistBreakdownRow[] = [...groups.values()].map((os) => {
          const o0 = os[0]!;
          const a = checklistAssignments.filter((x) => x.itemId === o0.itemId && x.employeeId === o0.employeeId)
            .sort((x, y) => Number(y.active) - Number(x.active) || y.startsOn.localeCompare(x.startsOn))[0];
          return {
            employeeId: o0.employeeId, fullName: profiles.get(o0.employeeId)?.fullName ?? '', itemId: o0.itemId,
            title: os.map((o) => o.title).sort((a, b) => a.localeCompare(b)).at(-1)!,
            recurrence: a ? a.recurrence ?? checklistItems.get(o0.itemId)?.recurrence ?? null : null,
            isRequired: os.some((o) => o.isRequired), due: os.length,
            done: os.filter((o) => o.status === 'completed' && (istDay(o.completedAt) ?? '') <= o.date).length,
            doneLate: os.filter((o) => o.status === 'completed' && (istDay(o.completedAt) ?? '') > o.date).length,
            missed: os.filter((o) => o.status === 'pending').length,
          };
        });
        return clone(out.sort((a, b) => a.fullName.localeCompare(b.fullName) || b.missed - a.missed || a.title.localeCompare(b.title)));
      },
      async tasks(month) {
        requireManagement();
        const { m0, m1 } = checkReportMonth(month);
        return clone(assignedItems
          .filter((i) => i.kind !== 'info' && istDay(i.createdAt)! >= m0 && istDay(i.createdAt)! <= m1)
          .sort((a, b) => (profiles.get(a.assigneeId)?.fullName ?? '').localeCompare(profiles.get(b.assigneeId)?.fullName ?? '') || a.createdAt.localeCompare(b.createdAt))
          .map((i): MonthlyTaskRow => ({
            id: i.id, employeeId: i.assigneeId, fullName: profiles.get(i.assigneeId)?.fullName ?? '', kind: i.kind as MonthlyTaskRow['kind'],
            title: i.title, dueDate: i.dueDate, status: i.status, requiresApproval: i.requiresApproval, completedAt: i.completedAt,
            onTime: i.status !== 'done' ? null : i.dueDate === null || (istDay(i.completedAt) ?? '') <= i.dueDate,
          })));
      },
      async taskLog(from, to) {
        requireManagement();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || Date.parse(to) - Date.parse(from) > 30 * 86_400_000) {
          throw new ServiceError('VALIDATION', 'Choose at most 31 days');
        }
        const today = istDate(new Date(now()));
        fillChecklistDays(from, to < today ? to : today);
        const name = (id: string) => profiles.get(id)?.fullName ?? '';
        const inRange = (d: string) => d >= from && d <= to;
        return clone(sortTaskLog([
          ...occurrences.filter((o) => inRange(o.date) && o.status !== 'waived' && (o.status === 'completed' || (o.source !== 'as_required' && !o.extra)))
            .map((o): TaskLogRow => ({
              id: o.id, employeeId: o.employeeId, fullName: name(o.employeeId), date: o.date, title: o.title, completedAt: o.completedAt,
              kind: o.source === 'as_required' ? 'as_required' : checklistItems.get(o.itemId)?.recurrence.kind === 'monthly' ? 'monthly' : 'daily',
            })),
          ...assignedItems.filter((i) => i.kind !== 'info' && i.status === 'done' && i.completedAt !== null && inRange(istDay(i.completedAt)!))
            .map((i): TaskLogRow => ({ id: i.id, employeeId: i.assigneeId, fullName: name(i.assigneeId), date: istDay(i.completedAt)!, title: i.title, kind: 'one_time', completedAt: i.completedAt })),
        ]));
      },
      async employeeDays(employeeId, from, to) {
        requireManagement();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) throw new ServiceError('VALIDATION', 'Choose a valid date range');
        if (Date.parse(to) - Date.parse(from) > 92 * 86_400_000) throw new ServiceError('VALIDATION', 'Choose a range of at most 92 days');
        return clone(daysFor(employeeId, from, to));
      },
      async teamHours(from, to) {
        requireManagement();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from || Date.parse(to) - Date.parse(from) > 30 * 86_400_000) {
          throw new ServiceError('VALIDATION', 'Choose a range of at most 31 days');
        }
        return clone([...profiles.values()]
          .filter((p) => p.role === 'employee' && (p.isActive || attendance.some((e) => e.employeeId === p.id && e.istDate >= from && e.istDate <= to)))
          .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id))
          .flatMap((p) => daysFor(p.id, from, to).map((d) => ({ ...d, employeeId: p.id, fullName: p.fullName }))));
      },
      async scorecardLevels() {
        requireManagement();
        return clone(levels);
      },
      async setScorecardLevels(input) {
        const s = requireManagement();
        levels = parse(() => scorecardLevelsSchema.parse(input));
        audit(s.profileId, 'scorecard.levels', 'scorecard_settings', null, 'Changed the scorecard levels');
        return clone(levels);
      },
    },
    passwordResets: {
      async list() {
        requireAdmin();
        return resetRequests.slice().reverse().map((r) => {
          const e = profiles.get(r.employeeId);
          return { id: r.id, employeeId: r.employeeId, employeeName: e?.fullName ?? 'Unknown', employeePhone: e?.phone ?? '', status: r.status, requestedAt: r.requestedAt, decidedAt: r.decidedAt };
        });
      },
      async dismiss(id) {
        requireAdmin();
        const r = resetRequests.find((x) => x.id === id && x.status === 'pending');
        if (!r) throw new ServiceError('NOT_FOUND', 'No open request');
        r.status = 'dismissed'; r.decidedAt = new Date(now()).toISOString();
      },
    },

    notifications: {
      async listMine(filter = {}) {
        const s = requireSession();
        createDueReminders(); // the database does this on a 5-minute schedule
        createTaskFollowups();
        createMonthlyReminders();
        const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
        return clone(
          notifications
            .filter((n) => n.recipientId === s.profileId && (!filter.flaggedOnly || n.flagged))
            .reverse().slice(0, limit)
            .map(({ recipientId: _r, ...n }) => n),
        );
      },
      async markRead(ids) {
        const s = requireSession();
        let n = 0;
        for (const x of notifications) {
          if (x.recipientId === s.profileId && !x.readAt && (ids === null || ids.includes(x.id))) { x.readAt = new Date(now()).toISOString(); n++; }
        }
        return n;
      },
      async registerPushToken(token, platform) {
        const s = requireSession();
        if (!/^ExponentPushToken\[[A-Za-z0-9_-]{10,100}\]$/.test(token)) throw new ServiceError('VALIDATION', 'Invalid push token');
        if (platform !== 'android' && platform !== 'ios') throw new ServiceError('VALIDATION', 'Invalid platform');
        pushTokens.set(token, s.profileId);
      },
      async unregisterPushToken(token) {
        const s = requireSession();
        if (pushTokens.get(token) === s.profileId) pushTokens.delete(token);
      },
      async dispatchPush() {
        // nothing to send in the demo adapter; the real one asks the push-dispatch Edge Function
      },
    },

    schedules: {
      async listShifts() {
        requireSession();
        return clone([...shifts.values()]);
      },
      async createShift(input) {
        const s = requireManagement();
        const parsed = parse(() => shiftInputSchema.parse(input));
        const shift: Shift = { ...parsed, breakMinutes: 0, id: newId() }; // no unpaid break (0069)
        shifts.set(shift.id, shift);
        audit(s.profileId, 'shift.create', 'shift', shift.id, `Created shift ${shift.name} ${shift.startTime}-${shift.endTime}`);
        return clone(shift);
      },
      async updateShift(id, input) {
        const s = requireManagement();
        mustFind(shifts.get(id), 'Shift');
        const parsed = parse(() => shiftInputSchema.parse(input));
        const shift: Shift = { ...parsed, breakMinutes: 0, id };
        shifts.set(id, shift);
        audit(s.profileId, 'shift.update', 'shift', id, `Changed shift ${shift.name} to ${shift.startTime}-${shift.endTime}`);
        return clone(shift);
      },
      async removeShift(id) {
        const s = requireManagement();
        const sh = mustFind(shifts.get(id), 'Shift');
        const today = istDate(new Date(now()));
        const users = new Set<string>();
        for (const r of weekly) if (r.shiftId === id && (r.validTo === null || r.validTo >= today)) users.add(r.employeeId);
        for (const o of overrides) if (o.shiftId === id && o.date >= today) users.add(o.employeeId);
        if (users.size > 0) {
          throw new ServiceError('CONFLICT', `${sh.name} is still used by ${users.size} ${users.size === 1 ? 'person' : 'people'}. Change their work days first`);
        }
        shifts.delete(id);
        audit(s.profileId, 'shift.remove', 'shift', id, `Removed shift ${sh.name}`);
      },
      async setWeekly(employeeId, entries, validFrom) {
        const s = requireManagement();
        parse(() => isoDateSchema.parse(validFrom));
        // Changes carry forward from tomorrow at the earliest; today and the past are never rewritten.
        if (validFrom <= istDate(new Date(now()))) {
          throw new ServiceError('VALIDATION', 'A schedule change takes effect from tomorrow at the earliest');
        }
        mustFind(profiles.get(employeeId), 'Employee');
        if (entries.length > 0 && details.get(employeeId)?.scheduleMode === 'flexible') {
          throw new ServiceError('VALIDATION', 'This person has flexible hours. Switch them to a fixed schedule before giving them one');
        }
        const days = new Set<number>();
        for (const e of entries) {
          mustFind(shifts.get(e.shiftId), 'Shift');
          if (days.has(e.weekday)) throw new ServiceError('VALIDATION', 'Duplicate weekday');
          days.add(e.weekday);
        }
        // Close open rows the day before; never rewrite history. Rows starting on/after
        // validFrom are superseded (removed) because they have not yet taken effect.
        const dayBefore = new Date(`${validFrom}T00:00:00Z`);
        dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
        const closeOn = dayBefore.toISOString().slice(0, 10);
        for (let i = weekly.length - 1; i >= 0; i--) {
          const r = weekly[i]!;
          if (r.employeeId !== employeeId) continue;
          if (r.validFrom >= validFrom) weekly.splice(i, 1);
          else if (r.validTo === null || r.validTo >= validFrom) weekly[i] = { ...r, validTo: closeOn };
        }
        // mirrors 0074: up to 31 Dec a person added today starts today, unless that weekday already has a row
        const today = istDate(new Date(now()));
        const person = profiles.get(employeeId)!;
        const newToday = person.role === 'employee' && !!person.createdAt && istDate(new Date(person.createdAt)) === today
          && taskStartsToday(s.role, today) && validFrom === addDays(today, 1);
        const startOf = (weekday: number) =>
          newToday && !weekly.some((r) => r.employeeId === employeeId && r.weekday === weekday && r.validFrom <= today) ? today : validFrom;
        const created = entries.map((e) =>
          parse(() => employeeScheduleRowSchema.parse({ ...e, employeeId, validFrom: startOf(e.weekday), validTo: null })),
        );
        weekly.push(...created);
        audit(s.profileId, 'schedule.set_weekly', 'profile', employeeId, `Set weekly pattern for ${profiles.get(employeeId)?.fullName} from ${validFrom} (${created.length} working day(s))`);
        return clone(created);
      },
      async listWeekly(employeeId) {
        requireSelfOrManagement(employeeId);
        return clone(weekly.filter((r) => r.employeeId === employeeId));
      },
      async listHolidays() {
        requireSession();
        return clone([...holidays.values()].sort((a, b) => (a.date < b.date ? -1 : 1)));
      },
      async addHoliday(holiday) {
        const s = requireManagement();
        const h = parse(() => holidaySchema.parse(holiday));
        // Matches the DB primary key on holiday_date: a second holiday on one date is a conflict.
        if (holidays.has(h.date)) throw new ServiceError('CONFLICT', 'A holiday already exists on that date');
        holidays.set(h.date, h);
        if (h.date >= istDate(new Date(now()))) {
          for (const p of profiles.values()) {
            if (p.role === 'employee' && p.isActive) addNotice(p.id, 'holiday', h.date, `Public holiday: ${h.name} (${h.date})`, 'It is a normal working day. If you want the day off, request leave.');
          }
        }
        audit(s.profileId, 'holiday.add', 'holiday', null, `Added holiday ${h.name} on ${h.date}`);
        return clone(h);
      },
      async updateHoliday(date, holiday) {
        const s = requireManagement();
        const old = mustFind(holidays.get(date), 'Holiday');
        const h = parse(() => holidaySchema.parse(holiday));
        if (h.date !== date && holidays.has(h.date)) throw new ServiceError('CONFLICT', 'A holiday already exists on that date');
        holidays.delete(date);
        holidays.set(h.date, h);
        audit(s.profileId, 'holiday.update', 'holiday', null, `Changed holiday ${old.name} (${old.date}) to ${h.name} (${h.date})`);
        return clone(h);
      },
      async removeHoliday(date) {
        const s = requireManagement();
        const h = holidays.get(date);
        holidays.delete(date);
        if (h) audit(s.profileId, 'holiday.remove', 'holiday', null, `Removed holiday ${h.name} on ${h.date}`);
      },
      async listOverrides(employeeId) {
        requireSelfOrManagement(employeeId);
        return clone(overrides.filter((o) => o.employeeId === employeeId).sort((a, b) => (a.date < b.date ? -1 : 1)));
      },
      async setOverride(override) {
        const s = requireManagement();
        const o = parse(() => scheduleOverrideSchema.parse(override));
        mustFind(profiles.get(o.employeeId), 'Employee');
        if (o.shiftId) mustFind(shifts.get(o.shiftId), 'Shift');
        const i = overrides.findIndex((x) => x.employeeId === o.employeeId && x.date === o.date);
        if (i >= 0) overrides[i] = o;
        else overrides.push(o);
        audit(s.profileId, 'schedule.set_override', 'profile', o.employeeId, `${profiles.get(o.employeeId)?.fullName}: ${o.date} ${o.isOff ? 'day off' : `works ${shifts.get(o.shiftId as string)?.name}`}`);
        return clone(o);
      },
      async removeOverride(employeeId, date) {
        const s = requireManagement();
        const i = overrides.findIndex((x) => x.employeeId === employeeId && x.date === date);
        if (i >= 0) {
          overrides.splice(i, 1);
          audit(s.profileId, 'schedule.remove_override', 'profile', employeeId, `${profiles.get(employeeId)?.fullName}: removed change for ${date}`);
        }
      },
      async resolve(employeeId, date) {
        requireSelfOrManagement(employeeId);
        parse(() => isoDateSchema.parse(date));
        return resolveDay(date, { employeeId, weekly, holidays: [...holidays.values()], overrides });
      },
      async listInputsFor(employeeIds) {
        const s = requireSession();
        if (!isManagement(s.role) && employeeIds.some((id) => id !== s.profileId)) throw new ServiceError('FORBIDDEN');
        const ids = new Set(employeeIds);
        return clone({
          weekly: weekly.filter((r) => ids.has(r.employeeId)),
          overrides: overrides.filter((o) => ids.has(o.employeeId)).sort((a, b) => (a.date < b.date ? -1 : 1)),
          holidays: [...holidays.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
        });
      },
    },
  };

  // Every write (anything that is not a read) tells subscribers, like a database change feed would.
  const READ = /^(list|get|load|resolve|is|my|persists|subscribe|on|current|session)/;
  for (const [name, group] of Object.entries(svc) as [string, Record<string, unknown>][]) {
    if (name === 'live' || name === 'auth') continue;
    for (const [fn, impl] of Object.entries(group)) {
      if (typeof impl !== 'function' || READ.test(fn)) continue;
      group[fn] = async (...args: unknown[]) => {
        const out = await (impl as (...a: unknown[]) => Promise<unknown>)(...args);
        for (const l of [...liveListeners]) l();
        return out;
      };
    }
  }
  return svc;
}
