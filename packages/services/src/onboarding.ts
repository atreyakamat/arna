import { addDays, istDate } from '@arna/business-logic';
import type { EmployeeDetails } from '@arna/validation';
import { INSTANT_TASKS_UNTIL, type AppRole } from '@arna/shared';
import type { Profile, ScheduleMode } from '@arna/validation';
import type { WeeklyEntry } from '@arna/validation';
import type { Services } from './types';
import { checkHours, saveWeek, type DayHoursInput } from './ownHours';

export interface OnboardInput {
  fullName: string;
  phone: string;
  /** Employee or Super User. There is only one Admin. */
  role?: AppRole;
  jobTitle?: string;
  /** Fixed schedule (the default), or flexible hours: no schedule, Arna records the hours they work. */
  scheduleMode?: ScheduleMode;
  /** Picked or typed; a new name creates the department. */
  department?: string;
  joinedOn?: string;
  /** Optional contact email, kept on their record. It does not reset passwords. */
  email?: string;
  workplaceIds?: string[];
  /** Their own work hours, day by day. Days not listed are weekly offs. Starts tomorrow. */
  week?: DayHoursInput[];
  /** Work days pointing at hours already stored (an import that names them). */
  weekly?: WeeklyEntry[];
  /** Daily duties (checklist items) for this person. They start tomorrow. */
  checklistItemIds?: string[];
  /** This person's own tasks, written while adding them. They start with the person's first work day. */
  tasks?: NewTask[];
}

export interface NewTask {
  title: string;
  kind: 'daily' | 'monthly' | 'as_required';
  /** Day of the month, for a monthly task. */
  day?: number;
  description?: string;
  steps?: string[];
}

export interface OnboardResult {
  profile: Profile;
  temporaryPassword: string;
  details: EmployeeDetails | null;
  /** First day the schedule and duties apply (IST, YYYY-MM-DD). */
  /** The earliest date for a later change to their hours. */
  effectiveFrom: string;
  /** The day their work days and tasks start. */
  startsOn: string;
  /** Parts that did not save. The account exists; each can be fixed later on the person's page. */
  warnings: string[];
}

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

/**
 * Creates the account first (the part that cannot be redone), then fills in the rest one part at a time.
 * A failed part never undoes the account: it is reported in `warnings` so the manager can fix it on the person's page.
 * The employee ID is assigned automatically; work days and tasks start the same day up to 31 Dec 2026, then the next day (IST).
 */
export async function onboardEmployee(s: Services, input: OnboardInput, today = istDate()): Promise<OnboardResult> {
  const week = input.scheduleMode === 'flexible' ? [] : input.week ?? [];
  week.forEach(checkHours); // wrong times stop here, before there is an account to clean up
  const { profile, temporaryPassword } = await s.employees.provision({ fullName: input.fullName, phone: input.phone, role: input.role ?? 'employee' });
  const effectiveFrom = addDays(today, 1);
  // up to 31 Dec the database starts a new person today (0074)
  const startsOn = today <= INSTANT_TASKS_UNTIL ? today : effectiveFrom;
  const warnings: string[] = [];
  const attempt = async (what: string, fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { warnings.push(`${what} not saved (${msg(e)})`); }
  };

  await attempt('Work details', () => s.employees.saveDetails(profile.id, {
    employeeCode: '', jobTitle: input.jobTitle ?? '', department: input.department ?? '', joinedOn: input.joinedOn ?? '', employmentStatus: 'working', scheduleMode: input.scheduleMode ?? 'fixed',
    ...(input.email?.trim() ? { contactEmail: input.email.trim() } : {}),
  }));
  for (const w of input.workplaceIds ?? []) await attempt('Workplace', () => s.workplaces.assign(profile.id, w));
  if (week.length) await attempt('Work days', () => saveWeek(s.schedules, profile.id, week, effectiveFrom));
  else if (input.scheduleMode !== 'flexible' && input.weekly?.length) await attempt('Work days', () => s.schedules.setWeekly(profile.id, input.weekly!, effectiveFrom));
  for (const itemId of input.checklistItemIds ?? []) await attempt('Daily duty', () => s.checklists.setAssignment({ itemId, employeeId: profile.id, assigned: true }));

  for (const t of (input.tasks ?? []).filter((x) => x.title.trim())) {
    const recurrence = t.kind === 'monthly' ? { kind: 'monthly' as const, day: t.day ?? 15 } : { kind: t.kind };
    await attempt(`Task "${t.title.trim()}"`, () => s.checklists.savePersonTask({ employeeId: profile.id, title: t.title, instructions: t.description?.trim() || null, steps: t.steps, recurrence, first: true }));
  }

  let details: EmployeeDetails | null = null;
  try { details = await s.employees.getDetails(profile.id); } catch { /* shown later on the person's page */ }
  return { profile, temporaryPassword, details, effectiveFrom, startsOn, warnings };
}
