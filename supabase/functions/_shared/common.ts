// Shared helpers for trusted Edge Functions. Runs in Supabase's Deno runtime with the service-role
// key (injected by Supabase as an env var; it never appears in this repo or in any client).
import { createClient } from 'jsr:@supabase/supabase-js@2';

export const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export interface Caller {
  profileId: string;
  role: 'admin' | 'super_user' | 'employee';
  fullName: string;
}

/** Internal login ID for a phone number (ADR-002 option B). Never shown to users. */
export const loginIdFor = (phoneE164: string) => `${phoneE164.replace('+', '')}@phone.arna.internal`;

export const PHONE_RE = /^\+91[0-9]{10}$/;

/**
 * Authenticates the caller from their JWT and requires an active, MFA-verified (aal2) management
 * account that has already changed its temporary password. Everything else is rejected.
 */
export async function requireManagement(req: Request): Promise<Caller> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED');
  const { data, error } = await admin.auth.getUser(token); // verifies the signature with Auth
  if (error || !data.user) throw new HttpError(401, 'UNAUTHENTICATED');
  let aal = '';
  try {
    aal = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))).aal ?? '';
  } catch {
    throw new HttpError(401, 'UNAUTHENTICATED');
  }
  const { data: p } = await admin
    .from('profiles')
    .select('id, role, full_name, is_active, must_change_password')
    .eq('auth_user_id', data.user.id)
    .maybeSingle();
  if (!p || !p.is_active) throw new HttpError(401, 'UNAUTHENTICATED');
  if (p.must_change_password) throw new HttpError(403, 'PASSWORD_CHANGE_REQUIRED');
  if (p.role !== 'admin' && p.role !== 'super_user') throw new HttpError(403, 'FORBIDDEN', 'Management only');
  if (aal !== 'aal2') throw new HttpError(403, 'MFA_REQUIRED');
  return { profileId: p.id, role: p.role, fullName: p.full_name };
}

/** A unique temporary password that satisfies the policy (upper, lower, symbol) and is shown once. */
export function temporaryPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return [...bytes].map((b) => chars[b % chars.length]).join('') + '-Ka7';
}

export async function audit(actor: string, action: string, entityId: string, summary: string) {
  const { error } = await admin
    .from('audit_logs')
    .insert({ actor_id: actor, action, entity_type: 'profile', entity_id: entityId, summary });
  if (error) console.error('audit write failed', error.message); // never include secrets in logs
}

export const profileOut = (p: { id: string; phone_e164: string; full_name: string; role: string; must_change_password: boolean; is_active: boolean }) => ({
  id: p.id, phone: p.phone_e164, fullName: p.full_name, role: p.role,
  mustChangePassword: p.must_change_password, isActive: p.is_active,
});

export async function handle(req: Request, fn: (body: Record<string, unknown>, caller: Caller) => Promise<unknown>) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  try {
    const caller = await requireManagement(req);
    const body = await req.json().catch(() => {
      throw new HttpError(400, 'VALIDATION', 'Invalid JSON');
    });
    return json(200, await fn(body as Record<string, unknown>, caller));
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.code, message: e.message });
    console.error('unexpected error', e instanceof Error ? e.message : 'unknown');
    return json(500, { error: 'INTERNAL' });
  }
}
