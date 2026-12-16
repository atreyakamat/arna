import type {
  EmployeeScheduleRow,
  Holiday,
  Profile,
  ScheduleOverride,
  Shift,
  ShiftInput,
  WeeklyEntry,
  Workplace,
  WorkplaceInput,
} from '../domain';
import type { AppRole } from '../enums';
import type { ResolvedDay } from '../schedule';

export type ServiceErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_CREDENTIALS'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'MFA_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'CONFLICT';

export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  constructor(code: ServiceErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'ServiceError';
    this.code = code;
  }
}

export interface Session {
  profileId: string;
  role: AppRole;
  mustChangePassword: boolean;
}

export interface ProvisionEmployeeInput {
  fullName: string;
  phone: string;
  role?: AppRole;
}

export interface AuthService {
  signIn(phone: string, password: string): Promise<Session>;
  signOut(): Promise<void>;
  getSession(): Session | null;
  /** Clears must_change_password. Allowed while the change is still required. */
  changePassword(newPassword: string): Promise<Session>;
}

export interface EmployeeService {
  /** Management: everyone. Employee: forbidden. */
  list(): Promise<Profile[]>;
  /** Management: anyone. Employee: self only. */
  get(id: string): Promise<Profile>;
  /** Management only. Only an admin may create admin/super_user accounts. */
  provision(input: ProvisionEmployeeInput): Promise<{ profile: Profile; temporaryPassword: string }>;
  setActive(id: string, active: boolean): Promise<Profile>;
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
}

export interface ScheduleService {
  listShifts(): Promise<Shift[]>;
  createShift(input: ShiftInput): Promise<Shift>;
  /** Replaces the weekly pattern from `validFrom` onward; earlier rows are closed, never edited. */
  setWeekly(employeeId: string, entries: WeeklyEntry[], validFrom: string): Promise<EmployeeScheduleRow[]>;
  listWeekly(employeeId: string): Promise<EmployeeScheduleRow[]>;
  listHolidays(): Promise<Holiday[]>;
  addHoliday(holiday: Holiday): Promise<Holiday>;
  removeHoliday(date: string): Promise<void>;
  setOverride(override: ScheduleOverride): Promise<ScheduleOverride>;
  removeOverride(employeeId: string, date: string): Promise<void>;
  /** Management: anyone. Employee: self only. */
  resolve(employeeId: string, date: string): Promise<ResolvedDay>;
}

export interface Services {
  auth: AuthService;
  employees: EmployeeService;
  workplaces: WorkplaceService;
  schedules: ScheduleService;
}
