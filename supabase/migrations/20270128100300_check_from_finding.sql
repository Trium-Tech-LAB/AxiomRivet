-- Audit lot 5 (J5): a possible gap computed on a table of the baseline (R82) offers to create the
-- check, once a person decided the finding on a requirement that person validated (R83).
--
-- R82 computes on values nobody validated, so it gives findings, never results. Its last link was
-- missing: from a finding to a check of the studies. It goes through the existing path and adds
-- nothing to it: create_check (a deliverable, a validated requirement the rule applies to) then
-- enter_check_input for each value the finding computed on, as a proposed input citing the
-- passage the finding cites. A person validates each input as any other (decide_check_input);
-- until then the check has no result. What the finding computed is carried nowhere.
--
-- Access: an account that reads every work package (it reads the findings) with the producer
-- role (create_check and enter_check_input ask for it themselves). Error codes: 42501 refusal;
-- 22023 a finding that is not a table computation; AR119 a finding not decided on a requirement;
-- 23505 the finding already has its check on this deliverable;
-- AR120 a finding whose passages cannot be told apart per value (two values cited by the same
-- passage): the check is then created by hand; those of create_check (AR001, 23514).

create table public.baseline_finding_check (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  finding_id uuid not null,
  finding_key text not null check (finding_key ~ '^[0-9a-f]{64}$'),
  check_id uuid not null unique,
  deliverable_id uuid not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (finding_id, project_id) references public.baseline_finding (id, project_id),
  foreign key (check_id, project_id) references public.rule_check (id, project_id)
    on delete cascade,
  foreign key (deliverable_id, project_id) references public.deliverable (id, project_id)
);
-- One check per finding and deliverable: a second click creates nothing.
create unique index baseline_finding_check_key_idx
  on public.baseline_finding_check (project_id, finding_key, deliverable_id);

create trigger baseline_finding_check_refuse_update before update on public.baseline_finding_check
  for each row execute function public.refuse_update();
create trigger baseline_finding_check_refuse_delete before delete on public.baseline_finding_check
  for each row execute function public.refuse_delete();
create trigger baseline_finding_check_refuse_truncate
  before truncate on public.baseline_finding_check
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.baseline_finding_check
  for each row execute function public.audit_row();
alter table public.baseline_finding_check enable row level security;
create policy second_factor on public.baseline_finding_check as restrictive for all
  to authenticated using ((select public.require_aal2()))
  with check ((select public.require_aal2()));
-- As the findings themselves: for the accounts that read every work package.
create policy baseline_finding_check_select on public.baseline_finding_check for select
  to authenticated using (project_id in (select public.full_projects()));
revoke all on public.baseline_finding_check from anon, authenticated;
grant select on public.baseline_finding_check to authenticated;
revoke insert, update, delete, truncate on public.baseline_finding_check from service_role;
revoke all on sequence public.baseline_finding_check_seq_seq from anon, authenticated;

create function public.create_check_from_finding(p_finding_id uuid, p_deliverable_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_finding public.baseline_finding;
  v_triage public.baseline_finding_triage;
  v_requirement_id uuid;
  v_inputs integer;
  v_check_id uuid;
  v_input record;
begin
  perform public.require_aal2();
  select f.* into v_finding from public.baseline_finding f where f.id = p_finding_id;
  if v_finding.id is null
     or not public.has_role(v_finding.project_id, array['producer']::public.project_role[]) then
    raise exception 'finding not found' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_full_access(v_finding.project_id);
  if not exists (
    select 1 from public.deliverable d
    where d.id = p_deliverable_id and d.project_id = v_finding.project_id
  ) then
    raise exception 'deliverable % not found', p_deliverable_id
      using errcode = 'insufficient_privilege';
  end if;
  if v_finding.pass <> 'tables' or jsonb_typeof(v_finding.detail -> 'inputs') <> 'array' then
    raise exception 'only a computation on a table gives a check'
      using errcode = 'invalid_parameter_value';
  end if;
  if exists (
    select 1 from public.baseline_finding_check k
    where k.project_id = v_finding.project_id and k.finding_key = v_finding.finding_key
      and k.deliverable_id = p_deliverable_id
  ) then
    raise exception 'this finding already has its check on this deliverable'
      using errcode = 'unique_violation';
  end if;
  -- The latest triage of the finding, by its key as the review reads it: a decision on a
  -- requirement version its author validated on a source of the finding (the triage's guard).
  select t.* into v_triage from public.baseline_finding_triage t
  where t.project_id = v_finding.project_id and t.finding_key = v_finding.finding_key
  order by t.seq desc limit 1;
  if v_triage.status is distinct from 'decided' or v_triage.requirement_version_id is null then
    raise exception 'the finding is first decided on a validated requirement'
      using errcode = 'AR119';
  end if;
  select v.requirement_id into v_requirement_id from public.requirement_version v
  where v.id = v_triage.requirement_version_id;
  -- One cited passage per value, in the order of the values: what the review wrote, unless two
  -- values shared a passage (kept once), which leaves no way to tell which passage is whose.
  v_inputs := jsonb_array_length(v_finding.detail -> 'inputs');
  if v_inputs = 0 or v_inputs <> (
    select count(*) from public.baseline_finding_source s
    where s.finding_id = v_finding.id and s.fragment_id is not null
  ) then
    raise exception 'the passages of this finding are not one per value: create the check by hand'
      using errcode = 'AR120';
  end if;
  -- The existing path, as the caller: each call tests the caller's role and scope again.
  v_check_id := public.create_check(p_deliverable_id, v_requirement_id,
    (v_finding.detail ->> 'rule')::public.check_rule, left(btrim(v_finding.object_key), 200));
  for v_input in
    select i.value ->> 'name' as name, i.value ->> 'value' as value, i.value ->> 'unit' as unit,
      s.fragment_id, s.passage
    from jsonb_array_elements(v_finding.detail -> 'inputs') with ordinality as i (value, n)
    join public.baseline_finding_source s
      on s.finding_id = v_finding.id and s.ordinal = i.n - 1
    order by i.n
  loop
    perform public.enter_check_input(v_check_id, v_input.name, v_input.value, v_input.unit,
      'passage', v_input.fragment_id, v_input.passage);
  end loop;
  if (select count(*) from public.check_input c where c.check_id = v_check_id) <> v_inputs then
    raise exception 'the passages of this finding are not one per value: create the check by hand'
      using errcode = 'AR120';
  end if;
  insert into public.baseline_finding_check (project_id, finding_id, finding_key, check_id,
    deliverable_id, author_id)
  values (v_finding.project_id, v_finding.id, v_finding.finding_key, v_check_id,
    p_deliverable_id, auth.uid());
  return v_check_id;
end;
$$;

revoke execute on function public.create_check_from_finding from public, anon, authenticated;
grant execute on function public.create_check_from_finding to authenticated;
