import type {
  ItemMessage,
  TaskPhoto,
  PostItemMessageInput,
  EmployeeScheduleRow,
  Holiday,
  Profile,
  ScheduleOverride,
  Shift,
  ShiftInput,
  WeeklyEntry,
  Workplace,
  WorkplaceInput,
  EmployeeDetails,
  EmployeeDetailsInput,
  AttendanceEvent,
  AttendanceFilter,
  RecordAttendanceInput,
  AttendanceCorrection,
  CorrectionStatus,
  RequestCorrectionInput,
  DecideCorrectionInput,
  ChecklistItem,
  ChecklistItemInput,
  PersonTaskInput,
  TaskChange,
  ChecklistOccurrence,
  ChecklistAssignment,
  AssignedItem,
  SiteRequest,
  AssignedItemEvent,
  DailyReportInput,
  EmployeeReport,
  ReportFile,
  AssignedItemLinks,
  DecideItemInput,
  FollowUpTaskInput,
  SetFollowUpInput,
  LeaveBalance,
  Ticket,
  TicketMessage,
  TicketStatus,
  RaiseTicketInput,
  TicketMessageInput,
  CloseTicketInput,
  LeaveRequest,
  LeaveRequestInput,
  LeaveStatus,
  AssignedItemInput, OwnTaskInput, OwnDailyTaskInput, OwnTaskRequest, AccountEdit, AssignedItemEdit,
  AssignmentOptionsInput,
  CheckoutException,
  BlockedItem,
  AppNotification,
  DailyReportRow,
  MonthlyReportRow,
  ChecklistBreakdownRow,
  MonthlyTaskRow, TaskLogRow,
  MyTask, UpcomingMonthly,
  SendAsRequiredResult,
  PaySettings,
  PaySettingsInput,
  PayPeriod,
  SetPayCycleInput,
  SetPayNoticeInput,
  PayRate,
  SetPayRateInput,
  PayAdjustment,
  PayAdjustmentStatus,
  RaiseAdjustmentInput,
  SignPenaltyInput,
  RefusePenaltyInput,
  DecideDisputeInput,
  CancelAdjustmentInput,
  SalaryMonth,
  MySalary,
  ScorecardLevelsInput,
} from '@arna/validation';
import type { AppRole } from '@arna/shared';
import type { DayHours, SalaryDay, ResolvedDay, ScorecardLevels, StatementDay } from '@arna/business-logic';

export type ServiceErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_CREDENTIALS'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'MFA_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'CONFLICT'
  | 'UNAVAILABLE'
  /** The request never reached the server (no network). Safe to keep and send again with the same key. */
  | 'OFFLINE';

export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  /** Set when a check-out is blocked by required checklist items [SOW 4.2]. */
  readonly blockedItems: BlockedItem[];
  constructor(code: ServiceErrorCode, message?: string, blockedItems: BlockedItem[] = []) {
    super(message ?? code);
    this.name = 'ServiceError';
    this.code = code;
    this.blockedItems = blockedItems;
  }
}

/** Management accounts must enrol and verify TOTP MFA; employees do not. */
export type MfaStatus = 'not_required' | 'enrol_required' | 'verify_required' | 'verified';

export interface Session {
  profileId: string;
  role: AppRole;
  mustChangePassword: boolean;
  mfa: MfaStatus;
}

export interface ProvisionEmployeeInput {
  fullName: string;
  phone: string;
  role?: AppRole;
}

export interface AuthService {
  /** True when credentials survive a reload (real backend); the UI then calls restore() on start. */
  readonly persistsSession: boolean;
  signIn(phone: string, password: string): Promise<Session>;
  signOut(): Promise<void>;
  /** Rebuilds the session from stored credentials (page reload / app start). Null when signed out. */
  restore(): Promise<Session | null>;
  /**
   * True when restore() had no signal and used the copy of the session kept on the phone. The app then checks again
   * once it is back online, which also signs out an account that was deactivated meanwhile. Absent = never.
   */
  wasRestoredOffline?(): boolean;
  getSession(): Session | null;
  /** Clears must_change_password. Allowed while the change is still required. */
  changePassword(newPassword: string): Promise<Session>;
  /** Management only, after the password change. Returns the secret to add to an authenticator app. */
  startMfaEnrolment(): Promise<{ secret: string; otpauthUri: string }>;
  /** Confirms enrolment with a first code; the session becomes verified. */
  confirmMfaEnrolment(code: string): Promise<Session>;
  /** Verifies a code at sign-in for an already-enrolled account. */
  verifyMfa(code: string): Promise<Session>;
  /**
   * "Forgot password", signed out. Asks the Admin for a new code. Always resolves the same way, so it never reveals whether
   * the number has an account. An unknown number, a second open request and the monthly limit (5) are ignored silently.
   */
  requestPasswordReset(phone: string): Promise<void>;
}

/** A person asking the Admin for a new sign-in code. Admin only. */
export interface PasswordResetRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  employeePhone: string;
  status: 'pending' | 'done' | 'dismissed';
  requestedAt: string;
  decidedAt: string | null;
}

export interface PasswordResetService {
  /** Admin only. Newest first. Open requests are `pending`. */
  list(): Promise<PasswordResetRequest[]>;
  /** Admin only. Closes a request without a new code. */
  dismiss(id: string): Promise<void>;
}

export interface EmployeeService {
  /** Management: everyone. Employee: forbidden. */
  list(): Promise<Profile[]>;
  /** Management: anyone. Employee: self only. */
  get(id: string): Promise<Profile>;
  /** Management only. Admin and Super Users alike can create employees and Super Users; there is only one Admin. */
  provision(input: ProvisionEmployeeInput): Promise<{ profile: Profile; temporaryPassword: string }>;
  setActive(id: string, active: boolean): Promise<Profile>;
  /** Admin only. Name, mobile number (the new number signs in with the same password) and role. */
  updateAccount(id: string, input: AccountEdit): Promise<Profile>;
  /** Admin only, for a deactivated account. Removes the sign-in and contact details and frees the phone number. Past records stay. Cannot be undone. */
  remove(id: string): Promise<void>;
  /** Management. New one-time temporary password (shown once); the user must change it at next sign-in. */
  /** Admin only (not Super Users). Max 5 per person per month. Closes any open request from that person. */
  resetPassword(id: string): Promise<{ profile: Profile; temporaryPassword: string }>;
  /** Admin only. Forces re-enrolment at next sign-in (lost phone). */
  resetMfa(id: string): Promise<Profile>;
  /** Management. Work details of everyone in one call (keyed by profile id; people never saved have no entry). */
  listDetails(): Promise<Record<string, EmployeeDetails>>;
  /** Work details. Management: anyone. Employee: own only. Empty defaults when never saved. */
  getDetails(id: string): Promise<EmployeeDetails>;
  /** Management. Super User: employees only. Employee code must be unique. */
  saveDetails(id: string, input: EmployeeDetailsInput): Promise<EmployeeDetails>;
  /** Anyone signed in: add, change or (empty text) remove your own contact email. Used for password reset. */
  setMyEmail(email: string): Promise<string | null>;
}

export interface DepartmentService {
  /** Management. Names, A to Z. */
  list(): Promise<string[]>;
  /** Management. Returns the canonical name; an existing one (any letter case) is returned, not duplicated. */
  create(name: string): Promise<string>;
}

/** "Something changed" signal so screens refresh themselves. Carries no data: screens just reload what they show. */
export interface LiveService {
  subscribe(listener: () => void): () => void;
}

export interface WorkplaceService {
  /** Management: all. Employee: only assigned workplaces. */
  list(): Promise<Workplace[]>;
  create(input: WorkplaceInput): Promise<Workplace>;
  update(id: string, patch: Partial<WorkplaceInput> & { isActive?: boolean }): Promise<Workplace>;
  assign(employeeId: string, workplaceId: string): Promise<void>;
  unassign(employeeId: string, workplaceId: string): Promise<void>;
  /** Management: anyone. Employee: self only. */
  listForEmployee(employeeId: string): Promise<Workplace[]>;
  /** Management only: every employee-workplace assignment. */
  listAssignments(): Promise<{ employeeId: string; workplaceId: string }[]>;
}

export interface ScheduleService {
  listShifts(): Promise<Shift[]>;
  createShift(input: ShiftInput): Promise<Shift>;
  /** Changes name / times / grace. Past attendance keeps the shift it was recorded with. */
  updateShift(id: string, input: ShiftInput): Promise<Shift>;
  /** Refused while the shift is still used by someone's work days or a future one-off change. */
  removeShift(id: string): Promise<void>;
  /** Replaces the weekly pattern from `validFrom` onward; earlier rows are closed, never edited. */
  setWeekly(employeeId: string, entries: WeeklyEntry[], validFrom: string): Promise<EmployeeScheduleRow[]>;
  listWeekly(employeeId: string): Promise<EmployeeScheduleRow[]>;
  listHolidays(): Promise<Holiday[]>;
  addHoliday(holiday: Holiday): Promise<Holiday>;
  /** Change the name and/or date of an existing holiday (`date` is the current date). */
  updateHoliday(date: string, holiday: Holiday): Promise<Holiday>;
  removeHoliday(date: string): Promise<void>;
  /** Management: anyone. Employee: self only. */
  listOverrides(employeeId: string): Promise<ScheduleOverride[]>;
  setOverride(override: ScheduleOverride): Promise<ScheduleOverride>;
  removeOverride(employeeId: string, date: string): Promise<void>;
  /** Management: anyone. Employee: self only. */
  resolve(employeeId: string, date: string): Promise<ResolvedDay>;
  /**
   * Weekly patterns and one-off changes for many people at once, plus every holiday: what `resolve` reads, in a few
   * requests instead of three per person. For screens that show everyone. Management: anyone. Employee: self only.
   */
  listInputsFor(employeeIds: readonly string[]): Promise<{ weekly: EmployeeScheduleRow[]; overrides: ScheduleOverride[]; holidays: Holiday[] }>;
}

export interface AuditEntry {
  id: string;
  /** ISO 8601 UTC instant. */
  at: string;
  actorId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
}

export interface AuditService {
  /** Management only. Newest first. Entries are append-only; there is no edit or delete. */
  list(): Promise<AuditEntry[]>;
}

/** One error the web or phone app caught (a crash, or an error nobody handled). Never holds what someone typed. */
export interface AppErrorReport {
  app: 'web' | 'phone';
  message: string;
  stack?: string | null;
  /** The screen or page path, without its query or anchor. */
  screen?: string | null;
  appVersion?: string | null;
  /** Phone model and OS, or the browser. */
  platform?: string | null;
}

export interface AppErrorEntry {
  id: string;
  /** ISO 8601 UTC instants of the first and the latest time it happened (repeats within an hour are counted). */
  firstAt: string;
  lastAt: string;
  times: number;
  personName: string | null;
  app: 'web' | 'phone';
  appVersion: string | null;
  platform: string | null;
  screen: string | null;
  message: string;
  stack: string | null;
}

export interface AppErrorService {
  /** Any signed-in user. Never throws: a report that cannot be sent is dropped. Kept 30 days. */
  report(input: AppErrorReport): Promise<void>;
  /** The Admin only. Newest first. */
  list(): Promise<AppErrorEntry[]>;
}

export interface AttendanceService {
  /**
   * Employee only. The server decides time, distance, outcome and late flag. Re-sending the same
   * idempotencyKey returns the original record. CONFLICT = already checked in / nothing to close.
   */
  record(input: RecordAttendanceInput): Promise<AttendanceEvent>;
  /** Own records, newest first. Optional inclusive IST date range. */
  listMine(range?: { from?: string; to?: string }): Promise<AttendanceEvent[]>;
  /** Management only. Newest first, filterable. */
  list(filter?: AttendanceFilter): Promise<AttendanceEvent[]>;
  /** Employee only [SOW 3.4]. Time within the last 30 days, not in the future; 3-500 character reason. */
  requestCorrection(input: RequestCorrectionInput): Promise<AttendanceCorrection>;
  /** Own requests, newest first. */
  listMyCorrections(): Promise<AttendanceCorrection[]>;
  /** Management only. Newest first. */
  listCorrections(filter?: { status?: CorrectionStatus }): Promise<AttendanceCorrection[]>;
  /** Admin or Super User. Approving appends a manual_correction record; rejecting needs a note. */
  decideCorrection(input: DecideCorrectionInput): Promise<AttendanceCorrection>;
  /**
   * Management only. accept (default): marks a flagged record as looked at; it counts. accept = false ("Don't count", 0045):
   * the record is left out of hours, pay, lateness and reports; a note of 3+ characters is needed and the employee sees it.
   */
  reviewEvent(eventId: string, note?: string | null, accept?: boolean): Promise<AttendanceEvent>;
}

export interface ChecklistService {
  /** Employees only (0083): ask for a daily, monthly or as-required task of your own. It is on no list until a manager
   *  approves it, and the employee cannot change or take it back. Returns the request's id. */
  addMyDailyTask(input: OwnDailyTaskInput): Promise<string>;
  /** Employees only (0083). Their own requests, newest first. */
  listMyOwnTaskRequests(): Promise<OwnTaskRequest[]>;
  /** Management only (0083). What active staff asked to add, oldest first. */
  listOwnTaskRequests(filter?: { status?: OwnTaskRequest['status'] }): Promise<OwnTaskRequest[]>;
  /** Management only (0083). Approving puts it on the person's checklist; saying no needs a note. */
  decideOwnTask(input: { id: string; approve: boolean; note?: string | null }): Promise<void>;
  /** Employee only. Tick one subtask of today's line; the last one finishes the task. */
  tickStep(occurrenceId: string, step: string, done: boolean): Promise<ChecklistOccurrence>;
  /** Management only. Create (id null) or edit. Edits apply from the next generated day; past days keep their snapshot. */
  saveItem(input: ChecklistItemInput): Promise<ChecklistItem>;
  /** Management only. */
  listItems(): Promise<ChecklistItem[]>;
  /** Management only. Assigning is effective today; unassigning also waives today's pending occurrence. */
  setAssignment(input: { itemId: string; employeeId: string; assigned: boolean }): Promise<void>;
  /** Management only (0060). Add (itemId null) or change one task on one person's checklist. Applies from tomorrow;
   *  today's list is never altered. Changing a shared duty here gives this person their own copy. Returns the item's id
   *  (a change makes a new version with a new id). */
  savePersonTask(input: PersonTaskInput): Promise<string>;
  /** Management only (0060). Take a task off one person's checklist from tomorrow. */
  removePersonTask(input: { employeeId: string; itemId: string }): Promise<void>;
  /** Management only (0060). Who changed this person's checklist, newest first. */
  listTaskChanges(employeeId: string): Promise<TaskChange[]>;
  /** Management only. Current (active) assignments, with each person's own settings. */
  listAssignments(): Promise<ChecklistAssignment[]>;
  /** One person's active tasks only, so their screen does not have to load everybody's. */
  listPersonTasks(employeeId: string): Promise<{ item: ChecklistItem; assignment: ChecklistAssignment }[]>;
  /**
   * Management only. Give one person an item with their own repeat rule / time / required flag (null = the item's
   * setting). Creates the assignment when missing. Effective from tomorrow; today's list is not changed.
   */
  setAssignmentOptions(input: AssignmentOptionsInput): Promise<void>;
  /** Management only. Give a person the same duties (and settings) another person has, from tomorrow. Returns how many were added. */
  copyAssignments(input: { fromEmployeeId: string; toEmployeeId: string }): Promise<number>;
  /** Management only. Generates the day's occurrences for everyone scheduled to work (last 31 days to today). Returns how many were created. */
  ensureDay(date: string): Promise<number>;
  /** Management only. Newest date first. */
  listOccurrences(filter?: { date?: string; employeeId?: string }): Promise<ChecklistOccurrence[]>;
  /** Employee only. Today's checklist (generated on demand on a scheduled working day, otherwise empty). */
  myChecklist(): Promise<ChecklistOccurrence[]>;
  /** Employee only, today only. done=false undoes; undo is refused once the latest record today is a check-out. */
  complete(occurrenceId: string, done: boolean): Promise<ChecklistOccurrence>;
  /** Employee only. Duties from the last 7 days that were never ticked ("not done yesterday"), newest first. */
  myMissed(): Promise<ChecklistOccurrence[]>;
  /** Employee only. Ticks a missed duty from the last 7 days now; it counts as done late. */
  completeMissed(occurrenceId: string): Promise<ChecklistOccurrence>;
  /** Management only (0041). Put an "as required" item on these people's list for today. People not working today, or who
   *  already have it today, are skipped and counted. */
  sendAsRequired(input: { itemId: string; employeeIds: string[] }): Promise<SendAsRequiredResult>;
  /** Employee only (0041). Monthly duties due in the next 7 days (not today: today's are on the list). */
  myUpcoming(): Promise<UpcomingMonthly[]>;
  /** Employee only (0041). Tick (or untick) a monthly duty early, in the 7 days before it is due. */
  completeEarly(itemId: string, done: boolean): Promise<UpcomingMonthly>;
  /** Employee only (0081). Every task they have, due or not. */
  myAllTasks(): Promise<MyTask[]>;
  /** Employee only (0081). Tick a monthly task at any time in its month, or mark an "as required" one done today. */
  tickMyTask(itemId: string, done: boolean): Promise<void>;
  /** Management only. Check-outs made with required items still pending, newest first. */
  /** Latest 200, or everything raised on or after `from` (IST date). */
  listExceptions(range?: { from: string }): Promise<CheckoutException[]>;
  /** Admin or Super User. Accept or reject an early check-out; rejecting needs a note. Same rules as corrections. */
  decideException(input: { id: string; approve: boolean; note?: string | null }): Promise<CheckoutException>;
}

/** One-time tasks, follow-ups and information given to people by an Admin or Super User (0022). */
export interface SiteRequestService {
  /** The property the caller is checked in at now, if someone is tagged for it. Null otherwise. */
  site(): Promise<{ id: string; name: string } | null>;
  /** Send a request from that property. Returns the task it created. */
  send(note: string): Promise<{ id: string }>;
  /** Requests the caller sent, and those waiting for or held by them. Open ones first. */
  list(): Promise<SiteRequest[]>;
  /** Management: who is tagged for which property. */
  managers(): Promise<{ workplaceId: string; employeeId: string }[]>;
  tag(workplaceId: string, employeeId: string): Promise<void>;
  untag(workplaceId: string, employeeId: string): Promise<void>;
}

export interface AssignedItemService {
  /** Employees only (0071): add a task for yourself. Management is told; only they can edit or delete it. */
  addMine(input: OwnTaskInput): Promise<AssignedItem>;
  /** Employee only, own unfinished item. Tick one subtask. */
  tickStep(id: string, step: string, done: boolean): Promise<AssignedItem>;
  /** Management only. One item per person chosen. Returns the created items. */
  create(input: AssignedItemInput): Promise<AssignedItem[]>;
  /** Management only. Newest first. */
  list(filter?: { employeeId?: string; status?: AssignedItem['status'] }): Promise<AssignedItem[]>;
  /** Employee only. Their open items first (due soonest), then recently finished ones. */
  listMine(): Promise<AssignedItem[]>;
  /** Employee only, own item. Finishing (or, for information, reading) is idempotent. A task that needs approval goes
   *  to "Waiting for approval" instead of done. */
  complete(input: { id: string; note?: string | null }): Promise<AssignedItem>;
  /** Employee only, own task (not information): "Accept". Only from not started; otherwise unchanged. */
  accept(id: string): Promise<AssignedItem>;
  /** Employee only, own task: "Working on it". From not started, accepted or changes asked. */
  start(id: string): Promise<AssignedItem>;
  /** Management only. Approve a task waiting for approval (or mark any unfinished task done), or ask for changes with a note. */
  decide(input: DecideItemInput): Promise<AssignedItem>;
  /** History of states, oldest first (management, or the assignee for their own task). */
  history(itemId: string): Promise<AssignedItemEvent[]>;
  /** Management only (SOW 5.5). Per-task follow-up switch and the number of overdue reminders (0 to 7). */
  setFollowUp(input: SetFollowUpInput): Promise<AssignedItem>;
  /** Management only (SOW 5.6). A follow-up task for the same person, linked to the original. */
  createFollowUp(input: FollowUpTaskInput): Promise<AssignedItem>;
  /** The task this one follows up and the follow-ups made from it (management, or the assignee for their own). */
  links(itemId: string): Promise<AssignedItemLinks>;
  /** Management only. Change a task that is not finished, waiting for approval or a property request. The person is told. */
  update(input: AssignedItemEdit): Promise<AssignedItem>;
  /** Management only. Closes any unfinished item ("closed by management"). */
  cancel(id: string): Promise<AssignedItem>;
  /** The giver or any manager, and the assignee. Oldest first. Stays readable after the item is finished. */
  messages(itemId: string): Promise<ItemMessage[]>;
  /** The giver or any manager, and the assignee, while the item is open (max 200 messages). The other side is notified. */
  postMessage(input: PostItemMessageInput): Promise<ItemMessage>;
  /** Live photos of a task (they disappear 7 days after upload). */
  photos(itemId: string): Promise<TaskPhoto[]>;
  /** Attach a photo (assignee or any manager, while the task is open): at most 6 MB, JPEG/PNG/WebP, 5 per task. */
  addPhoto(input: { itemId: string; data: ArrayBuffer | Blob; contentType: string }): Promise<TaskPhoto>;
  /** A temporary link to open a live photo (private storage). */
  photoUrl(path: string): Promise<string>;
  /** How full photo storage is (management only). */
  photoStorage(): Promise<{ usedBytes: number; limitBytes: number; photos: number }>;
}

/** Leave (0023, types and allowance 0043): casual leave at least 3 days ahead, sick leave from today; any Admin or Super User decides. Approved leave becomes a day off. */
export interface LeaveService {
  /** Employee only. */
  request(input: LeaveRequestInput): Promise<LeaveRequest>;
  /** Employee only. Newest first. */
  listMine(): Promise<LeaveRequest[]>;
  /** Management only. Newest first. */
  list(filter?: { status?: LeaveStatus }): Promise<LeaveRequest[]>;
  /** Management only. Rejecting needs a note. Approving makes the working days from tomorrow days off. */
  decide(input: { id: string; approve: boolean; note?: string | null }): Promise<LeaveRequest>;
  /** An employee withdraws their own pending (or not yet started) request; management can take back any. */
  cancel(id: string): Promise<LeaveRequest>;
  /** Employee only. Leave left this year (one row, or casual and sick when split). */
  balance(): Promise<LeaveBalance[]>;
  /** Management only. Every active employee's leave left in a year. */
  balances(year: number): Promise<LeaveBalance[]>;
}

/**
 * Pay (0042/0043, change request). Admin and Super User set each person's monthly salary (or an hourly rate), raise
 * penalties (₹200 to start) and give incentives of any amount. A penalty counts only once the
 * employee signs for it (0082); refused, a manager other than the one who raised it cancels it or asks again. Monthly salary loses a day's pay for each unpaid day; hourly pay is
 * hours worked x rate; both add incentives and take off penalties. Finalising freezes a finished pay period.
 * A pay period runs between dates a manager can change (0085): `date` below is any day in it, and YYYY-MM means the 1st.
 */
export interface PayService {
  /** Anyone signed in. */
  settings(): Promise<PaySettings>;
  /** Management only. Penalty amount, how a day's pay is worked out, and the leave allowance. Fields left out stay. */
  setSettings(input: PaySettingsInput): Promise<PaySettings>;
  /** Management: everyone's rates (or one person's). Employee: their own. Newest start date first. */
  listRates(employeeId?: string): Promise<PayRate[]>;
  /** Management only; staff do not see the pay dates. The pay period a day falls in (today when left out), and the change that is waiting, if any. */
  period(date?: string): Promise<PayPeriod>;
  /** Admin only. The day periods start on, now (`from` = the latest such day up to today) or from the next period (`from` = the
   *  day after the running one ends). The present day again takes back a change that has not started. Returns the first period
   *  on the new dates and how many people were told. */
  setCycle(input: SetPayCycleInput): Promise<{ start: string; end: string; fullDays: number; told: number }>;
  /** Admin only. Whether a change of pay dates is told to everyone or only to one test person. */
  setNotice(input: SetPayNoticeInput): Promise<PaySettings>;
  /** Management only. A start date already used for that person is replaced. Refused inside a finalised pay period. */
  setRate(input: SetPayRateInput): Promise<PayRate>;
  /** Management only. Newest work date first. `month` is any day of a calendar month; from and to are both included. */
  listAdjustments(filter?: { month?: string; from?: string; to?: string; employeeId?: string; status?: PayAdjustmentStatus }): Promise<PayAdjustment[]>;
  /** Employee only. Their own penalties and incentives, newest first. */
  myAdjustments(): Promise<PayAdjustment[]>;
  /** Management only. A penalty waits for the employee; an incentive counts at once. */
  raise(input: RaiseAdjustmentInput): Promise<PayAdjustment>;
  /** Employee only, own waiting penalty: sign for it, with their own name and exactly what was shown. */
  sign(input: SignPenaltyInput): Promise<PayAdjustment>;
  /** Employee only, own waiting penalty: refuse it with a reason. It does not count. */
  refuse(input: RefusePenaltyInput): Promise<PayAdjustment>;
  /** Management only, not the manager who raised it (unless nobody else is active). Ask the person again, or cancel it. Never imposed. */
  decideDispute(input: DecideDisputeInput): Promise<PayAdjustment>;
  /** Management only. Cancels a penalty or incentive with a note (kept, never deleted). */
  cancel(input: CancelAdjustmentInput): Promise<PayAdjustment>;
  /** Management only. The finalised snapshot when there is one, otherwise the live draft (up to today). */
  salaryMonth(date: string): Promise<SalaryMonth>;
  /** Management only. One person's pay period, day by day: what each day was and what it adds or takes. Frozen once finalised. */
  salaryDays(employeeId: string, date: string): Promise<SalaryDay[]>;
  /** Management only. The facts for the Excel salary statement (0048): every person, every day of the pay period. */
  monthlyStatement(date: string): Promise<MonthlyStatement>;
  /** Management only. Freezes a pay period that is over. */
  finalise(date: string): Promise<SalaryMonth>;
  /** Management only. Unfreezes a finalised pay period (reason needed); it is a live draft again. */
  reopen(date: string, reason: string): Promise<SalaryMonth>;
  /** Employee only. Their own finalised pay periods, newest first. */
  mySalary(): Promise<MySalary[]>;
}

/** One person's hours on one day, with whose they are. */
export interface TeamDay extends DayHours {
  employeeId: string;
  fullName: string;
}

/** One person's row on the monthly statement: who, where, and the facts of each day (codes and totals come from business-logic). */
export interface StatementPerson {
  employeeId: string;
  fullName: string;
  employeeCode: string | null;
  jobTitle: string | null;
  workplaceName: string | null;
  /** Joining date (or the day the account was made). */
  started: string;
  employmentStatus: 'working' | 'on_leave' | 'left';
  /** Fixed schedule, or flexible hours (no schedule; the days they worked count). */
  scheduleMode: 'fixed' | 'flexible';
  isActive: boolean;
  /** The last day with a check-in up to the end of the pay period. */
  lastAttended: string | null;
  days: StatementDay[];
}
export interface MonthlyStatement {
  /** First and last day of the pay period, YYYY-MM-DD. */
  month: string;
  end: string;
  /** Today in IST when the statement was read. */
  today: string;
  people: StatementPerson[];
}

/** Tickets (0044): an employee raises something for the office; any Admin or Super User writes back and closes it. */
export interface TicketService {
  /** Employee only. Every active manager is told. */
  raise(input: RaiseTicketInput): Promise<Ticket>;
  /** Employee only. Their own tickets, newest first. */
  listMine(): Promise<Ticket[]>;
  /** Management only. Open first, then the latest activity first. */
  list(filter?: { status?: TicketStatus }): Promise<Ticket[]>;
  /** The person who raised it or management. Oldest first. */
  messages(ticketId: string): Promise<TicketMessage[]>;
  /** The person who raised it or management, while it is open. The other side is told. */
  post(input: TicketMessageInput): Promise<TicketMessage>;
  /** Management only. Closes it with an optional note the person sees. */
  close(input: CloseTicketInput): Promise<Ticket>;
}

export interface NotificationService {
  /** Own notifications, newest first (management receive one per employee check-in/out). */
  listMine(filter?: { flaggedOnly?: boolean; limit?: number }): Promise<AppNotification[]>;
  /** Mark some (ids) or all (null) of your own notifications read. Returns how many changed. */
  markRead(ids: string[] | null): Promise<number>;
  /** Save this phone's Expo push token for the signed-in person. */
  registerPushToken(token: string, platform: 'android' | 'ios'): Promise<void>;
  unregisterPushToken(token: string): Promise<void>;
  /** Ask the server to send any queued phone pushes now. Best effort; never throws. */
  dispatchPush(): Promise<void>;
}

/** Work reports (0033). Admin and Super User only. Dates are IST YYYY-MM-DD; a month is any day in it. */
export interface ReportService {
  /** One row per active employee for that day (today shows the day so far). Up to a year back. */
  daily(date: string): Promise<DailyReportRow[]>;
  /** One row per employee for the month (up to today). */
  monthly(month: string): Promise<MonthlyReportRow[]>;
  /** Per person and recurring duty: how it repeats, how often due, done, done late and missed. */
  checklistBreakdown(month: string): Promise<ChecklistBreakdownRow[]>;
  /** One-time tasks and follow-ups given in the month. */
  tasks(month: string): Promise<MonthlyTaskRow[]>;
  /** Every task from one day to another (at most 31 days), with the time each was ticked. */
  taskLog(from: string, to: string): Promise<TaskLogRow[]>;
  /** One person's days (0043): kind of day, hours worked, late in/out, short, overtime. At most 92 days. */
  employeeDays(employeeId: string, from: string, to: string): Promise<DayHours[]>;
  /** Management only. Everyone's hours for each day of a range of at most 31 days, by name then date. */
  teamHours(from: string, to: string): Promise<TeamDay[]>;
  /** Management only. What counts as Good and Watch on the scorecard (0086). The starting levels until someone changes them. */
  scorecardLevels(): Promise<ScorecardLevels>;
  /** Management only. Changes them for everyone, at once, for every month. */
  setScorecardLevels(input: ScorecardLevelsInput): Promise<ScorecardLevels>;
}

/** SOW 6.1: the employee's own end-of-day report, with private attachments. */
export interface EmployeeReportService {
  /** Employee only. Today's report (IST): the first call creates it, later calls the same day edit it. */
  submit(input: DailyReportInput): Promise<EmployeeReport>;
  /** Employee only. Their own reports, newest first (last 31). */
  mine(): Promise<EmployeeReport[]>;
  /** Management only. Every report sent for one day (IST date, YYYY-MM-DD), by name. */
  listForDate(date: string): Promise<EmployeeReport[]>;
  /** Employee only, on today's own report: at most 5 files, 6 MB each, JPG, PNG or PDF. Files are deleted after 30 days. */
  addFile(input: { reportId: string; name: string; data: ArrayBuffer | Blob; contentType: string }): Promise<ReportFile>;
  /** Employee only, on today's own report. */
  removeFile(fileId: string): Promise<void>;
  /** A temporary link to open a file (private storage). The owner and management only. */
  fileUrl(path: string): Promise<string>;
}

export interface Services {
  auth: AuthService;
  employees: EmployeeService;
  workplaces: WorkplaceService;
  departments: DepartmentService;
  live: LiveService;
  schedules: ScheduleService;
  attendance: AttendanceService;
  checklists: ChecklistService;
  assigned: AssignedItemService;
  requests: SiteRequestService;
  leave: LeaveService;
  pay: PayService;
  tickets: TicketService;
  audit: AuditService;
  appErrors: AppErrorService;
  notifications: NotificationService;
  passwordResets: PasswordResetService;
  reports: ReportService;
  employeeReports: EmployeeReportService;
}
