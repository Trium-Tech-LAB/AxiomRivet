-- R12b (docs/ROADMAP.md): the register of refusals.
--
-- Two kinds of refusal are made in the tool and kept here, each with a cause from a fixed list per
-- kind and a free text:
--   - index_returned: an index we return at verification or at approval (R10, R12). Written by
--     return_index, the one path of a return, in the same transaction as the return itself;
--   - remark_not_accepted: a remark of the project manager we do not accept. An explicit act of a
--     person (refuse_remark), never inferred from the sort: the remark must be sorted `reply_only`.
-- A refusal is never edited nor deleted; a mistaken one is withdrawn by a new row
-- (withdraw_refusal). Each row carries the document, its index, the work package, the party that
-- produces the document, the author and the date, as they were when it was recorded.
-- An external design office reads the returns of its own entries with their cause (R11, D6), never
-- our remarks not accepted.
-- The returns recorded before R12b are carried over with the cause `other` and their reason.
--
-- Error codes: 42501 refusal; AR005 wrong step (R10).

-- 1. Types and tables -----------------------------------------------------------------------------

create type public.refusal_kind as enum ('index_returned', 'remark_not_accepted');
-- One list per kind; `other` belongs to both. Labels live in the catalogs.
create type public.refusal_cause as enum (
  'incomplete', 'calculation_to_redo', 'contract_requirement_not_taken_up', 'remark_not_taken_up',
  'inconsistent_with_other_document', 'presentation',
  'outside_contract', 'already_answered', 'contradicted_by_contract_piece',
  'technical_basis_missing', 'request_unclear',
  'other'
);

/** Whether a cause belongs to the list of its kind. */
create function public.refusal_cause_fits(p_kind public.refusal_kind,
  p_cause public.refusal_cause) returns boolean
language sql immutable set search_path = '' as $$
  select p_cause = 'other' or case p_kind
    when 'index_returned' then p_cause in ('incomplete', 'calculation_to_redo',
      'contract_requirement_not_taken_up', 'remark_not_taken_up',
      'inconsistent_with_other_document', 'presentation')
    else p_cause in ('outside_contract', 'already_answered', 'contradicted_by_contract_piece',
      'technical_basis_missing', 'request_unclear')
  end;
$$;

create table public.refusal (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  kind public.refusal_kind not null,
  cause public.refusal_cause not null,
  note text check (note is null or char_length(btrim(note)) between 1 and 2000),
  -- The register entry of the document, when the document has one.
  entry_id uuid,
  -- index_returned: the return act. remark_not_accepted: the remark.
  event_id uuid unique references public.register_index_event (id) on delete cascade,
  comment_id uuid,
  document_code text check (document_code is null or char_length(document_code) between 1 and 500),
  index_label text check (index_label is null or char_length(index_label) between 1 and 50),
  work_package_id uuid,
  -- The party that produces the document; null when the document has no register entry.
  party_id uuid,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade,
  foreign key (work_package_id, project_id) references public.work_package (id, project_id),
  foreign key (party_id, project_id) references public.party (id, project_id),
  check (public.refusal_cause_fits(kind, cause)),
  check (cause <> 'other' or note is not null),
  check (case kind
    when 'index_returned' then event_id is not null and entry_id is not null
      and comment_id is null and index_label is not null and document_code is not null
    else comment_id is not null and event_id is null
  end),
  unique (id, project_id)
);
create index refusal_project_idx on public.refusal (project_id, seq desc);
create index refusal_entry_idx on public.refusal (entry_id);
create index refusal_comment_idx on public.refusal (comment_id);

-- A refusal recorded by mistake, withdrawn with its reason. Once.
create table public.refusal_withdrawal (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  refusal_id uuid not null unique,
  reason text not null check (char_length(btrim(reason)) between 1 and 2000),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (refusal_id, project_id) references public.refusal (id, project_id)
    on delete cascade
);

do $$
declare
  t text;
begin
  foreach t in array array['refusal', 'refusal_withdrawal'] loop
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
  end loop;
end;
$$;

-- 2. Reads. Written by the functions below only.

revoke all on public.refusal, public.refusal_withdrawal from anon, authenticated;
grant select on public.refusal, public.refusal_withdrawal to authenticated;
revoke insert, update, delete, truncate on public.refusal, public.refusal_withdrawal
  from service_role;

-- A full account reads the project; a limited one what its packages, entries and remarks allow; an
-- external design office only the returns of the entries its party produces, recorded while its
-- party produced them.
create policy refusal_select on public.refusal for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_id is null
        or work_package_id in (select public.my_listed_work_packages()))
      and (entry_id is null or entry_id in (select public.readable_entries()))
      and (comment_id is null or comment_id in (select c.id from public.comment c)))
    or (kind = 'index_returned'
      and project_id in (select public.external_projects())
      and entry_id in (select public.readable_entries())
      and party_id in (select public.my_parties())));

create policy refusal_withdrawal_select on public.refusal_withdrawal for select to authenticated
  using (refusal_id in (select r.id from public.refusal r));

-- 3. Writes -------------------------------------------------------------------------------------

/** The party producing an entry now: its latest assignment, else the contractor (R11). */
create function public.entry_party(p_entry_id uuid) returns uuid
language sql stable set search_path = '' as $$
  select coalesce(
    (select r.party_id from public.register_entry_party r
     where r.entry_id = p_entry_id order by r.seq desc limit 1),
    (select y.id from public.register_entry e
     join public.party y on y.project_id = e.project_id and y.kind = 'internal'
     where e.id = p_entry_id));
$$;

-- A cause is added to the one path of a return. Its earlier callers (record_index_event, R10) send
-- none: their return records the cause `other` with its reason.
drop function public.return_index(uuid, public.index_event_kind, text, text[]);

/**
 * Returns the current index at verification or at approval, with its cause, its reason and our
 * remarks to its producer. The one path of a return (record_index_event hands returns to it); the
 * refusal is recorded with the return.
 */
create function public.return_index(
  p_entry_id uuid,
  p_kind public.index_event_kind,
  p_reason text,
  p_remarks text[] default '{}',
  p_cause public.refusal_cause default 'other'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_state public.register_entry_state;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  if p_kind is null or p_kind not in ('verification_returned', 'approval_returned') then
    raise exception 'an index is returned at verification or at approval'
      using errcode = 'invalid_parameter_value';
  end if;
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  perform public.require_role(v_entry.project_id, case p_kind
    when 'verification_returned' then array['checker'] else array['approver']
  end::public.project_role[]);
  if p_cause is null or not public.refusal_cause_fits('index_returned', p_cause) then
    raise exception 'a returned index has a cause of its list' using errcode = 'invalid_parameter_value';
  end if;
  if cardinality(p_remarks) > 200 or exists (
    select 1 from unnest(p_remarks) r where r is null or char_length(btrim(r)) not between 1 and 4000
  ) then
    raise exception 'each remark has a text of at most 4000 characters, 200 remarks at most'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_entry.project_id);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select * into v_state from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_state.step is distinct from
     (array['verification', 'approval'])[array_position(
       array['verification_returned', 'approval_returned']::public.index_event_kind[], p_kind)] then
    raise exception 'entry % is at step %, not ready for %', p_entry_id, v_state.step, p_kind
      using errcode = 'AR005';
  end if;
  insert into public.register_index_event (project_id, entry_id, index_label, kind, reason,
    author_id)
  values (v_entry.project_id, p_entry_id, v_state.index_label, p_kind, nullif(btrim(p_reason), ''),
    auth.uid())
  returning id into v_id;
  insert into public.index_remark (project_id, entry_id, event_id, index_label, ordinal, body,
    author_id)
  select v_entry.project_id, p_entry_id, v_id, v_state.index_label, r.ordinal, btrim(r.body),
    auth.uid()
  from unnest(coalesce(p_remarks, '{}')) with ordinality as r (body, ordinal);
  insert into public.refusal (project_id, kind, cause, note, entry_id, event_id, document_code,
    index_label, work_package_id, party_id, author_id)
  values (v_entry.project_id, 'index_returned', p_cause, nullif(btrim(p_reason), ''), p_entry_id,
    v_id, v_entry.code, v_state.index_label, v_entry.work_package_id,
    public.entry_party(p_entry_id), auth.uid());
  return v_id;
end;
$$;

/**
 * A person records that we do not accept a remark of the project manager, with its cause. The
 * remark is sorted `reply_only` (a remark to rework is accepted), and has no refusal in force.
 */
create function public.refuse_remark(
  p_comment_id uuid,
  p_cause public.refusal_cause,
  p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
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
  select coalesce(nullif(btrim(v_comment.reviewed_document), ''), s.document_code),
    case when nullif(btrim(v_comment.reviewed_document), '') is null
      or btrim(v_comment.reviewed_document) = s.document_code then s.revision end
  into v_code, v_index
  from (select 1) one
  left join public.review_return rr on rr.document_id = v_comment.document_id
  left join public.submission s on s.id = rr.submission_id;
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

/** A refusal recorded by mistake is withdrawn, with its reason, by who may record its kind. */
create function public.withdraw_refusal(p_refusal_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_refusal public.refusal;
  v_id uuid;
begin
  perform public.require_aal2();
  select r.* into v_refusal from public.refusal r where r.id = p_refusal_id;
  if v_refusal.kind = 'index_returned' then
    perform public.require_scope_of('register_entry', v_refusal.entry_id);
    perform public.require_role(v_refusal.project_id,
      array['checker', 'approver']::public.project_role[]);
  else
    perform public.require_scope_of('comment', v_refusal.comment_id);
    perform public.require_role(v_refusal.project_id,
      array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'a withdrawal has its reason' using errcode = 'invalid_parameter_value';
  end if;
  -- A design office reads the withdrawals of its returns.
  perform public.lock_project_access(v_refusal.project_id);
  if exists (select 1 from public.refusal_withdrawal w where w.refusal_id = p_refusal_id) then
    raise exception 'this refusal is already withdrawn' using errcode = 'AR005';
  end if;
  insert into public.refusal_withdrawal (project_id, refusal_id, reason, author_id)
  values (v_refusal.project_id, p_refusal_id, btrim(p_reason), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- A remark with a refusal in force is not sorted to rework: the refusal is withdrawn first.
create or replace function public.sort_remarks(p_comment_ids uuid[], p_action public.remark_action)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_projects uuid[];
  v_count integer;
begin
  perform public.require_aal2();
  perform public.require_scope_of('comment', x) from unnest(p_comment_ids) x;
  select array_agg(distinct c.project_id) into v_projects
  from public.comment c where c.id = any (p_comment_ids);
  if coalesce(cardinality(v_projects), 0) <> 1
     or (select count(*) from public.comment c where c.id = any (p_comment_ids))
        <> cardinality(array(select distinct unnest(p_comment_ids))) then
    v_projects := null;
  end if;
  -- Remarks of one project, on which the caller holds a role: one refusal otherwise.
  perform public.require_role(v_projects[1],
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_action = 'rework' then
    perform 1 from public.comment c where c.id = any (p_comment_ids) order by c.id
    for no key update;
    if exists (
      select 1 from public.refusal r
      where r.comment_id = any (p_comment_ids)
        and not exists (select 1 from public.refusal_withdrawal w where w.refusal_id = r.id)
    ) then
      raise exception 'a remark not accepted is withdrawn from the refusals before its rework'
        using errcode = 'AR005';
    end if;
  end if;
  insert into public.remark_sort (project_id, comment_id, action, origin, author_id)
  select v_projects[1], c.id, p_action, 'human', auth.uid()
  from public.comment c where c.id = any (p_comment_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 4. The returns recorded before R12b, carried over with the cause `other` and their reason, by
-- their author at their date. Written after the audit trigger: each joins the audit chain.
insert into public.refusal (project_id, kind, cause, note, entry_id, event_id, document_code,
  index_label, work_package_id, party_id, author_id, created_at)
select v.project_id, 'index_returned', 'other', btrim(v.reason), v.entry_id, v.id, e.code,
  v.index_label, e.work_package_id, public.entry_party(v.entry_id), v.author_id, v.created_at
from public.register_index_event v
join public.register_entry e on e.id = v.entry_id
where v.kind in ('verification_returned', 'approval_returned')
  and not exists (select 1 from public.refusal r where r.event_id = v.id)
order by v.seq;

-- 5. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.refusal_cause_fits, public.entry_party, public.return_index,
  public.refuse_remark, public.withdraw_refusal from public, anon, authenticated;
grant execute on function public.return_index, public.refuse_remark, public.withdraw_refusal
  to authenticated;
