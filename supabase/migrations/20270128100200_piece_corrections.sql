-- Audit lot 5 (J3, with J1): what was recorded wrongly about a contract piece or a work package
-- can be corrected by a person, each correction an audited act with its reason.
--
-- Until now a piece could not be taken out of the baseline from a screen, a later index did not
-- replace the earlier one outside the bulk intake, a link to a work package was for ever, the kind
-- of a piece and the trade of a work package were fixed at their creation. A wrong click stayed.
--
--   replace_piece                  a later index replaces an earlier one: the earlier one leaves
--                                  the baseline, naming the piece that replaces it (as the bulk
--                                  intake does), and the revision is recorded for the orders.
--   unlink_document_work_package   a piece is detached from a work package.
--   correct_piece_kind             the kind of a piece read as text is corrected.
--   correct_work_package_trade     the trade of a work package is corrected.
--
-- Taking a piece out of the baseline, or back into it, is record_baseline_entry: it existed, and
-- now has its screen.
--
-- Access. Each one is for an administrator or a change manager who reads every work package, as
-- the acts they correct are. What a correction changes for the readers is stated, and where it
-- gives a reading to someone it is confirmed first:
--   - detaching the last work package of a piece makes it common to every internal account of the
--     project (an unlinked piece is): refused until confirmed (AR117);
--   - a kind an external party reads by default, given to a piece linked to a work package that
--     party holds, is the exposure a link shows: refused until confirmed (AR032, as a link);
--   - the trade of a work package decides which internal accounts limited to a domain read it
--     (R11, per-account trades), and whether its requirements are fire safety ones. Moving a work
--     package out of a fire safety trade lifts that mark from its requirements: it takes the
--     separation a lift takes (the account set up or ran no check of the package, AR002).
--
-- Error codes: 42501 refusal; 22023 a correction that makes no sense (same kind, another
-- project, a kind that is not read as text); AR050 a piece already replaced or out of the
-- baseline; AR032 and AR117 above; AR002 above; AR118 a work package whose inventories were read
-- under its trade keeps it; AR121 accounts limited to a domain would read the work package:
-- confirm; AR040 a check on a deliverable without work package bars smoke control; 23503 a piece an order of precedence ranks by
-- itself keeps its kind.

-- 1. A later index replaces an earlier one --------------------------------------------------------

create function public.replace_piece(
  p_document_id uuid, p_by_document_id uuid, p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.document;
  v_new public.document;
  v_latest public.baseline_entry;
  v_id uuid;
begin
  perform public.require_aal2();
  select d.* into v_old from public.document d where d.id = p_document_id;
  perform public.require_role(v_old.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_old.project_id);
  select d.* into v_new from public.document d where d.id = p_by_document_id;
  if v_new.id is null or v_new.project_id <> v_old.project_id or v_new.id = v_old.id
     or v_old.phase <> 'contract' or v_new.phase <> 'contract'
     or v_new.piece_kind is distinct from v_old.piece_kind then
    raise exception 'a piece is replaced by another piece of the same kind of the contract'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_old.project_id);
  select b.* into v_latest from public.baseline_entry b
  where b.document_id = v_old.id order by b.seq desc limit 1;
  if not coalesce(v_latest.in_baseline, false) then
    raise exception 'a piece out of the baseline is not replaced' using errcode = 'AR050';
  end if;
  if not coalesce((select b.in_baseline from public.baseline_entry b
                   where b.document_id = v_new.id order by b.seq desc limit 1), false)
     or public.piece_revised(v_new.id) then
    raise exception 'the piece that replaces is the latest index, in the baseline'
      using errcode = 'AR050';
  end if;
  -- The revision the orders read (R12): recorded once, here or from the orders screen.
  if not exists (select 1 from public.piece_revision r where r.document_id = v_old.id) then
    insert into public.piece_revision (project_id, document_id, revised_by_document_id, author_id)
    values (v_old.project_id, v_old.id, v_new.id, auth.uid());
  end if;
  insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on,
    supersedes_id, reason, superseded_by_document_id)
  values (v_old.project_id, v_old.id, false, null, v_latest.id, nullif(btrim(p_reason), ''),
    v_new.id)
  returning id into v_id;
  return v_id;
end;
$$;

-- 2. A piece detached from a work package ---------------------------------------------------------

-- The link itself is removed, so that every reader of the links (R11) follows at once; what was
-- removed, by whom and why stays here.
create table public.document_work_package_unlink (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  work_package_id uuid not null,
  -- The link removed: who had made it, and when.
  linked_by uuid not null references auth.users (id) on delete cascade,
  linked_at timestamptz not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  -- The piece became common to every internal account of the project.
  left_common boolean not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
    on delete cascade
);
create index document_work_package_unlink_document_idx
  on public.document_work_package_unlink (document_id, seq);

-- The kind a piece had, and the one a person gave it.
create table public.piece_kind_correction (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  from_kind public.piece_kind not null,
  from_label text,
  to_kind public.piece_kind not null,
  to_label text,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  check (from_kind <> to_kind or from_label is distinct from to_label)
);
create index piece_kind_correction_document_idx
  on public.piece_kind_correction (document_id, seq);

-- The trade a work package had, and the one a person gave it.
create table public.work_package_trade_change (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  work_package_id uuid not null,
  from_trade public.trade not null,
  to_trade public.trade not null,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (work_package_id, project_id) references public.work_package (id, project_id)
    on delete cascade,
  check (from_trade <> to_trade)
);
create index work_package_trade_change_package_idx
  on public.work_package_trade_change (work_package_id, seq);

do $$
declare
  t text;
begin
  foreach t in array array['document_work_package_unlink', 'piece_kind_correction',
    'work_package_trade_change'] loop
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
    -- Decisions on who reads what: for the accounts that read every work package.
    execute format('create policy %1$s_select on public.%1$s for select to authenticated
      using (project_id in (select public.full_projects()))', t);
    execute format('revoke all on public.%1$s from anon, authenticated', t);
    execute format('grant select on public.%1$s to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%1$s from service_role', t);
    execute format('revoke all on sequence public.%1$s_seq_seq from anon, authenticated', t);
  end loop;
end;
$$;

-- A link is deleted by unlink_document_work_package alone, which names it for its transaction.
create function public.document_work_package_refuse_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Rows leave with their project, as those of every insert-only table (refuse_delete).
  if exists (select 1 from public.project p where p.id = old.project_id)
     and nullif(current_setting('axiomrivet.unlink', true), '') is distinct from old.id::text then
    raise exception 'document_work_package is insert-only' using errcode = 'insufficient_privilege';
  end if;
  return old;
end;
$$;
drop trigger document_work_package_refuse_delete on public.document_work_package;
create trigger document_work_package_refuse_delete before delete on public.document_work_package
for each row execute function public.document_work_package_refuse_delete();

create function public.unlink_document_work_package(
  p_document_id uuid, p_work_package_id uuid, p_reason text, p_confirm_common boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_link public.document_work_package;
  v_last boolean;
  v_id uuid;
begin
  perform public.require_aal2();
  select l.* into v_link from public.document_work_package l
  where l.document_id = p_document_id and l.work_package_id = p_work_package_id;
  perform public.require_role(v_link.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_link.project_id);
  if nullif(btrim(p_reason), '') is null then
    raise exception 'detaching a piece from a work package takes a reason'
      using errcode = 'check_violation';
  end if;
  perform public.lock_project_access(v_link.project_id);
  -- Read again under the lock: a link made or removed at the same time is seen.
  select l.* into v_link from public.document_work_package l
  where l.document_id = p_document_id and l.work_package_id = p_work_package_id;
  if v_link.id is null then
    raise exception 'this piece is not linked to this work package'
      using errcode = 'insufficient_privilege';
  end if;
  v_last := not exists (
    select 1 from public.document_work_package l
    where l.document_id = p_document_id and l.work_package_id <> p_work_package_id);
  if v_last and not coalesce(p_confirm_common, false) then
    raise exception 'a piece linked to no work package is common to every internal account: confirm it'
      using errcode = 'AR117';
  end if;
  perform set_config('axiomrivet.unlink', v_link.id::text, true);
  delete from public.document_work_package l where l.id = v_link.id;
  perform set_config('axiomrivet.unlink', '', true);
  insert into public.document_work_package_unlink (project_id, document_id, work_package_id,
    linked_by, linked_at, reason, left_common, author_id)
  values (v_link.project_id, p_document_id, p_work_package_id, v_link.created_by,
    v_link.created_at, btrim(p_reason), v_last, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 3. The kind of a piece --------------------------------------------------------------------------

/** The kinds a correction moves between: pieces read as text, whose reading does not depend on it. */
create function public.correctable_kind(p_kind public.piece_kind) returns boolean
language sql immutable set search_path = '' as $$
  select p_kind in ('cctp', 'ccap', 'schedule', 'equipment_schedule', 'technical_note',
    'meeting_minutes', 'document_list', 'other');
$$;

/**
 * The external parties that would read a piece once it has the given kind and do not read it
 * through its links today: those holding, or invited to, one of the work packages it is linked to.
 * Empty for a caller who does not decide the links.
 */
create function public.kind_exposure(p_document_id uuid, p_kind public.piece_kind)
returns table (party_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct y.id, y.name
  from public.document d
  join public.party y on y.project_id = d.project_id and y.kind <> 'internal'
  where d.id = p_document_id
    and public.has_role(d.project_id,
      array['administrator', 'change_manager']::public.project_role[])
    and public.access_level(d.project_id) = 'full'
    and public.shareable_kind(d.type, p_kind)
    and ((
      -- A share recorded for this party, void while the kind is one never shared, holds again.
      not public.shareable_kind(d.type, d.piece_kind)
      and coalesce((
        select s.action = 'share' from public.document_share s
        where s.document_id = d.id and s.party_id = y.id order by s.seq desc limit 1), false)
    ) or (
    public.default_external_kind(d.type, p_kind)
    and not (public.shareable_kind(d.type, d.piece_kind)
      and public.default_external_kind(d.type, d.piece_kind))
    and exists (
      select 1 from public.document_work_package l
      where l.document_id = d.id and (
        exists (
          select 1 from public.party_member m
          join public.member_work_package w on w.project_id = m.project_id
            and w.user_id = m.user_id and w.work_package_id = l.work_package_id
          where m.party_id = y.id and m.revoked_at is null)
        or exists (
          select 1 from public.invitation i
          where i.party_id = y.id and i.accepted_at is null and i.withdrawn_at is null
            and i.expires_at > now() and l.work_package_id = any (i.work_package_ids))))))
  order by 2;
$$;

-- Kind and phase are set once (access rules of R11 key on them); the kind alone is corrected by
-- correct_piece_kind, which names the piece for its transaction.
create function public.document_refuse_update_kind() returns trigger
language plpgsql set search_path = '' as $$
begin
  if nullif(current_setting('axiomrivet.kind_correction', true), '') is distinct from old.id::text
     or new.type is distinct from old.type or new.phase is distinct from old.phase then
    raise exception 'document is insert-only' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
drop trigger document_refuse_update_kind on public.document;
create trigger document_refuse_update_kind
before update of type, piece_kind, piece_kind_label, phase on public.document
for each row execute function public.document_refuse_update_kind();

create function public.correct_piece_kind(
  p_document_id uuid, p_kind public.piece_kind, p_kind_label text, p_reason text,
  p_confirm_external boolean default false, p_confirmed_parties uuid[] default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_doc public.document;
  v_label text := case when p_kind = 'other' then nullif(btrim(p_kind_label), '') end;
  v_id uuid;
begin
  perform public.require_aal2();
  select d.* into v_doc from public.document d where d.id = p_document_id;
  perform public.require_role(v_doc.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_doc.project_id);
  if v_doc.type <> 'specification' or v_doc.phase <> 'contract' or p_kind is null
     or not public.correctable_kind(v_doc.piece_kind) or not public.correctable_kind(p_kind)
     or (p_kind = 'other' and v_label is null)
     or (p_kind = v_doc.piece_kind and v_label is not distinct from v_doc.piece_kind_label) then
    raise exception 'the kind of a piece read as text is corrected to another such kind'
      using errcode = 'invalid_parameter_value';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'correcting the kind of a piece takes a reason'
      using errcode = 'check_violation';
  end if;
  perform public.lock_project_access(v_doc.project_id);
  -- Read again under the lock, with the exposure a link made meanwhile would add.
  select d.* into v_doc from public.document d where d.id = p_document_id for update;
  if not coalesce(p_confirm_external, false)
     and exists (select 1 from public.kind_exposure(p_document_id, p_kind)) then
    raise exception 'an external party will read this piece: confirm what it will read'
      using errcode = 'AR032';
  end if;
  if coalesce(p_confirm_external, false) and p_confirmed_parties is not null
     and (select coalesce(array_agg(distinct x.party_id order by x.party_id), '{}')
          from public.kind_exposure(p_document_id, p_kind) x)
       is distinct from (select coalesce(array_agg(distinct c order by c), '{}')
          from unnest(p_confirmed_parties) c) then
    raise exception 'the parties that would read this piece changed: confirm them again'
      using errcode = 'AR032';
  end if;
  perform set_config('axiomrivet.kind_correction', v_doc.id::text, true);
  -- A piece an order of precedence ranks by itself keeps its kind (foreign key, 23503).
  update public.document set piece_kind = p_kind, piece_kind_label = v_label
  where id = v_doc.id;
  perform set_config('axiomrivet.kind_correction', '', true);
  insert into public.piece_kind_correction (project_id, document_id, from_kind, from_label,
    to_kind, to_label, reason, author_id)
  values (v_doc.project_id, v_doc.id, v_doc.piece_kind, v_doc.piece_kind_label, p_kind, v_label,
    btrim(p_reason), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 4. The trade of a work package ------------------------------------------------------------------

drop trigger work_package_refuse_update on public.work_package;
create trigger work_package_refuse_update before update on public.work_package
for each row execute function public.refuse_update_except('name', 'trade');

-- The trade changes through correct_work_package_trade alone: nothing else updates it, and every
-- change is in work_package_trade_change. Tested where it is written, whoever writes it.
create function public.work_package_trade_recorded() returns trigger
language plpgsql set search_path = '' as $$
begin
  if nullif(current_setting('axiomrivet.trade_correction', true), '') is distinct from old.id::text
  then
    raise exception 'the trade of a work package is corrected through correct_work_package_trade'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger work_package_trade_recorded before update of trade on public.work_package
for each row when (new.trade is distinct from old.trade)
execute function public.work_package_trade_recorded();

create function public.correct_work_package_trade(
  p_work_package_id uuid, p_trade public.trade, p_reason text,
  p_confirm_readers boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_package public.work_package;
  v_id uuid;
begin
  perform public.require_aal2();
  select w.* into v_package from public.work_package w where w.id = p_work_package_id;
  perform public.require_role(v_package.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_package.project_id);
  if nullif(btrim(p_reason), '') is null then
    raise exception 'correcting the trade of a work package takes a reason'
      using errcode = 'check_violation';
  end if;
  perform public.lock_project_access(v_package.project_id);
  select w.* into v_package from public.work_package w where w.id = p_work_package_id for update;
  if p_trade is null or p_trade = v_package.trade then
    raise exception 'the work package already has this trade'
      using errcode = 'invalid_parameter_value';
  end if;
  -- An inventory read from a note of the package belongs to its trade (smoke zones, lighting
  -- zones, correspondence rows, sprinkler rows): the trade is corrected before they are read.
  if exists (
    select 1 from public.register_entry e
    join public.document d on d.register_entry_id = e.id
    where e.work_package_id = p_work_package_id and (
      exists (select 1 from public.smoke_zone z where z.document_id = d.id)
      or exists (select 1 from public.lighting_zone z where z.document_id = d.id)
      or exists (select 1 from public.correspondence_row z where z.document_id = d.id)
      or exists (select 1 from public.sprinkler_installation_row z where z.document_id = d.id))
  ) then
    raise exception 'an inventory of this work package was read under its trade: the trade is no longer corrected'
      using errcode = 'AR118';
  end if;
  -- Into smoke control: a check on a deliverable without work package is refused in a project
  -- with smoke control (AR040), so none may be left behind by the correction.
  if p_trade = 'smoke_control' and exists (
    select 1 from public.rule_check c
    join public.deliverable d on d.id = c.deliverable_id
    where c.project_id = v_package.project_id and d.work_package_id is null
  ) then
    raise exception 'a check of this project is on a deliverable without work package: give it one before the project has smoke control'
      using errcode = 'AR040';
  end if;
  -- The trade decides which internal accounts limited to a domain read the work package (R11).
  -- Where the correction gives it to such accounts, it is confirmed first, as a link is.
  if not coalesce(p_confirm_readers, false) and exists (
    select 1 from public.party_member m
    join public.account_domain a on a.user_id = m.user_id
    where m.project_id = v_package.project_id and m.revoked_at is null
      and a.domain = public.trade_domain_of(p_trade)
      and public.domain_limited(v_package.project_id, m.user_id)
      and not exists (
        select 1 from public.account_domain b
        where b.user_id = m.user_id and b.domain = public.trade_domain_of(v_package.trade))
  ) then
    raise exception 'accounts limited to the domain of this trade will read the work package: confirm it'
      using errcode = 'AR121';
  end if;
  -- Out of a fire safety trade: its requirements lose the mark their package gave them, which is
  -- a lift of that mark on each of them: for the roles that lift a mark, with the separation a
  -- lift takes.
  if v_package.trade in ('smoke_control', 'sprinkler', 'low_current')
     and p_trade not in ('smoke_control', 'sprinkler', 'low_current')
     and not public.has_role(v_package.project_id,
       array['change_manager', 'checker', 'approver']::public.project_role[]) then
    raise exception 'a work package leaves a fire safety trade by a change manager'
      using errcode = 'AR002';
  end if;
  if v_package.trade in ('smoke_control', 'sprinkler', 'low_current')
     and p_trade not in ('smoke_control', 'sprinkler', 'low_current')
     and exists (
        -- The checks the package marks: of its requirements, and of its deliverables.
        select 1 from public.rule_check c
        left join public.requirement r on r.id = c.requirement_id
        left join public.deliverable d on d.id = c.deliverable_id
        where p_work_package_id in (r.work_package_id, d.work_package_id)
          and (c.created_by = auth.uid() or exists (
            select 1 from public.check_result x
            where x.check_id = c.id and x.actor_id = auth.uid()))) then
    raise exception 'a person who set up or ran a check of this work package does not move it out of a fire safety trade'
      using errcode = 'AR002';
  end if;
  perform set_config('axiomrivet.trade_correction', v_package.id::text, true);
  update public.work_package set trade = p_trade where id = v_package.id;
  perform set_config('axiomrivet.trade_correction', '', true);
  insert into public.work_package_trade_change (project_id, work_package_id, from_trade,
    to_trade, reason, author_id)
  values (v_package.project_id, v_package.id, v_package.trade, p_trade, btrim(p_reason),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. What reads a corrected piece ------------------------------------------------------------------

-- A piece replaced by a later index. A replacement is undone by putting the piece back into the
-- baseline after it left it (replace_piece recorded the wrong way round): the orders and a new
-- replacement then read the piece as the latest index again.
create or replace function public.piece_revised(p_document_id uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select public.require_aal2();
  select exists (
      select 1 from public.piece_revision r
      where r.document_id = p_document_id
        -- Undone when, since it was recorded, the piece left the baseline and a person put it
        -- back: a replacement recorded the wrong way round is corrected so.
        and not coalesce((
          select l.in_baseline and exists (
            select 1 from public.baseline_entry o
            where o.document_id = p_document_id and not o.in_baseline
              and o.recorded_at >= r.created_at and o.seq < l.seq)
          from public.baseline_entry l
          where l.document_id = p_document_id order by l.seq desc limit 1), false))
    or coalesce((
      select b.superseded_by_document_id is not null from public.baseline_entry b
      where b.document_id = p_document_id order by b.seq desc limit 1
    ), false);
$$;

-- The file of a piece follows the corrections of the piece: the intake's own reading rule, fixed
-- when the file was staged, no longer gives a file whose piece the account does not read.
create or replace function public.can_read_object(p_name text)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select public.require_aal2();
  select coalesce((
    select case
      when l.level is null then false
      when l.level = 'full' then true
      else exists (
          select 1 from public.document d
          where d.project_id = p.id and d.storage_path = p_name and public.can_read_document(d.id)
            and (l.level <> 'limited' or not public.holds_hidden_row(d.id))
        )
        or (l.level = 'limited' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and public.in_scope(p.id, c.work_package_id)
            and public.can_read_document(c.document_id)
        ))
        or (l.level = 'external' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and c.id in (select public.external_remarks())
        ))
        or exists (
          select 1 from public.intake_file i
          where i.project_id = p.id and p.id::text || '/' || i.sha256 = p_name
            and public.can_read_intake(p.id, i.work_package_ids)
            -- Once the file is a piece, its own readers decide (first branch): its links, and
            -- its kind, can have been corrected since the intake.
            and not exists (
              select 1 from public.document d
              where d.project_id = p.id and d.storage_path = p_name)
        )
        or exists (
          select 1 from public.index_file f
          where f.project_id = p.id and f.storage_path = p_name
            and f.entry_id in (select public.readable_entries())
        )
    end
    from public.project p
    cross join lateral (select public.access_level(p.id) as level) l
    where p.id::text = (storage.foldername(p_name))[1]
  ), false);
$$;

-- 6. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.replace_piece, public.unlink_document_work_package,
  public.correctable_kind, public.kind_exposure, public.correct_piece_kind,
  public.correct_work_package_trade, public.document_work_package_refuse_delete,
  public.document_refuse_update_kind, public.work_package_trade_recorded
  from public, anon, authenticated;
grant execute on function public.replace_piece, public.unlink_document_work_package,
  public.kind_exposure, public.correct_piece_kind, public.correct_work_package_trade
  to authenticated;

-- The orders screen and the alert on a packaged piece read the rows of piece_revision as they
-- were written: a piece whose replacement was undone stayed out of the choices of an order and
-- kept its alert. Both read the replacement as piece_revised does.

/**
 * The pieces of a project a later index replaces today, among the revisions the caller reads
 * (the reading of piece_revision itself): a replacement undone by a put-back is not listed.
 */
create function public.revised_pieces(p_project_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select r.document_id from public.piece_revision r
  where r.project_id = p_project_id
    and (r.project_id in (select public.full_projects())
      or (r.project_id in (select public.limited_projects())
        and r.document_id in (select public.readable_documents())
        and r.revised_by_document_id in (select public.readable_documents())))
    and public.piece_revised(r.document_id)
  order by r.document_id;
$$;
revoke execute on function public.revised_pieces from public, anon;
grant execute on function public.revised_pieces to authenticated;

create or replace function public.order_input_changes(p_project_id uuid)
returns table (order_id uuid, document_id uuid, file_name text, revised_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select x.order_id, x.document_id, x.file_name, x.revised_at from (
    select p.order_id, p.document_id, p.file_name, r.created_at as revised_at, o.seq
    from public.party_order_piece p
    join public.party_order o on o.id = p.order_id
    join public.piece_revision r on r.document_id = p.document_id
      and public.piece_revised(p.document_id)
    cross join lateral (select public.access_level(p_project_id) as level) l
    where p.project_id = p_project_id
      and (l.level = 'full'
        or (l.level = 'external' and o.party_id = public.my_party(p_project_id)))
    union all
    select o.id, d.id, d.file_name, s.recorded_at, o.seq
    from public.party_order o
    join public.change_order c on c.project_id = o.project_id
    join public.document d on d.id = c.document_id
    -- In force today as now recorded, but not as recorded when the order was sent (or the
    -- reverse: withdrawn since); dated by the latest status recorded after the order.
    join lateral (
      select t.recorded_at from public.change_order_status_entry t
      where t.document_id = c.document_id and t.recorded_at > o.created_at
      order by t.seq desc limit 1
    ) s on public.change_order_in_force(c.document_id, (now() at time zone 'utc')::date, now())
      is distinct from public.change_order_in_force(c.document_id,
        (now() at time zone 'utc')::date, o.created_at)
    where o.project_id = p_project_id and public.access_level(p_project_id) = 'full'
      and (not exists (select 1 from public.document_work_package w
          where w.document_id = c.document_id)
        or exists (select 1 from public.document_work_package w
          join public.party_order_entry e on e.order_id = o.id
          join public.register_entry r on r.id = e.entry_id
          where w.document_id = c.document_id and w.work_package_id = r.work_package_id))
  ) x
  order by x.seq, x.file_name;
$$;
