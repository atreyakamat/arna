// Sends queued attendance notifications to management phones through Expo Push (FCM underneath).
// Called by the app right after a check-in/out (and when a manager opens the app), with the caller's JWT.
// Any active, signed-in user may trigger it: it only delivers rows the database already queued (0014), so a
// caller cannot choose what is sent or to whom. Claiming marks rows sent first, so concurrent calls never
// double-send. Tokens Expo reports as no longer registered are deleted. Nothing secret is logged.
import { createClient } from 'jsr:@supabase/supabase-js@2';

// Self-contained (no _shared import) so it deploys as a single file. The service-role key is injected by Supabase.
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const EXPO_PUSH = 'https://exp.host/--/api/v2/push/send';

interface Claimed { notification_id: string; title: string; body: string; kind: string; entity_id: string | null; tokens: string[] }
interface Ticket { status: 'ok' | 'error'; details?: { error?: string } }

async function caller(req: Request): Promise<boolean> {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return false;
  const { data: p } = await admin.from('profiles').select('is_active').eq('auth_user_id', data.user.id).maybeSingle();
  return !!p?.is_active;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  try {
    if (!(await caller(req))) return json(401, { error: 'UNAUTHENTICATED' });
    const { data, error } = await admin.rpc('claim_push_batch');
    if (error) throw new Error('claim failed');
    const rows = (data ?? []) as Claimed[];
    const messages = rows.flatMap((r) => r.tokens.map((to) => ({
      to, title: r.title, body: r.body, sound: 'default', channelId: 'attendance', priority: 'high',
      data: { kind: r.kind, entityId: r.entity_id, notificationId: r.notification_id, url: 'arna:///activity' },
    })));
    const dead: string[] = [];
    let sent = 0;
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      const res = await fetch(EXPO_PUSH, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate', 'Content-Type': 'application/json' },
        body: JSON.stringify(chunk),
      });
      if (!res.ok) { console.error('expo push http', res.status); continue; }
      const tickets = ((await res.json()) as { data?: Ticket[] }).data ?? [];
      tickets.forEach((t, j) => {
        if (t.status === 'ok') sent++;
        else if (t.details?.error === 'DeviceNotRegistered') dead.push(chunk[j]!.to);
      });
    }
    if (dead.length > 0) await admin.rpc('drop_push_tokens', { p_tokens: dead });
    return json(200, { claimed: rows.length, sent, removedTokens: dead.length });
  } catch (e) {
    console.error('push-dispatch failed', e instanceof Error ? e.message : 'unknown');
    return json(500, { error: 'INTERNAL' });
  }
});
