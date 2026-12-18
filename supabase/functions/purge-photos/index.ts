// Daily purge of expired task photos. Called by the database job (public.run_photo_purge) at 02:00 IST.
// verify_jwt is off on purpose and nothing here is secret: the caller cannot choose what is deleted. The function only removes
// photos whose 30 days are already over (the list comes from the database), so calling it early or often does nothing extra.
// The service-role key is injected by Supabase and never leaves this function.
import { createClient } from 'jsr:@supabase/supabase-js@2';

Deno.serve(async () => {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  const admin = createClient(url, key, { auth: { persistSession: false } });
  let removed = 0;
  for (let round = 0; round < 10; round++) { // up to 5000 photos per run
    const { data, error } = await admin.rpc('expired_task_photos');
    if (error || !data || data.length === 0) break;
    const paths = (data as { path: string }[]).map((r) => r.path);
    const del = await admin.storage.from('task-photos').remove(paths);
    if (del.error) { console.error('purge: storage delete failed'); break; } // keep the rows so tomorrow retries
    const gone = await admin.rpc('forget_task_photos', { p_paths: paths });
    if (gone.error) { console.error('purge: forget failed'); break; }
    removed += paths.length;
  }
  return new Response(JSON.stringify({ ok: true, removed }), { headers: { 'Content-Type': 'application/json' } });
});
