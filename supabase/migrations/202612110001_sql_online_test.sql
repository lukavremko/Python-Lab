-- SQL Lab online test: one-hour, single-use access codes and private submissions.
-- Safe to apply alongside existing SQL Lab tables; it does not alter student progress.

create table if not exists public.sql_test_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  constraint sql_test_codes_expiry_check check (expires_at > created_at)
);

create table if not exists public.sql_test_attempts (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null unique references public.sql_test_codes(id) on delete restrict,
  attempt_token_hash text not null unique,
  first_name text not null,
  last_name text not null,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  answers jsonb,
  submitted_at timestamptz,
  email_status text not null default 'pending_setup',
  email_sent_at timestamptz,
  email_error text
);

create index if not exists sql_test_attempts_submitted_at_idx
  on public.sql_test_attempts (submitted_at);

alter table public.sql_test_codes enable row level security;
alter table public.sql_test_attempts enable row level security;
revoke all on public.sql_test_codes, public.sql_test_attempts from anon, authenticated;
grant all on public.sql_test_codes, public.sql_test_attempts to service_role;

-- Atomically burns a valid code and creates its only attempt. A failed insert
-- rolls the update back because both operations run in the same transaction.
-- The 25-minute server expiry includes the 20-minute timer and a short submit retry window.
create or replace function public.consume_sql_test_code(
  p_code_hash text,
  p_first_name text,
  p_last_name text,
  p_attempt_token_hash text
)
returns table (attempt_id uuid, attempt_expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code_id uuid;
begin
  update public.sql_test_codes as c
     set used_at = now()
   where c.code_hash = p_code_hash
     and c.used_at is null
     and c.expires_at > now()
  returning c.id into v_code_id;

  if v_code_id is null then
    raise exception 'CODE_INVALID';
  end if;

  return query
    insert into public.sql_test_attempts (
      code_id, attempt_token_hash, first_name, last_name, expires_at
    ) values (
      v_code_id, p_attempt_token_hash, trim(p_first_name), trim(p_last_name), now() + interval '25 minutes'
    )
    returning id, sql_test_attempts.expires_at;
end;
$$;

-- Accepts one final submission for an active attempt and returns it only to the
-- trusted edge function that called this service-role-only RPC.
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
begin
  return query
    update public.sql_test_attempts as a
       set answers = p_answers,
           submitted_at = now(),
           email_status = 'pending_setup'
     where a.attempt_token_hash = p_attempt_token_hash
       and a.submitted_at is null
       and a.expires_at > now()
    returning a.id, a.first_name, a.last_name, a.answers;

  if not found then
    raise exception 'ATTEMPT_INVALID';
  end if;
end;
$$;

revoke all on function public.consume_sql_test_code(text,text,text,text) from public, anon, authenticated;
revoke all on function public.submit_sql_test_attempt(text,jsonb) from public, anon, authenticated;
grant execute on function public.consume_sql_test_code(text,text,text,text) to service_role;
grant execute on function public.submit_sql_test_attempt(text,jsonb) to service_role;
