-- R90: the offer assumptions register. What the offer wrote and the works must know, one item
-- each: an assumption, an exclusion, a reserve, a variant, an option or a supplier's condition,
-- with its source, an exact passage of a fragment of a tender piece (invariant 2), or with no
-- written source at all, in which case it is "stated by" the person who entered it and is never
-- shown as a citation.
--
-- The model and the operations (separation 2 of docs/ROADMAP.md, "Tender file"):
--   * a deployment setting of its own, off by default, set by a deployment administrator and
--     recorded in the audit trail, says whether the text of a tender piece may go to the model
--     provider. While it is off the database refuses a run, a call and every row recorded as
--     proposed by the model (AR124), and the register takes hand entries only;
--   * a proposal run is started by a person on the pieces that person chose, with a cap on its
--     calls that may not exceed what the database itself counts as left to examine: no run, no
--     call. Each call is claimed from the database before it is made, one fragment at a time,
--     and the run ends at its cap;
--   * the model only proposes: a row of the model is `proposed` and nothing else (a check of the
--     table), and `validated` or `rejected` is another inserted row, written by a person;
--   * the passage is an exact substring of its fragment (trigger), the work packages of a
--     proposal are those of its piece, and the model computes and compares nothing.
--
-- No amount: the text of an item holds no amount of money (a check, tender_holds_amount). A
-- cited passage is the piece's own text and is stored as written; the server masks the amounts
-- of a passage wherever it shows or exports one.
--
-- Access is the tender file's (R86): read by the accounts that read the tender file, written
-- through the functions below by those who write it, closed to the server's own key.
--
-- Error codes: 42501 refusal, in the same words for an unknown row and a row of a project the
-- caller does not write; AR124 the deployment's setting is off; AR125 nothing is left to
-- examine, or the cap is outside what is left; AR126 a fate is recorded on a validated variant
-- or option only; AR127 a passage that is not found word for word; 23514 a text, an article
-- or a tag that holds an amount or is not one line of the allowed length.

-- 1. The deployment's setting ---------------------------------------------------------------------

create table public.tender_model_setting (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  enabled boolean not null,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

/** The setting in force: the latest row, off when none. For the triggers; not exposed. */
create function public.tender_model_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select s.enabled from public.tender_model_setting s order by s.seq desc limit 1
  ), false);
$$;
revoke execute on function public.tender_model_on from public, anon, authenticated, service_role;

/** Whether the text of a tender piece may go to the model provider on this deployment. */
create function public.tender_model_enabled() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select public.tender_model_on();
$$;

/** A deployment administrator turns the setting on or off, under a name. */
create function public.set_tender_model_setting(p_enabled boolean, p_operator_name text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the tender file''s model setting is set by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_enabled is null then
    raise exception 'on or off' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726191);
  insert into public.tender_model_setting (enabled, operator_name, created_by)
  values (p_enabled, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create trigger tender_model_setting_refuse_update before update on public.tender_model_setting
for each row execute function public.refuse_update();
create trigger tender_model_setting_refuse_delete before delete on public.tender_model_setting
for each row execute function public.audit_refuse_delete();
create trigger tender_model_setting_refuse_truncate before truncate
on public.tender_model_setting for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.tender_model_setting
for each row execute function public.audit_row();
alter table public.tender_model_setting enable row level security;
create policy second_factor on public.tender_model_setting as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy tender_model_setting_select on public.tender_model_setting for select
  to authenticated using ((select public.is_deployment_admin()));
revoke all on public.tender_model_setting from anon, authenticated, service_role;
grant select on public.tender_model_setting to authenticated;
revoke all on sequence public.tender_model_setting_seq_seq from anon, authenticated, service_role;

-- 2. Amounts ----------------------------------------------------------------------------------------

/**
 * Whether a text holds an amount of money: a number beside a currency sign, code or word, or
 * followed by "HT" or "TTC", whatever blank separates them (a space, a thin or no-break space,
 * a tab, a line break); compatibility forms count (full-width digits). A backstop on the fields
 * of the register; the server refuses or masks first (src/lib/tender/amounts.ts, which this
 * mirrors: tests/db/tender-items.test.ts compares the two case by case).
 */
create function public.tender_holds_amount(p text) returns boolean
language sql immutable set search_path = '' as $$
  with c as (
    select
      '[' || (select string_agg(chr(x), '') from unnest(array[9, 10, 11, 12, 13, 32, 160, 5760,
        8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287,
        12288]) x) || ']' as s,
      -- A letter, a digit or an underscore: what ends a word here (Latin letters).
      'a-z0-9_' || chr(192) || '-' || chr(591) as w
  ), r as (
    select c.s, c.w,
      '[0-9](?:(?:[.,''' || chr(8217) || ']|' || c.s || '){0,2}[0-9])*' as n,
      '(?![' || c.w || '])' as e
    from c
  )
  select coalesce(normalize(p, nfkc) ~* (
    r.n || '(?:[.,]?[' || chr(8211) || chr(8212) || '-])?' || r.s || '*\(?(?:'
      || '(?:[km]' || r.s || '?)?(?:€|eur' || r.e || '|euros?' || r.e || ')'
      || '|us\$|\$|£'
      || '|(?:eur|euros?|usd|gbp|chf|cad|xpf|francs?|dollars?)' || r.e
      || '|ht' || r.e || '(?!/bt)|ttc' || r.e
      || '|h\.t\.?|t\.t\.c\.?|h' || r.s || 't' || r.e || ')'
    || '|(?:€|\$|£|\m(?:eur|euros?|usd|gbp|chf|cad|xpf))' || r.s || '*:?' || r.s || '*' || r.n
  ), false)
  from r;
$$;
revoke execute on function public.tender_holds_amount
  from public, anon, authenticated, service_role;

-- 3. Runs of the model ------------------------------------------------------------------------------

create type public.tender_item_kind as enum (
  'assumption', 'exclusion', 'reserve', 'variant', 'option', 'supplier_condition'
);
create type public.tender_item_status as enum ('proposed', 'validated', 'rejected');
create type public.tender_item_fate_kind as enum ('retained', 'not_retained', 'unknown');
create type public.tender_item_origin as enum ('person', 'llm');
create type public.tender_scan_outcome as enum ('none', 'proposed', 'refused');
create type public.tender_run_end_reason as enum (
  'done', 'cap', 'stopped_by_person', 'superseded', 'setting_off', 'model_changed',
  'no_provider', 'monthly_cap', 'provider_error'
);

-- A run: the pieces a person chose, the model and the prompt, and the cap that person confirmed
-- after the quote. `quoted_calls` is what the database counted as left to examine at the start.
create table public.tender_item_run (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  model text not null check (char_length(btrim(model)) between 1 and 200),
  prompt_version text not null check (prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  quoted_calls integer not null check (quoted_calls > 0),
  call_cap integer not null check (call_cap > 0),
  started_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  started_at timestamptz not null default now(),
  check (call_cap <= quoted_calls),
  unique (id, project_id)
);
create index tender_item_run_project_idx on public.tender_item_run (project_id, seq desc);

create table public.tender_item_run_piece (
  project_id uuid not null references public.project (id) on delete cascade,
  run_id uuid not null,
  piece_id uuid not null,
  primary key (run_id, piece_id),
  foreign key (run_id, project_id) references public.tender_item_run (id, project_id)
    on delete cascade,
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade
);

-- How a run ended, once.
create table public.tender_item_run_end (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  run_id uuid not null unique,
  reason public.tender_run_end_reason not null,
  ended_by uuid references auth.users (id) on delete cascade,
  ended_at timestamptz not null default now(),
  foreign key (run_id, project_id) references public.tender_item_run (id, project_id)
    on delete cascade
);

-- One row per call, written before the call is made: the cap counts these.
create table public.tender_item_call (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  run_id uuid not null,
  fragment_id uuid not null,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (run_id, project_id) references public.tender_item_run (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.tender_fragment (id, project_id)
    on delete cascade,
  unique (run_id, fragment_id),
  unique (id, project_id)
);

-- A fragment examined: the call got an answer the server could read. Counts only, never text.
-- A fragment examined with a prompt version and a model is not sent again.
create table public.tender_item_scan (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  call_id uuid not null unique,
  fragment_id uuid not null,
  model text not null,
  prompt_version text not null,
  outcome public.tender_scan_outcome not null,
  proposed integer not null check (proposed >= 0),
  refused integer not null check (refused >= 0),
  known integer not null check (known >= 0),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  created_at timestamptz not null default now(),
  foreign key (call_id, project_id) references public.tender_item_call (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.tender_fragment (id, project_id)
    on delete cascade,
  unique (fragment_id, model, prompt_version)
);

-- 4. Items --------------------------------------------------------------------------------------------

-- An item and its source. The source is a fragment of a tender piece and an exact passage of it,
-- or nothing: an item a person states with no written source.
create table public.tender_item (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  origin public.tender_item_origin not null,
  piece_id uuid,
  fragment_id uuid,
  passage text check (char_length(btrim(passage)) between 3 and 2000
    and passage is nfc normalized),
  call_id uuid,
  model text,
  prompt_version text,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (piece_id, project_id) references public.tender_piece (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.tender_fragment (id, project_id)
    on delete cascade,
  foreign key (call_id, project_id) references public.tender_item_call (id, project_id)
    on delete cascade,
  check ((piece_id is null) = (fragment_id is null) and (piece_id is null) = (passage is null)),
  check ((origin = 'llm') = (call_id is not null) and (origin = 'llm') = (model is not null)
    and (origin = 'llm') = (prompt_version is not null)),
  -- The model never states an item without its passage.
  check (origin = 'person' or fragment_id is not null),
  unique (id, project_id)
);
create index tender_item_project_idx on public.tender_item (project_id, seq desc);
create index tender_item_fragment_idx on public.tender_item (fragment_id);

-- What an item says and where it stands: inserted rows, the latest holds (invariant 6). The
-- first row is `proposed`, by the model or by the person who entered the item; `validated` and
-- `rejected` are a person's (invariant 3), which the table itself holds.
create table public.tender_item_version (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  item_id uuid not null,
  status public.tender_item_status not null,
  kind public.tender_item_kind not null,
  text text not null check (public.clean_label(text, 1000)
    and not public.tender_holds_amount(text)),
  article text check (public.clean_label(article, 100)
    and not public.tender_holds_amount(article)),
  equipment_tag text check (public.clean_label(equipment_tag, 100)
    and not public.tender_holds_amount(equipment_tag)),
  origin public.tender_item_origin not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.tender_item (id, project_id)
    on delete cascade,
  check (origin = 'person' or status = 'proposed'),
  unique (id, project_id)
);
create index tender_item_version_item_idx on public.tender_item_version (item_id, seq desc);

create table public.tender_item_version_work_package (
  project_id uuid not null references public.project (id) on delete cascade,
  version_id uuid not null,
  work_package_id uuid not null,
  primary key (version_id, work_package_id),
  foreign key (version_id, project_id) references public.tender_item_version (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
);

-- What became of a variant or an option in the contract, recorded by a person; when retained,
-- with an exact passage of a fragment of a piece of the baseline in force. The latest row holds.
create table public.tender_item_fate (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  item_id uuid not null,
  fate public.tender_item_fate_kind not null,
  document_id uuid,
  fragment_id uuid,
  passage text check (char_length(btrim(passage)) between 3 and 2000
    and passage is nfc normalized),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.tender_item (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id),
  check ((fate = 'retained') = (fragment_id is not null)),
  check ((fragment_id is null) = (document_id is null)
    and (fragment_id is null) = (passage is null))
);
create index tender_item_fate_item_idx on public.tender_item_fate (item_id, seq desc);

-- 5. Guards -------------------------------------------------------------------------------------------

-- While the deployment's setting is off, nothing of a run of the model is written, whoever asks.
create function public.tender_model_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Nested: a run, a call and a scan have no origin, they are the model's by nature.
  if tg_table_name in ('tender_item', 'tender_item_version') then
    if new.origin <> 'llm' then
      return new;
    end if;
  end if;
  -- The lock a change of the setting takes: a row is written before the change or refused after.
  perform pg_advisory_xact_lock_shared(726191);
  if not public.tender_model_on() then
    raise exception 'the text of a tender piece goes to no model on this deployment'
      using errcode = 'AR124';
  end if;
  return new;
end;
$$;
revoke execute on function public.tender_model_guard from public, anon, authenticated, service_role;
create trigger tender_model_guard before insert on public.tender_item_run
for each row execute function public.tender_model_guard();
create trigger tender_model_guard before insert on public.tender_item_call
for each row execute function public.tender_model_guard();
create trigger tender_model_guard before insert on public.tender_item_scan
for each row execute function public.tender_model_guard();
create trigger tender_model_guard before insert on public.tender_item
for each row execute function public.tender_model_guard();
create trigger tender_model_guard before insert on public.tender_item_version
for each row execute function public.tender_model_guard();

-- An item: its fragment is of its piece and its passage is an exact substring of the fragment;
-- an item of the model comes from a call of a run, on that call's fragment, under that run's
-- model and prompt, and its passage is long enough to be found nowhere else by chance.
create function public.tender_item_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_text text;
  v_piece uuid;
  v_call public.tender_item_call;
  v_run public.tender_item_run;
begin
  if new.fragment_id is not null then
    select f.text, f.piece_id into v_text, v_piece
    from public.tender_fragment f where f.id = new.fragment_id;
    if v_piece is distinct from new.piece_id or position(new.passage in v_text) = 0 then
      raise exception 'a cited passage is an exact substring of a fragment of its piece'
        using errcode = 'check_violation';
    end if;
  end if;
  if new.origin = 'llm' then
    select * into v_call from public.tender_item_call c where c.id = new.call_id;
    select * into v_run from public.tender_item_run r where r.id = v_call.run_id;
    if v_call.fragment_id is distinct from new.fragment_id
      or v_run.model is distinct from new.model
      or v_run.prompt_version is distinct from new.prompt_version then
      raise exception 'an item of the model comes from a call of a run, on its fragment'
        using errcode = 'check_violation';
    end if;
    if char_length(btrim(new.passage)) < 10 then
      raise exception 'a passage cited by the model holds at least ten characters'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.tender_item_guard from public, anon, authenticated, service_role;
create trigger tender_item_guard before insert on public.tender_item
for each row execute function public.tender_item_guard();

-- A version: the model writes the first row of its own item and nothing else; every other row is
-- a person's, under that person's own account.
create function public.tender_item_version_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_origin public.tender_item_origin;
  v_first boolean;
begin
  select i.origin into v_origin from public.tender_item i where i.id = new.item_id;
  v_first := not exists (
    select 1 from public.tender_item_version v where v.item_id = new.item_id);
  if new.origin = 'llm' and (v_origin <> 'llm' or not v_first) then
    raise exception 'the model writes the proposal of its own item, once'
      using errcode = 'check_violation';
  end if;
  if (new.status = 'proposed') <> v_first then
    raise exception 'an item is proposed first, then validated or rejected'
      using errcode = 'check_violation';
  end if;
  if new.status <> 'proposed' and (auth.uid() is null or new.author_id is distinct from auth.uid()) then
    raise exception 'an item is validated or rejected by a signed-in person'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke execute on function public.tender_item_version_guard
  from public, anon, authenticated, service_role;
create trigger tender_item_version_guard before insert on public.tender_item_version
for each row execute function public.tender_item_version_guard();

-- 6. Insert-only, audit, row-level security -----------------------------------------------------------

do $$
declare
  v_table text;
begin
  foreach v_table in array array['tender_item_run', 'tender_item_run_piece',
    'tender_item_run_end', 'tender_item_call', 'tender_item_scan', 'tender_item',
    'tender_item_version', 'tender_item_version_work_package', 'tender_item_fate']
  loop
    execute format('create trigger %I before update on public.%I
      for each row execute function public.refuse_update()', v_table || '_refuse_update', v_table);
    execute format('create trigger %I before delete on public.%I
      for each row execute function public.refuse_delete()', v_table || '_refuse_delete', v_table);
    execute format('create trigger %I before truncate on public.%I
      for each statement execute function public.refuse_truncate()',
      v_table || '_refuse_truncate', v_table);
    -- The chain records that a run was started and ended, that an item was written and what
    -- was decided of it, never a text.
    if v_table in ('tender_item_run', 'tender_item_run_end', 'tender_item',
      'tender_item_version', 'tender_item_fate') then
      execute format('create trigger audit after insert on public.%I
        for each row execute function public.audit_row()', v_table);
    end if;
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all
      to authenticated
      using ((select public.require_aal2())) with check ((select public.require_aal2()))',
      v_table);
    execute format('create policy %I on public.%I for select to authenticated
      using (project_id in (select public.tender_projects()))', v_table || '_select', v_table);
    execute format('revoke all on public.%I from anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
  end loop;
end;
$$;
revoke all on sequence public.tender_item_run_seq_seq, public.tender_item_run_end_seq_seq,
  public.tender_item_call_seq_seq, public.tender_item_scan_seq_seq, public.tender_item_seq_seq,
  public.tender_item_version_seq_seq, public.tender_item_fate_seq_seq
  from anon, authenticated, service_role;

-- 7. A run: start, claim a call, record its answer, end ------------------------------------------------

/** The fragments of the chosen pieces not yet examined under a model and a prompt version. */
create function public.tender_item_remaining(
  p_project_id uuid, p_piece_ids uuid[], p_model text, p_prompt_version text
) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.tender_fragment f
  where f.project_id = p_project_id and f.piece_id = any (p_piece_ids)
    and not exists (
      select 1 from public.tender_item_scan s
      where s.fragment_id = f.id and s.model = p_model
        and s.prompt_version = p_prompt_version);
$$;
revoke execute on function public.tender_item_remaining
  from public, anon, authenticated, service_role;

/**
 * Starts a run on the chosen pieces, with the cap the person confirmed after the quote. The cap
 * is at most what the database itself counts as left to examine. An earlier run still open on
 * the project is ended first.
 */
create function public.start_tender_item_run(
  p_project_id uuid,
  p_piece_ids uuid[],
  p_call_cap integer,
  p_model text,
  p_prompt_version text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_pieces uuid[];
  v_left integer;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_tender_writer(p_project_id);
  if not public.tender_model_on() then
    raise exception 'the text of a tender piece goes to no model on this deployment'
      using errcode = 'AR124';
  end if;
  -- The version of the feature's prompt, as the catalog of validations numbers it.
  if p_prompt_version is null or p_prompt_version !~ '^offeritems-[0-9]{1,4}$' then
    raise exception 'a version of the offer items prompt' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || p_project_id::text, 0));
  select coalesce(array_agg(p.id order by p.seq), '{}') into v_pieces
  from public.tender_piece p
  where p.project_id = p_project_id and p.id = any (coalesce(p_piece_ids, '{}'));
  if cardinality(v_pieces) = 0
    or cardinality(v_pieces) <> (select count(distinct x) from unnest(p_piece_ids) x) then
    raise exception 'a run covers chosen pieces of the tender file'
      using errcode = 'invalid_parameter_value';
  end if;
  v_left := public.tender_item_remaining(p_project_id, v_pieces, btrim(p_model),
    p_prompt_version);
  if v_left = 0 or p_call_cap is null or p_call_cap < 1 or p_call_cap > v_left then
    raise exception 'a cap between one call and the % left to examine', v_left
      using errcode = 'AR125';
  end if;
  insert into public.tender_item_run_end (project_id, run_id, reason, ended_by)
  select r.project_id, r.id, 'superseded', auth.uid() from public.tender_item_run r
  where r.project_id = p_project_id
    and not exists (select 1 from public.tender_item_run_end e where e.run_id = r.id);
  insert into public.tender_item_run (project_id, model, prompt_version, quoted_calls, call_cap,
    started_by, started_at)
  values (p_project_id, btrim(p_model), p_prompt_version, v_left, p_call_cap, auth.uid(),
    clock_timestamp())
  returning id into v_id;
  insert into public.tender_item_run_piece (project_id, run_id, piece_id)
  select p_project_id, v_id, x from unnest(v_pieces) x;
  return v_id;
end;
$$;

/**
 * The next call of a run, claimed before it is made: the next fragment of the run's pieces, in
 * the order of the pieces and of their text, that was not examined under the run's model and
 * prompt and that this run has not called. `state` is `call` with the call and its fragment, or
 * how the run stands: `ended` (with its reason), which this function also records when the cap
 * is reached, when nothing is left, when the setting was turned off, or when the model or the
 * prompt version the server holds is no longer the run's: a fragment is sent under the model
 * and the prompt it will be recorded under, or not at all.
 */
create function public.claim_tender_item_call(
  p_run_id uuid, p_model text, p_prompt_version text
)
returns table (state text, reason public.tender_run_end_reason, call_id uuid, fragment_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_run public.tender_item_run;
  v_reason public.tender_run_end_reason;
  v_fragment uuid;
  v_call uuid;
begin
  perform public.require_aal2();
  select * into v_run from public.tender_item_run r where r.id = p_run_id;
  if v_run.id is null or not coalesce(public.writes_tender(v_run.project_id), false) then
    raise exception 'run not found' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || v_run.project_id::text, 0));
  select e.reason into v_reason from public.tender_item_run_end e where e.run_id = v_run.id;
  if v_reason is not null then
    return query select 'ended'::text, v_reason, null::uuid, null::uuid;
    return;
  end if;
  select f.id into v_fragment
  from public.tender_fragment f
  join public.tender_item_run_piece rp on rp.piece_id = f.piece_id and rp.run_id = v_run.id
  join public.tender_piece p on p.id = f.piece_id
  where not exists (
      select 1 from public.tender_item_scan s
      where s.fragment_id = f.id and s.model = v_run.model
        and s.prompt_version = v_run.prompt_version)
    and not exists (
      select 1 from public.tender_item_call c
      where c.run_id = v_run.id and c.fragment_id = f.id)
  order by p.seq, f.ordinal
  limit 1;
  v_reason := case
    when not public.tender_model_on() then 'setting_off'
    when v_fragment is null then 'done'
    when p_model is distinct from v_run.model
      or p_prompt_version is distinct from v_run.prompt_version then 'model_changed'
    when (select count(*) from public.tender_item_call c where c.run_id = v_run.id)
      >= v_run.call_cap then 'cap'
  end;
  if v_reason is not null then
    insert into public.tender_item_run_end (project_id, run_id, reason, ended_by)
    values (v_run.project_id, v_run.id, v_reason, auth.uid());
    return query select 'ended'::text, v_reason, null::uuid, null::uuid;
    return;
  end if;
  insert into public.tender_item_call (project_id, run_id, fragment_id, created_by, created_at)
  values (v_run.project_id, v_run.id, v_fragment, auth.uid(), clock_timestamp())
  returning id into v_call;
  return query select 'call'::text, null::public.tender_run_end_reason, v_call, v_fragment;
end;
$$;

/**
 * The answer of a call, once: the items the server kept, each with its kind, its text, its exact
 * passage and what it names. An item whose passage is not word for word in the call's fragment,
 * whose text does not pass the table's checks or whose kind is unknown is refused and counted;
 * an item on a passage the register already holds is counted as known. Each item kept is
 * `proposed`, under the work packages of its piece. Returns the three counts.
 */
create function public.record_tender_item_scan(
  p_call_id uuid,
  p_items jsonb,
  p_refused integer default 0,
  p_input_tokens integer default 0,
  p_output_tokens integer default 0
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_call public.tender_item_call;
  v_run public.tender_item_run;
  v_fragment public.tender_fragment;
  v_item jsonb;
  v_kind public.tender_item_kind;
  v_text text;
  v_passage text;
  v_article text;
  v_tag text;
  v_id uuid;
  v_version uuid;
  v_proposed integer := 0;
  v_refused integer := greatest(coalesce(p_refused, 0), 0);
  v_known integer := 0;
begin
  perform public.require_aal2();
  select * into v_call from public.tender_item_call c where c.id = p_call_id;
  if v_call.id is null or not coalesce(public.writes_tender(v_call.project_id), false) then
    raise exception 'call not found' using errcode = 'insufficient_privilege';
  end if;
  if not public.tender_model_on() then
    raise exception 'the text of a tender piece goes to no model on this deployment'
      using errcode = 'AR124';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' or jsonb_array_length(coalesce(p_items, '[]')) > 5 then
    raise exception 'at most five items a call' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || v_call.project_id::text, 0));
  select * into v_run from public.tender_item_run r where r.id = v_call.run_id;
  select * into v_fragment from public.tender_fragment f where f.id = v_call.fragment_id;
  for v_item in select x from jsonb_array_elements(coalesce(p_items, '[]')) x loop
    v_passage := normalize(coalesce(v_item ->> 'passage', ''), nfc);
    v_text := normalize(btrim(coalesce(v_item ->> 'text', '')), nfc);
    v_article := nullif(normalize(btrim(coalesce(v_item ->> 'article', '')), nfc), '');
    v_tag := nullif(normalize(btrim(coalesce(v_item ->> 'equipment_tag', '')), nfc), '');
    v_kind := case when v_item ->> 'kind' in (
        select e.enumlabel from pg_catalog.pg_enum e
        where e.enumtypid = 'public.tender_item_kind'::regtype)
      then (v_item ->> 'kind')::public.tender_item_kind end;
    if v_kind is null
      or char_length(btrim(v_passage)) not between 10 and 2000
      or position(v_passage in v_fragment.text) = 0
      or not coalesce(public.clean_label(v_text, 1000), false)
      or public.tender_holds_amount(v_text)
      or (v_article is not null and (not public.clean_label(v_article, 100)
        or public.tender_holds_amount(v_article)))
      or (v_tag is not null and (not public.clean_label(v_tag, 100)
        or public.tender_holds_amount(v_tag))) then
      v_refused := v_refused + 1;
      continue;
    end if;
    if exists (
      select 1 from public.tender_item i
      where i.fragment_id = v_fragment.id and i.passage = v_passage
    ) then
      v_known := v_known + 1;
      continue;
    end if;
    insert into public.tender_item (project_id, origin, piece_id, fragment_id, passage, call_id,
      model, prompt_version, created_by, created_at)
    values (v_call.project_id, 'llm', v_fragment.piece_id, v_fragment.id, v_passage, v_call.id,
      v_run.model, v_run.prompt_version, auth.uid(), clock_timestamp())
    returning id into v_id;
    insert into public.tender_item_version (project_id, item_id, status, kind, text, article,
      equipment_tag, origin, author_id, created_at)
    values (v_call.project_id, v_id, 'proposed', v_kind, v_text, v_article, v_tag, 'llm',
      auth.uid(), clock_timestamp())
    returning id into v_version;
    insert into public.tender_item_version_work_package (project_id, version_id, work_package_id)
    select v_call.project_id, v_version, w.work_package_id
    from public.tender_piece_work_package w where w.piece_id = v_fragment.piece_id;
    v_proposed := v_proposed + 1;
  end loop;
  insert into public.tender_item_scan (project_id, call_id, fragment_id, model, prompt_version,
    outcome, proposed, refused, known, input_tokens, output_tokens, created_at)
  values (v_call.project_id, v_call.id, v_fragment.id, v_run.model, v_run.prompt_version,
    case when v_proposed > 0 then 'proposed' when v_refused > 0 then 'refused' else 'none' end
      ::public.tender_scan_outcome,
    v_proposed, v_refused, v_known, greatest(coalesce(p_input_tokens, 0), 0),
    greatest(coalesce(p_output_tokens, 0), 0), clock_timestamp());
  return jsonb_build_object('proposed', v_proposed, 'refused', v_refused, 'known', v_known);
end;
$$;

/** Ends an open run: a person stops it, or the server could not go on. Once. */
create function public.end_tender_item_run(p_run_id uuid, p_reason public.tender_run_end_reason)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select r.project_id into v_project from public.tender_item_run r where r.id = p_run_id;
  if v_project is null or not coalesce(public.writes_tender(v_project), false) then
    raise exception 'run not found' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or p_reason not in
    ('stopped_by_person', 'no_provider', 'monthly_cap', 'provider_error') then
    raise exception 'a reason a person or the server gives' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || v_project::text, 0));
  insert into public.tender_item_run_end (project_id, run_id, reason, ended_by)
  values (v_project, p_run_id, p_reason, auth.uid())
  on conflict (run_id) do nothing;
end;
$$;

-- 8. Items: a hand entry, a decision, a fate --------------------------------------------------------

/**
 * What a person writes on an item, checked before any row: one line, within its length, and no
 * amount. The refusal says nothing of what was written (a row a table check refuses is written
 * to the database's log with its content).
 */
create function public.tender_item_fields(p_text text, p_article text, p_equipment_tag text)
returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_text text := normalize(btrim(coalesce(p_text, '')), nfc);
  v_article text := nullif(normalize(btrim(coalesce(p_article, '')), nfc), '');
  v_tag text := nullif(normalize(btrim(coalesce(p_equipment_tag, '')), nfc), '');
begin
  if not coalesce(public.clean_label(v_text, 1000), false)
    or public.tender_holds_amount(v_text)
    or (v_article is not null and (not coalesce(public.clean_label(v_article, 100), false)
      or public.tender_holds_amount(v_article)))
    or (v_tag is not null and (not coalesce(public.clean_label(v_tag, 100), false)
      or public.tender_holds_amount(v_tag))) then
    raise exception 'the text, the article or the tag of an item is not kept as written'
      using errcode = 'check_violation';
  end if;
end;
$$;
revoke execute on function public.tender_item_fields from public, anon, authenticated, service_role;

/** The work packages of a version: those given that are the project's. */
create function public.tender_item_packages(
  p_project_id uuid, p_version_id uuid, p_work_package_ids uuid[]
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from unnest(coalesce(p_work_package_ids, '{}')) x
    where x is null or not exists (
      select 1 from public.work_package w where w.id = x and w.project_id = p_project_id)
  ) then
    raise exception 'a work package of the project' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.tender_item_version_work_package (project_id, version_id, work_package_id)
  select distinct p_project_id, p_version_id, x from unnest(coalesce(p_work_package_ids, '{}')) x;
end;
$$;
revoke execute on function public.tender_item_packages
  from public, anon, authenticated, service_role;

/**
 * An item a person enters. With a piece and a passage, the passage must be found word for word
 * in a fragment of that piece, which becomes its source; with neither, the item has no written
 * source and is stated by that person. It is `proposed` until a person validates or rejects it.
 */
create function public.record_tender_item(
  p_project_id uuid,
  p_kind public.tender_item_kind,
  p_text text,
  p_work_package_ids uuid[] default '{}',
  p_article text default null,
  p_equipment_tag text default null,
  p_piece_id uuid default null,
  p_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_passage text := nullif(btrim(normalize(coalesce(p_passage, ''), nfc)), '');
  v_fragment uuid;
  v_id uuid;
  v_version uuid;
begin
  perform public.require_aal2();
  perform public.require_tender_writer(p_project_id);
  if p_kind is null then
    raise exception 'a kind' using errcode = 'invalid_parameter_value';
  end if;
  if (p_piece_id is null) <> (v_passage is null)
    or char_length(v_passage) not between 3 and 2000 then
    raise exception 'a piece and a passage of it, or neither'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || p_project_id::text, 0));
  if p_piece_id is not null then
    select f.id into v_fragment from public.tender_fragment f
    where f.project_id = p_project_id and f.piece_id = p_piece_id
      and position(v_passage in f.text) > 0
    order by f.ordinal limit 1;
    if v_fragment is null then
      raise exception 'the passage is not found word for word in this piece'
        using errcode = 'AR127';
    end if;
  end if;
  perform public.tender_item_fields(p_text, p_article, p_equipment_tag);
  insert into public.tender_item (project_id, origin, piece_id, fragment_id, passage, created_by,
    created_at)
  values (p_project_id, 'person', p_piece_id, v_fragment, v_passage, auth.uid(),
    clock_timestamp())
  returning id into v_id;
  insert into public.tender_item_version (project_id, item_id, status, kind, text, article,
    equipment_tag, origin, author_id, created_at)
  values (p_project_id, v_id, 'proposed', p_kind, normalize(btrim(p_text), nfc),
    nullif(normalize(btrim(coalesce(p_article, '')), nfc), ''),
    nullif(normalize(btrim(coalesce(p_equipment_tag, '')), nfc), ''), 'person', auth.uid(),
    clock_timestamp())
  returning id into v_version;
  perform public.tender_item_packages(p_project_id, v_version, p_work_package_ids);
  return v_id;
end;
$$;

/**
 * A person validates or rejects an item, as it is or with its kind, its text, its work packages,
 * its article and its equipment tag corrected. A value left out keeps the latest one; the work
 * packages are always given. Another inserted row: the earlier ones stay readable.
 */
create function public.decide_tender_item(
  p_item_id uuid,
  p_status public.tender_item_status,
  p_work_package_ids uuid[],
  p_kind public.tender_item_kind default null,
  p_text text default null,
  p_article text default null,
  p_equipment_tag text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.tender_item;
  v_latest public.tender_item_version;
  v_version uuid;
begin
  perform public.require_aal2();
  select * into v_item from public.tender_item i where i.id = p_item_id;
  if v_item.id is null or not coalesce(public.writes_tender(v_item.project_id), false) then
    raise exception 'item not found' using errcode = 'insufficient_privilege';
  end if;
  if p_status is null or p_status = 'proposed' then
    raise exception 'validated or rejected' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || v_item.project_id::text, 0));
  select * into v_latest from public.tender_item_version v
  where v.item_id = v_item.id order by v.seq desc limit 1;
  perform public.tender_item_fields(coalesce(nullif(btrim(coalesce(p_text, '')), ''),
    v_latest.text), p_article, p_equipment_tag);
  insert into public.tender_item_version (project_id, item_id, status, kind, text, article,
    equipment_tag, origin, author_id, created_at)
  values (v_item.project_id, v_item.id, p_status, coalesce(p_kind, v_latest.kind),
    coalesce(nullif(normalize(btrim(coalesce(p_text, '')), nfc), ''), v_latest.text),
    case when p_article is null then v_latest.article
      else nullif(normalize(btrim(p_article), nfc), '') end,
    case when p_equipment_tag is null then v_latest.equipment_tag
      else nullif(normalize(btrim(p_equipment_tag), nfc), '') end,
    'person', auth.uid(), clock_timestamp())
  returning id into v_version;
  perform public.tender_item_packages(v_item.project_id, v_version, p_work_package_ids);
  return v_version;
end;
$$;

/**
 * What became of a validated variant or option in the contract. `retained` cites the baseline:
 * a piece in force today and a passage found word for word in one of its fragments.
 */
create function public.record_tender_item_fate(
  p_item_id uuid,
  p_fate public.tender_item_fate_kind,
  p_document_id uuid default null,
  p_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.tender_item;
  v_latest public.tender_item_version;
  v_passage text := nullif(btrim(normalize(coalesce(p_passage, ''), nfc)), '');
  v_fragment uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select * into v_item from public.tender_item i where i.id = p_item_id;
  if v_item.id is null or not coalesce(public.writes_tender(v_item.project_id), false) then
    raise exception 'item not found' using errcode = 'insufficient_privilege';
  end if;
  if p_fate is null then
    raise exception 'a fate' using errcode = 'invalid_parameter_value';
  end if;
  if (p_fate = 'retained') <> (p_document_id is not null and v_passage is not null)
    or (p_document_id is null) <> (v_passage is null)
    or char_length(v_passage) not between 3 and 2000 then
    raise exception 'a passage of a piece of the baseline when retained, and only then'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || v_item.project_id::text, 0));
  select * into v_latest from public.tender_item_version v
  where v.item_id = v_item.id order by v.seq desc limit 1;
  if v_latest.status <> 'validated' or v_latest.kind not in ('variant', 'option') then
    raise exception 'the fate of a validated variant or option' using errcode = 'AR126';
  end if;
  if p_fate = 'retained' then
    select f.id into v_fragment from public.fragment f
    where f.project_id = v_item.project_id and f.document_id = p_document_id
      and position(v_passage in f.text) > 0
      and exists (
        select 1 from public.baseline_in_force(v_item.project_id) b
        where b.document_id = f.document_id)
    order by f.ordinal limit 1;
    if v_fragment is null then
      raise exception 'the passage is not found word for word in this piece of the baseline'
        using errcode = 'AR127';
    end if;
  end if;
  insert into public.tender_item_fate (project_id, item_id, fate, document_id, fragment_id,
    passage, author_id, created_at)
  values (v_item.project_id, v_item.id, p_fate, p_document_id, v_fragment, v_passage, auth.uid(),
    clock_timestamp())
  returning id into v_id;
  return v_id;
end;
$$;

-- 9. Reading the register -------------------------------------------------------------------------------

/**
 * The register as one value, the latest item first: each item with its source, its latest
 * version and its latest fate. Under the caller's own rights: an account that does not read the
 * tender file gets no row.
 */
create function public.tender_item_rows(p_project_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(x.item order by x.seq desc), '[]') from (
    select i.seq, jsonb_build_object(
      'id', i.id,
      'origin', i.origin,
      'created_by', i.created_by,
      'created_at', i.created_at,
      'model', i.model,
      'prompt_version', i.prompt_version,
      'passage', i.passage,
      'around', (
        select jsonb_build_object(
          'before', right(left(f.text, position(i.passage in f.text) - 1), 32),
          'after', substr(f.text, position(i.passage in f.text) + char_length(i.passage), 32))
        from public.tender_fragment f where f.id = i.fragment_id),
      'piece', (
        select jsonb_build_object('id', p.id, 'file_name', p.file_name, 'kind', p.kind,
          'kind_label', p.kind_label,
          'standing', (select s.standing from public.tender_piece_standing s
            where s.piece_id = p.id order by s.seq desc limit 1))
        from public.tender_piece p where p.id = i.piece_id),
      'fragment', (
        select jsonb_build_object('id', f.id, 'article', f.article, 'page', f.page,
          'sheet', f.sheet, 'row_number', f.row_number)
        from public.tender_fragment f where f.id = i.fragment_id),
      'version', (
        select jsonb_build_object('id', v.id, 'status', v.status, 'kind', v.kind,
          'text', v.text, 'article', v.article, 'equipment_tag', v.equipment_tag,
          'origin', v.origin, 'author_id', v.author_id, 'created_at', v.created_at,
          'work_package_ids', coalesce((
            select jsonb_agg(w.work_package_id order by w.work_package_id)
            from public.tender_item_version_work_package w where w.version_id = v.id), '[]'))
        from public.tender_item_version v where v.item_id = i.id order by v.seq desc limit 1),
      'versions', (select count(*) from public.tender_item_version v where v.item_id = i.id),
      'fate', (
        select jsonb_build_object('fate', t.fate, 'passage', t.passage,
          'around', (
            select jsonb_build_object(
              'before', right(left(f.text, position(t.passage in f.text) - 1), 32),
              'after', substr(f.text, position(t.passage in f.text) + char_length(t.passage), 32))
            from public.fragment f where f.id = t.fragment_id),
          'document_id', t.document_id,
          'file_name', (select d.file_name from public.document d where d.id = t.document_id),
          'article', (select f.article from public.fragment f where f.id = t.fragment_id),
          'author_id', t.author_id, 'created_at', t.created_at)
        from public.tender_item_fate t where t.item_id = i.id order by t.seq desc limit 1)
    ) as item
    from public.tender_item i where i.project_id = p_project_id
  ) x;
$$;

/** The accounts that wrote in the register, by their address, for those who read it. */
create function public.tender_item_people(p_project_id uuid)
returns table (user_id uuid, email text)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select u.id, u.email::text from auth.users u
  where public.account_reads_tender(p_project_id, (select auth.uid()))
    and u.id in (
      select i.created_by from public.tender_item i where i.project_id = p_project_id
      union
      select v.author_id from public.tender_item_version v where v.project_id = p_project_id
      union
      select t.author_id from public.tender_item_fate t where t.project_id = p_project_id);
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array['tender_model_enabled', 'set_tender_model_setting',
    'start_tender_item_run', 'claim_tender_item_call', 'record_tender_item_scan',
    'end_tender_item_run', 'record_tender_item', 'decide_tender_item',
    'record_tender_item_fate', 'tender_item_rows', 'tender_item_people']
  loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to authenticated', v_function);
  end loop;
end;
$$;

-- 10. Feedback on a proposed item (R5a) -----------------------------------------------------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'tender_offer_items', 1, false, true);

do $$
declare
  v_def text;
  v_old constant text := E'    when \'tender_finding\' then\n      select f.project_id';
  v_scope constant text := E'    when \'tender_finding\' then\n      return;';
  v_export constant text := E'f.subject_kind::text <> \'tender_finding\'';
begin
  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, public.feedback_category, text)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'send_feedback: expected its tender_finding branch, once';
  end if;
  -- On an item the model proposed, from an account that reads the tender file.
  execute replace(v_def, v_old,
    E'    when \'tender_item\' then\n'
    || E'      select i.project_id, \'tender_offer_items\', public.prompt_number(i.prompt_version)\n'
    || E'      into v_project, v_key, v_version\n'
    || E'      from public.tender_item i\n'
    || E'      where i.id = p_subject_id and i.origin = \'llm\'\n'
    || E'        and public.account_reads_tender(i.project_id, auth.uid());\n'
    || v_old);
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_scope, ''))) / length(v_scope) <> 1 then
    raise exception 'require_scope_of: expected its tender_finding branch, once';
  end if;
  execute replace(v_def, v_scope,
    E'    when \'tender_item\' then\n      return;\n' || v_scope);
  v_def := pg_get_functiondef('public.feedback_export(uuid, boolean)'::regprocedure);
  if (length(v_def) - length(replace(v_def, v_export, ''))) / length(v_export) <> 2 then
    raise exception 'feedback_export: expected its two exclusions of the tender file';
  end if;
  execute replace(v_def, v_export,
    E'f.subject_kind::text not in (\'tender_finding\', \'tender_item\')');
end;
$$;

drop policy feedback_tender on public.feedback;
create policy feedback_tender on public.feedback as restrictive for select to authenticated
  using (subject_kind::text not in ('tender_finding', 'tender_item')
    or project_id in (select public.tender_projects()));
