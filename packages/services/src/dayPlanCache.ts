// The phone's copy of today's plan (shift, workplaces, working or off), so the check-in card still shows when the app is
// opened with no signal. It only fills the screen: the server decides everything when the saved tap is sent.
import type { ResolvedDay } from '@arna/business-logic';
import type { Shift, Workplace } from '@arna/validation';
import type { KeyValueStore } from './offlineQueue';

export interface DayPlan {
  today: ResolvedDay;
  /** Only today's shift; the screen needs no other. */
  shifts: Shift[];
  workplaces: Workplace[];
}

/** Secure storage on some phones refuses values over 2048 bytes, so the copy stays well under that. */
export const DAY_PLAN_MAX_BYTES = 1900;
const MAX_WORKPLACES = 8;
const MAX_NAME = 60;

const compactWorkplace = (w: Workplace): Workplace => ({
  id: w.id, name: w.name.slice(0, MAX_NAME), latitude: w.latitude, longitude: w.longitude, geofenceRadiusM: w.geofenceRadiusM,
  graceMinutes: w.graceMinutes ?? null, kind: w.kind, isActive: w.isActive,
});
const compactShift = (s: Shift): Shift => ({ ...s, name: s.name.slice(0, MAX_NAME) });

/** The plan as it is kept: today's shift only, short names, and as many workplaces as fit. */
export function compactDayPlan(plan: DayPlan): DayPlan {
  const shiftId = plan.today.kind === 'working' ? plan.today.shiftId : null;
  const shifts = plan.shifts.filter((s) => s.id === shiftId).slice(0, 1).map(compactShift);
  let workplaces = plan.workplaces.slice(0, MAX_WORKPLACES).map(compactWorkplace);
  const size = (w: Workplace[]) => JSON.stringify({ date: '0000-00-00', plan: { today: plan.today, shifts, workplaces: w } }).length;
  while (workplaces.length > 1 && size(workplaces) > DAY_PLAN_MAX_BYTES) workplaces = workplaces.slice(0, -1);
  return { today: plan.today, shifts, workplaces };
}

export function createDayPlanCache(store: KeyValueStore, userId: string) {
  const key = `arna_plan_${userId.replace(/[^A-Za-z0-9._-]/g, '_')}`;
  return {
    async remember(date: string, plan: DayPlan): Promise<void> {
      try { await store.setItem(key, JSON.stringify({ date, plan: compactDayPlan(plan) })); } catch { /* best effort */ }
    },
    /** Today's copy, or null. Another day's copy is never used: the shift and day off may have changed. */
    async recall(date: string): Promise<DayPlan | null> {
      try {
        const raw = await store.getItem(key);
        if (!raw) return null;
        const v = JSON.parse(raw) as { date?: unknown; plan?: Partial<DayPlan> };
        const p = v.plan;
        if (v.date !== date || !p || !p.today || !Array.isArray(p.shifts) || !Array.isArray(p.workplaces)) return null;
        return { today: p.today, shifts: p.shifts, workplaces: p.workplaces };
      } catch { return null; }
    },
    async forget(): Promise<void> {
      try { await store.removeItem(key); } catch { /* best effort */ }
    },
  };
}
export type DayPlanCache = ReturnType<typeof createDayPlanCache>;
