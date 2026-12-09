-- Audit lot 4b (J11), part 1: a returned file may answer several documents.
--
-- A review sheet often lists the remarks of several documents. Until now a file was the return of
-- one index of one document (`unique (document_id)`): its remarks about the other documents hung
-- on that one entry, and could never reach the entry or the design office they were about. A
-- return is now one (file, index of a document) pair, and each remark of the file is held by
-- exactly one of the file's returns:
--
--   - the return of the document it names (trimmed, whatever the case), when the file returns it:
--     the remark is about that return's document;
--   - otherwise the file's first return: about its document when the remark names none, and only
--     held there (never sent to its design office, never read by it) when it names a document
--     the file does not return. That is where every remark of a file was before this migration,
--     so a file returned for one document reads exactly as it did.
--
-- A remark moves in one case only: the file is attached to the document it names. Every reader
-- that joined a return to "the remarks of its file" now reads `return_remark`.

-- 1. One return per (file, index); a file returns one index of a document code. ------------------

alter table public.review_return drop constraint review_return_document_id_key;
alter table public.review_return
  add constraint review_return_submission_document_key unique (submission_id, document_id);
create index review_return_document_idx on public.review_return (document_id);

-- Whether the return is the first one its file was attached to: a fact of the insert, set under
-- the file's lock whatever the caller writes, and never changed afterwards (insert-only table).
alter table public.review_return add column first_of_file boolean not null default true;
create unique index review_return_first_of_file
  on public.review_return (document_id) where first_of_file;

/**
 * The key a document code is compared by: trimmed, whatever the case. Built-in functions only and
 * no `set` clause, so that the planner inlines it.
 */
create function public.code_key(p_code text) returns text
language sql immutable as $$
  select upper(nullif(btrim(p_code), ''));
$$;
revoke execute on function public.code_key from public, anon;
grant execute on function public.code_key to authenticated;

create function public.review_return_of_one_file() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_code text;
begin
  -- One attachment of a file at a time: the first one is the first for every reader.
  perform pg_advisory_xact_lock(726192, hashtext(new.document_id::text));
  select s.document_code into v_code from public.submission s where s.id = new.submission_id;
  if exists (
    select 1 from public.review_return o
    join public.submission so on so.id = o.submission_id
    where o.document_id = new.document_id and o.submission_id <> new.submission_id
      and public.code_key(so.document_code) = public.code_key(v_code)
  ) then
    raise exception 'file % is already the return of another index of this document',
      new.document_id using errcode = 'AR116';
  end if;
  new.first_of_file := not exists (
    select 1 from public.review_return o where o.document_id = new.document_id
  );
  -- A file already attached becomes the return of another document only when one of its remarks
  -- names that document: otherwise the new return would hold no remark, for ever (the table is
  -- insert-only), and an annotated PDF uploaded at the wrong entry would close its visa.
  if not new.first_of_file
     and not exists (
       select 1 from public.review_return o
       where o.document_id = new.document_id and o.submission_id = new.submission_id)
     and not exists (
       select 1 from public.comment c
       where c.document_id = new.document_id
         and public.code_key(c.reviewed_document) = public.code_key(v_code)
     ) then
    raise exception 'file % is already attached, and none of its remarks names this document',
      new.document_id using errcode = 'unique_violation';
  end if;
  return new;
end;
$$;
revoke execute on function public.review_return_of_one_file from public, anon, authenticated;
create trigger review_return_of_one_file before insert on public.review_return
  for each row execute function public.review_return_of_one_file();

/**
 * A row inserted by hand is refused on its right before the checks above say anything about the
 * file: they run before the row policy, and their refusals would tell an account that may not
 * attach a return whether a remark of the file names a document. Runs under the caller's role
 * (the import functions insert as their owner) and before the trigger above, by its name.
 */
create function public.review_return_direct_insert() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and not public.owns_project(new.project_id) then
    raise exception 'new row violates row-level security policy for table "review_return"'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.review_return_direct_insert from public, anon, authenticated;
create trigger review_return_direct_insert before insert on public.review_return
  for each row execute function public.review_return_direct_insert();

-- 2. The routing. -----------------------------------------------------------------------------

/**
 * Whether a file is the return of a document code, whatever the caller reads of its returns: the
 * routing of a remark must not depend on the reader (a limited account does not read the
 * submissions of another work package). A yes or a no about a file the caller names, for a member
 * of its project only; an external design office is answered about the files returned for its
 * own entries, the only ones whose remarks it reads. A call without an account is the server's.
 */
create function public.file_returns_code(p_document_id uuid, p_code text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
  v_level text;
begin
  perform public.require_aal2();
  -- Asked once per remark that names another document: the lookup first, on a kept plan, and
  -- the caller's place in the project only when the file does return that code.
  select o.project_id into v_project
  from public.review_return o
  join public.submission so on so.id = o.submission_id
  where o.document_id = p_document_id
    and public.code_key(so.document_code) = public.code_key(p_code)
  limit 1;
  if v_project is null then
    return false;
  end if;
  if (select auth.uid()) is null then
    return true;
  end if;
  v_level := public.access_level(v_project);
  if v_level = 'external' then
    return exists (
      select 1 from public.external_return_entries() e where e.document_id = p_document_id);
  end if;
  return v_level is not null;
end;
$$;
revoke execute on function public.file_returns_code from public, anon;
grant execute on function public.file_returns_code to authenticated;

/**
 * Each remark of a returned file with the one return that holds it. `about` says whether the
 * remark is about that return's document (it names it, or names none): only those reach the
 * document's design office. Read under the caller's own rights on returns, submissions and remarks.
 */
create view public.return_remark with (security_invoker = true) as
select r.id as return_id, r.project_id, r.submission_id, r.document_id, s.document_code,
  s.revision, c.id as comment_id,
  (n.code is null or n.code = public.code_key(s.document_code)) as about
from public.review_return r
join public.submission s on s.id = r.submission_id
join public.comment c on c.document_id = r.document_id
cross join lateral (select public.code_key(c.reviewed_document) as code) n
where case
    when n.code = public.code_key(s.document_code) then true
    when not r.first_of_file then false
    else n.code is null or not public.file_returns_code(r.document_id, n.code)
  end;
grant select on public.return_remark to authenticated;

/** The number of remarks each return holds, as the caller reads them. */
create view public.return_remark_count with (security_invoker = true) as
select m.return_id, m.project_id, count(*)::integer as remarks
from public.return_remark m group by m.return_id, m.project_id;
grant select on public.return_remark_count to authenticated;

/**
 * The return that holds each of these remarks, for an internal member of their project: a limited
 * account does not read the submission of another work package, and must still tell a remark held
 * by another document's return from its own. Identifiers only, of remarks the caller names; the
 * return's own row stays under its policy. An external design office gets nothing here: what it
 * reads of a return goes through `external_remarks`.
 */
create function public.remark_returns(p_comment_ids uuid[])
returns table (comment_id uuid, return_id uuid, about boolean)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with routed as materialized (
    select m.comment_id, m.return_id, m.about, m.project_id
    from public.return_remark m where m.comment_id = any (p_comment_ids)
  ), member as materialized (
    select p.project_id from (select distinct r.project_id from routed r) p
    where public.access_level(p.project_id) in ('full', 'limited')
  )
  select r.comment_id, r.return_id, r.about
  from routed r join member m on m.project_id = r.project_id;
$$;
revoke execute on function public.remark_returns from public, anon;
grant execute on function public.remark_returns to authenticated;

/**
 * The remarks of a file the caller reads, each with the return that holds it (null for a file
 * that is no return), in a fixed order: the readers page it.
 */
create function public.document_remark_routes(p_document_id uuid)
returns table (comment_id uuid, return_id uuid, about boolean)
language sql stable set search_path = '' as $$
  select c.id, r.return_id, r.about
  from public.comment c
  left join public.remark_returns(array(
    select x.id from public.comment x where x.document_id = p_document_id
  )) r on r.comment_id = c.id
  where c.document_id = p_document_id
  order by c.id;
$$;
revoke execute on function public.document_remark_routes from public, anon;
grant execute on function public.document_remark_routes to authenticated;

-- 3. What an external design office reads: its own returns, and the remarks about them. ---------

drop policy review_return_member_select on public.review_return;
drop function public.external_return_entries();

/** The returns of the entries an external account's party produces, in its work packages. */
create function public.external_return_entries()
returns table (return_id uuid, document_id uuid, code text, packages uuid[])
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct r.id, r.document_id, e.code, array(
      select w.work_package_id from public.member_work_package w
      where w.project_id = m.project_id and w.user_id = m.user_id
    )
  from public.party_member m
  join public.party y on y.id = m.party_id and y.kind <> 'internal'
  join public.register_entry e on e.project_id = m.project_id
  join public.submission s on s.project_id = e.project_id and s.document_code = e.code
  join public.review_return r on r.submission_id = s.id
  join public.document d on d.id = r.document_id and d.type <> 'specification'
  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and e.work_package_id in (
      select w.work_package_id from public.member_work_package w
      where w.project_id = m.project_id and w.user_id = m.user_id
    )
    and (
      select p.party_id from public.register_entry_party p
      where p.entry_id = e.id order by p.seq desc limit 1
    ) = m.party_id;
$$;
revoke execute on function public.external_return_entries from public, anon;
grant execute on function public.external_return_entries to authenticated;

-- A file may now be the return of documents of several work packages and offices. An external
-- account reads the return of its own entry, and a limited account the returns whose submission
-- it reads: the review code of another return of the same file is not theirs.
create policy review_return_member_select on public.review_return for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())
      and submission_id in (select s.id from public.submission s))
    or (project_id in (select public.external_projects())
      and id in (select r.return_id from public.external_return_entries() r)));

-- 4. The register: an entry counts the remarks its return holds. ------------------------------

create or replace view public.register_entry_state with (security_invoker = true) as
with cur as (
  select e.*, d.index_label, last.kind as last_event, dep.occurred_on as deposited_on,
    ret.id as return_id, ret.document_id as return_document_id, ret.review_code as return_code,
    public.review_code_meaning_of(e.project_id, ret.review_code) as return_meaning,
    coalesce(srt.to_sort, 0) as to_sort, coalesce(srt.rework, 0) as rework
  from public.register_entry e
  -- The current index is the latest one drafted.
  left join lateral (
    select v.index_label from public.register_index_event v
    where v.entry_id = e.id and v.kind = 'drafted' order by v.seq desc limit 1
  ) d on true
  left join lateral (
    select v.kind from public.register_index_event v
    where v.entry_id = e.id and v.index_label = d.index_label order by v.seq desc limit 1
  ) last on true
  left join lateral (
    select v.occurred_on from public.register_index_event v
    where v.entry_id = e.id and v.index_label = d.index_label and v.kind = 'deposited'
    order by v.seq desc limit 1
  ) dep on true
  left join lateral (
    select r.id, r.document_id, coalesce(entered.code, r.review_code) as review_code
    from public.submission s
    join public.review_return r on r.submission_id = s.id
    left join lateral (
      select c.code from public.review_return_code c
      where c.return_id = r.id order by c.seq desc limit 1
    ) entered on true
    where s.project_id = e.project_id and s.document_code = e.code and s.revision = d.index_label
  ) ret on true
  left join lateral (
    select count(*) filter (where x.action = 'to_sort') as to_sort,
      -- A remark that names a document the file is not attached to is never sent to the design
      -- office: sorted as rework, it opens no new index here.
      count(*) filter (where x.action = 'rework' and m.about) as rework
    from public.return_remark m
    join public.remark_sort_state x on x.comment_id = m.comment_id
    where m.return_id = ret.id
  ) srt on true
),
stepped as (
  select cur.*,
    case
      when index_label is null then 'drafting'
      when last_event in ('verification_returned', 'approval_returned') then 'drafting'
      when last_event = 'drafted' then 'verification'
      when last_event = 'verified' then 'approval'
      when last_event = 'approved' then 'deposit'
      when return_id is null then 'visa'
      when to_sort > 0 then 'sort'
      when rework > 0 or return_meaning in ('resubmit', 'refused') then 'drafting'
      -- A visa without remarks to rework ends the cycle of the entry once its code reads as
      -- accepted. A return imported without its code waits at `code` for a person to enter it.
      when return_meaning = 'accepted' then 'done'
      else 'code'
    end as step
  from cur
)
select s.id as entry_id, s.project_id, s.work_package_id, s.code, s.title, s.kind, s.planned_on,
  s.planned_source, s.created_at,
  s.index_label, s.last_event, s.step,
  case s.step
    when 'drafting' then 'design_office'
    when 'visa' then 'project_manager'
    when 'done' then null
    else 'us'
  end as holder,
  -- Drafting the index after a returned one.
  (s.step = 'drafting' and s.return_id is not null) as next_index,
  s.deposited_on, s.return_document_id, s.to_sort,
  -- The register status: the client's decision as its latest return's code states it.
  case
    when latest.id is null then 'to_do'
    when latest.return_id is null then 'in_progress'
    when public.review_code_meaning_of(s.project_id, latest.review_code) = 'accepted'
      then 'validated'
    else 'in_progress'
  end::public.register_status as derived_status,
  case
    when latest.id is null then 'no_submission'
    when latest.return_id is null then 'awaiting_return'
    when latest.review_code is null then 'no_code'
    else coalesce(public.review_code_meaning_of(s.project_id, latest.review_code)::text,
      'code_not_mapped')
  end as derived_reason,
  latest.revision as latest_revision,
  latest.review_code as latest_code,
  rec.status as recorded_status,
  rec.reason as recorded_reason,
  rec.created_by as recorded_by,
  pin.position as pinned_position,
  pin.reason as pin_reason,
  pin.created_by as pinned_by,
  -- Ranking criterion 4: rework remarks on the latest returned revision.
  rw.rework as open_rework,
  -- The return of the current index: its file may be the return of other documents too.
  s.return_id
from stepped s
-- Natural order of indices: shorter first (B before AA, 9 before 10), then the text.
left join lateral (
  select x.id, x.revision, r.id as return_id,
    coalesce(entered.code, r.review_code) as review_code
  from public.submission x
  left join public.review_return r on r.submission_id = x.id
  left join lateral (
    select c.code from public.review_return_code c
    where c.return_id = r.id order by c.seq desc limit 1
  ) entered on true
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) latest on true
left join lateral (
  select r.id from public.submission x
  join public.review_return r on r.submission_id = x.id
  where x.project_id = s.project_id and x.document_code = s.code
  order by char_length(x.revision) desc, x.revision collate "C" desc limit 1
) returned on true
left join lateral (
  select count(*) as rework from public.return_remark m
  join public.remark_sort_state x on x.comment_id = m.comment_id
  where m.return_id = returned.id and m.about and x.action = 'rework'
) rw on true
left join lateral (
  select r.status, r.reason, r.created_by from public.register_status_record r
  where r.entry_id = s.id order by r.seq desc limit 1
) rec on true
left join lateral (
  select p.position, p.reason, p.created_by from public.register_pin p
  where p.entry_id = s.id order by p.seq desc limit 1
) pin on true;

create or replace view public.remark_theme_member with (security_invoker = true) as
  select a.theme_id, c.id as comment_id, c.project_id, c.original_text, c.created_at,
    c.project_id::text || '|' || coalesce(r.document_code, c.document_id::text) as deliverable,
    w.trade, m.label as project_manager
  from public.remark_theme_current a
  join public.comment c on c.id = a.comment_id
  left join public.return_remark r on r.comment_id = c.id
  left join public.work_package w on w.id = c.work_package_id
  left join public.project_manager_current m on m.project_id = c.project_id;

-- 5. The readers of "the remarks of a return", each through the routing. ------------------------
-- Those that send a remark to a design office, or let it read one, keep to the remarks about the
-- return's document (`about`); the others read every remark the return holds, as before.

-- The remarks an external account reads: those about a return of an entry its party produces, in
-- its work packages. A remark held by another document's return, or one its own return only holds
-- because it names a document the file does not return, is not its own.
create or replace function public.external_remarks()
returns setof uuid
language sql
stable security definer
set search_path = ''
as $$
  select public.require_aal2();
  select c.id
  from public.external_return_entries() r
  join public.return_remark m on m.return_id = r.return_id and m.about
  join public.comment c on c.id = m.comment_id
  where c.work_package_id is null or c.work_package_id = any (r.packages);
$$;

-- The returned files an external account reads whole: those of which it reads every remark,
-- whichever of its entries each one is routed to.
create or replace function public.external_returns()
returns setof uuid
language sql
stable security definer
set search_path = ''
as $$
  select public.require_aal2();
  select distinct r.document_id
  from public.external_return_entries() r
  where not exists (
    select 1 from public.comment c
    where c.document_id = r.document_id
      and c.id not in (select public.external_remarks())
  );
$$;

create or replace function public.party_read_list(p_party_id uuid, p_work_package_ids uuid[] default null::uuid[])
returns table (item text, id uuid, kind text, label text, work_package_ids uuid[])
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_party public.party;
  v_packages uuid[];
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_party.project_id);
  if v_party.kind = 'internal' then
    raise exception 'the contractor''s party reads by account, not by list'
      using errcode = 'AR030';
  end if;
  v_packages := coalesce(p_work_package_ids, array(
    select w.work_package_id from public.member_work_package w
    join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
    where m.party_id = p_party_id and m.revoked_at is null
  ));
  return query
  with entries as (
    select e.* from public.register_entry e
    where e.project_id = v_party.project_id and e.work_package_id = any (v_packages)
      and (select r.party_id from public.register_entry_party r
        where r.entry_id = e.id order by r.seq desc limit 1) = p_party_id
  ), returns as (
    select r.id as return_id, d.id, d.type, d.file_name, e.work_package_id
    from entries e
    join public.submission s on s.project_id = e.project_id and s.document_code = e.code
    join public.review_return r on r.submission_id = s.id
    join public.document d on d.id = r.document_id and d.type <> 'specification'
  ), remarks as (
    -- Every remark of those files, readable when it is about one of the party's returns.
    select c.id, c.ordinal, c.document_id, exists (
        select 1 from public.return_remark m
        where m.comment_id = c.id and m.about
          and m.return_id in (select r.return_id from returns r)
      ) and (c.work_package_id is null or c.work_package_id = any (v_packages)) as readable
    from public.comment c
    where c.document_id in (select r.id from returns r)
  )
  select 'document'::text, d.id, d.piece_kind::text, d.file_name,
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id and l.work_package_id = any (v_packages) order by 1)
  from public.document d
  where d.project_id = v_party.project_id
    and public.shareable_kind(d.type, d.piece_kind) and (
      (public.default_external_kind(d.type, d.piece_kind) and exists (
        select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = any (v_packages)))
      or coalesce((select s.action = 'share' from public.document_share s
        where s.document_id = d.id and s.party_id = p_party_id order by s.seq desc limit 1), false)
    )
  union
  select 'document', r.id, r.type::text, r.file_name, array[r.work_package_id]
  from returns r
  where not exists (select 1 from remarks k where k.document_id = r.id and not k.readable)
  union
  select 'comment', k.id, r.type::text, r.file_name || ' #' || k.ordinal, array[r.work_package_id]
  from remarks k
  join public.return_remark m on m.comment_id = k.id
  join returns r on r.return_id = m.return_id
  where k.readable
    and exists (select 1 from remarks x where x.document_id = k.document_id and not x.readable)
  union
  select 'register_entry', e.id, e.kind::text, e.code || ' ' || e.title, array[e.work_package_id]
  from entries e
  order by 1, 3, 4;
end;
$$;

create or replace function public.send_rework_package(p_entry_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  perform public.lock_project_access(v_entry.project_id);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  if coalesce((
    select y.kind = 'internal' from public.register_entry_party r
    join public.party y on y.id = r.party_id
    where r.entry_id = p_entry_id order by r.seq desc limit 1
  ), true) then
    raise exception 'this entry is produced by the contractor' using errcode = 'AR030';
  end if;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if not (v_state.step = 'drafting' and v_state.next_index) or exists (
    select 1 from public.rework_package k
    where k.entry_id = p_entry_id and k.return_document_id = v_state.return_document_id
  ) then
    raise exception 'entry % has no sorted return to send', p_entry_id using errcode = 'AR005';
  end if;
  insert into public.rework_package (project_id, entry_id, return_document_id, author_id)
  values (v_entry.project_id, p_entry_id, v_state.return_document_id, auth.uid())
  returning id into v_id;
  insert into public.rework_package_remark (project_id, entry_id, package_id, comment_id)
  select v_entry.project_id, p_entry_id, v_id, c.id
  from public.return_remark m
  join public.comment c on c.id = m.comment_id
  where m.return_id = v_state.return_id and m.about
    and (c.work_package_id is null or c.work_package_id = v_entry.work_package_id)
    and (
      select s.action from public.remark_sort s
      where s.comment_id = c.id and s.origin = 'human' order by s.seq desc limit 1
    ) = 'rework';
  insert into public.rework_package_impact (project_id, entry_id, package_id, comment_id, link_id,
    link_kind, impacted_entry_id)
  select v_entry.project_id, p_entry_id, v_id, d.comment_id, d.link_id, l.kind,
    d.impacted_entry_id
  from (
    select distinct on (i.comment_id, i.link_id) i.comment_id, i.link_id, i.impacted_entry_id,
      i.kept
    from public.remark_impact i
    join public.rework_package_remark r on r.package_id = v_id and r.comment_id = i.comment_id
    where i.entry_id = p_entry_id
    order by i.comment_id, i.link_id, i.seq desc
  ) d
  join public.entry_link l on l.id = d.link_id
  where d.kept
    and not exists (select 1 from public.entry_link_withdrawal w where w.link_id = d.link_id);
  return v_id;
end;
$$;

create or replace function public.remarked_entry(p_comment_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select e.id
  from public.return_remark m
  join public.register_entry e on e.project_id = m.project_id and e.code = m.document_code
  where m.comment_id = p_comment_id and m.about;
$$;

create or replace function public.flag_equipment_of_remark()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if tg_table_name = 'index_remark' then
    perform public.flag_equipment(new.entry_id, 'remark', null, null, null, new.id,
      new.author_id, new.body);
    return null;
  end if;
  for r in
    select c.id, c.original_text, e.id as entry_id
    from public.return_remark m
    join public.comment c on c.id = m.comment_id
    join public.register_entry e on e.project_id = m.project_id and e.code = m.document_code
    where m.return_id = new.id and m.about
    order by c.ordinal
  loop
    perform public.flag_equipment(r.entry_id, 'remark', null, null, r.id, null, auth.uid(),
      r.original_text);
  end loop;
  return null;
end;
$$;

create or replace function public.thread_link_in_chain()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A pair already decided can always be rejected: one of its remarks may have named a document
  -- its file was not attached to at the time, and be held by that document's return since.
  if new.decision = 'rejected' and exists (
    select 1 from public.thread_link t
    where t.from_comment_id = new.from_comment_id and t.to_comment_id = new.to_comment_id
  ) then
    return new;
  end if;
  -- Both remarks are about their return's document: one that names a document its file is not
  -- attached to is only held there, and moves the day the file is attached to that document.
  if not exists (
    select 1
    from public.return_remark mf
    join public.return_remark mt on mt.comment_id = new.to_comment_id
      and mt.project_id = new.project_id and mt.about
    where mf.comment_id = new.from_comment_id and mf.project_id = new.project_id and mf.about
      and mf.document_code = mt.document_code
      and mf.submission_id <> mt.submission_id
  ) then
    raise exception 'a thread links remarks of two revisions of one chain'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create or replace function public.remark_rule_due(p_project_id uuid, p_today date default null::date)
returns table (comment_id uuid, due_on date, source text, basis_days integer, basis_from date)
language sql
stable security definer
set search_path = ''
as $$
  select public.require_aal2();
  with rule as (
    select r.basis, r.delay_days from public.remark_due_rule r
    where r.project_id = p_project_id order by r.seq desc limit 1
  ),
  reply as (
    select d.work_package_id, d.kind, d.value
    from public.duration_resolution(p_project_id, p_today, true) d
    where d.duration = 'reply_time' and (select basis from rule) = 'calibrated'
  ),
  remarks as (
    -- The scope of the reviewed entry (its observations are counted there), else the remark's.
    select c.id, case when e.id is not null then e.work_package_id else c.work_package_id end
        as work_package_id,
      c.mapped_due_on, rr.returned_on, e.kind
    from public.comment c
    -- The return that holds the remark, and its entry.
    left join public.return_remark m on m.comment_id = c.id
    left join public.review_return rr on rr.id = m.return_id
    left join public.register_entry e on e.project_id = p_project_id
      and e.code = m.document_code
    where c.project_id = p_project_id
      and coalesce(public.access_level(p_project_id), 'external') in ('full', 'limited')
      -- The comment's read policy (comment_member_select), for the caller.
      and (c.project_id in (select public.full_projects())
        or ((c.work_package_id is null
            or c.work_package_id in (select public.my_listed_work_packages()))
          and c.document_id in (select public.readable_documents())))
  ),
  counted as (
    select c.id, c.mapped_due_on, c.returned_on,
      case (select basis from rule)
        when 'delay' then (select delay_days from rule)
        when 'calibrated' then coalesce((select x.value from reply x
            where x.work_package_id is not distinct from c.work_package_id and x.kind = c.kind),
          (select delay_days from rule))
      end as days
    from remarks c
  )
  -- As R37: under a delay rule, the date counts from the return (none without one, and none
  -- made up); otherwise the sheet's own date.
  select c.id,
    case when (select basis from rule) in ('delay', 'calibrated') then c.returned_on + c.days
      else c.mapped_due_on end,
    case when (select basis from rule) in ('delay', 'calibrated') then (select basis::text from rule)
      when c.mapped_due_on is not null then 'sheet' end,
    case when (select basis from rule) in ('delay', 'calibrated') and c.returned_on is not null
      then c.days end,
    case when (select basis from rule) in ('delay', 'calibrated') then c.returned_on end
  from counted c;
$$;

create or replace function public.decide_remark_novelty(p_comment_id uuid, p_decision novelty_decision, p_evidence jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_code text;
  v_revision text;
  v_entry uuid;
  v_returned_at timestamptz;
  v_evidence jsonb := coalesce(p_evidence, '{}');
  v_latest public.remark_novelty;
  v_id uuid;
  uuid_shape constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  perform public.require_aal2();
  v_project := public.require_remark_follower(p_comment_id);
  select s.document_code, s.revision, e.id, rr.created_at
  into v_code, v_revision, v_entry, v_returned_at
  from public.return_remark s
  join public.review_return rr on rr.id = s.return_id
  join public.register_entry e on e.project_id = s.project_id and e.code = s.document_code
  where s.comment_id = p_comment_id and s.about and e.kind <> 'drawing';
  if v_entry is null then
    raise exception 'a remark of a return of a document that is not a drawing, about it'
      using errcode = 'check_violation';
  end if;
  if p_decision = 'confirmed' then
    if jsonb_typeof(v_evidence -> 'location') is distinct from 'object'
      or coalesce(v_evidence ->> 'toIndex', '') <> v_revision
      or coalesce(v_evidence ->> 'fromIndex', '') in ('', v_revision)
      or coalesce(v_evidence -> 'documentIds' ->> 'previous', '') !~ uuid_shape
      or coalesce(v_evidence -> 'documentIds' ->> 'reviewed', '') !~ uuid_shape then
      raise exception 'a confirmation names the two indices and their texts'
        using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from public.submission s2 join public.review_return r2 on r2.submission_id = s2.id
      where s2.project_id = v_project and s2.document_code = v_code
        and s2.revision = v_evidence ->> 'fromIndex' and r2.created_at < v_returned_at
    ) or not exists (
      select 1 from public.document d
      where d.id = (v_evidence -> 'documentIds' ->> 'previous')::uuid
        and d.type = 'execution_document' and d.register_entry_id = v_entry
        and d.index_label = v_evidence ->> 'fromIndex'
    ) or not exists (
      select 1 from public.document d
      where d.id = (v_evidence -> 'documentIds' ->> 'reviewed')::uuid
        and d.type = 'execution_document' and d.register_entry_id = v_entry
        and d.index_label = v_revision
    ) then
      raise exception 'the previous index must be a return of the same document, with its text'
        using errcode = 'check_violation';
    end if;
    if exists (
      select 1 from (
        select distinct on (x.from_comment_id) x.decision from public.thread_link x
        where x.to_comment_id = p_comment_id order by x.from_comment_id, x.seq desc
      ) l where l.decision = 'confirmed'
    ) then
      raise exception 'a remark with a confirmed earlier occurrence is not new'
        using errcode = 'check_violation';
    end if;
  end if;
  select n.* into v_latest from public.remark_novelty n
  where n.comment_id = p_comment_id order by n.seq desc limit 1;
  if v_latest.id is not null and v_latest.decision = p_decision
    and v_latest.evidence = v_evidence then
    return v_latest.id;
  end if;
  insert into public.remark_novelty (project_id, comment_id, decision, evidence, decided_by)
  values (v_project, p_comment_id, p_decision, v_evidence, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.refuse_remark(p_comment_id uuid, p_cause refusal_cause, p_note text default null::text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comment public.comment;
  v_code text;
  v_index text;
  v_entry public.register_entry;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('comment', p_comment_id);
  select c.* into v_comment from public.comment c where c.id = p_comment_id;
  perform public.require_role(v_comment.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_cause is null or not public.refusal_cause_fits('remark_not_accepted', p_cause) then
    raise exception 'a remark not accepted has a cause of its list'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_cause = 'other' and nullif(btrim(p_note), '') is null then
    raise exception 'the cause `other` is explained' using errcode = 'invalid_parameter_value';
  end if;
  -- One act at a time on a remark.
  perform 1 from public.comment c where c.id = p_comment_id for no key update;
  if (select s.action from public.remark_sort s
      where s.comment_id = p_comment_id and s.origin = 'human' order by s.seq desc limit 1)
     is distinct from 'reply_only' then
    raise exception 'a remark not accepted is sorted reply_only first' using errcode = 'AR005';
  end if;
  if exists (
    select 1 from public.refusal r
    where r.comment_id = p_comment_id
      and not exists (select 1 from public.refusal_withdrawal w where w.refusal_id = r.id)
  ) then
    raise exception 'this remark is already recorded as not accepted' using errcode = 'AR005';
  end if;
  -- The remarked document: the code the sheet names, else the revision the return is attached to.
  select case when m.about then m.document_code
      else coalesce(nullif(btrim(v_comment.reviewed_document), ''), m.document_code) end,
    case when m.about then m.revision end
  into v_code, v_index
  from (select 1) one
  left join public.return_remark m on m.comment_id = p_comment_id;
  select e.* into v_entry from public.register_entry e
  where e.project_id = v_comment.project_id and e.code = v_code;
  insert into public.refusal (project_id, kind, cause, note, entry_id, comment_id, document_code,
    index_label, work_package_id, party_id, author_id)
  values (v_comment.project_id, 'remark_not_accepted', p_cause, nullif(btrim(p_note), ''),
    v_entry.id, p_comment_id, left(v_code, 500), left(v_index, 50),
    coalesce(v_comment.work_package_id, v_entry.work_package_id),
    case when v_entry.id is not null then public.entry_party(v_entry.id) end, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.assistant_sources_at(p_project_id uuid, p_as_of date, p_recorded_at timestamp with time zone, p_phases fragment_phase[] default null::fragment_phase[], p_piece_kinds piece_kind[] default null::piece_kind[], p_work_package_id uuid default null::uuid)
returns table (document_id uuid, phase fragment_phase, piece_kind piece_kind, label_number text, label_revision text, label_date date)
language sql
stable
set search_path = ''
as $$
  with docs as (
    select d.* from public.document d
    where d.project_id = p_project_id
      and d.imported_at <= p_recorded_at
      and d.phase <> 'reference'
      and (p_phases is null or d.phase = any (p_phases))
      and (p_piece_kinds is null or d.piece_kind = any (p_piece_kinds))
      and (p_work_package_id is null
        or exists (select 1 from public.document_work_package l
          where l.document_id = d.id and l.work_package_id = p_work_package_id)
        or not exists (select 1 from public.document_work_package l where l.document_id = d.id))
  ),
  baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, p_as_of, p_recorded_at) b
  ),
  current_index as (
    select distinct on (v.entry_id) v.entry_id, v.index_label, v.occurred_on
    from public.register_index_event v
    where v.project_id = p_project_id
      and v.kind = 'deposited' and v.created_at <= p_recorded_at and v.occurred_on <= p_as_of
    order by v.entry_id, v.occurred_on desc, v.seq desc
  )
  select d.id, d.phase, d.piece_kind,
    (select r.number from public.piece_reference r
      where r.document_id = d.id and r.recorded_at <= p_recorded_at order by r.seq desc limit 1),
    (select r.index_label from public.piece_reference r
      where r.document_id = d.id and r.recorded_at <= p_recorded_at order by r.seq desc limit 1),
    b.effective_on
  from docs d join baseline b on b.document_id = d.id
  where d.phase = 'contract'
  union all
  select d.id, d.phase, d.piece_kind, c.number, null, b.effective_on
  from docs d join baseline b on b.document_id = d.id
  join public.change_order c on c.document_id = d.id
  where d.phase = 'change_order'
  union all
  select d.id, d.phase, d.piece_kind, d.meeting_number, null, d.meeting_on
  from docs d
  where d.phase = 'site_meeting' and d.meeting_on is not null and d.meeting_on <= p_as_of
  union all
  select d.id, d.phase, d.piece_kind, e.code, d.index_label, x.occurred_on
  from docs d
  join current_index x on x.entry_id = d.register_entry_id and x.index_label = d.index_label
  left join public.register_entry e on e.id = d.register_entry_id
  where d.phase = 'execution'
  union all
  select d.id, d.phase, d.piece_kind, s.document_code, s.revision, r.returned_on
  from docs d
  -- One return per file, the first when the caller reads it: an account limited to one work
  -- package may read only the return of its own document.
  join lateral (
    select r.* from public.review_return r where r.document_id = d.id
    order by r.first_of_file desc, r.created_at, r.id limit 1
  ) r on true
  join public.submission s on s.id = r.submission_id
  where d.phase = 'review' and (r.returned_on is null or r.returned_on <= p_as_of);
$$;

create or replace function public.search_project_fragments(p_project_id uuid, p_query text, p_phase fragment_phase default null::fragment_phase, p_work_package_id uuid default null::uuid, p_piece_kind piece_kind default null::piece_kind, p_effective_on date default null::date, p_limit integer default 50)
returns table (id uuid, document_id uuid, file_name text, piece_kind piece_kind, piece_kind_label text, phase fragment_phase, article text, page integer, sheet text, row_number integer, text text, rank real, effective_on date, piece_index text, work_package_ids uuid[], source_code text, source_index text, review_code text, source_date date, in_force boolean)
language sql
stable
set search_path = ''
as $$
  with terms as (
    select websearch_to_tsquery('french'::regconfig, left(p_query, 500)) as fr,
      websearch_to_tsquery('english'::regconfig, left(p_query, 500)) as en
  ),
  current_baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, '9999-12-31') b
  ),
  at_date as (
    select b.document_id from public.baseline_in_force(p_project_id, p_effective_on) b
    where p_effective_on is not null
  )
  select f.id, d.id, d.file_name, d.piece_kind, d.piece_kind_label, f.phase, f.article, f.page,
    f.sheet, f.row_number, f.text,
    case d.language when 'english' then ts_rank_cd(f.search_english, terms.en)
      else ts_rank_cd(f.search, terms.fr) end,
    cb.effective_on,
    -- The index proposed when the file went through the bulk intake, if it did.
    (select i.piece_index from public.intake_file i
      where i.project_id = d.project_id and i.sha256 = d.sha256 and i.piece_index is not null
      order by i.seq desc limit 1),
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id order by l.work_package_id),
    src.code, src.idx, src.review_code, src.dated_on, cb.document_id is not null
  from public.fragment f
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  cross join terms
  left join current_baseline cb on cb.document_id = d.id
  left join lateral (
    select e.code, d.index_label as idx, null::text as review_code,
      (select max(v.occurred_on) from public.register_index_event v
        where v.entry_id = e.id and v.index_label = d.index_label and v.kind = 'deposited')
        as dated_on
    from public.register_entry e where e.id = d.register_entry_id
    union all
    select s.document_code, s.revision, r.review_code, r.returned_on
    from public.review_return r join public.submission s on s.id = r.submission_id
    where f.phase = 'review' and (
      r.id = (select m.return_id from public.return_remark m where m.comment_id = f.comment_id)
      or (f.comment_id is null and r.id = (select x.id from public.review_return x
        where x.document_id = d.id order by x.first_of_file desc, x.created_at, x.id limit 1))
      or r.id = (select p.review_return_id from public.reply p where p.id = f.reply_id))
    union all
    select d.meeting_number, null, null, d.meeting_on where d.type = 'site_minutes'
    limit 1
  ) src on true
  where f.project_id = p_project_id
    and ((d.language = 'french' and numnode(terms.fr) > 0 and f.search @@ terms.fr)
      or (d.language = 'english' and numnode(terms.en) > 0 and f.search_english @@ terms.en))
    and (p_phase is null or f.phase = p_phase)
    and (p_piece_kind is null or d.piece_kind = p_piece_kind)
    and (p_work_package_id is null
      or exists (select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = p_work_package_id)
      or not exists (select 1 from public.document_work_package l where l.document_id = d.id))
    and (p_effective_on is null
      or (f.phase in ('contract', 'change_order') and d.id in (select a.document_id from at_date a))
      or (f.phase = 'site_meeting' and d.meeting_on <= p_effective_on)
      or f.phase in ('execution', 'review'))
  order by 12 desc, d.imported_at, f.ordinal
  limit least(greatest(p_limit, 1), 100);
$$;

create or replace function public.search_project_fragments_by_ids(p_project_id uuid, p_ids uuid[], p_phase fragment_phase default null::fragment_phase, p_work_package_id uuid default null::uuid, p_piece_kind piece_kind default null::piece_kind, p_effective_on date default null::date, p_limit integer default 50)
returns table (id uuid, document_id uuid, file_name text, piece_kind piece_kind, piece_kind_label text, phase fragment_phase, article text, page integer, sheet text, row_number integer, text text, rank real, effective_on date, piece_index text, work_package_ids uuid[], source_code text, source_index text, review_code text, source_date date, in_force boolean)
language sql
stable
set search_path = ''
as $$
  with current_baseline as (
    select b.document_id, b.effective_on
    from public.baseline_in_force(p_project_id, '9999-12-31') b
  ),
  at_date as (
    select b.document_id from public.baseline_in_force(p_project_id, p_effective_on) b
    where p_effective_on is not null
  )
  select f.id, d.id, d.file_name, d.piece_kind, d.piece_kind_label, f.phase, f.article, f.page,
    f.sheet, f.row_number, f.text,
    -- The caller's order: the position in p_ids, best first, as a rank.
    (1.0 / array_position(p_ids, f.id))::real,
    cb.effective_on,
    -- The index proposed when the file went through the bulk intake, if it did.
    (select i.piece_index from public.intake_file i
      where i.project_id = d.project_id and i.sha256 = d.sha256 and i.piece_index is not null
      order by i.seq desc limit 1),
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id order by l.work_package_id),
    src.code, src.idx, src.review_code, src.dated_on, cb.document_id is not null
  from public.fragment f
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  left join current_baseline cb on cb.document_id = d.id
  left join lateral (
    select e.code, d.index_label as idx, null::text as review_code,
      (select max(v.occurred_on) from public.register_index_event v
        where v.entry_id = e.id and v.index_label = d.index_label and v.kind = 'deposited')
        as dated_on
    from public.register_entry e where e.id = d.register_entry_id
    union all
    select s.document_code, s.revision, r.review_code, r.returned_on
    from public.review_return r join public.submission s on s.id = r.submission_id
    where f.phase = 'review' and (
      r.id = (select m.return_id from public.return_remark m where m.comment_id = f.comment_id)
      or (f.comment_id is null and r.id = (select x.id from public.review_return x
        where x.document_id = d.id order by x.first_of_file desc, x.created_at, x.id limit 1))
      or r.id = (select p.review_return_id from public.reply p where p.id = f.reply_id))
    union all
    select d.meeting_number, null, null, d.meeting_on where d.type = 'site_minutes'
    limit 1
  ) src on true
  where f.project_id = p_project_id
    and f.id = any(p_ids[1:100])
    and (p_phase is null or f.phase = p_phase)
    and (p_piece_kind is null or d.piece_kind = p_piece_kind)
    and (p_work_package_id is null
      or exists (select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = p_work_package_id)
      or not exists (select 1 from public.document_work_package l where l.document_id = d.id))
    and (p_effective_on is null
      or (f.phase in ('contract', 'change_order') and d.id in (select a.document_id from at_date a))
      or (f.phase = 'site_meeting' and d.meeting_on <= p_effective_on)
      or f.phase in ('execution', 'review'))
  order by 12 desc, d.imported_at, f.ordinal
  limit least(greatest(p_limit, 1), 100);
$$;

-- A reply sheet answers one returned file, imported against one of its returns: its replies
-- attach to the remarks of that file, whichever of its returns holds them (trigger
-- `reply_link_same_return`, unchanged). A sheet returned for several documents is answered by one
-- reply sheet, and the same bytes are imported once; each chain lists the replies attached to its
-- own remarks. A limited account reads a reply through the remark it is attached to.
