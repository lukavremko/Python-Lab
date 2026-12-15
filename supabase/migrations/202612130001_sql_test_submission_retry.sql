-- Allow a safe retry after the first submission has been saved. A retry must
-- contain the exact same answers; the original submission cannot be changed.
create or replace function public.submit_sql_test_attempt(
  p_attempt_token_hash text,
  p_answers jsonb
)
returns table (
  attempt_id uuid,
  student_first_name text,
  student_last_name text,
  submitted_answers jsonb
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_attempt public.sql_test_attempts%rowtype;
begin
  select a.*
    into v_attempt
    from public.sql_test_attempts as a
   where a.attempt_token_hash = p_attempt_token_hash
   for update;

  if not found then
    raise exception 'ATTEMPT_INVALID';
  end if;

  if v_attempt.submitted_at is null then
    if v_attempt.expires_at <= now() then
      raise exception 'ATTEMPT_INVALID';
    end if;

    update public.sql_test_attempts as a
       set answers = p_answers,
           submitted_at = now(),
           email_status = 'pending_setup',
           email_sent_at = null,
           email_error = null
     where a.id = v_attempt.id
    returning a.* into v_attempt;
  elsif v_attempt.answers is distinct from p_answers then
    raise exception 'ATTEMPT_ALREADY_SUBMITTED';
  end if;

  return query
    select v_attempt.id,
           v_attempt.first_name,
           v_attempt.last_name,
           v_attempt.answers;
end;
$$;

revoke all on function public.submit_sql_test_attempt(text,jsonb) from public, anon, authenticated;
grant execute on function public.submit_sql_test_attempt(text,jsonb) to service_role;
