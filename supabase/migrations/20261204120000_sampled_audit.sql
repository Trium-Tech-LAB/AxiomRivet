-- R5b: sampled audit of results (docs/ROADMAP.md, "Continuous improvement", "Sampled audit").
-- A campaign draws, with a recorded seed, a random sample of the results of each enabled rule and
-- feature of a project over a period, stratified so that results that found no gap are drawn; a
-- reviewer marks each item agreed, wrong or missed. Sizes and strata: evals/AUDIT.md. Every row is
-- insert-only and in the audit trail; only counts leave the deployment (sampled_audit_report).
--
-- Error codes: 42501 not allowed (or not found: the two are one answer), 22023 invalid sizes.

-- What a result found: a gap or a proposal (`finding`), no gap (`no_gap`: satisfied, not shown
-- under the fire safety exception, in the contract), nothing (`not_found`: the assistant's answers
-- of R43, none yet), or neither (`other`: not verifiable, undetermined).
create type public.audit_stratum as enum ('finding', 'no_gap', 'not_found', 'other');
create type public.audit_verdict as enum ('agreed', 'wrong', 'missed');

/** The results of the project's enabled rule and feature versions created in [start, end). */
create function public.audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  result_kind public.result_kind, result_id uuid, subject_kind public.subject_kind,
  subject_key text, subject_version integer, stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select 'check_result'::public.result_kind, r.id, s.kind, s.key, s.version,
    case public.displayed_check_state(r.state::text, r.rule, r.rule_version)
      when 'violated' then 'finding' when 'possible_gap' then 'finding'
      when 'satisfied' then 'no_gap' when 'not_shown_fire_safety' then 'no_gap'
      else 'other'
    end::public.audit_stratum
  from public.check_result r
  join public.validation_subject s on s.rule = r.rule and s.version = r.rule_version and s.enabled
  where r.project_id = p_project_id
    and r.created_at >= p_period_start and r.created_at < p_period_end
  union all
  select 'assessment'::public.result_kind, a.id, s.kind, s.key, s.version,
    case a.contract_status
      when 'in_scope' then 'no_gap' when 'undetermined' then 'other' else 'finding'
    end::public.audit_stratum
  from public.assessment a
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assessment'
    and s.version = public.prompt_number(a.prompt_version) and s.enabled
  where a.project_id = p_project_id and a.origin = 'llm'
    and a.created_at >= p_period_start and a.created_at < p_period_end
  union all
  select 'requirement_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.requirement_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'requirement_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.created_at >= p_period_start and v.created_at < p_period_end;
$$;

-- 1. A campaign: its period, seed and sizes per stratum. created_by is null when the operator
--    (service role, `pnpm audit:sample`) drew it.
create table public.sampled_audit (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  period_start timestamptz not null,
  period_end timestamptz not null,
  -- A JavaScript safe integer, so that the seed reads back exactly.
  seed bigint not null check (seed between 0 and 9007199254740991),
  sizes jsonb not null check (jsonb_typeof(sizes) = 'object'),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  check (period_end > period_start),
  unique (id, project_id)
);
create index sampled_audit_project_idx on public.sampled_audit (project_id, seq desc);

-- 2. The drawn items, in the order the reviewer sees them (a shuffle of the strata).
create table public.sampled_audit_item (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  audit_id uuid not null,
  result_kind public.result_kind not null,
  result_id uuid not null,
  subject_kind public.subject_kind not null,
  subject_key text not null,
  subject_version integer not null,
  stratum public.audit_stratum not null,
  drawn_order integer not null check (drawn_order > 0),
  foreign key (audit_id, project_id) references public.sampled_audit (id, project_id)
    on delete cascade,
  foreign key (subject_kind, subject_key, subject_version)
    references public.validation_subject (kind, key, version),
  unique (audit_id, drawn_order),
  unique (audit_id, result_kind, result_id),
  unique (id, project_id)
);

-- 3. Verdicts: inserted rows, the latest (by seq) of an item wins.
create table public.sampled_audit_verdict (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  item_id uuid not null,
  verdict public.audit_verdict not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.sampled_audit_item (id, project_id)
    on delete cascade
);
create index sampled_audit_verdict_item_idx on public.sampled_audit_verdict (item_id, seq desc);

create view public.current_sampled_audit_verdict with (security_invoker = true) as
select distinct on (v.item_id) v.*
from public.sampled_audit_verdict v
order by v.item_id, v.seq desc;

/** Project administrators and compliance officers; the operator (service role) too. */
create function public.may_audit(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_project_id is not null and (
    public.has_role(p_project_id, array['administrator', 'compliance_officer']::public.project_role[])
    or ((select auth.uid()) is null and coalesce((select auth.jwt()) ->> 'role', '') = 'service_role')
  );
$$;

/**
 * Draws a campaign. Within each (subject, stratum), results are ranked by SHA-256 of the seed and
 * the result id, a seeded pseudo-random permutation, and the first `sizes[stratum]` are drawn: the
 * same seed over the same period draws the same sample. A period ending in the future is cut at
 * now, so that the recorded period and seed redraw the recorded sample.
 */
create function public.create_sampled_audit(
  p_project_id uuid,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_seed bigint default null,
  p_sizes jsonb default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_seed bigint := coalesce(p_seed, floor(random() * 9007199254740991)::bigint);
  v_sizes jsonb := coalesce(p_sizes,
    '{"finding": 10, "no_gap": 20, "not_found": 20, "other": 5}'::jsonb);
  v_end timestamptz := least(p_period_end, now());
  v_id uuid;
begin
  if not public.may_audit(p_project_id) then
    raise exception 'this action needs the administrator or compliance officer role'
      using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(v_sizes) <> 'object' or exists (
    select 1 from jsonb_each(v_sizes) e
    where e.key not in (select unnest(enum_range(null::public.audit_stratum))::text)
      or jsonb_typeof(e.value) <> 'number' or e.value::numeric <> trunc(e.value::numeric)
      or e.value::numeric not between 0 and 1000
  ) then
    raise exception 'sizes are whole numbers from 0 to 1000 per stratum'
      using errcode = 'invalid_parameter_value';
  end if;
  insert into public.sampled_audit (project_id, period_start, period_end, seed, sizes, created_by)
  values (p_project_id, p_period_start, v_end, v_seed, v_sizes, auth.uid())
  returning id into v_id;
  insert into public.sampled_audit_item (project_id, audit_id, result_kind, result_id,
    subject_kind, subject_key, subject_version, stratum, drawn_order)
  select p_project_id, v_id, d.result_kind, d.result_id, d.subject_kind, d.subject_key,
    d.subject_version, d.stratum, row_number() over (order by d.draw_key)
  from (
    select p.*, k.draw_key,
      row_number() over (
        partition by p.subject_kind, p.subject_key, p.subject_version, p.stratum
        order by k.draw_key
      ) as rank
    from public.audit_population(p_project_id, p_period_start, v_end) p
    cross join lateral (
      select sha256(convert_to(v_seed::text || ':' || p.result_id::text, 'UTF8')) as draw_key
    ) k
  ) d
  where d.rank <= coalesce((v_sizes ->> d.stratum::text)::integer, 0);
  return v_id;
end;
$$;

create function public.record_sampled_audit_verdict(
  p_item_id uuid, p_verdict public.audit_verdict
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  select i.project_id into v_project from public.sampled_audit_item i where i.id = p_item_id;
  -- A person's verdict: the operator draws and reports, never judges.
  perform public.require_role(v_project,
    array['administrator', 'compliance_officer']::public.project_role[]);
  insert into public.sampled_audit_verdict (project_id, item_id, verdict, author_id)
  values (v_project, p_item_id, p_verdict, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Counts only, per subject and stratum: results in the period, drawn, reviewed and each latest
 * verdict. No result, passage, name or file name: what may go into a MEASUREMENT document.
 */
create function public.sampled_audit_report(p_audit_id uuid)
returns table (
  subject_kind public.subject_kind, subject_key text, subject_version integer,
  stratum public.audit_stratum, population bigint, drawn bigint, reviewed bigint, agreed bigint,
  wrong bigint, missed bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_audit public.sampled_audit;
begin
  select * into v_audit from public.sampled_audit a where a.id = p_audit_id;
  if not public.may_audit(v_audit.project_id) then
    raise exception 'this action needs the administrator or compliance officer role'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  select p.subject_kind, p.subject_key, p.subject_version, p.stratum, count(*),
    count(i.id), count(v.verdict),
    count(*) filter (where v.verdict = 'agreed'), count(*) filter (where v.verdict = 'wrong'),
    count(*) filter (where v.verdict = 'missed')
  from public.audit_population(v_audit.project_id, v_audit.period_start, v_audit.period_end) p
  left join public.sampled_audit_item i
    on i.audit_id = v_audit.id and i.result_kind = p.result_kind and i.result_id = p.result_id
  left join lateral (
    select x.verdict from public.sampled_audit_verdict x where x.item_id = i.id
    order by x.seq desc limit 1
  ) v on true
  group by 1, 2, 3, 4
  order by 1, 2, 3, 4;
end;
$$;

-- 4. Insert-only, in the audit trail; rows leave only with their project.
create trigger sampled_audit_refuse_update before update on public.sampled_audit
for each row execute function public.refuse_update();
create trigger sampled_audit_refuse_delete before delete on public.sampled_audit
for each row execute function public.refuse_delete();
create trigger sampled_audit_refuse_truncate before truncate on public.sampled_audit
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.sampled_audit
for each row execute function public.audit_row();

create trigger sampled_audit_item_refuse_update before update on public.sampled_audit_item
for each row execute function public.refuse_update();
create trigger sampled_audit_item_refuse_delete before delete on public.sampled_audit_item
for each row execute function public.refuse_delete();
create trigger sampled_audit_item_refuse_truncate before truncate on public.sampled_audit_item
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.sampled_audit_item
for each row execute function public.audit_row();

create trigger sampled_audit_verdict_refuse_update before update on public.sampled_audit_verdict
for each row execute function public.refuse_update();
create trigger sampled_audit_verdict_refuse_delete before delete on public.sampled_audit_verdict
for each row execute function public.refuse_delete();
create trigger sampled_audit_verdict_refuse_truncate before truncate
on public.sampled_audit_verdict
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.sampled_audit_verdict
for each row execute function public.audit_row();

-- 5. Privileges: deny by default; reads under row-level security, writes through the functions.
revoke all on public.sampled_audit, public.sampled_audit_item, public.sampled_audit_verdict,
  public.current_sampled_audit_verdict from anon, authenticated;
revoke all on sequence public.sampled_audit_seq_seq, public.sampled_audit_verdict_seq_seq
  from anon, authenticated;
grant select on public.sampled_audit, public.sampled_audit_item, public.sampled_audit_verdict,
  public.current_sampled_audit_verdict to authenticated;
revoke insert, update, delete, truncate on public.sampled_audit, public.sampled_audit_item,
  public.sampled_audit_verdict from service_role;

alter table public.sampled_audit enable row level security;
alter table public.sampled_audit_item enable row level security;
alter table public.sampled_audit_verdict enable row level security;
create policy sampled_audit_select on public.sampled_audit for select to authenticated
  using (public.has_role(project_id,
    array['administrator', 'compliance_officer']::public.project_role[]));
create policy sampled_audit_item_select on public.sampled_audit_item for select to authenticated
  using (public.has_role(project_id,
    array['administrator', 'compliance_officer']::public.project_role[]));
create policy sampled_audit_verdict_select on public.sampled_audit_verdict for select
  to authenticated
  using (public.has_role(project_id,
    array['administrator', 'compliance_officer']::public.project_role[]));

revoke execute on function public.audit_population, public.may_audit,
  public.create_sampled_audit, public.record_sampled_audit_verdict, public.sampled_audit_report
  from public, anon;
grant execute on function public.create_sampled_audit, public.record_sampled_audit_verdict,
  public.sampled_audit_report to authenticated, service_role;
grant execute on function public.audit_population, public.may_audit to service_role;
