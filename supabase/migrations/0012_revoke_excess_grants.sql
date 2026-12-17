-- 0012: defence in depth on table privileges.
-- Supabase grants every privilege on new public tables to anon and authenticated and relies on RLS.
-- RLS does not apply to TRUNCATE, so an `authenticated` session could empty any table if it ever got
-- raw SQL access (PostgREST does not expose TRUNCATE, so this is not reachable through the API today).
-- Anon never writes anything in this app. Revoke what nothing needs; row access stays under RLS.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
revoke insert, update, delete on all tables in schema public from anon;

alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;
alter default privileges in schema public revoke insert, update, delete on tables from anon;
