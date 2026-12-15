import {
  employeeScheduleRowSchema,
  holidaySchema,
  isoDateSchema,
  passwordSchema,
  scheduleOverrideSchema,
  shiftInputSchema,
  workplaceInputSchema,
  type EmployeeScheduleRow,
  type Holiday,
  type Profile,
  type ScheduleOverride,
  type Shift,
  type Workplace,
} from '../domain';
import { isManagement, type AppRole } from '../enums';
import { resolveDay } from '../schedule';
import { createEmployeeSchema, normalisePhone } from '../schemas';
import {
  ServiceError,
  type ProvisionEmployeeInput,
  type Services,
  type Session,
} from './types';

/**
 * In-memory Services for development, demos and tests. It enforces the same role rules the
 * real backend must enforce (RLS + Edge Functions), so the UI can be built and the rules
 * ported to pgTAP later. NOT for production: passwords are held in plain text in memory.
 */
export interface MemoryOptions {
  /**
   * Seed demo data. true = demo accounts only (default); 'full' = accounts plus a sample
   * workplace, shift, weekly schedule and holidays; false = empty. DEMO ONLY.
   */
  seed?: boolean | 'full';
  idGen?: () => string;
  /** Temp-password generator, injectable for tests. */
  tempPassword?: () => string;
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
  return `${out}7a`; // guarantees letter + digit
};

export function createInMemoryServices(opts: MemoryOptions = {}): Services {
  const newId = opts.idGen ?? DEFAULT_ID_GEN;
  const newTemp = opts.tempPassword ?? randomTempPassword;

  const profiles = new Map<string, Profile>();
  const passwords = new Map<string, string>();
  const workplaces = new Map<string, Workplace>();
  const assignments = new Set<string>(); // `${employeeId}|${workplaceId}`
  const shifts = new Map<string, Shift>();
  const weekly: EmployeeScheduleRow[] = [];
  const holidays = new Map<string, Holiday>();
  const overrides: ScheduleOverride[] = [];
  let session: Session | null = null;

  const addProfile = (p: Omit<Profile, 'id'>, password: string) => {
    const profile = { ...p, id: newId() };
    profiles.set(profile.id, profile);
    passwords.set(profile.id, password);
    return profile;
  };

  // ---- guards ----
  const requireSession = (): Session => {
    if (!session) throw new ServiceError('UNAUTHENTICATED');
    if (session.mustChangePassword) throw new ServiceError('PASSWORD_CHANGE_REQUIRED');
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
  const requireSelfOrManagement = (employeeId: string): Session => {
    const s = requireSession();
    if (!isManagement(s.role) && s.profileId !== employeeId) throw new ServiceError('FORBIDDEN');
    return s;
  };
  const mustFind = <T>(v: T | undefined, what: string): T => {
    if (v === undefined) throw new ServiceError('NOT_FOUND', `${what} not found`);
    return v;
  };
  const parse = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (e) {
      if (e instanceof ServiceError) throw e;
      throw new ServiceError('VALIDATION', e instanceof Error ? e.message : 'Invalid input');
    }
  };
  const clone = <T>(v: T): T => structuredClone(v);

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
      const day: Shift = { id: newId(), name: 'Day', startTime: '09:00', endTime: '18:00', graceMinutes: 10 };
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

  return {
    auth: {
      async signIn(phone, password) {
        const normalised = normalisePhone(phone);
        const p = [...profiles.values()].find((x) => x.phone === normalised);
        // Same error for unknown phone, wrong password and deactivated users: no account probing.
        if (!p || !p.isActive || passwords.get(p.id) !== password) {
          throw new ServiceError('INVALID_CREDENTIALS');
        }
        session = { profileId: p.id, role: p.role, mustChangePassword: p.mustChangePassword };
        return { ...session };
      },
      async signOut() {
        session = null;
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
        if (parsed.role !== 'employee' && s.role !== 'admin') {
          throw new ServiceError('FORBIDDEN', 'Only an admin can create management accounts');
        }
        if ([...profiles.values()].some((p) => p.phone === parsed.phone)) {
          throw new ServiceError('CONFLICT', 'Phone number already registered');
        }
        const temporaryPassword = newTemp();
        const profile = addProfile(
          { phone: parsed.phone, fullName: parsed.fullName, role: parsed.role as AppRole, mustChangePassword: true, isActive: true },
          temporaryPassword,
        );
        return { profile: clone(profile), temporaryPassword };
      },
      async setActive(id, active) {
        const s = requireManagement();
        const p = mustFind(profiles.get(id), 'Employee');
        if (id === s.profileId && !active) throw new ServiceError('VALIDATION', 'You cannot deactivate yourself');
        if (p.role !== 'employee' && s.role !== 'admin') {
          throw new ServiceError('FORBIDDEN', 'Only an admin can change management accounts');
        }
        const next = { ...p, isActive: active };
        profiles.set(id, next);
        return clone(next);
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
        requireManagement();
        const parsed = parse(() => workplaceInputSchema.parse(input));
        const w: Workplace = { ...parsed, id: newId(), isActive: true };
        workplaces.set(w.id, w);
        return clone(w);
      },
      async update(id, patch) {
        requireManagement();
        const cur = mustFind(workplaces.get(id), 'Workplace');
        const { isActive, ...rest } = patch;
        const merged = parse(() => workplaceInputSchema.parse({ ...cur, ...rest }));
        const next: Workplace = { ...merged, id, isActive: isActive ?? cur.isActive };
        workplaces.set(id, next);
        return clone(next);
      },
      async assign(employeeId, workplaceId) {
        requireManagement();
        const e = mustFind(profiles.get(employeeId), 'Employee');
        if (e.role !== 'employee') throw new ServiceError('VALIDATION', 'Only employees are assigned to workplaces');
        mustFind(workplaces.get(workplaceId), 'Workplace');
        assignments.add(`${employeeId}|${workplaceId}`);
      },
      async unassign(employeeId, workplaceId) {
        requireManagement();
        assignments.delete(`${employeeId}|${workplaceId}`);
      },
      async listForEmployee(employeeId) {
        requireSelfOrManagement(employeeId);
        return clone([...workplaces.values()].filter((w) => assignments.has(`${employeeId}|${w.id}`)));
      },
    },

    schedules: {
      async listShifts() {
        requireSession();
        return clone([...shifts.values()]);
      },
      async createShift(input) {
        requireManagement();
        const parsed = parse(() => shiftInputSchema.parse(input));
        const shift: Shift = { ...parsed, id: newId() };
        shifts.set(shift.id, shift);
        return clone(shift);
      },
      async setWeekly(employeeId, entries, validFrom) {
        requireManagement();
        parse(() => isoDateSchema.parse(validFrom));
        mustFind(profiles.get(employeeId), 'Employee');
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
        const created = entries.map((e) =>
          parse(() => employeeScheduleRowSchema.parse({ ...e, employeeId, validFrom, validTo: null })),
        );
        weekly.push(...created);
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
        requireManagement();
        const h = parse(() => holidaySchema.parse(holiday));
        holidays.set(h.date, h);
        return clone(h);
      },
      async removeHoliday(date) {
        requireManagement();
        holidays.delete(date);
      },
      async setOverride(override) {
        requireManagement();
        const o = parse(() => scheduleOverrideSchema.parse(override));
        mustFind(profiles.get(o.employeeId), 'Employee');
        if (o.shiftId) mustFind(shifts.get(o.shiftId), 'Shift');
        const i = overrides.findIndex((x) => x.employeeId === o.employeeId && x.date === o.date);
        if (i >= 0) overrides[i] = o;
        else overrides.push(o);
        return clone(o);
      },
      async removeOverride(employeeId, date) {
        requireManagement();
        const i = overrides.findIndex((x) => x.employeeId === employeeId && x.date === date);
        if (i >= 0) overrides.splice(i, 1);
      },
      async resolve(employeeId, date) {
        requireSelfOrManagement(employeeId);
        parse(() => isoDateSchema.parse(date));
        return resolveDay(date, { employeeId, weekly, holidays: [...holidays.values()], overrides });
      },
    },
  };
}
