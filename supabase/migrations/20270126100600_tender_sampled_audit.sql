-- R89b (docs/ROADMAP.md, "Tender file", R89; evals/AUDIT.md, "The tender file"): the sampled
-- audit of R5b for the findings of the tender file, drawn and reviewed only by accounts that
-- read it.
--
-- The audit of R5b is read by a project's administrators and regulatory officers, and by the
-- server's own key, which draws and reports. A regulatory officer does not read the tender file
-- unless named, and the server's own key never does. So these campaigns do not go into the
-- tables of R5b: they have tables of their own, prefixed like every table of the tender file, so
-- that the rules of R86 hold for them without a word more: closed to the server's own key, their
-- rows of the audit trail read by readers of the tender file only. A campaign of R5b never draws
-- a finding of the tender file (audit_population does not name them), and a campaign of the
-- tender file draws nothing else.
--
-- What is drawn: the findings of the two passes (R87, R88), each once. A later reading that
-- finds the same object on the same text records the finding again; it is the same result, drawn
-- where it first appeared. What a pass found nothing on is kept as counts, not as rows, so no
-- seed can draw it: this audit measures false alarms, never misses, and says so.
--
-- Error codes: 42501 not allowed or not found (one answer, in the same words), 23514 an empty
-- period.

-- 1. Who -------------------------------------------------------------------------------------------

/**
 * Whether the caller runs the sampled audit of the tender file: an administrator or a regulatory
 * officer of the project, as for every audit of R5b, who reads the tender file.
 */
create function public.audits_tender(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(
    public.account_reads_tender(p_project_id, (select auth.uid()))
    and public.account_has_role(p_project_id, (select auth.uid()),
      array['administrator', 'compliance_officer']::public.project_role[]),
    false);
$$;

-- 2. Campaigns, strata, items, verdicts ---------------------------------------------------------------

create table public.tender_sampled_audit (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  period_start timestamptz not null,
  period_end timestamptz not null,
  -- Drawn by the database, never given: a JavaScript safe integer, so that it reads back exactly.
  seed bigint not null check (seed between 0 and 9007199254740991),
  sizes jsonb not null check (jsonb_typeof(sizes) = 'object'),
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (period_end > period_start),
  unique (id, project_id)
);
create index tender_sampled_audit_project_idx
  on public.tender_sampled_audit (project_id, seq desc);

-- The population of each (subject, stratum), counted at the draw: the report never reads the
-- live population.
create table public.tender_sampled_audit_stratum (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  audit_id uuid not null,
  subject_kind public.subject_kind not null check (subject_kind = 'feature'),
  subject_key text not null,
  subject_version integer not null,
  stratum public.audit_stratum not null check (stratum in ('finding', 'other')),
  population integer not null check (population > 0),
  foreign key (audit_id, project_id) references public.tender_sampled_audit (id, project_id)
    on delete cascade,
  foreign key (subject_kind, subject_key, subject_version)
    references public.validation_subject (kind, key, version),
  unique (audit_id, subject_kind, subject_key, subject_version, stratum)
);

-- The drawn findings, in the order the reviewer sees them.
create table public.tender_sampled_audit_item (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  audit_id uuid not null,
  finding_id uuid not null,
  subject_kind public.subject_kind not null check (subject_kind = 'feature'),
  subject_key text not null,
  subject_version integer not null,
  stratum public.audit_stratum not null check (stratum in ('finding', 'other')),
  drawn_order integer not null check (drawn_order > 0),
  foreign key (audit_id, project_id) references public.tender_sampled_audit (id, project_id)
    on delete cascade,
  foreign key (finding_id, project_id) references public.tender_finding (id, project_id)
    on delete cascade,
  foreign key (subject_kind, subject_key, subject_version)
    references public.validation_subject (kind, key, version),
  unique (audit_id, drawn_order),
  unique (audit_id, finding_id),
  unique (id, project_id)
);

-- Verdicts: inserted rows, the latest (by seq) of an item wins.
create table public.tender_sampled_audit_verdict (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  item_id uuid not null,
  verdict public.audit_verdict not null,
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (item_id, project_id) references public.tender_sampled_audit_item (id, project_id)
    on delete cascade
);
create index tender_sampled_audit_verdict_item_idx
  on public.tender_sampled_audit_verdict (item_id, seq desc);

-- Insert-only, in the audit trail (whose rows of a tender table only readers of the tender file
-- read, R86), read by who runs this audit, written through the functions below, closed to the
-- server's own key.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['tender_sampled_audit', 'tender_sampled_audit_stratum',
    'tender_sampled_audit_item', 'tender_sampled_audit_verdict']
  loop
    execute format('create trigger %I before update on public.%I
      for each row execute function public.refuse_update()', v_table || '_refuse_update', v_table);
    execute format('create trigger %I before delete on public.%I
      for each row execute function public.refuse_delete()', v_table || '_refuse_delete', v_table);
    execute format('create trigger %I before truncate on public.%I
      for each statement execute function public.refuse_truncate()',
      v_table || '_refuse_truncate', v_table);
    execute format('create trigger audit after insert on public.%I
      for each row execute function public.audit_row()', v_table);
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all
      to authenticated
      using ((select public.require_aal2())) with check ((select public.require_aal2()))',
      v_table);
    execute format('create policy %I on public.%I for select to authenticated
      using (project_id in (select public.tender_projects())
        and public.audits_tender(project_id))', v_table || '_select', v_table);
    execute format('revoke all on public.%I from anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
  end loop;
end;
$$;
revoke all on sequence public.tender_sampled_audit_seq_seq,
  public.tender_sampled_audit_verdict_seq_seq from anon, authenticated, service_role;

-- 3. What is drawn ---------------------------------------------------------------------------------

/**
 * The findings of the project's enabled passes that first appeared in [start, end): of the
 * findings that share a kind, an object and a key (the same object on the same text, found again
 * by each later reading), the first one recorded. A gap is in the stratum `finding`, a line
 * listed for information in `other`. The findings are insert-only, so the recorded period
 * always gives the same population.
 */
create function public.tender_audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  finding_id uuid, subject_kind public.subject_kind, subject_key text, subject_version integer,
  stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select x.id, s.kind, s.key, s.version,
    (case when x.informative then 'other' else 'finding' end)::public.audit_stratum
  from (
    select distinct on (f.kind, f.object_key, f.finding_key)
      f.id, f.pass, f.informative, f.created_at
    from public.tender_finding f
    where f.project_id = p_project_id
    order by f.kind, f.object_key, f.finding_key, f.seq
  ) x
  join public.validation_subject s on s.kind = 'feature'
    and s.key = 'tender_' || x.pass::text and s.version = 1 and s.enabled
  where x.created_at >= p_period_start and x.created_at < p_period_end;
$$;
revoke execute on function public.tender_audit_population
  from public, anon, authenticated, service_role;

-- 4. Drawing a campaign ------------------------------------------------------------------------------

/**
 * Draws a campaign over the tender file's findings. The start defaults to the end of the
 * project's previous campaign of the tender file (the project's creation for the first one), the
 * end to now; an end in the future is cut at now. The seed is drawn by the database and nobody
 * gives one. Within each (subject, stratum), findings are ranked by SHA-256 of the seed and the
 * finding's identifier and the first ones are drawn: 15 gaps and 5 lines listed for information
 * per pass (evals/AUDIT.md).
 */
create function public.create_tender_sampled_audit(
  p_project_id uuid,
  p_period_start timestamptz default null,
  p_period_end timestamptz default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_sizes constant jsonb := '{"finding": 15, "other": 5}';
  v_seed bigint;
  v_start timestamptz;
  v_end timestamptz;
  v_id uuid;
begin
  perform public.require_aal2();
  if p_project_id is null or not public.audits_tender(p_project_id) then
    raise exception 'campaign not found' using errcode = 'insufficient_privilege';
  end if;
  -- With the lock of the readings: no reading is recorded while the sample is drawn.
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || p_project_id::text, 0));
  v_end := least(coalesce(p_period_end, now()), now());
  -- 52 random bits of a version 4 UUID (its last 13 hex digits).
  v_seed := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 20, 13))::bit(52)::bigint;
  v_start := coalesce(p_period_start,
    (select a.period_end from public.tender_sampled_audit a where a.project_id = p_project_id
     order by a.seq desc limit 1),
    (select p.created_at from public.project p where p.id = p_project_id));
  insert into public.tender_sampled_audit (project_id, period_start, period_end, seed, sizes,
    created_by)
  values (p_project_id, v_start, v_end, v_seed, v_sizes, auth.uid())
  returning id into v_id;
  with population as (
    select p.*, sha256(convert_to(v_seed::text || ':' || p.finding_id::text, 'UTF8')) as draw_key
    from public.tender_audit_population(p_project_id, v_start, v_end) p
  ), strata as (
    insert into public.tender_sampled_audit_stratum (project_id, audit_id, subject_kind,
      subject_key, subject_version, stratum, population)
    select p_project_id, v_id, x.subject_kind, x.subject_key, x.subject_version, x.stratum,
      count(*)
    from population x
    group by x.subject_kind, x.subject_key, x.subject_version, x.stratum
  )
  insert into public.tender_sampled_audit_item (project_id, audit_id, finding_id, subject_kind,
    subject_key, subject_version, stratum, drawn_order)
  select p_project_id, v_id, d.finding_id, d.subject_kind, d.subject_key, d.subject_version,
    d.stratum, row_number() over (order by d.draw_key)
  from (
    select x.*, row_number() over (
        partition by x.subject_kind, x.subject_key, x.subject_version, x.stratum
        order by x.draw_key
      ) as rank
    from population x
  ) d
  where d.rank <= (v_sizes ->> d.stratum::text)::integer;
  return v_id;
end;
$$;

-- 5. A person's verdict ------------------------------------------------------------------------------

/**
 * Records a verdict on a drawn finding. An unknown item and an item of a campaign the caller
 * does not run are refused alike, in the same words.
 */
create function public.record_tender_sampled_audit_verdict(
  p_item_id uuid, p_verdict public.audit_verdict
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select i.project_id into v_project
  from public.tender_sampled_audit_item i where i.id = p_item_id;
  if v_project is null or not public.audits_tender(v_project) then
    raise exception 'item not found' using errcode = 'insufficient_privilege';
  end if;
  if p_verdict is null then
    raise exception 'a verdict' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.tender_sampled_audit_verdict (project_id, item_id, verdict, author_id)
  values (v_project, p_item_id, p_verdict, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. Counts ------------------------------------------------------------------------------------------

/**
 * Counts only, per subject and stratum, in the shape of sampled_audit_report: the population
 * counted at the draw, the items drawn, reviewed, each latest verdict, and the items whose
 * verdict was recorded more than once.
 */
create function public.tender_sampled_audit_report(p_audit_id uuid)
returns table (
  subject_kind public.subject_kind, subject_key text, subject_version integer,
  stratum public.audit_stratum, population bigint, drawn bigint, reviewed bigint, agreed bigint,
  wrong bigint, missed bigint, revised bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  perform public.require_aal2();
  select a.project_id into v_project from public.tender_sampled_audit a where a.id = p_audit_id;
  if v_project is null or not public.audits_tender(v_project) then
    raise exception 'campaign not found' using errcode = 'insufficient_privilege';
  end if;
  return query
  select s.subject_kind, s.subject_key, s.subject_version, s.stratum, s.population::bigint,
    count(i.id), count(v.verdict),
    count(*) filter (where v.verdict = 'agreed'), count(*) filter (where v.verdict = 'wrong'),
    count(*) filter (where v.verdict = 'missed'), count(*) filter (where v.n > 1)
  from public.tender_sampled_audit_stratum s
  left join public.tender_sampled_audit_item i
    on i.audit_id = s.audit_id and i.subject_kind = s.subject_kind
    and i.subject_key = s.subject_key and i.subject_version = s.subject_version
    and i.stratum = s.stratum
  left join lateral (
    select (array_agg(x.verdict order by x.seq desc))[1] as verdict, count(*) as n
    from public.tender_sampled_audit_verdict x where x.item_id = i.id
  ) v on true
  where s.audit_id = p_audit_id
  group by s.subject_kind, s.subject_key, s.subject_version, s.stratum, s.population
  order by 1, 2, 3, 4;
end;
$$;

revoke execute on function public.audits_tender, public.create_tender_sampled_audit,
  public.record_tender_sampled_audit_verdict, public.tender_sampled_audit_report
  from public, anon, authenticated, service_role;
grant execute on function public.audits_tender, public.create_tender_sampled_audit,
  public.record_tender_sampled_audit_verdict, public.tender_sampled_audit_report
  to authenticated;
