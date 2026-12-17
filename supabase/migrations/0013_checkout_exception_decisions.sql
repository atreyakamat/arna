-- 0013: management decides early check-outs (check-out with required checklist items still open).
-- Until now checkout_exceptions.status stayed 'pending' forever and the review screens had no action.
-- Accepting records that the early leave was fine; rejecting needs a note the employee can see.
-- The attendance record itself is never changed (it is immutable); the decision lives on the exception.
create or replace function public.decide_checkout_exception(p_id uuid, p_approve boolean, p_note text)
returns public.checkout_exceptions
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  x public.checkout_exceptions;
  note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Decision required' using errcode = '22023'; end if;
  if note is not null and length(note) > 500 then raise exception 'Note is too long' using errcode = '22023'; end if;
  if not p_approve and note is null then raise exception 'Say why it was rejected' using errcode = '23514'; end if;

  select * into x from public.checkout_exceptions where id = p_id for update;
  if not found then raise exception 'Early check-out not found' using errcode = 'P0002'; end if;
  if x.status <> 'pending' then raise exception 'Already decided' using errcode = '55000'; end if;
  if x.employee_id = me then raise exception 'You cannot decide your own check-out' using errcode = '42501'; end if;

  update public.checkout_exceptions
     set status = case when p_approve then 'approved' else 'rejected' end, decision_note = note,
         decided_by = me, decided_at = now()
   where id = p_id returning * into x;

  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_approve then 'attendance.early_checkout_accepted' else 'attendance.early_checkout_rejected' end,
          'checkout_exception', x.id,
          format('%s early check-out of %s', case when p_approve then 'Accepted' else 'Rejected' end,
                 (select full_name from public.profiles where id = x.employee_id)));
  return x;
end $$;

revoke all on function public.decide_checkout_exception(uuid, boolean, text) from public, anon;
grant execute on function public.decide_checkout_exception(uuid, boolean, text) to authenticated;
