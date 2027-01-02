import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServices } from './supabase';

/** A stand-in for the API: like the real one, it never returns more than 1000 rows a request. */
function apiWith(rpcRows: Record<string, unknown[]>, tableRows: Record<string, unknown[]> = {}) {
  const me = { id: 'p1', phone_e164: '+919000000001', full_name: 'A', role: 'admin', must_change_password: false, is_active: true };
  const query = (rows: unknown[]) => {
    let from = 0;
    let to = Number.MAX_SAFE_INTEGER;
    const q: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null }).then(ok),
      range: (a: number, b: number) => { from = a; to = b; return q; },
      limit: (n: number) => { to = n - 1; return q; },
      maybeSingle: () => Promise.resolve({ data: me, error: null }),
    };
    for (const m of ['select', 'eq', 'order', 'not']) q[m] = () => q;
    return q;
  };
  return {
    auth: {
      signInWithPassword: async () => ({ error: null }),
      getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2', nextLevel: 'aal2' } }) },
    },
    rpc: (name: string) => query(rpcRows[name] ?? []),
    from: (table: string) => query(tableRows[table] ?? []),
  } as unknown as SupabaseClient;
}

const signedIn = async (client: SupabaseClient) => {
  const s = createSupabaseServices(client);
  await s.auth.restore!();
  return s;
};

describe('lists longer than one API page are read in full', () => {
  it('monthly statement: 200 people x 31 days', async () => {
    const rows = Array.from({ length: 200 * 31 }, (_, i) => ({ employee_id: `e${Math.floor(i / 31)}`, full_name: 'N', work_date: `2026-11-${String((i % 31) + 1).padStart(2, '0')}` }));
    const s = await signedIn(apiWith({
      monthly_statement: rows,
      pay_period: [{ period_start: '2026-11-01', period_end: '2026-12-01', full_days: 31, start_day: 1, next_from: null, next_start_day: null }],
    }));
    const got = await s.pay.monthlyStatement('2026-11');
    expect(got.people).toHaveLength(200);
    expect(got.people.every((p) => p.days.length === 31)).toBe(true);
  });
  it('monthly reports, daily duties and duty assignments past 1000 rows', async () => {
    const many = Array.from({ length: 2500 }, (_, i) => ({ id: `r${i}`, item_id: `i${i}`, employee_id: `e${i}`, status: 'pending' }));
    const s = await signedIn(apiWith(
      { monthly_checklist_breakdown: many, monthly_task_list: many },
      { checklist_occurrences: many, checklist_assignments: many },
    ));
    expect(await s.reports.checklistBreakdown('2026-11')).toHaveLength(2500);
    expect(await s.reports.tasks('2026-11')).toHaveLength(2500);
    expect(await s.checklists.listOccurrences({ date: '2026-11-02' })).toHaveLength(2500);
    expect(await s.checklists.listAssignments()).toHaveLength(2500);
  });
});

it('the app works on a database that has no pay dates yet: calendar months (0085)', async () => {
  const client = apiWith({});
  const rpc = client.rpc.bind(client);
  client.rpc = ((name: string) => (name === 'pay_period' ? Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'no such function' } }) : rpc(name))) as never;
  const s = await signedIn(client);
  expect(await s.pay.period('2027-02-10')).toEqual({ start: '2027-02-01', end: '2027-02-28', fullDays: 28, startDay: 1, next: null });
});
