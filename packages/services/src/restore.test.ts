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

// ---------- opening the app with no signal (offline check-in on a cold start) ----------
function memStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => void data.set(k, v),
    removeItem: async (k: string) => void data.delete(k),
  };
}
const profile = { id: 'p1', role: 'employee', must_change_password: false, is_active: true };
function phone(store: ReturnType<typeof memStore>) {
  const state = { online: true, refreshFails: false, userId: 'u1', active: true };
  const signOut = vi.fn(async () => ({ error: null }));
  const fake = {
    auth: {
      getSession: async () =>
        !state.online && state.refreshFails
          ? { data: { session: null }, error: { name: 'AuthRetryableFetchError' } }
          : { data: { session: { user: { id: state.userId } } }, error: null },
      signOut,
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => state.online
      ? { data: state.active ? profile : { ...profile, is_active: false }, error: null, status: 200 }
      : { data: null, error: { message: 'Network request failed' }, status: 0 } }) }) }),
  };
  return { state, signOut, services: createSupabaseServices(fake as never, { offlineStore: store }) };
}

describe('opening the app with no signal', () => {
  it('opens with the copy on the phone when the profile cannot be read', async () => {
    const store = memStore();
    const p = phone(store);
    await expect(p.services.auth.restore()).resolves.toMatchObject({ profileId: 'p1', role: 'employee' });
    expect(p.services.auth.wasRestoredOffline?.()).toBe(false);
    p.state.online = false;
    const again = phone(store); // a cold start: a new app run with the same phone storage
    again.state.online = false;
    await expect(again.services.auth.restore()).resolves.toMatchObject({ profileId: 'p1' });
    expect(again.services.auth.wasRestoredOffline?.()).toBe(true);
    expect(again.services.auth.getSession()).toMatchObject({ profileId: 'p1' });
    expect(again.signOut).not.toHaveBeenCalled();
  });
  it('also opens when the sign-in itself cannot be renewed (token expired overnight)', async () => {
    const store = memStore();
    await phone(store).services.auth.restore();
    const p = phone(store);
    Object.assign(p.state, { online: false, refreshFails: true });
    await expect(p.services.auth.restore()).resolves.toMatchObject({ profileId: 'p1' });
    expect(p.services.auth.wasRestoredOffline?.()).toBe(true);
  });
  it('never uses another person’s copy', async () => {
    const store = memStore();
    await phone(store).services.auth.restore();
    const p = phone(store);
    Object.assign(p.state, { online: false, userId: 'u2' });
    await expect(p.services.auth.restore()).rejects.toMatchObject({ code: 'OFFLINE' });
  });
  it('with no copy on the phone it still reports offline', async () => {
    const p = phone(memStore());
    p.state.online = false;
    await expect(p.services.auth.restore()).rejects.toMatchObject({ code: 'OFFLINE' });
  });
  it('signing out removes the copy', async () => {
    const store = memStore();
    const p = phone(store);
    await p.services.auth.restore();
    await p.services.auth.signOut();
    expect(store.data.size).toBe(0);
    const q = phone(store);
    q.state.online = false;
    await expect(q.services.auth.restore()).rejects.toMatchObject({ code: 'OFFLINE' });
  });
  it('back online, a deactivated account is signed out and its copy removed', async () => {
    const store = memStore();
    await phone(store).services.auth.restore();
    const p = phone(store);
    p.state.online = false;
    await p.services.auth.restore();
    Object.assign(p.state, { online: true, active: false });
    await expect(p.services.auth.restore()).resolves.toBeNull();
    expect(p.services.auth.wasRestoredOffline?.()).toBe(false);
    expect(p.signOut).toHaveBeenCalled();
    expect(store.data.size).toBe(0);
  });
  it('back online, the real session replaces the copy', async () => {
    const store = memStore();
    await phone(store).services.auth.restore();
    const p = phone(store);
    p.state.online = false;
    await p.services.auth.restore();
    p.state.online = true;
    await p.services.auth.restore();
    expect(p.services.auth.wasRestoredOffline?.()).toBe(false);
  });
  it('a corrupt copy is ignored', async () => {
    const store = memStore();
    store.data.set('arna_last_session', '{not json');
    const p = phone(store);
    p.state.online = false;
    await expect(p.services.auth.restore()).rejects.toMatchObject({ code: 'OFFLINE' });
  });
});
