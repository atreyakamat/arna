import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServices } from './supabase';

const me = { id: 'p1', phone_e164: '+919000000003', full_name: 'E', role: 'employee', must_change_password: false, is_active: true };
function api(over: { session?: unknown; authError?: unknown; profile?: unknown; profileError?: unknown }) {
  const signOut = vi.fn(async () => ({ error: null }));
  const q: Record<string, unknown> = { maybeSingle: async () => ({ data: over.profile ?? null, error: over.profileError ?? null }) };
  q.select = () => q; q.eq = () => q;
  const client = {
    auth: { getSession: async () => ({ data: { session: over.session ?? null }, error: over.authError ?? null }), signOut },
    from: () => q,
  } as unknown as SupabaseClient;
  return { s: createSupabaseServices(client), signOut };
}
const session = { user: { id: 'u1' } };

describe('opening the app with a stored sign-in', () => {
  it('no signal while renewing the sign-in is "offline", not "signed out"', async () => {
    const { s, signOut } = api({ authError: { name: 'AuthRetryableFetchError', status: 0 } });
    await expect(s.auth.restore()).rejects.toMatchObject({ code: 'OFFLINE' });
    expect(signOut).not.toHaveBeenCalled();
  });
  it('a server error while loading the person never signs them out', async () => {
    const { s, signOut } = api({ session, profileError: { code: '', message: 'Failed to fetch' } });
    await expect(s.auth.restore()).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(signOut).not.toHaveBeenCalled();
  });
  it('someone deactivated or not provisioned is still signed out', async () => {
    const gone = api({ session, profile: { ...me, is_active: false } });
    expect(await gone.s.auth.restore()).toBeNull();
    expect(gone.signOut).toHaveBeenCalled();
    const unknown = api({ session });
    expect(await unknown.s.auth.restore()).toBeNull();
    expect(unknown.signOut).toHaveBeenCalled();
  });
  it('nobody signed in is simply null, and a good sign-in comes back', async () => {
    expect(await api({}).s.auth.restore()).toBeNull();
    expect(await api({ session, profile: me }).s.auth.restore()).toMatchObject({ profileId: 'p1', role: 'employee' });
  });
});
