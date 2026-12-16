-- One teacher-chosen access code can be used by multiple students for 50 minutes.
-- Existing one-time codes stay invalid after use because used_at is still checked.

alter table public.sql_test_codes
  drop constraint if exists sql_test_codes_code_hash_key;
alter table public.sql_test_attempts
  drop constraint if exists sql_test_attempts_code_id_key;
create index if not exists sql_test_codes_code_hash_idx
  on public.sql_test_codes (code_hash, created_at desc);

alter table public.python_test_codes
  drop constraint if exists python_test_codes_code_hash_key;
alter table public.python_test_attempts
  drop constraint if exists python_test_attempts_code_id_key;
create index if not exists python_test_codes_code_hash_idx
  on public.python_test_codes (code_hash, created_at desc);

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
  v_code_expires_at timestamptz;
begin
  select c.id, c.expires_at
    into v_code_id, v_code_expires_at
  from public.sql_test_codes c
  where c.code_hash = p_code_hash
    and c.used_at is null
    and c.expires_at > now()
  order by c.created_at desc
  limit 1;

  if v_code_id is null then
    raise exception 'CODE_INVALID';
  end if;

  return query
    insert into public.sql_test_attempts (
      code_id, attempt_token_hash, first_name, last_name, expires_at
    ) values (
      v_code_id, p_attempt_token_hash, trim(p_first_name), trim(p_last_name),
      least(now() + interval '25 minutes', v_code_expires_at)
    )
    returning id, sql_test_attempts.expires_at;
end;
$$;

create or replace function public.consume_python_test_code(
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
  v_code_expires_at timestamptz;
begin
  select c.id, c.expires_at
    into v_code_id, v_code_expires_at
  from public.python_test_codes c
  where c.code_hash = p_code_hash
    and c.used_at is null
    and c.expires_at > now()
  order by c.created_at desc
  limit 1;

  if v_code_id is null then
    raise exception 'CODE_INVALID';
  end if;

  return query
    insert into public.python_test_attempts (
      code_id, attempt_token_hash, first_name, last_name, expires_at
    ) values (
      v_code_id, p_attempt_token_hash, trim(p_first_name), trim(p_last_name),
      least(now() + interval '25 minutes', v_code_expires_at)
    )
    returning id, python_test_attempts.expires_at;
end;
$$;
