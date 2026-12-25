import { describe, expect, it } from 'vitest';
import type { Shift, Workplace } from '@arna/validation';
import { compactDayPlan, createDayPlanCache, DAY_PLAN_MAX_BYTES } from './dayPlanCache';

function memStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => { if (v.length > 2048) throw new Error('too big'); data.set(k, v); },
    removeItem: async (k: string) => void data.delete(k),
  };
}
const shift = (id: string): Shift => ({ id, name: `Shift ${id}`, startTime: '09:00', endTime: '18:00', graceMinutes: 15, breakMinutes: 60 } as Shift);
const wp = (i: number, name = `Workplace ${i}`): Workplace => ({
  id: `w${i}`, name, address: 'A long street address that the check-in card never shows', latitude: 15.5, longitude: 73.8,
  geofenceRadiusM: 100, graceMinutes: 15, kind: 'property', isActive: true,
});

describe("the phone's copy of today's plan", () => {
  it("keeps today's plan and gives it back the same day", async () => {
    const c = createDayPlanCache(memStore(), 'p1');
    await c.remember('2026-12-25', { today: { kind: 'working', shiftId: 's1', source: 'weekly' }, shifts: [shift('s1'), shift('s2')], workplaces: [wp(1), wp(2)] });
    const got = await c.recall('2026-12-25');
    expect(got?.today).toEqual({ kind: 'working', shiftId: 's1', source: 'weekly' });
    expect(got?.shifts.map((s) => s.id)).toEqual(['s1']); // only today's shift
    expect(got?.workplaces.map((w) => w.id)).toEqual(['w1', 'w2']);
    expect(got?.workplaces[0]).not.toHaveProperty('address');
  });
  it("never gives back another day's plan", async () => {
    const c = createDayPlanCache(memStore(), 'p1');
    await c.remember('2026-12-24', { today: { kind: 'off', reason: 'weekly_off' }, shifts: [], workplaces: [wp(1)] });
    expect(await c.recall('2026-12-25')).toBeNull();
  });
  it('keeps each person separate on a shared phone', async () => {
    const store = memStore();
    await createDayPlanCache(store, 'p1').remember('2026-12-25', { today: { kind: 'off', reason: 'holiday' }, shifts: [], workplaces: [wp(1)] });
    expect(await createDayPlanCache(store, 'p2').recall('2026-12-25')).toBeNull();
  });
  it('stays under the secure storage size limit with many long-named workplaces', async () => {
    const plan = { today: { kind: 'working', shiftId: 's1', source: 'weekly' } as const, shifts: [shift('s1')], workplaces: Array.from({ length: 30 }, (_, i) => wp(i, 'X'.repeat(200))) };
    const kept = compactDayPlan(plan);
    expect(JSON.stringify({ date: '2026-12-25', plan: kept }).length).toBeLessThanOrEqual(DAY_PLAN_MAX_BYTES);
    expect(kept.workplaces.length).toBeGreaterThan(0);
    const c = createDayPlanCache(memStore(), 'p1');
    await c.remember('2026-12-25', plan);
    expect((await c.recall('2026-12-25'))?.workplaces.length).toBe(kept.workplaces.length);
  });
  it('a corrupt copy is ignored', async () => {
    const store = memStore();
    store.data.set('arna_plan_p1', '{nope');
    expect(await createDayPlanCache(store, 'p1').recall('2026-12-25')).toBeNull();
  });
});
