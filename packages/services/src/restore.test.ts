import { describe, expect, it, vi } from 'vitest';
import { createSupabaseServices } from './supabase';

const user = { id: 'u1' };
function client(opts: { authError?: { name: string }; status?: number }) {
  const signOut = vi.fn(async () => ({ error: null }));
  const fake = {
    auth: {
      getSession: async () => (opts.authError ? { data: { session: null }, error: opts.authError } : { data: { session: { user } }, error: null }),
      signOut,
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: opts.status === undefined ? null : { message: 'x' }, status: opts.status ?? 200 }) }) }) }),
  };
  return { services: createSupabaseServices(fake as never), signOut };
}

describe('restoring a saved sign-in', () => {
  it('keeps the person signed in when the profile request gets no answer', async () => {
    const c = client({ status: 0 });
    await expect(c.services.auth.restore()).rejects.toMatchObject({ code: 'OFFLINE' });
    expect(c.signOut).not.toHaveBeenCalled();
  });
  it('reports offline when the saved sign-in cannot be renewed', async () => {
    const c = client({ authError: { name: 'AuthRetryableFetchError' } });
    await expect(c.services.auth.restore()).rejects.toMatchObject({ code: 'OFFLINE' });
    expect(c.signOut).not.toHaveBeenCalled();
  });
  it('still signs out an account with no active profile', async () => {
    const c = client({});
    await expect(c.services.auth.restore()).resolves.toBeNull();
    expect(c.signOut).toHaveBeenCalled();
  });
});
