-- R37a (docs/ROADMAP.md, maintainer, 2026-12-04): remarks across indices.
--
-- Two questions asked of each return, answered as candidates a person confirms, never as findings:
-- a new remark on a passage not modified since the previous index (the server proposes it from the
-- text layers of the two indices; a person confirms or rejects; only confirmed ones are counted),
-- and a remark raised again after rework (accepted at the sort for rework, sent to the design
-- office, and linked by a person's confirmed thread link to a remark of the next index).

-- 1. A person's decision on a candidate -------------------------------------------------------

create type public.novelty_decision as enum ('confirmed', 'rejected');

create table public.remark_novelty (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  comment_id uuid not null,
  decision public.novelty_decision not null,
  -- What the person saw: the indices compared, the location and its reliability, the documents.
  evidence jsonb not null check (jsonb_typeof(evidence) = 'object'
    and pg_column_size(evidence) <= 8192),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade
);
create index remark_novelty_idx on public.remark_novelty (comment_id, seq desc);

create trigger remark_novelty_person before insert on public.remark_novelty
  for each row execute function public.require_person_act();
create trigger remark_novelty_refuse_update before update on public.remark_novelty
  for each row execute function public.refuse_update();
create trigger remark_novelty_refuse_delete before delete on public.remark_novelty
  for each row execute function public.refuse_delete();
create trigger remark_novelty_refuse_truncate before truncate on public.remark_novelty
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.remark_novelty
  for each row execute function public.audit_row();
alter table public.remark_novelty enable row level security;
create policy second_factor on public.remark_novelty as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy remark_novelty_select on public.remark_novelty for select to authenticated
  using ((project_id in (select public.full_projects())
      or project_id in (select public.limited_projects()))
    and exists (select 1 from public.comment c where c.id = comment_id));
revoke all on public.remark_novelty from anon, authenticated;
revoke all on sequence public.remark_novelty_seq_seq from anon, authenticated;
grant select on public.remark_novelty to authenticated;
revoke insert, update, delete, truncate on public.remark_novelty from service_role;

/**
 * A person confirms or rejects that a remark of a return is new on a passage not modified since
 * the previous index. Only a remark of a client's return of a register entry that is not a
 * drawing, about that entry. A confirmation must carry evidence that names the previous index (a
 * return of the same chain), the reviewed index (the remark's own), and the execution documents
 * of the entry holding their texts, and the remark must have no confirmed earlier occurrence. The
 * passage comparison itself is attested by the application server, which recomputes it before
 * calling; the database cannot read a text layer. The same decision on the same evidence twice
 * in a row is recorded once.
 */
create function public.decide_remark_novelty(
  p_comment_id uuid, p_decision public.novelty_decision, p_evidence jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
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
  from public.comment c
  join public.review_return rr on rr.document_id = c.document_id
  join public.submission s on s.id = rr.submission_id
  join public.register_entry e on e.project_id = s.project_id and e.code = s.document_code
  where c.id = p_comment_id and e.kind <> 'drawing'
    and (c.reviewed_document is null
      or upper(btrim(c.reviewed_document)) = upper(btrim(s.document_code)));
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
revoke execute on function public.decide_remark_novelty from public, anon;
grant execute on function public.decide_remark_novelty to authenticated;

-- 2. Remarks raised again after rework --------------------------------------------------------

/**
 * The remarks of a project the caller reads (RLS applies) that a person accepted at the sort for
 * rework, that were sent to the design office in a rework package, and that a person linked to a
 * remark of the next return (thread link confirmed, latest decision): one row per remark, with the
 * design office of the entry when the package was sent.
 */
create function public.re_raised_remarks(p_project_id uuid)
returns table (
  comment_id uuid, entry_id uuid, party_id uuid, raised_as_id uuid, sent_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select c.id, k.entry_id,
    (select ep.party_id from public.register_entry_party ep
     where ep.entry_id = k.entry_id and ep.created_at <= k.created_at
     order by ep.seq desc limit 1),
    l.to_comment_id, k.created_at
  from public.comment c
  join public.remark_sort_state s on s.comment_id = c.id and s.action = 'rework'
  join lateral (
    select p.entry_id, p.created_at from public.rework_package_remark r
    join public.rework_package p on p.id = r.package_id
    where r.comment_id = c.id order by p.created_at limit 1
  ) k on true
  join lateral (
    -- The latest decision of each pair; a remark of a later return of the same entry.
    select d.to_comment_id from (
      select distinct on (x.to_comment_id) x.to_comment_id, x.decision
      from public.thread_link x
      where x.from_comment_id = c.id
      order by x.to_comment_id, x.seq desc
    ) d
    join public.comment t on t.id = d.to_comment_id
    join public.review_return r2 on r2.document_id = t.document_id
    join public.submission s2 on s2.id = r2.submission_id
    join public.register_entry e on e.id = k.entry_id
    where d.decision = 'confirmed' and s2.document_code = e.code
      and r2.document_id <> c.document_id and r2.created_at > k.created_at
    order by s2.created_at limit 1
  ) l on true
  where c.project_id = p_project_id
    and public.access_level(p_project_id) in ('full', 'limited');
$$;
revoke execute on function public.re_raised_remarks from public, anon;
grant execute on function public.re_raised_remarks to authenticated;

/** Counts of what a person confirmed (new remarks on unchanged passages) and of re-raised remarks. */
create function public.across_index_counts(p_project_id uuid)
returns table (new_on_unchanged bigint, re_raised bigint)
language sql stable security invoker set search_path = '' as $$
  select
    (select count(*) from public.comment c
     join lateral (
       select n.decision from public.remark_novelty n where n.comment_id = c.id
       order by n.seq desc limit 1
     ) d on d.decision = 'confirmed'
     where c.project_id = p_project_id
       -- A remark a person later linked to an earlier occurrence is no longer new.
       and not exists (
         select 1 from (
           select distinct on (x.from_comment_id) x.decision from public.thread_link x
           where x.to_comment_id = c.id order by x.from_comment_id, x.seq desc
         ) l where l.decision = 'confirmed'
       )),
    (select count(*) from public.re_raised_remarks(p_project_id));
$$;
revoke execute on function public.across_index_counts from public, anon;
grant execute on function public.across_index_counts to authenticated;

-- 3. Thread links readable by the project's internal accounts ----------------------------------

-- The revision chains (v1) let only the owner read the decided links, so a checker saw a decided
-- pair as still proposed and no re-raised remark. Read, never written, by internal accounts: a
-- limited one reads a link when it reads both remarks.
create policy thread_link_member_select on public.thread_link for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and exists (select 1 from public.comment c where c.id = from_comment_id)
      and exists (select 1 from public.comment c where c.id = to_comment_id)));
