-- R133: naming patterns proposed from corrections, validated by a deployment administrator.
--
-- When people correct the kind proposed for files whose names share a token at the same position
-- (the first, second or third word of the name, split at every separator), the server proposes a
-- pattern "this token at this position is this kind", with its count. A deployment administrator
-- validates it (possibly edited), refuses it, or later withdraws it; each is an inserted, audited
-- row, never code. Only a pattern in force applies: after R8's built-in rules, before the model,
-- and it is named as the origin of each proposal it makes (`intake_file.pattern_id`). A pattern
-- classifies pieces only: it is never a check rule and never reaches the rule engine or Lean.

-- 1. Tokens of a file name ------------------------------------------------------------------------

/**
 * The words of a file name as the patterns read them: the name without its folder and extension,
 * accents folded, upper case, split at every run of characters other than letters and digits
 * (src/lib/intake/patterns.ts nameTokens, the same).
 */
create function public.name_tokens(p_name text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_remove(regexp_split_to_array(
    upper(translate(
      regexp_replace(regexp_replace(coalesce(p_name, ''), '^.*/', ''), '\.[^.]{1,5}$', ''),
      'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ',
      'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY')),
    '[^A-Z0-9]+'), ''), '{}');
$$;
revoke execute on function public.name_tokens(text) from public, anon, authenticated, service_role;

-- 2. Patterns, their withdrawals and the proposals refused -----------------------------------------

create table public.classification_pattern (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  position smallint not null check (position between 0 and 2),
  token text not null check (token ~ '^[A-Z0-9]{2,12}$' and token ~ '[A-Z]'),
  kind public.piece_kind not null check (kind in ('cctp', 'ccap', 'dpgf', 'drawing', 'schedule',
    'equipment_schedule', 'technical_note', 'meeting_minutes', 'document_list')),
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
create table public.classification_pattern_withdrawal (
  pattern_id uuid primary key references public.classification_pattern (id),
  -- The pattern's id again, under the name the audit chain reads a row's id from.
  id uuid generated always as (pattern_id) stored,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
create table public.classification_pattern_refusal (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  position smallint not null check (position between 0 and 2),
  token text not null check (token ~ '^[A-Z0-9]{2,12}$'),
  kind public.piece_kind not null,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
do $$
declare
  t text;
begin
  foreach t in array array['classification_pattern', 'classification_pattern_withdrawal',
    'classification_pattern_refusal']
  loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%1$s enable row level security', t);
    execute format('create policy second_factor on public.%1$s as restrictive for all
      to authenticated using ((select public.require_aal2()))
      with check ((select public.require_aal2()))', t);
    execute format('revoke all on public.%1$s from anon, authenticated, service_role', t);
  end loop;
end;
$$;
revoke all on sequence public.classification_pattern_seq_seq,
  public.classification_pattern_refusal_seq_seq from anon, authenticated, service_role;

-- A pattern on a staged row: its origin, and the pattern it came from.
alter table public.intake_file
  add column pattern_id uuid references public.classification_pattern (id),
  add constraint intake_file_pattern_origin
    check ((origin is not distinct from 'pattern') = (pattern_id is not null));

-- 3. Reading -----------------------------------------------------------------------------------------

/**
 * Every pattern, in force or withdrawn: what the import screen names as a proposal's origin and
 * what staging applies (those in force). Any signed-in member: tokens of the deployment's naming,
 * not of a project. Never from an API session's other reads: the upload endpoints call it.
 */
create function public.classification_patterns()
returns table (id uuid, "position" smallint, token text, kind public.piece_kind,
  in_force boolean, operator_name text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  return query
  select p.id, p.position, p.token, p.kind,
    not exists (select 1 from public.classification_pattern_withdrawal w
      where w.pattern_id = p.id),
    p.operator_name, p.created_at
  from public.classification_pattern p
  order by p.position, p.seq;
end;
$$;
revoke execute on function public.classification_patterns()
  from public, anon, authenticated, service_role;
grant execute on function public.classification_patterns() to authenticated;

/**
 * The patterns the corrections suggest, for a deployment administrator: a token at a position
 * whose files people corrected to the same kind at least three times, neither in force nor
 * refused for that kind. `agreeing` and `disagreeing` count every file with that token at that
 * position a person confirmed: as that kind, or as another, `other` included. Only a kind of its
 * own is suggested, never `other`, but a file confirmed as `other` still counts against it.
 */
create function public.classification_pattern_proposals()
returns table ("position" smallint, token text, kind public.piece_kind, corrections integer,
  agreeing integer, disagreeing integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.is_api_session() or auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'patterns are read by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  with staged as (
    select distinct on (i.project_id, i.sha256) i.project_id, i.sha256, i.kind, i.file_name
    from public.intake_file i
    where not exists (
      select 1 from public.document d
      where d.project_id = i.project_id and d.sha256 = i.sha256 and d.imported_at < i.created_at)
    order by i.project_id, i.sha256, i.seq desc
  ), decided as (
    select s.kind as proposed, d.piece_kind as confirmed, public.name_tokens(s.file_name) as t
    from staged s
    join public.document d on d.project_id = s.project_id and d.sha256 = s.sha256
    where d.piece_kind is not null
  ), placed as (
    select x.proposed, x.confirmed, (p.n - 1)::smallint as pos, x.t[p.n] as token
    from decided x, generate_series(1, 3) p (n)
    where x.t[p.n] ~ '^[A-Z0-9]{2,12}$' and x.t[p.n] ~ '[A-Z]'
  ), suggested as (
    select pl.pos, pl.token, pl.confirmed as kind, count(*)::integer as corrections
    from placed pl
    where pl.proposed is distinct from pl.confirmed
      and pl.confirmed in ('cctp', 'ccap', 'dpgf', 'drawing', 'schedule', 'equipment_schedule',
        'technical_note', 'meeting_minutes', 'document_list')
    group by 1, 2, 3
    having count(*) >= 3
  )
  select g.pos, g.token, g.kind, g.corrections,
    (select count(*)::integer from placed a
      where a.pos = g.pos and a.token = g.token and a.confirmed = g.kind),
    (select count(*)::integer from placed a
      where a.pos = g.pos and a.token = g.token and a.confirmed <> g.kind)
  from suggested g
  where not exists (
      select 1 from public.classification_patterns() p
      where p.in_force and p.position = g.pos and p.token = g.token)
    and not exists (
      select 1 from public.classification_pattern_refusal r
      where r.position = g.pos and r.token = g.token and r.kind = g.kind)
  order by g.corrections desc, g.pos, g.token;
end;
$$;
revoke execute on function public.classification_pattern_proposals()
  from public, anon, authenticated, service_role;
grant execute on function public.classification_pattern_proposals() to authenticated;

-- 4. Deciding ----------------------------------------------------------------------------------------

/** The guard of a decision on patterns: a deployment administrator, never an API session. */
create function public.require_pattern_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'patterns are decided by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function public.require_pattern_admin()
  from public, anon, authenticated, service_role;

/** Puts a pattern in force, as proposed or edited. One kind per token and position (AR257). */
create function public.validate_classification_pattern(p_position integer, p_token text,
  p_kind public.piece_kind, p_operator_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_pattern_admin();
  perform pg_advisory_xact_lock(726219);
  if exists (select 1 from public.classification_patterns() p
    where p.in_force and p.position = p_position and p.token = upper(btrim(p_token))) then
    raise exception 'a pattern is in force for this token and position' using errcode = 'AR257';
  end if;
  insert into public.classification_pattern (position, token, kind, operator_name, created_by)
  values (p_position, upper(btrim(p_token)), p_kind, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** Takes a pattern out of force; the proposals it made stay as they were (invariant 6). */
create function public.withdraw_classification_pattern(p_pattern_id uuid, p_operator_name text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  perform public.require_pattern_admin();
  insert into public.classification_pattern_withdrawal (pattern_id, operator_name, created_by)
  values (p_pattern_id, btrim(p_operator_name), auth.uid());
end;
$$;

/** Refuses a proposed pattern: it is not proposed again for that kind. */
create function public.refuse_classification_pattern(p_position integer, p_token text,
  p_kind public.piece_kind, p_operator_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_pattern_admin();
  insert into public.classification_pattern_refusal (position, token, kind, operator_name,
    created_by)
  values (p_position, upper(btrim(p_token)), p_kind, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.validate_classification_pattern(integer, text,
    public.piece_kind, text),
  public.withdraw_classification_pattern(uuid, text),
  public.refuse_classification_pattern(integer, text, public.piece_kind, text)
  from public, anon, authenticated, service_role;
grant execute on function public.validate_classification_pattern(integer, text,
    public.piece_kind, text),
  public.withdraw_classification_pattern(uuid, text),
  public.refuse_classification_pattern(integer, text, public.piece_kind, text)
  to authenticated;

-- 5. Staging a proposal of a pattern ---------------------------------------------------------------

drop function if exists pg_temp.patch(text, text, text);
create function pg_temp.patch(p_signature text, p_old text, p_new text)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
begin
  if (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: expected the patched text once', p_signature;
  end if;
  execute replace(v_def, p_old, p_new);
end;
$$;

/**
 * Refuses rows whose pattern origin names no pattern in force for that kind (AR256): a client
 * cannot claim a pattern the administrator did not validate.
 */
create function public.require_pattern_rows(p_files jsonb) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (
    select 1 from jsonb_to_recordset(p_files)
      as f(origin public.intake_origin, pattern_id uuid, kind public.piece_kind)
    where (f.origin is not distinct from 'pattern') <> (f.pattern_id is not null)
      or (f.pattern_id is not null and not exists (
        select 1 from public.classification_pattern p
        where p.id = f.pattern_id and p.kind = f.kind
          and not exists (select 1 from public.classification_pattern_withdrawal w
            where w.pattern_id = p.id)))
  ) then
    raise exception 'a proposal names no pattern in force' using errcode = 'AR256';
  end if;
end;
$$;
revoke execute on function public.require_pattern_rows(jsonb)
  from public, anon, authenticated, service_role;

select pg_temp.patch('public.stage_intake(uuid, uuid, jsonb)',
  $o$    model, prompt_version, sheets)$o$,
  $n$    model, prompt_version, sheets, pattern_id)$n$);
select pg_temp.patch('public.stage_intake(uuid, uuid, jsonb)',
  $o$f.prompt_version, f.sheets
$o$,
  $n$f.prompt_version, f.sheets, f.pattern_id
$n$);
select pg_temp.patch('public.stage_intake(uuid, uuid, jsonb)',
  $o$    model text, prompt_version text, sheets jsonb);$o$,
  $n$    model text, prompt_version text, sheets jsonb, pattern_id uuid);$n$);
select pg_temp.patch('public.stage_intake(uuid, uuid, jsonb)',
  $o$  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,$o$,
  $n$  perform public.require_pattern_rows(p_files);
  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,$n$);

select pg_temp.patch('public.stage_upload_slice(uuid, integer[], jsonb)',
  $o$    model, prompt_version, sheets)$o$,
  $n$    model, prompt_version, sheets, pattern_id)$n$);
select pg_temp.patch('public.stage_upload_slice(uuid, integer[], jsonb)',
  $o$f.prompt_version, f.sheets
$o$,
  $n$f.prompt_version, f.sheets, f.pattern_id
$n$);
select pg_temp.patch('public.stage_upload_slice(uuid, integer[], jsonb)',
  $o$    model text, prompt_version text, sheets jsonb);$o$,
  $n$    model text, prompt_version text, sheets jsonb, pattern_id uuid);$n$);
select pg_temp.patch('public.stage_upload_slice(uuid, integer[], jsonb)',
  $o$  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,$o$,
  $n$  perform public.require_pattern_rows(p_files);
  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,$n$);
drop function pg_temp.patch(text, text, text);
