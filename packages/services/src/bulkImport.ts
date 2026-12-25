import { WEEKDAY_NAMES } from '@arna/business-logic';
import { createEmployeeSchema, holidaySchema, optionalEmailSchema, type Holiday, type Shift, type Workplace } from '@arna/validation';
import type { ChecklistItem } from '@arna/validation';
import { onboardEmployee, type OnboardInput, type OnboardResult } from './onboarding';
import { checkHours, newWeek, weekHours } from './ownHours';
import { ServiceError, type Services } from './types';

/** Bulk imports are an Admin-only tool (Super Users do everything else). */
export function requireAdminForImport(s: Services): void {
  if (s.auth.getSession()?.role !== 'admin') throw new ServiceError('FORBIDDEN', 'Only the Admin can import in bulk');
}

export interface ImportIssue { row: number; message: string }

// ---------------------------------------------------------------- holidays (CSV)

/** Splits one CSV line; supports "quoted, fields" and "" escapes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/** YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY (day first, as in India). Returns null when it is not a real date. */
export function parseImportDate(raw: string): string | null {
  const t = raw.trim();
  let iso: string | null = null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) iso = `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
  if (m) iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

export const MAX_HOLIDAY_ROWS = 400;
export const MAX_EMPLOYEE_ROWS = 200;

export interface HolidayPlan {
  /** New holidays that will be added. */
  add: Holiday[];
  /** Already in the calendar (same date): left alone. */
  existing: Holiday[];
  issues: ImportIssue[];
}

/** Columns: date,name (a header row is optional; blank lines are ignored). Nothing is written. */
export function planHolidayImport(csv: string, existingDates: string[] = []): HolidayPlan {
  const plan: HolidayPlan = { add: [], existing: [], issues: [] };
  const known = new Set(existingDates);
  const seen = new Set<string>();
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  let data = 0;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const row = i + 1;
    const [dateRaw = '', ...rest] = splitCsvLine(line);
    const name = rest.join(',').trim().replace(/^"|"$/g, '');
    if (data === 0 && /^date$/i.test(dateRaw)) { data = -1; return; } // header
    if (data === -1) data = 0;
    data++;
    if (data > MAX_HOLIDAY_ROWS) { if (data === MAX_HOLIDAY_ROWS + 1) plan.issues.push({ row, message: `Too many rows (maximum ${MAX_HOLIDAY_ROWS})` }); return; }
    const date = parseImportDate(dateRaw);
    if (!date) return void plan.issues.push({ row, message: `"${dateRaw}" is not a valid date. Use YYYY-MM-DD or DD/MM/YYYY` });
    const parsed = holidaySchema.safeParse({ date, name });
    if (!parsed.success) return void plan.issues.push({ row, message: 'The holiday needs a name' });
    if (name.length > 100) return void plan.issues.push({ row, message: 'The name is longer than 100 characters' });
    if (seen.has(date)) return void plan.issues.push({ row, message: `${date} appears twice in the file` });
    seen.add(date);
    (known.has(date) ? plan.existing : plan.add).push(parsed.data);
  });
  if (plan.add.length + plan.existing.length + plan.issues.length === 0) plan.issues.push({ row: 1, message: 'The file has no holidays' });
  return plan;
}

export interface HolidayImportResult { added: number; failed: ImportIssue[] }

/** Admin only. Adds the planned holidays one by one; a failure on one never stops the rest. */
export async function runHolidayImport(s: Services, plan: HolidayPlan): Promise<HolidayImportResult> {
  requireAdminForImport(s);
  const result: HolidayImportResult = { added: 0, failed: [] };
  for (const [i, h] of plan.add.entries()) {
    try { await s.schedules.addHoliday(h); result.added++; }
    catch (e) { result.failed.push({ row: i + 1, message: `${h.date}: ${e instanceof Error ? e.message : 'failed'}` }); }
  }
  return result;
}

// ---------------------------------------------------------------- employees (JSON)

export interface EmployeeImportContext {
  shifts: Shift[];
  workplaces: Workplace[];
  items: ChecklistItem[];
  /** E.164 numbers that already have an account. */
  existingPhones: string[];
  /** IST date of today (YYYY-MM-DD). When given, a joining date after it is refused. */
  today?: string;
}

export interface EmployeeImportRow {
  /** 1-based position in the file. */
  row: number;
  label: string;
  input: OnboardInput | null;
  issues: string[];
}

export interface EmployeePlan { rows: EmployeeImportRow[]; fatal: string | null }

const KEYS = new Set(['fullName', 'phone', 'role', 'jobTitle', 'department', 'joinedOn', 'email', 'workplaces', 'workDays', 'shift', 'duties']);
const DAY_ALIASES: Record<string, number> = Object.fromEntries(
  WEEKDAY_NAMES.flatMap((n, i) => [[n.toLowerCase(), i], [n.slice(0, 3).toLowerCase(), i]]),
);
const strList = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null);

/**
 * JSON: either an array, or { "employees": [ ... ] }. Per person: fullName, phone, role (employee | super_user),
 * jobTitle, department, joinedOn, workplaces (names), workDays (Mon..Sun names or 0-6, default Mon-Sat when a shift is given),
 * shift (hours like "09:00-18:00"), duties (checklist titles). Unknown keys are rejected so a typo never passes silently. Nothing is written.
 */
export function planEmployeeImport(json: string, ctx: EmployeeImportContext): EmployeePlan {
  let data: unknown;
  try { data = JSON.parse(json); } catch { return { rows: [], fatal: 'This is not valid JSON. Check commas, quotes and brackets.' }; }
  const list = Array.isArray(data) ? data : (data as { employees?: unknown } | null)?.employees;
  if (!Array.isArray(list)) return { rows: [], fatal: 'Expected a list of people, or an object with an "employees" list.' };
  if (list.length === 0) return { rows: [], fatal: 'The list is empty.' };
  if (list.length > MAX_EMPLOYEE_ROWS) return { rows: [], fatal: `Too many people (maximum ${MAX_EMPLOYEE_ROWS} at a time).` };

  const byName = <T extends { name?: string; title?: string }>(xs: T[], n: string) => xs.find((x) => (x.name ?? x.title ?? '').trim().toLowerCase() === n.trim().toLowerCase());
  const phones = new Set(ctx.existingPhones);
  const seen = new Set<string>();

  const rows = list.map((raw, i): EmployeeImportRow => {
    const issues: string[] = [];
    const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
    const label = typeof o.fullName === 'string' && o.fullName.trim() ? o.fullName.trim() : `Person ${i + 1}`;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) issues.push('Each person must be an object');
    for (const k of Object.keys(o)) if (!KEYS.has(k)) issues.push(`Unknown field "${k}"`);

    const base = createEmployeeSchema.safeParse({ fullName: o.fullName ?? '', phone: typeof o.phone === 'string' ? o.phone : String(o.phone ?? ''), role: o.role ?? 'employee' });
    if (!base.success) issues.push(o.role === 'admin' ? 'There is only one Admin account' : !String(o.fullName ?? '').trim() ? 'fullName is required' : 'phone must be a valid +91 mobile number, and role employee or super_user');
    else if (base.data.role === 'admin') issues.push('There is only one Admin account');
    else {
      if (phones.has(base.data.phone)) issues.push('This phone number already has an account');
      if (seen.has(base.data.phone)) issues.push('This phone number appears twice in the file');
      seen.add(base.data.phone);
    }
    for (const k of ['jobTitle', 'department', 'email'] as const) if (o[k] !== undefined && typeof o[k] !== 'string') issues.push(`${k} must be text`);
    const email = typeof o.email === 'string' ? o.email.trim() : '';
    if (email && !optionalEmailSchema.safeParse(email).success) issues.push('email is not a valid address');
    let joinedOn = '';
    if (o.joinedOn !== undefined) {
      const d = typeof o.joinedOn === 'string' ? parseImportDate(o.joinedOn) : null;
      if (d && ctx.today && d > ctx.today) issues.push('joinedOn cannot be in the future');
      else if (d) joinedOn = d; else issues.push('joinedOn is not a valid date (use YYYY-MM-DD)');
    }

    const isEmployee = !base.success || base.data.role === 'employee';
    const wantsWork = o.workplaces !== undefined || o.workDays !== undefined || o.shift !== undefined || o.duties !== undefined;
    if (wantsWork && !isEmployee) issues.push('Workplaces, work days and duties are for employees only');

    const workplaceIds: string[] = [];
    if (o.workplaces !== undefined) {
      const names = strList(o.workplaces);
      if (!names) issues.push('workplaces must be a list of names');
      else for (const n of names) { const w = byName(ctx.workplaces, n); if (w) workplaceIds.push(w.id); else issues.push(`Unknown workplace "${n}"`); }
    }
    const itemIds: string[] = [];
    if (o.duties !== undefined) {
      const titles = strList(o.duties);
      if (!titles) issues.push('duties must be a list of checklist titles');
      else for (const t of titles) { const it = byName(ctx.items, t); if (it) itemIds.push(it.id); else issues.push(`Unknown duty "${t}"`); }
    }
    let weekly: OnboardInput['weekly'];
    let week: OnboardInput['week'];
    if (o.shift !== undefined || o.workDays !== undefined) {
      let shift: Shift | undefined;
      const times = typeof o.shift === 'string' ? /^\s*(\d{1,2}:\d{2})\s*(?:-|–|to)\s*(\d{1,2}:\d{2})\s*$/.exec(o.shift) : null;
      if (typeof o.shift === 'string' && !times) { shift = byName(ctx.shifts, o.shift); if (!shift) issues.push(`Write the hours like "09:00-18:00" (got "${o.shift}")`); }
      else if (o.shift === undefined && ctx.shifts.length === 1) shift = ctx.shifts[0];
      else if (o.shift !== undefined && !times) issues.push('shift must be hours like "09:00-18:00"');
      else if (!times) issues.push('Say which hours, like "09:00-18:00"');
      let days: number[] = [1, 2, 3, 4, 5, 6];
      if (o.workDays !== undefined) {
        const raw2 = Array.isArray(o.workDays) ? o.workDays : null;
        const parsed = raw2?.map((d) => (typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6 ? d : typeof d === 'string' ? DAY_ALIASES[d.trim().toLowerCase()] : undefined));
        if (!parsed || parsed.length === 0 || parsed.some((d) => d === undefined)) issues.push('workDays must be a list like ["Mon","Tue"] or numbers 0-6 (0 = Sunday)');
        else days = [...new Set(parsed as number[])];
      }
      if (times) {
        const usual = newWeek();
        week = weekHours({ ...usual, days, start: times[1]!.padStart(5, '0'), end: times[2]!.padStart(5, '0') });
        try { checkHours(week[0]!); } catch (e) { issues.push((e as Error).message); }
      } else if (shift) weekly = days.map((weekday) => ({ weekday, shiftId: shift!.id }));
    }

    if (issues.length) return { row: i + 1, label, input: null, issues };
    return {
      row: i + 1, label, issues,
      input: {
        fullName: base.success ? base.data.fullName : label, phone: base.success ? base.data.phone : '', role: base.success ? base.data.role : 'employee',
        jobTitle: (o.jobTitle as string | undefined)?.trim() ?? '', department: (o.department as string | undefined)?.trim() ?? '', joinedOn, ...(email ? { email } : {}),
        workplaceIds, weekly, week, checklistItemIds: itemIds,
      },
    };
  });
  return { rows, fatal: null };
}

export interface EmployeeImportOutcome {
  row: number;
  name: string;
  phone: string;
  /** Set when the account was created. */
  result: OnboardResult | null;
  error: string | null;
}

/** Admin only. Creates every valid row, one at a time; a failed row never stops the rest, and invalid rows are skipped. */
export async function runEmployeeImport(s: Services, plan: EmployeePlan): Promise<EmployeeImportOutcome[]> {
  requireAdminForImport(s);
  const out: EmployeeImportOutcome[] = [];
  for (const r of plan.rows) {
    if (!r.input) { out.push({ row: r.row, name: r.label, phone: '', result: null, error: r.issues.join('; ') }); continue; }
    try { out.push({ row: r.row, name: r.label, phone: r.input.phone, result: await onboardEmployee(s, r.input), error: null }); }
    catch (e) { out.push({ row: r.row, name: r.label, phone: r.input.phone, result: null, error: e instanceof Error ? e.message : 'Could not create the account' }); }
  }
  return out;
}

/** Sample the Admin can download and fill in. */
export const EMPLOYEE_IMPORT_SAMPLE = JSON.stringify({
  employees: [{
    fullName: 'Asha Naik', phone: '98765 43210', role: 'employee', jobTitle: 'Cashier', department: 'Front desk', joinedOn: '2026-12-01', email: 'asha@example.com',
    workplaces: ['Demo Shop (sample)'], workDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], shift: '09:00-18:00', duties: ['Open the shop'],
  }],
}, null, 2);

export const HOLIDAY_IMPORT_SAMPLE = 'date,name\n2027-01-26,Republic Day\n15/08/2027,Independence Day\n';
