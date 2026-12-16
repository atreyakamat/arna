-- Fixes for findings from the Supabase security/performance advisors on the real project.

-- 1. Supabase's default privileges grant EXECUTE on new public functions to anon; the helpers are only
--    meant for signed-in users (RLS policies run them as the caller, so `authenticated` keeps access).
revoke execute on function public.current_profile_id(), public.current_app_role(), public.is_management(),
  public.is_admin(), public.is_aal2(), public.password_ok(), public.can_manage(), public.is_ready() from anon;

-- 2. Pin search_path on trigger functions (mutable search_path advisory).
alter function public.set_updated_at() set search_path = '';
alter function public.protect_profile_columns() set search_path = '';
alter function public.forbid_change() set search_path = '';
alter function public.attendance_immutable() set search_path = '';

-- 3. Evaluate auth.uid() once per statement instead of once per row.
drop policy profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated
  using (auth_user_id = (select auth.uid()) and is_active);
