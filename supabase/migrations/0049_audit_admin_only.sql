-- The audit log is the Admin's own record of who changed what, and it records what Super Users did too,
-- so a Super User reading it would be reading the record kept on them. Admin only, in the database, so that
-- hiding the page is not the only thing standing in the way.
--
-- can_manage() is kept in front of is_admin(): it carries the two guarantees the old policy had, that the
-- person has passed MFA and has changed their first password. is_admin() alone would quietly drop both.
drop policy if exists audit_select on public.audit_logs;

create policy audit_select on public.audit_logs
  for select to authenticated
  using (public.can_manage() and public.is_admin());
