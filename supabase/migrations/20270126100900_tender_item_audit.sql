-- R90b (docs/ROADMAP.md, "Tender file", R90; evals/AUDIT.md, "The tender file"): the sampled
-- audit of the offer assumptions a model proposes. "Continuous improvement" asks a sampled audit
-- of every model-based feature; R90 shipped the feature `tender_offer_items` with its label and
-- its feedback button, and this gives it its audit.
--
-- It is the audit of R89b, with the same tables, the same accounts (an administrator or a
-- regulatory officer who reads the tender file), the same period and seed nobody chooses, and
-- three more kinds of drawn result:
--   * `finding`: an item a model proposed, as the model wrote it. A person's correction of it
--     is that person's decision and is not drawn;
--   * `no_gap`: a fragment a model was sent and proposed nothing in. This is where a miss
--     hides, and a scan is a row, so it can be drawn: this subject has a rate of misses, which
--     the findings of the two passes do not have;
--   * `other`: a fragment whose answer held only items the server refused.
-- A fragment whose answer held an item the register already had from that passage (proposed by
-- an earlier scan, or entered by a person) is neither: the answer was not empty, and it added
-- nothing to judge. A fragment in which a model proposed an item is not drawn as a fragment:
-- its items are.
--
-- The subject's version is the number of the prompt version of the scan, whatever the model:
-- as in the audit of R5b, a period in which the model changed gives one rate over both. A run
-- starts only under a prompt version the validation catalog holds, written in one way
-- (`offeritems-<number>`): what a run records can always be drawn.
--
-- When: a scan and its items are recorded in one transaction, dated under the lock of the
-- register's writes (`tender_items:<project>`). A draw now takes that lock too, after the lock
-- of the readings: a scan is wholly before a draw or wholly after it.
--
-- A campaign drawn before this migration drew no item and no fragment, and what a model
-- proposed before its end is in no later period: R89b and R90 are released together (1.8), so
-- no deployment holds such a campaign.
--
-- Nothing changes for who reads: the rows are those of the tables of R89b, under their
-- policies, closed to the server's own key.

-- 1. What an item of a campaign may be ---------------------------------------------------------------

alter table public.tender_item_scan
  add constraint tender_item_scan_id_project_id_key unique (id, project_id);

alter table public.tender_sampled_audit_stratum
  drop constraint tender_sampled_audit_stratum_stratum_check,
  add constraint tender_sampled_audit_stratum_stratum_check
    check (stratum in ('finding', 'no_gap', 'other')),
  -- A pass keeps no row of what it found nothing on: `no_gap` is the offer items' only.
  add constraint tender_sampled_audit_stratum_no_gap_check
    check (stratum <> 'no_gap' or subject_key = 'tender_offer_items');

alter table public.tender_sampled_audit_item
  alter column finding_id drop not null,
  add column offer_item_id uuid,
  add column scan_id uuid,
  drop constraint tender_sampled_audit_item_stratum_check,
  add constraint tender_sampled_audit_item_stratum_check
    check (stratum in ('finding', 'no_gap', 'other')),
  add constraint tender_sampled_audit_item_offer_item_fkey
    foreign key (offer_item_id, project_id) references public.tender_item (id, project_id)
    on delete cascade,
  add constraint tender_sampled_audit_item_scan_fkey
    foreign key (scan_id, project_id) references public.tender_item_scan (id, project_id)
    on delete cascade,
  -- One drawn result, of one kind: a finding of a pass, an item a model proposed (always in
  -- `finding`), or a fragment a model was sent (never in `finding`).
  add constraint tender_sampled_audit_item_one_result_check
    check (num_nonnulls(finding_id, offer_item_id, scan_id) = 1
      and ((finding_id is null) = (subject_key = 'tender_offer_items'))
      and (offer_item_id is null or stratum = 'finding')
      and (scan_id is null or stratum in ('no_gap', 'other'))
      and (finding_id is null or stratum in ('finding', 'other'))),
  add constraint tender_sampled_audit_item_audit_id_offer_item_id_key
    unique (audit_id, offer_item_id),
  add constraint tender_sampled_audit_item_audit_id_scan_id_key unique (audit_id, scan_id);

-- 2. What is drawn ---------------------------------------------------------------------------------

drop function public.tender_audit_population(uuid, timestamptz, timestamptz);

/**
 * What a campaign of the tender file draws from, recorded in [start, end):
 *   * the findings of the project's enabled passes that first appeared then (R89b): of the
 *     findings that share a kind, an object and a key, the first one recorded, dated by the
 *     instant of its reading; a gap in `finding`, a line listed for information in `other`;
 *   * the items a model proposed, dated by the scan that recorded them, in `finding`;
 *   * the fragments a model was sent and kept nothing of, dated by their scan: in `no_gap` when
 *     its answer held nothing at all, in `other` when it held only items the server refused. A
 *     fragment whose answer held an item the register already had is in neither.
 * Exactly one of the three identifiers is set on a row.
 *
 * The subject of a finding is version 1 of its pass; the subject of an item or a fragment is
 * the feature `tender_offer_items` under the number of the scan's prompt version, when that
 * version is in the validation catalog and enabled.
 */
create function public.tender_audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  finding_id uuid, offer_item_id uuid, scan_id uuid, subject_kind public.subject_kind,
  subject_key text, subject_version integer, stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select x.id, null::uuid, null::uuid, s.kind, s.key, s.version,
    (case when x.informative then 'other' else 'finding' end)::public.audit_stratum
  from (
    select distinct on (f.kind, f.object_key, f.finding_key)
      f.id, f.pass, f.informative, f.reading_id
    from public.tender_finding f
    where f.project_id = p_project_id
    order by f.kind, f.object_key, f.finding_key, f.seq
  ) x
  join public.tender_reading r on r.id = x.reading_id
  join public.validation_subject s on s.kind = 'feature'
    and s.key = 'tender_' || x.pass::text and s.version = 1 and s.enabled
  where r.recorded_at >= p_period_start and r.recorded_at < p_period_end
  union all
  select null::uuid, i.id, null::uuid, s.kind, s.key, s.version, 'finding'::public.audit_stratum
  from public.tender_item i
  join public.tender_item_scan c on c.call_id = i.call_id
  join public.validation_subject s on s.kind = 'feature' and s.key = 'tender_offer_items'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where i.project_id = p_project_id and i.origin = 'llm'
    and c.created_at >= p_period_start and c.created_at < p_period_end
  union all
  select null::uuid, null::uuid, c.id, s.kind, s.key, s.version,
    (case c.outcome when 'none' then 'no_gap' else 'other' end)::public.audit_stratum
  from public.tender_item_scan c
  join public.validation_subject s on s.kind = 'feature' and s.key = 'tender_offer_items'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where c.project_id = p_project_id
    and c.outcome in ('none', 'refused') and c.known = 0
    and c.created_at >= p_period_start and c.created_at < p_period_end;
$$;
revoke execute on function public.tender_audit_population
  from public, anon, authenticated, service_role;

-- 3. Drawing a campaign ------------------------------------------------------------------------------

/**
 * Draws a campaign over the tender file: the findings of its passes (R89b) and what a model
 * proposed or was sent (R90b). Its period is never the caller's: it starts where the project's
 * previous campaign of the tender file ended (at the project's creation for the first one) and
 * ends at the instant of the draw, taken under the lock of the readings and the lock of the
 * register's writes, so a reading or a scan is wholly before the draw or wholly after it and a
 * result is in the population of one campaign only. The seed is drawn by the database and
 * nobody gives one. Within each (subject, stratum), results are ranked by SHA-256 of the seed
 * and the result's identifier and the first ones are drawn: 15 `finding`, 30 `no_gap`, 5
 * `other` (evals/AUDIT.md). The campaign's digest covers its period, its seed, the populations
 * and the drawn results in their order.
 */
create or replace function public.create_tender_sampled_audit(p_project_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_sizes constant jsonb := '{"finding": 15, "no_gap": 30, "other": 5}';
  v_seed bigint;
  v_start timestamptz;
  v_end timestamptz;
  v_strata jsonb;
  v_items jsonb;
  v_id uuid;
begin
  perform public.require_aal2();
  if p_project_id is null or not public.audits_tender(p_project_id) then
    raise exception 'campaign not found' using errcode = 'insufficient_privilege';
  end if;
  -- The lock of the readings, then the lock of the register's writes, always in this order
  -- (no function of the register takes the first), and the instant taken under both.
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || p_project_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('tender_items:' || p_project_id::text, 0));
  v_end := clock_timestamp();
  -- 52 random bits of a version 4 UUID (its last 13 hex digits).
  v_seed := ('x' || substr(replace(gen_random_uuid()::text, '-', ''), 20, 13))::bit(52)::bigint;
  v_start := coalesce(
    (select a.period_end from public.tender_sampled_audit a where a.project_id = p_project_id
     order by a.seq desc limit 1),
    (select p.created_at from public.project p where p.id = p_project_id));
  with population as (
    select p.*, sha256(convert_to(v_seed::text || ':'
      || coalesce(p.finding_id, p.offer_item_id, p.scan_id)::text, 'UTF8')) as draw_key
    from public.tender_audit_population(p_project_id, v_start, v_end) p
  ), ranked as (
    select x.*, row_number() over (
        partition by x.subject_kind, x.subject_key, x.subject_version, x.stratum
        order by x.draw_key
      ) as rank
    from population x
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object('key', g.subject_key,
        'version', g.subject_version, 'stratum', g.stratum, 'population', g.n)
        order by g.subject_key, g.subject_version, g.stratum), '[]'::jsonb)
     from (select x.subject_key, x.subject_version, x.stratum, count(*) as n
           from population x group by 1, 2, 3) g),
    (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'finding_id', d.finding_id, 'offer_item_id', d.offer_item_id, 'scan_id', d.scan_id,
        'key', d.subject_key, 'version', d.subject_version, 'stratum', d.stratum))
        order by d.draw_key), '[]'::jsonb)
     from ranked d where d.rank <= (v_sizes ->> d.stratum::text)::integer)
  into v_strata, v_items;
  insert into public.tender_sampled_audit (project_id, period_start, period_end, seed, sizes,
    content_digest, created_by)
  values (p_project_id, v_start, v_end, v_seed, v_sizes,
    encode(sha256(convert_to(concat_ws('|',
      to_char(v_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      to_char(v_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      v_seed::text, v_sizes::text, v_strata::text, v_items::text), 'UTF8')), 'hex'),
    auth.uid())
  returning id into v_id;
  insert into public.tender_sampled_audit_stratum (project_id, audit_id, subject_kind,
    subject_key, subject_version, stratum, population)
  select p_project_id, v_id, 'feature', e ->> 'key', (e ->> 'version')::integer,
    (e ->> 'stratum')::public.audit_stratum, (e ->> 'population')::integer
  from jsonb_array_elements(v_strata) e;
  insert into public.tender_sampled_audit_item (project_id, audit_id, finding_id, offer_item_id,
    scan_id, subject_kind, subject_key, subject_version, stratum, drawn_order)
  select p_project_id, v_id, (e.value ->> 'finding_id')::uuid,
    (e.value ->> 'offer_item_id')::uuid, (e.value ->> 'scan_id')::uuid, 'feature',
    e.value ->> 'key', (e.value ->> 'version')::integer,
    (e.value ->> 'stratum')::public.audit_stratum, e.ordinality
  from jsonb_array_elements(v_items) with ordinality e;
  return v_id;
end;
$$;

-- 4. A run records only what can be drawn --------------------------------------------------------------

/**
 * A run starts under a prompt version of the offer items that the validation catalog holds,
 * written in its one form: `offeritems-07` is not `offeritems-7` for the fragments already
 * examined, and a version outside the catalog would record items no campaign could ever draw.
 */
create function public.tender_item_run_subject() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.prompt_version is distinct from
      'offeritems-' || public.prompt_number(new.prompt_version)::text
    or not exists (
      select 1 from public.validation_subject s
      where s.kind = 'feature' and s.key = 'tender_offer_items'
        and s.version = public.prompt_number(new.prompt_version)
    ) then
    raise exception 'a run starts under a prompt version of the validation catalog'
      using errcode = 'invalid_parameter_value';
  end if;
  return new;
end;
$$;
revoke execute on function public.tender_item_run_subject
  from public, anon, authenticated, service_role;
create trigger tender_item_run_subject before insert on public.tender_item_run
for each row execute function public.tender_item_run_subject();

-- 5. A person's verdict ------------------------------------------------------------------------------

/**
 * Records a verdict on a drawn result. An unknown item and an item of a campaign the caller
 * does not run are refused alike, in the same words. On a fragment the question is one, does
 * it write an item or not: `agreed` or `missed`, and `wrong` is refused.
 */
create or replace function public.record_tender_sampled_audit_verdict(
  p_item_id uuid, p_verdict public.audit_verdict
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_scan uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select i.project_id, i.scan_id into v_project, v_scan
  from public.tender_sampled_audit_item i where i.id = p_item_id;
  if v_project is null or not public.audits_tender(v_project) then
    raise exception 'item not found' using errcode = 'insufficient_privilege';
  end if;
  if p_verdict is null or (v_scan is not null and p_verdict = 'wrong') then
    raise exception 'a verdict' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.tender_sampled_audit_verdict (project_id, item_id, verdict, author_id)
  values (v_project, p_item_id, p_verdict, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- 6. A passage its fragment writes more than once (R90) ------------------------------------------------

-- The register masks the amounts of a passage read with the text around it. It read the text
-- around the first place the fragment writes the passage; when the fragment writes it again,
-- beside an amount, that place decides too. tender_item_rows now hands the server the fragment
-- of such an item, and only of such an item, so that it reads every place.
do $$
declare
  v_def text := pg_get_functiondef('public.tender_item_rows(uuid)'::regprocedure);
  v_item constant text := E'      ''passage'', i.passage,\n';
  v_fate constant text := E'jsonb_build_object(''fate'', t.fate, ''passage'', t.passage,\n';
begin
  if (length(v_def) - length(replace(v_def, v_item, ''))) / length(v_item) <> 1
    or (length(v_def) - length(replace(v_def, v_fate, ''))) / length(v_fate) <> 1 then
    raise exception 'tender_item_rows: expected the passage of an item and of a fate, once each';
  end if;
  v_def := replace(v_def, v_item, v_item
    || E'      ''repeated'', (\n'
    || E'        select case when char_length(f.text) - char_length(replace(f.text, i.passage, ''''))\n'
    || E'          > char_length(i.passage) then f.text end\n'
    || E'        from public.tender_fragment f where f.id = i.fragment_id),\n');
  v_def := replace(v_def, v_fate, v_fate
    || E'          ''repeated'', (\n'
    || E'            select case when char_length(f.text)\n'
    || E'              - char_length(replace(f.text, t.passage, '''')) > char_length(t.passage)\n'
    || E'              then f.text end\n'
    || E'            from public.fragment f where f.id = t.fragment_id),\n');
  execute v_def;
end;
$$;
