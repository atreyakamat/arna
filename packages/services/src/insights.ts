import {
  MAX_INSIGHT_DAYS, addDays, computeInsights, datesBetween, istDate, resolveDay, type InsightEvent, type Insights,
} from '@arna/business-logic';
import { ServiceError, type Services } from './types';

export interface InsightQuery {
  from: string;
  to: string;
  employeeId?: string;
  workplaceId?: string;
  nowMs?: number;
}

/** IST calendar day the account was created, or null when unknown. */
const startOf = (createdAt?: string): string | null => (createdAt ? istDate(new Date(createdAt)) : null);

const CHUNK_DAYS = 7; // each request stays well under the API's 1000-row page limit

/**
 * Management analytics for a date range, assembled from the ordinary Services calls so it behaves the same on both
 * adapters. A workplace filter limits people to those assigned there and punches to that workplace.
 */
export async function loadInsights(services: Services, q: InsightQuery): Promise<Insights> {
  const nowMs = q.nowMs ?? Date.now();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.from) || !/^\d{4}-\d{2}-\d{2}$/.test(q.to) || q.from > q.to) {
    throw new ServiceError('VALIDATION', 'Choose a valid date range');
  }
  if (datesBetween(q.from, q.to).length > MAX_INSIGHT_DAYS) {
    throw new ServiceError('VALIDATION', `Choose a range of at most ${MAX_INSIGHT_DAYS} days`);
  }
  const today = istDate(new Date(nowMs));
  const to = q.to > today ? today : q.to;

  const people = (await services.employees.list()).filter((p) => p.role === 'employee' && (p.isActive || q.employeeId === p.id));
  let staff = q.employeeId ? people.filter((p) => p.id === q.employeeId) : people.filter((p) => p.isActive);
  if (q.workplaceId) {
    const here = new Set((await services.workplaces.listAssignments()).filter((a) => a.workplaceId === q.workplaceId).map((a) => a.employeeId));
    staff = staff.filter((p) => here.has(p.id));
  }

  const windows: { from: string; to: string }[] = [];
  for (let s = q.from; s <= to; s = addDays(s, CHUNK_DAYS)) {
    const e = addDays(s, CHUNK_DAYS - 1);
    windows.push({ from: s, to: e > to ? to : e });
  }
  const [chunks, inputs] = await Promise.all([
    Promise.all(windows.map((w) => services.attendance.list({ from: w.from, to: w.to, employeeId: q.employeeId, workplaceId: q.workplaceId }))),
    services.schedules.listInputsFor(staff.map((p) => p.id)), // one lookup for everyone, not two requests per person
  ]);
  const { holidays } = inputs;
  const ids = new Set(staff.map((p) => p.id));
  const seen = new Set<string>();
  const events: InsightEvent[] = [];
  for (const e of chunks.flat()) {
    if (!ids.has(e.employeeId) || seen.has(e.id) || e.reviewOutcome === 'rejected') continue; // "Don't count" (0045)
    seen.add(e.id);
    events.push({ ...e, workplaceId: e.workplaceId ?? null });
  }
  const sched = new Map(staff.map((p) => [p.id, {
    weekly: inputs.weekly.filter((r) => r.employeeId === p.id),
    overrides: inputs.overrides.filter((o) => o.employeeId === p.id),
  }]));
  return computeInsights({
    from: q.from, to: q.to, today, nowMs, events,
    employees: staff.map((p) => ({ id: p.id, name: p.fullName, startDate: startOf(p.createdAt) })),
    isScheduled: (employeeId, date) => {
      const s = sched.get(employeeId);
      return !!s && resolveDay(date, { employeeId, weekly: s.weekly, holidays, overrides: s.overrides }).kind === 'working';
    },
  });
}

/** The signed-in employee's own statistics for a range (same rules as the management dashboard). */
export async function loadMyInsights(services: Services, q: { from: string; to: string; nowMs?: number }): Promise<Insights> {
  const nowMs = q.nowMs ?? Date.now();
  const me = services.auth.getSession();
  if (!me) throw new ServiceError('UNAUTHENTICATED', 'Not signed in');
  if (datesBetween(q.from, q.to).length > MAX_INSIGHT_DAYS || q.from > q.to) throw new ServiceError('VALIDATION', 'Choose a valid date range');
  const today = istDate(new Date(nowMs));
  const [mine, events, holidays, weekly, overrides] = await Promise.all([
    services.employees.get(me.profileId),
    services.attendance.listMine({ from: q.from, to: q.to > today ? today : q.to }),
    services.schedules.listHolidays(),
    services.schedules.listWeekly(me.profileId),
    services.schedules.listOverrides(me.profileId),
  ]);
  return computeInsights({
    from: q.from, to: q.to, today, nowMs,
    events: events.filter((e) => e.reviewOutcome !== 'rejected').map((e) => ({ ...e, workplaceId: e.workplaceId ?? null })),
    employees: [{ id: me.profileId, name: 'Me', startDate: startOf(mine.createdAt) }],
    isScheduled: (employeeId, date) => resolveDay(date, { employeeId, weekly, holidays, overrides }).kind === 'working',
  });
}
