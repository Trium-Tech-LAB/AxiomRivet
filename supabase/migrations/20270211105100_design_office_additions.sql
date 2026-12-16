-- R143, part 1: entries a design office adds to the register, our confirmation, and the reading of
-- every deposit of a design office on arrival (maintainer, 2026-12-16).
--
-- - `register_entry_addition`: an entry an external design office added with its first index, on
--   a work package of its party. Written by `add_design_office_entry` only, which records the
--   entry, its producing party (the caller's), this row and the deposit of R12 in one transaction.
--   No order is needed, as for any first index. At most 50 additions in 24 hours per party.
-- - `register_entry_decision`: our confirmation or refusal of such an entry, insert-only, the
--   latest standing (invariant 6). Written by `decide_added_entry` only, by the owner or a change
--   manager of the internal party who reads the entry. A refused entry leaves
--   `register_entry_state`, so every count, deadline, steering figure and further index follows;
--   the design office reads the refusal and its reason through `design_office_additions`. An entry
--   that went on a submission is never refused.
-- - Only an entry we confirmed goes on a submission to the project manager: a trigger on
--   `submission` and on the `deposited` event refuses one the design office added and we have not
--   confirmed, whichever path records it.
-- - `deposit_reading`: the outcome of the server's reading of a design office's deposit, on
--   arrival. Written by `read_deposit_on_arrival` only, which the service role alone executes: the
--   server reads the stored bytes itself and imports them as the execution document of the index
--   (R15); a design office never supplies the text read from its own file. The design office
--   reads the outcome of its own deposits through `design_office_readings`, never the document.
--
-- A code is free when no entry and no submission of the project holds it. A code found taken is
-- answered without raising and counted with the additions, so a design office cannot probe the
-- codes of entries it does not read beyond the day's 50 attempts.
--
-- Error codes: AR280 (not a work package of the caller's design office), AR281 (the day's
-- additions are used up), AR283 (not an entry a design office added), AR284 (the entry went on a
-- submission: it is neither refused nor taken back), AR285 (an entry a design office added goes
-- on a submission only once confirmed; nothing is recorded on an entry we refused). A taken code
-- is the answer `code_taken`, not an error.

-- 1. Tables ---------------------------------------------------------------------------------------

create table public.register_entry_addition (
  entry_id uuid primary key,
  -- The entry's id again, under the name the audit chain reads a row's id from.
  id uuid generated always as (entry_id) stored,
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (party_id, project_id) references public.party (id, project_id)
);
create index register_entry_addition_party_idx
  on public.register_entry_addition (project_id, party_id, created_at desc);

-- An addition refused for a taken code: counted with the additions of the day, never shown.
create table public.register_entry_code_refusal (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  party_id uuid not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (party_id, project_id) references public.party (id, project_id)
);
create index register_entry_code_refusal_party_idx
  on public.register_entry_code_refusal (project_id, party_id, created_at desc);

create table public.register_entry_decision (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null references public.register_entry_addition (entry_id) on delete cascade,
  decision text not null check (decision in ('confirmed', 'refused')),
  reason text check (reason is null or char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (decision = 'confirmed' or reason is not null)
);
create index register_entry_decision_entry_idx
  on public.register_entry_decision (entry_id, seq desc);

create table public.deposit_reading (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  file_id uuid not null references public.index_file (id) on delete cascade,
  index_label text not null,
  -- `read`: imported as the index's execution document; `not_read`: the file holds no text to
  -- read (a scan, an empty or unsupported file), `reason` says which; `same_as_other`: the same
  -- bytes are another document of the project; `failed`: the server could not finish the reading.
  outcome text not null check (outcome in ('read', 'not_read', 'same_as_other', 'failed')),
  reason text check (reason is null or reason ~ '^[a-zA-Z]{1,40}$'),
  document_id uuid,
  -- What the reader counted in the source and could not read, when it read the file.
  not_read_count integer check (not_read_count >= 0),
  -- R102's form check of the deposited file against the entry's code and index, computed by the
  -- server with the reading (src/lib/deposit-check/check.ts, FormCheck): never a refusal.
  form_check jsonb check (form_check is null or jsonb_typeof(form_check) = 'object'),
  -- The design office's account whose deposit was read; the reading itself is the server's.
  depositor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  check ((outcome = 'read') = (document_id is not null)),
  check (outcome = 'not_read' or reason is null)
);
create index deposit_reading_file_idx on public.deposit_reading (file_id, seq desc);
create index deposit_reading_entry_idx on public.deposit_reading (entry_id, seq desc);

do $$
declare
  t text;
begin
  foreach t in array array['register_entry_addition', 'register_entry_decision',
    'deposit_reading', 'register_entry_code_refusal']
  loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    execute format('create policy api_projects on public.%I as restrictive for all '
      'using ((select not public.is_api_session()) or public.api_reaches(project_id)) '
      'with check ((select not public.is_api_session()) or public.api_reaches(project_id))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
  end loop;
end;
$$;
revoke all on sequence public.register_entry_decision_seq_seq, public.deposit_reading_seq_seq
  from anon, authenticated;

-- Read by a person of the internal party who reads the entry. A design office reads its own
-- additions, our decisions and its readings only through the functions below, which return the
-- outcome and never who decided nor the document read.
grant select on public.register_entry_addition, public.register_entry_decision,
  public.deposit_reading to authenticated;
-- Sets computed once per statement, as the policies of `register_entry`: every entry with full
-- access, those of its packages with limited access, none for a design office.
create policy register_entry_addition_select on public.register_entry_addition
  for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));
create policy register_entry_decision_select on public.register_entry_decision
  for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));
create policy deposit_reading_select on public.deposit_reading for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));

-- 2. Helpers --------------------------------------------------------------------------------------

/** Whether our latest decision on an entry a design office added refuses it. */
create function public.entry_refused(p_entry_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select d.decision = 'refused' from public.register_entry_decision d
    where d.entry_id = p_entry_id order by d.seq desc limit 1
  ), false);
$$;

/** Our latest decision on an entry a design office added: confirmed, refused, or none yet. */
create function public.added_entry_decision(p_entry_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when not exists (
      select 1 from public.register_entry_addition a where a.entry_id = p_entry_id) then null
    else coalesce((
      select d.decision from public.register_entry_decision d
      where d.entry_id = p_entry_id order by d.seq desc limit 1
    ), 'none') end;
$$;

/** Whether a submission of the project holds the entry's code. */
create function public.entry_has_submission(p_entry_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.submission s join public.register_entry e
      on e.project_id = s.project_id and e.code = s.document_code
    where e.id = p_entry_id
  );
$$;

-- What we and the design offices read of the additions: each with our latest decision, in one
-- set (the screens page it, never cut at a fixed count).
create view public.register_entry_addition_current with (security_invoker = true) as
select a.entry_id, a.project_id, a.party_id, a.created_at, d.decision, d.reason,
  d.created_at as decided_at
from public.register_entry_addition a
left join lateral (
  select x.decision, x.reason, x.created_at from public.register_entry_decision x
  where x.entry_id = a.entry_id order by x.seq desc limit 1
) d on true;
revoke all on public.register_entry_addition_current from anon, authenticated;
grant select on public.register_entry_addition_current to authenticated;

-- 3. A refused entry leaves the register's state ---------------------------------------------------

-- The view is the one of 20270201100800_reviewers.sql, read back from the catalog, with one more
-- condition: every reader of the register's state (counts, deadlines, steering, the design
-- office's work, a deposit's guard) leaves a refused entry out.
do $$
declare
  v_def text := pg_get_viewdef('public.register_entry_state'::regclass, false);
begin
  v_def := rtrim(btrim(v_def), ';');
  if v_def !~ 'files ON \(true\)\)?$' then
    raise exception 'register_entry_state: expected its last join (files)';
  end if;
  execute 'create or replace view public.register_entry_state with (security_invoker = true) as '
    || v_def || E'\n  WHERE NOT public.entry_refused(s.id)';
end;
$$;

-- 4. Adding an entry ------------------------------------------------------------------------------

/**
 * A design office adds an entry of its own with the file of its first index. The caller is an
 * active member of an external party of the project holding the work package; the code is free in
 * the project. The deposit is R12's own function, so its checks hold as for any entry.
 */
/** The additions a party made on a project in the last 24 hours, codes taken included. */
create function public.design_office_additions_used(p_project_id uuid, p_party_id uuid)
returns bigint
language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.register_entry_addition a
          where a.project_id = p_project_id and a.party_id = p_party_id
            and a.created_at > now() - interval '24 hours')
       + (select count(*) from public.register_entry_code_refusal r
          where r.project_id = p_project_id and r.party_id = p_party_id
            and r.created_at > now() - interval '24 hours');
$$;

/**
 * Every check of an addition but the code's: the screen asks it before the server stores the file,
 * so that a refused addition, the day's limit reached included, stores no bytes. Whether a code is
 * taken is never answered here: that answer is recorded and counted by `add_design_office_entry`
 * alone. Returns the caller's party.
 */
create function public.check_design_office_addition(p_project_id uuid, p_work_package_id uuid,
  p_code text, p_title text, p_kind public.register_kind, p_index text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_party uuid;
  v_code text := btrim(p_code);
  v_title text := btrim(p_title);
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'an entry is added on the screen' using errcode = 'insufficient_privilege';
  end if;
  if public.access_level(p_project_id) is distinct from 'external' then
    raise exception 'only a design office adds its own entries' using errcode = 'insufficient_privilege';
  end if;
  v_party := public.my_party(p_project_id);
  if v_party is null or p_work_package_id is null
     or not public.in_scope(p_project_id, p_work_package_id) then
    raise exception 'not a work package of your design office' using errcode = 'AR280';
  end if;
  if p_kind not in ('drawing', 'calculation_note', 'datasheet', 'method_statement', 'other') then
    raise exception 'a design office adds a drawing, a note, a datasheet, a method statement or another document'
      using errcode = 'invalid_parameter_value';
  end if;
  if v_code is null or not public.clean_label(v_code, 200)
     or v_title is null or char_length(v_title) not between 1 and 500 then
    raise exception 'a code and a title are named' using errcode = 'invalid_parameter_value';
  end if;
  -- The index as the deposit checks it, when the screen names it before storing the file.
  if p_index is not null and not public.clean_label(btrim(p_index), 50) then
    raise exception 'an index is named' using errcode = 'invalid_parameter_value';
  end if;
  if public.design_office_additions_used(p_project_id, v_party) >= 50 then
    raise exception 'the day''s additions are used up' using errcode = 'AR281';
  end if;
  return v_party;
end;
$$;

create function public.add_design_office_entry(p_project_id uuid, p_work_package_id uuid,
  p_code text, p_title text, p_kind public.register_kind, p_index text, p_file_name text,
  p_sha256 text, p_byte_size bigint)
returns table (entry_id uuid, file_id uuid, code_taken boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_party uuid;
  v_entry uuid;
  v_code text := btrim(p_code);
  v_title text := btrim(p_title);
begin
  perform public.require_aal2();
  v_party := public.check_design_office_addition(p_project_id, p_work_package_id, v_code,
    v_title, p_kind, p_index);
  perform public.lock_project_access(p_project_id);
  -- Counted again under the project's lock: two requests at once never pass the limit.
  if public.design_office_additions_used(p_project_id, v_party) >= 50 then
    raise exception 'the day''s additions are used up' using errcode = 'AR281';
  end if;
  -- Taken by an entry, or by a submission recorded without one (a return imported for a code):
  -- answered, recorded and counted, never raised, so the attempt counts.
  if exists (select 1 from public.register_entry e
             where e.project_id = p_project_id and e.code = v_code)
     or exists (select 1 from public.submission s
                where s.project_id = p_project_id and s.document_code = v_code) then
    insert into public.register_entry_code_refusal (project_id, party_id)
    values (p_project_id, v_party);
    return query select null::uuid, null::uuid, true;
    return;
  end if;
  insert into public.register_entry (project_id, work_package_id, code, title, kind)
  values (p_project_id, p_work_package_id, v_code, v_title, p_kind)
  returning id into v_entry;
  insert into public.register_entry_party (project_id, entry_id, party_id)
  values (p_project_id, v_entry, v_party);
  insert into public.register_entry_addition (entry_id, project_id, party_id)
  values (v_entry, p_project_id, v_party);
  return query select v_entry, public.deposit_index_file(v_entry, p_index, p_file_name, p_sha256,
    p_byte_size, null), false;
end;
$$;

/** The entries the caller's design office added on a project, with our latest decision. */
create function public.design_office_additions(p_project_id uuid)
returns table (entry_id uuid, code text, title text, kind public.register_kind,
  work_package_id uuid, added_at timestamptz, decision text, reason text, decided_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select e.id, e.code, e.title, e.kind, e.work_package_id, a.created_at, a.decision, a.reason,
    a.decided_at
  from public.register_entry_addition_current a
  join public.register_entry e on e.id = a.entry_id
  where a.project_id = p_project_id
    and public.access_level(p_project_id) = 'external'
    and a.party_id = public.my_party(p_project_id)
    and public.in_scope(p_project_id, e.work_package_id)
  order by a.created_at desc, e.id;
$$;

-- 5. Our decision ---------------------------------------------------------------------------------

/** We confirm or refuse an entry a design office added; a refusal states its reason. */
create function public.decide_added_entry(p_entry_id uuid, p_decision text, p_reason text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid := (select a.project_id from public.register_entry_addition a
    where a.entry_id = p_entry_id);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'a decision is taken on the screen' using errcode = 'insufficient_privilege';
  end if;
  if v_project is null then
    -- Said the same for an entry the caller does not read.
    raise exception 'not an entry a design office added' using errcode = 'AR283';
  end if;
  if not coalesce(public.access_level(v_project) in ('full', 'limited'), false)
     or not public.can_read_entry(p_entry_id) then
    raise exception 'not an entry a design office added' using errcode = 'AR283';
  end if;
  if not (public.owns_project(v_project)
          or public.has_role(v_project, array['change_manager']::public.project_role[])) then
    raise exception 'the owner or a change manager decides' using errcode = 'insufficient_privilege';
  end if;
  if p_decision not in ('confirmed', 'refused') then
    raise exception 'confirmed or refused' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision = 'refused' and (v_reason is null or char_length(v_reason) > 2000) then
    raise exception 'a refusal states its reason' using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_project);
  -- Against a deposit or a return recorded at the same time (both lock the entry row first).
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  -- A submitted entry is never refused; a refused entry whose code a submission took meanwhile
  -- is not taken back over it.
  if public.entry_has_submission(p_entry_id) and (p_decision = 'refused'
      or public.added_entry_decision(p_entry_id) = 'refused') then
    raise exception 'the entry''s code went on a submission' using errcode = 'AR284';
  end if;
  insert into public.register_entry_decision (project_id, entry_id, decision, reason)
  values (v_project, p_entry_id, p_decision, case when p_decision = 'refused' then v_reason end)
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. Only a confirmed entry goes on a submission ---------------------------------------------------

create function public.submission_of_confirmed_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_entry uuid;
  v_decision text;
begin
  if tg_table_name = 'submission' then
    select e.id into v_entry from public.register_entry e
    where e.project_id = new.project_id and e.code = new.document_code;
    -- Against a refusal recorded at the same time (decide_added_entry locks the row first).
    perform 1 from public.register_entry e where e.id = v_entry for share;
  else
    v_entry := new.entry_id;
  end if;
  v_decision := public.added_entry_decision(v_entry);
  if v_decision is null or v_decision = 'confirmed' then
    return new;
  end if;
  -- An entry we refused takes no further index, verification, approval or deposit; its code may
  -- still name a submission of ours or the project manager's, which is not this entry's.
  if tg_table_name = 'register_index_event' and v_decision = 'refused' then
    raise exception 'nothing is recorded on an entry we refused' using errcode = 'AR285';
  end if;
  if v_decision = 'none' then
    -- `kind` is read only on an event: a submission row has no such field.
    if tg_table_name = 'submission' then
      raise exception 'an entry a design office added goes on a submission once confirmed'
        using errcode = 'AR285';
    elsif new.kind = 'deposited' then
      raise exception 'an entry a design office added goes on a submission once confirmed'
        using errcode = 'AR285';
    end if;
  end if;
  return new;
end;
$$;
create trigger submission_of_confirmed_entry before insert on public.submission
for each row execute function public.submission_of_confirmed_entry();
create trigger submission_of_confirmed_entry before insert on public.register_index_event
for each row execute function public.submission_of_confirmed_entry();

-- 7. Reading a deposit on arrival -------------------------------------------------------------------

/**
 * The server's reading of a design office's deposit. Executed by the service role alone, after
 * the server downloaded the stored bytes, checked their digest and read them: the file is the
 * latest deposit of its index, of an external party, and not read yet. On `read`, the text is
 * imported as the execution document of the index, as `import_execution_document` does for a
 * person; the other outcomes record why it was not.
 */
create function public.read_deposit_on_arrival(p_file_id uuid, p_outcome text,
  p_reason text default null, p_fragments jsonb default '[]',
  p_source_entry_count integer default null, p_skipped_entries jsonb default '[]',
  p_language public.document_language default 'french', p_form_check jsonb default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_file public.index_file;
  v_latest uuid;
  v_work_package uuid;
  v_document uuid;
  v_same uuid;
begin
  select * into v_file from public.index_file f where f.id = p_file_id;
  if not found then
    raise exception 'no such deposit' using errcode = 'P0002';
  end if;
  -- A deposit of an external design office: its entry's producing party is not ours.
  if not exists (
    select 1 from public.party y
    where y.id = (select r.party_id from public.register_entry_party r
                  where r.entry_id = v_file.entry_id order by r.seq desc limit 1)
      and y.kind <> 'internal'
  ) then
    raise exception 'not a deposit of a design office' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.register_entry e where e.id = v_file.entry_id for no key update;
  select f.id into v_latest
  from public.index_file f join public.register_index_event v on v.id = f.event_id
  where f.entry_id = v_file.entry_id and f.index_label = v_file.index_label
  order by v.seq desc limit 1;
  if v_latest is distinct from p_file_id then
    raise exception 'not the file deposited last for index %', v_file.index_label
      using errcode = 'AR005';
  end if;
  if exists (select 1 from public.deposit_reading r
             where r.file_id = p_file_id and r.outcome in ('read', 'not_read', 'same_as_other')) then
    raise exception 'the deposit was read' using errcode = 'AR005';
  end if;
  if p_outcome = 'read' then
    select d.id into v_same from public.document d
    where d.project_id = v_file.project_id and d.sha256 = v_file.sha256;
    -- The same bytes deposited again under the same index (after a return): this index's own
    -- document, read again, as the "Read" button accepts it (R15).
    if v_same is not null and exists (
        select 1 from public.document d
        where d.id = v_same and d.type = 'execution_document'
          and d.register_entry_id = v_file.entry_id and d.index_label = v_file.index_label) then
      v_document := v_same;
    -- The bytes are another document of the project: recorded as such, never imported twice.
    elsif v_same is not null then
      p_outcome := 'same_as_other';
    else
      select e.work_package_id into v_work_package from public.register_entry e
      where e.id = v_file.entry_id;
      insert into public.document (project_id, type, file_name, sha256, storage_path, phase,
        source_entry_count, skipped_entries, language, register_entry_id, index_label)
      values (v_file.project_id, 'execution_document', v_file.file_name, v_file.sha256,
        v_file.storage_path, 'execution', p_source_entry_count,
        coalesce(p_skipped_entries, '[]'), coalesce(p_language, 'french'), v_file.entry_id,
        v_file.index_label)
      returning id into v_document;
      insert into public.fragment (project_id, document_id, ordinal, section_path, article, page,
        text, phase, sheet, row_number, cell)
      select v_file.project_id, v_document, f.ordinal, coalesce(f.section_path, '{}'), f.article,
        f.page, f.text, 'execution', f.sheet, f.row_number, f.cell
      from jsonb_to_recordset(p_fragments) as f(ordinal integer, section_path text[],
        article text, page integer, text text, sheet text, row_number integer, cell text);
      if v_work_package is not null then
        -- The link follows the deposit: it is recorded under the depositor's name, as the
        -- reading itself is recorded naming them.
        insert into public.document_work_package (project_id, document_id, work_package_id,
          created_by)
        values (v_file.project_id, v_document, v_work_package, v_file.author_id)
        on conflict do nothing;
      end if;
    end if;
  elsif p_outcome not in ('not_read', 'failed') then
    raise exception 'read, not_read or failed' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.deposit_reading (project_id, entry_id, file_id, index_label, outcome, reason,
    document_id, not_read_count, form_check, depositor_id)
  values (v_file.project_id, v_file.entry_id, p_file_id, v_file.index_label, p_outcome,
    case when p_outcome = 'not_read' then p_reason end, v_document,
    case when p_outcome = 'read' then jsonb_array_length(coalesce(p_skipped_entries, '[]')) end,
    p_form_check, v_file.author_id);
  return v_document;
end;
$$;

/**
 * The deposits of a design office the server has not read yet: the latest file of its index, with
 * no reading recorded, deposited more than two minutes ago (a reading in progress is left to
 * finish) and less than seven days ago (deposits older than this step are not read afterwards).
 * The operator's timer reads them, so a reading the process stopped before recording is resumed.
 * With a file named, that file alone and without the age bounds: our "Read" button resumes it.
 * Executed by the service role alone.
 */
create function public.arrival_readings_due(p_limit integer default 20, p_file_id uuid default null)
returns table (entry_id uuid, index_label text, file_id uuid)
language sql stable security definer set search_path = '' as $$
  select f.entry_id, f.index_label, f.id
  from public.index_file f
  join public.register_index_event v on v.id = f.event_id
  where (case when p_file_id is null
              then f.created_at between now() - interval '7 days' and now() - interval '2 minutes'
              else f.id = p_file_id end)
    and not exists (select 1 from public.deposit_reading r where r.file_id = f.id)
    and not exists (
      select 1 from public.index_file g
      join public.register_index_event w on w.id = g.event_id
      where g.entry_id = f.entry_id and g.index_label = f.index_label and w.seq > v.seq)
    and exists (
      select 1 from public.party y
      where y.id = (select r.party_id from public.register_entry_party r
                    where r.entry_id = f.entry_id order by r.seq desc limit 1)
        and y.kind <> 'internal')
  -- The latest first: the deposits someone waits for. Each one read leaves the list, whatever
  -- its outcome, so the next timer runs take the older ones.
  order by v.seq desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
create index index_file_created_idx on public.index_file (created_at);

/**
 * What a design office reads of the readings of its own deposits: per index, the latest outcome.
 * A file the server could not finish, or whose bytes are another document of the project, reads
 * as waiting for our reading: the design office learns nothing of a document it does not read.
 */
create function public.design_office_readings(p_project_id uuid)
returns table (entry_id uuid, index_label text, file_id uuid, outcome text, reason text,
  not_read_count integer, form_check jsonb, read_at timestamptz, deposit_seq bigint)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct on (r.file_id) r.entry_id, r.index_label, r.file_id,
    case when r.outcome in ('read', 'not_read') then r.outcome else 'waiting' end,
    -- Waiting tells nothing more: whether the bytes are another document of the project or the
    -- reading failed is ours to know.
    case when r.outcome in ('read', 'not_read') then r.reason end,
    case when r.outcome in ('read', 'not_read') then r.not_read_count end,
    case when r.outcome in ('read', 'not_read') then r.form_check end,
    r.created_at,
    -- The order of the deposit itself: an older file read late never passes for the latest.
    v.seq
  from public.deposit_reading r
  join public.index_file f on f.id = r.file_id
  join public.register_index_event v on v.id = f.event_id
  where r.project_id = p_project_id
    and public.access_level(p_project_id) = 'external'
    and r.entry_id in (select public.readable_entries())
  order by r.file_id, r.seq desc;
$$;

-- 8. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.entry_refused, public.added_entry_decision,
  public.entry_has_submission,
  public.add_design_office_entry, public.design_office_additions, public.decide_added_entry,
  public.submission_of_confirmed_entry, public.read_deposit_on_arrival,
  public.design_office_readings, public.design_office_additions_used,
  public.check_design_office_addition, public.arrival_readings_due
  from public, anon, authenticated, service_role;
-- The view of the register's state calls it as its reader.
grant execute on function public.entry_refused to authenticated, service_role;
grant execute on function public.add_design_office_entry, public.design_office_additions,
  public.decide_added_entry, public.design_office_readings, public.check_design_office_addition
  to authenticated;
grant execute on function public.read_deposit_on_arrival, public.arrival_readings_due
  to service_role;
