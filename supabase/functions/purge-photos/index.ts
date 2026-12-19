// Daily purge of expired task photos and report pictures. Called by the database job (public.run_photo_purge) at 02:00 IST.
// verify_jwt is off on purpose and nothing here is secret: the caller cannot choose what is deleted. The function only removes
// files whose 30 days are already over (the list comes from the database), so calling it early or often does nothing extra.
// The service-role key is injected by Supabase and never leaves this function.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

/** One bucket: ask the database for expired paths, delete the files, then forget the rows. Up to 5000 files a run. */
async function purge(admin: SupabaseClient, bucket: string, list: string, forget: string): Promise<number> {
  let removed = 0;
  for (let round = 0; round < 10; round++) {
    const { data, error } = await admin.rpc(list);
    if (error || !data || data.length === 0) break;
    const paths = (data as { path: string }[]).map((r) => r.path);
    const del = await admin.storage.from(bucket).remove(paths);
    if (del.error) { console.error(`purge: ${bucket} delete failed`); break; } // keep the rows so tomorrow retries
    const gone = await admin.rpc(forget, { p_paths: paths });
    if (gone.error) { console.error(`purge: ${bucket} forget failed`); break; }
    removed += paths.length;
  }
  return removed;
}

Deno.serve(async () => {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const photos = await purge(admin, 'task-photos', 'expired_task_photos', 'forget_task_photos');
  const reportFiles = await purge(admin, 'report-files', 'expired_report_files', 'forget_report_files');
  return new Response(JSON.stringify({ ok: true, removed: photos + reportFiles, photos, reportFiles }), { headers: { 'Content-Type': 'application/json' } });
});
