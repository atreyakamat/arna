export type TaskStatus =
  | 'NEW'
  | 'ACCEPTED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'VERIFIED'
  | 'BLOCKED'
  | 'REOPENED'
  | 'CANCELLED';

export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export type VerificationStatus =
  | 'NOT_SUBMITTED'
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'REOPENED';

export type UserPrivilege = 'MANAGEMENT' | 'SUPERVISOR' | 'EMPLOYEE';

export interface RoleInfo {
  id: string;
  code: UserPrivilege;
  name: string;
  description?: string;
}

export interface DepartmentInfo {
  id: string;
  name: string;
  description?: string;
}

export interface Property {
  id: string;
  name: string;
  code: string;
  locationLabel: string;
  isOfficeWide?: boolean;
}

export interface Employee {
  id: string;
  name: string;
  roleId?: string;
  departmentId?: string;
  department: string;
  role: string;
  privilege: UserPrivilege;
  isDemoPlaceholder?: boolean;
  isActive?: boolean;
  notes?: string;
}

export interface EvidenceAttachment {
  id: string;
  taskId?: string;
  fileName: string;
  mimeType?: string;
  fileSizeBytes?: number;
  fileType: 'photo' | 'video' | 'document' | 'demo-placeholder';
  summary: string;
  hasStoredFile?: boolean;
  uploadedAt: string;
  uploadedById: string;
}

export interface TaskComment {
  id: string;
  authorId: string;
  comment: string;
  createdAt: string;
}

export interface TaskHistoryEntry {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  changedById: string;
  reason: string | null;
  createdAt: string;
}

export interface VerificationRecord {
  id: string;
  entityType?: 'TASK' | 'RECURRING';
  taskId: string;
  reviewerId: string;
  decision: 'APPROVED' | 'REJECTED' | 'REOPENED';
  comments: string;
  verifiedAt: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  assigneeId: string;
  createdById: string;
  departmentId?: string;
  department: string;
  propertyId: string;
  priority: TaskPriority;
  createdAt: string;
  acceptedAt?: string | null;
  originalDueAt: string;
  revisedDueAt?: string | null;
  dueAt: string;
  revisionReason?: string | null;
  revisedById?: string | null;
  revisedAt?: string | null;
  status: TaskStatus;
  blockerReason?: string | null;
  cancellationReason?: string | null;
  completionNotes?: string | null;
  evidenceRequired?: string;
  isEvidenceMandatory?: boolean;
  evidence?: EvidenceAttachment | null;
  evidenceList?: EvidenceAttachment[];
  evidenceType?: 'photo' | 'video' | 'document' | 'note' | 'none';
  dependencies?: string | null;
  additionalInstructions?: string | null;
  inputMode?: 'MANUAL' | 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION';
  originalInstruction?: string | null;
  originalDeadlineExpression?: string | null;
  intakeRecord?: {
    id: string;
    inputMode: 'MANUAL' | 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION';
    originalText: string;
    rawTranscript?: string | null;
    audioDurationSec?: number | null;
    extractedJson: Record<string, unknown>;
    finalConfirmedJson: Record<string, unknown>;
    aiProvider: string;
    aiModel?: string | null;
    originalDeadlineExpression?: string | null;
    evidenceType?: string | null;
    clarificationQuestions?: string[];
    fallbackUsed?: boolean;
    fallbackReason?: string | null;
    inferenceDurationMs?: number | null;
    sttProvider?: string | null;
    sttModel?: string | null;
    detectedLanguage?: string | null;
    createdById: string;
    confirmedAt?: string | null;
  } | null;
  comments?: TaskComment[];
  history?: TaskHistoryEntry[];
  submittedAt?: string | null;
  reviewerId?: string | null;
  verificationStatus: VerificationStatus;
  verifiedAt?: string | null;
  verificationComments?: string | null;
  sourceChannel?: string;
}

export interface TimestampCorrection {
  id: string;
  field: 'checkInAt' | 'checkOutAt';
  previousTimestamp: string | null;
  newTimestamp: string;
  reason: string;
  correctedById: string;
  correctedAt: string;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  date: string;
  propertyId: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  isLateCheckIn: boolean;
  corrections: TimestampCorrection[];
  reviewedByAdmin?: boolean;
  adminReviewNotes?: string | null;
}

export interface DailyWorkReport {
  id: string;
  employeeId: string;
  date: string;
  submittedAt: string;
  completedTaskIds: string[];
  pendingTaskIds: string[];
  blockers: string;
  workSummary: string;
  reviewedByAdmin?: boolean;
  adminExceptionNote?: string | null;
}

export interface RecurringTemplate {
  id: string;
  code: string;
  title: string;
  description: string;
  departmentId: string;
  departmentName: string;
  defaultAssigneeId: string | null;
  cadence: string;
  isApproved: boolean;
  approvalStatus: 'APPROVED' | 'PROPOSED_UNAPPROVED';
}

export interface RecurringInstance {
  id: string;
  templateId: string;
  templateCode: string;
  date: string;
  employeeId: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'SUBMITTED' | 'VERIFIED' | 'REOPENED' | 'COMPLETED';
  callCount: number;
  callbackCount: number;
  pendingCallbackCount: number;
  afterHoursCallsChecked: boolean;
  callbackSummary: string;
  unresolvedCallers: string;
  attendanceChecked: boolean;
  previousDayReportsReviewed: boolean;
  reportingOutTimesChecked: boolean;
  reviewedRecordCount: number;
  exceptionsRecorded: string;
  notes: string;
  evidenceNote: string;
  submittedAt?: string | null;
  reviewerId?: string | null;
  verifiedAt?: string | null;
  verificationNotes?: string | null;
}

export interface NotificationItem {
  id: string;
  recipientId: string | null;
  category: string;
  title: string;
  message: string;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  channel: 'IN_APP' | 'WHATSAPP_SIMULATED';
  deliveryStatus: string;
  isRead: boolean;
  createdAt: string;
}

export interface IntegrationStatusItem {
  provider: 'WHATSAPP' | 'MYOPERATOR' | 'EASY_HOTEL' | 'ACCOUNTS';
  displayName: string;
  mode: 'SIMULATED' | 'CSV_IMPORT' | 'LIVE_API';
  connectionStatus: 'DISCONNECTED' | 'DEMO_READY' | 'CONNECTED' | 'ERROR';
  configurationStatus: string;
  lastAttemptedSync: string | null;
  lastSuccessfulSync: string | null;
  importedRecordCount: number;
  errorCount: number;
}

export interface IntegrationImportRecord {
  id: string;
  provider: string;
  fileName: string;
  totalRows: number;
  importedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  errors: { rowNumber: number; field: string; message: string }[];
  importedById: string;
  createdAt: string;
}

export interface MyOperatorCallLog {
  id: string;
  external_call_id: string;
  caller_number: string;
  call_time: string;
  call_status: string;
  duration_sec: number;
  is_after_hours: number;
  property_hint: string | null;
  notes: string | null;
  callback_completed: number;
  linked_rr01_id: string | null;
}

export interface EasyHotelBooking {
  id: string;
  booking_ref: string;
  property_id: string | null;
  property_name: string;
  arrival_date: string;
  departure_date: string;
  booking_status: string;
  room_category: string | null;
  guest_count: number;
  source_channel: string | null;
}

export interface AccountsCsvEntry {
  id: string;
  voucher_ref: string;
  entry_date: string;
  property_name: string;
  category: string;
  amount_inr: number;
  status: string;
  notes: string | null;
}

export interface WhatsAppSimMessage {
  id: string;
  direction?: string;
  senderRole?: string;
  sender?: 'MANAGEMENT' | 'EMPLOYEE' | 'SYSTEM_BOT';
  senderName: string;
  relatedTaskId?: string | null;
  body: string;
  isSimulated?: boolean;
  deliveryStatus?: string;
  timestamp: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  timestamp: string;
}

export interface SimulationStepLog {
  step: number;
  title: string;
  actor: string;
  detail: string;
  timestamp: string;
  taskStatus?: TaskStatus;
}

export interface BootstrapPayload {
  activeUser: { id: string; name: string; roleCode: UserPrivilege };
  timezone: string;
  todayIst: string;
  roles: RoleInfo[];
  departments: DepartmentInfo[];
  properties: Property[];
  employees: Employee[];
  tasks: Task[];
  attendance: AttendanceRecord[];
  dailyReports: DailyWorkReport[];
  verificationHistory: VerificationRecord[];
  recurringTemplates: RecurringTemplate[];
  recurringInstances: RecurringInstance[];
  notifications: NotificationItem[];
  integrations: IntegrationStatusItem[];
  integrationImports: IntegrationImportRecord[];
  myOperatorCalls: MyOperatorCallLog[];
  easyHotelBookings: EasyHotelBooking[];
  accountsEntries: AccountsCsvEntry[];
  whatsappMessages: WhatsAppSimMessage[];
  auditLogs: AuditLogEntry[];
}

export interface AppState extends BootstrapPayload {
  activeUserId: string;
  lastSimulationSteps: SimulationStepLog[];
}
