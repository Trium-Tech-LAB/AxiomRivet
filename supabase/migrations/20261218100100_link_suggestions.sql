-- R22a (docs/ROADMAP.md): suggested links between documents.
--
-- The server computes suggestions for R12a's links on each read, from what the caller reads
-- (src/lib/links/suggest.ts): an entry citing another's code or title, a validated value of a note
-- (R19) written with its unit on a datasheet or a schedule, a tag of a note or a schedule read on a
-- drawing (R21). Nothing of a suggestion is stored and the tool never creates a link: a person
-- confirms one through create_entry_link (origin `suggestion`), or rejects it here. A rejection
-- records the evidence it was shown, so the suggestion does not come back for the same evidence;
-- new evidence brings it back. Insert-only. Readers: as R12a's links (both ends readable); an
-- external design office reads none.

create table public.link_suggestion_rejection (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  from_entry_id uuid not null,
  to_entry_id uuid not null,
  -- The evidence keys shown: `reference:<code or title>`, `value:<number> <unit>`, `tag:<tag>`.
  evidence text[] not null check (cardinality(evidence) between 1 and 50
    and array_position(evidence, null) is null),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (from_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  foreign key (to_entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade,
  check (from_entry_id <> to_entry_id)
);
create index link_suggestion_rejection_pair_idx
  on public.link_suggestion_rejection (from_entry_id, to_entry_id);

create trigger link_suggestion_rejection_refuse_update before update
  on public.link_suggestion_rejection for each row execute function public.refuse_update();
create trigger link_suggestion_rejection_refuse_delete before delete
  on public.link_suggestion_rejection for each row execute function public.refuse_delete();
create trigger link_suggestion_rejection_refuse_truncate before truncate
  on public.link_suggestion_rejection for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.link_suggestion_rejection
  for each row execute function public.audit_row();
alter table public.link_suggestion_rejection enable row level security;
create policy second_factor on public.link_suggestion_rejection as restrictive for all
  to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));

revoke all on public.link_suggestion_rejection from anon, authenticated;
grant select on public.link_suggestion_rejection to authenticated;
revoke insert, update, delete, truncate on public.link_suggestion_rejection from service_role;
revoke all on sequence public.link_suggestion_rejection_seq_seq from anon, authenticated;

-- As entry_link: a full account reads the project, a limited one the rows whose entries it reads at
-- both ends, an external account none.
create policy link_suggestion_rejection_select on public.link_suggestion_rejection for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and from_entry_id in (select public.readable_entries())
      and to_entry_id in (select public.readable_entries())));

/**
 * A person of ours rejects a suggested link with the evidence it was shown. Writes no link: a
 * suggestion becomes a link only through create_entry_link.
 */
create function public.reject_link_suggestion(
  p_from_entry_id uuid,
  p_to_entry_id uuid,
  p_evidence text[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_from_entry_id);
  perform public.require_scope_of('register_entry', p_to_entry_id);
  select e.project_id into v_project from public.register_entry e where e.id = p_from_entry_id;
  if auth.uid() is null or public.access_level(v_project) not in ('full', 'limited') then
    raise exception 'only a person of the internal party decides on suggestions'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_project,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  if p_from_entry_id = p_to_entry_id or not exists (
    select 1 from public.register_entry e where e.id = p_to_entry_id and e.project_id = v_project
  ) or coalesce(cardinality(p_evidence), 0) not between 1 and 50 or exists (
    select 1 from unnest(p_evidence) k
    where k is null or k !~ '^(reference|value|tag):\S' or char_length(k) > 600
      or k ~ '[[:cntrl:]]'
  ) then
    raise exception 'a rejection joins two entries of one project, with the evidence shown'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.link_suggestion_rejection (project_id, from_entry_id, to_entry_id, evidence,
    author_id)
  values (v_project, p_from_entry_id, p_to_entry_id,
    (select array_agg(distinct k order by k) from unnest(p_evidence) k), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.reject_link_suggestion from public, anon, authenticated;
grant execute on function public.reject_link_suggestion to authenticated;
