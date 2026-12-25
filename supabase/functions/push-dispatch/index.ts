// Asks the database to send any phone push still waiting. Since 0064 the database sends each push itself the moment
// the notification is created, so this normally finds nothing: it is a second fallback beside the minute job.
// Called by the app right after a check-in/out (and when a manager opens the app), with the caller's JWT.
// Any active, signed-in user may trigger it: it only delivers rows the database already queued, so a caller cannot
// choose what is sent or to whom. There is one sender (post_push_queue), so a push cannot leave twice.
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
    const { data, error } = await admin.rpc('dispatch_pending_push');
    if (error) throw new Error('dispatch failed');
    return json(200, { claimed: data ?? 0 });
  } catch (e) {
    console.error('push-dispatch failed', e instanceof Error ? e.message : 'unknown');
    return json(500, { error: 'INTERNAL' });
  }
});
