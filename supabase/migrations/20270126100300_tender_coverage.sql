-- R88 (docs/ROADMAP.md, "Tender file"): the pricing coverage, by article number.
--
-- The baseline in force (the DPGF's rows and the CCTP's articles of each work package) is set
-- against the rows of the pricing study and of the take-offs by the server, without a model and
-- without the rule engine (src/lib/tender/coverage.ts). A reading of this pass is recorded here:
-- the database takes a finding only when its sources are what its kind says (a row of a pricing
-- study whose price cell is empty, a fragment of a contract piece in force on the day...), each
-- passage an exact substring, each written value the one of the row cited. No price is read:
-- a row of the pricing study holds its `price_state`, never a value (R86).

-- 1. The work package a finding belongs to ---------------------------------------------------------

alter table public.tender_finding
  add column work_package_id uuid,
  add foreign key (work_package_id, project_id) references public.work_package (id, project_id);

-- 2. The pass and the standing of each kind ---------------------------------------------------------

create or replace function public.tender_finding_pass(p_kind public.tender_finding_kind)
returns public.tender_pass
language sql immutable set search_path = '' as $$
  select case when p_kind::text in ('article_without_pricing_line', 'pricing_line_without_price',
      'pricing_line_with_mention', 'pricing_line_without_article', 'quantity_differs',
      'quantity_units_differ', 'pricing_quantity_not_compared')
    then 'pricing_coverage' else 'documents_as_priced' end::public.tender_pass;
$$;

create or replace function public.tender_finding_informative(p_kind public.tender_finding_kind)
returns boolean
language sql immutable set search_path = '' as $$
  select p_kind::text in ('quantity_not_compared', 'row_designation_differs',
    'pricing_line_with_mention', 'pricing_line_without_article', 'quantity_units_differ',
    'pricing_quantity_not_compared');
$$;

-- 3. A reading of the pricing coverage ---------------------------------------------------------------

/**
 * Records one reading of the pricing coverage against the baseline in force on a day.
 * `p_findings` holds what the server computed, each as
 *   { kind, work_package_id, ref, detail, sources: [{ side, fragment_id, passage }] }
 * and each is checked here against what its kind says:
 *   - article_without_pricing_line cites the baseline only; pricing_line_without_article one row
 *     of a pricing study only; the other kinds one row of the tender side and the baseline;
 *   - a tender source is a row of a pricing study (of a take-off too, for a quantity), whose
 *     price cell is empty for pricing_line_without_price and a mention for
 *     pricing_line_with_mention;
 *   - a baseline source is a fragment of a CCTP or a DPGF in force on the day (of a DPGF, for a
 *     quantity);
 *   - a passage is an exact substring of its fragment; a written quantity, unit or mention is
 *     the one of the row cited.
 * The key of a finding is computed here, from its kind, its object (the work package, the
 * tender piece when it has one, the article or row) and the normalised text of the fragments
 * cited. A refusal names the position of the finding, never a text.
 */
create function public.record_tender_coverage(
  p_project_id uuid,
  p_effective_on date,
  p_findings jsonb default '[]',
  p_counts jsonb default '{}'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := gen_random_uuid();
  v_now timestamptz;
  v_rows jsonb := '[]';
  v_finding jsonb;
  v_position integer := 0;
  v_kind public.tender_finding_kind;
  v_name text;
  v_quantity boolean;
  v_wp uuid;
  v_ref text;
  v_detail jsonb;
  v_sources jsonb;
  v_tender integer;
  v_baseline integer;
  v_piece uuid;
  v_document uuid;
  v_digests jsonb;
  v_object text;
  v_row jsonb;
  v_finding_id uuid;
  v_source jsonb;
  v_ordinal integer;
begin
  perform public.require_aal2();
  perform public.require_tender_writer(p_project_id);
  if p_effective_on is null or p_effective_on > (now() at time zone 'utc')::date + 3650 then
    raise exception 'a reading has a day' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(coalesce(p_findings, '[]')) <> 'array'
      or jsonb_array_length(coalesce(p_findings, '[]')) > 5000
      or not public.tender_counts_ok(coalesce(p_counts, '{}'))
      -- The counts this pass writes, by name: nothing else is stored beside them.
      or exists (select 1 from jsonb_object_keys(coalesce(p_counts, '{}')) k
        where k <> all (array['groups', 'groups_without_pricing', 'pricing_without_numbers',
          'pieces_without_work_package', 'reference_rows', 'rows_without_number',
          'leaf_articles', 'general_articles', 'articles_without_number',
          'articles_other_numbering', 'pricing_rows', 'pricing_rows_without_number',
          'takeoff_rows', 'prices_unread', 'quantities_compared', 'quantities_identical',
          'rows_ambiguous'])) then
    raise exception 'findings are a list of at most 5000, counts are whole numbers by name'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || p_project_id::text, 0));
  v_now := clock_timestamp();

  for v_finding in select * from jsonb_array_elements(coalesce(p_findings, '[]')) loop
    v_position := v_position + 1;
    begin
      v_kind := (v_finding ->> 'kind')::public.tender_finding_kind;
      v_wp := (v_finding ->> 'work_package_id')::uuid;
    exception when others then
      raise exception 'finding %: a kind and a work package', v_position
        using errcode = 'check_violation';
    end;
    v_name := v_kind::text;
    if v_kind is null or public.tender_finding_pass(v_kind)::text <> 'pricing_coverage' then
      raise exception 'finding %: not a finding of this pass', v_position
        using errcode = 'check_violation';
    end if;
    if v_wp is not null and not exists (select 1 from public.work_package w
        where w.id = v_wp and w.project_id = p_project_id) then
      raise exception 'finding %: a work package of the project', v_position
        using errcode = 'check_violation';
    end if;
    v_quantity := v_name in ('quantity_differs', 'quantity_units_differ',
      'pricing_quantity_not_compared');
    -- A row without a number is known by its designation, for a quantity only.
    v_ref := v_finding ->> 'ref';
    if v_ref is null or v_ref !~ '^(n:[0-9A-Z.]{1,50}|d:[0-9a-f]{32})$'
        or (not v_quantity and v_ref not like 'n:%') then
      raise exception 'finding %: an article or a row reference', v_position
        using errcode = 'check_violation';
    end if;
    -- A detail holds the names this pass writes for the kind, and nothing else.
    v_detail := coalesce(v_finding -> 'detail', '{}');
    if not public.tender_detail_ok(v_detail)
        or exists (select 1 from jsonb_each(v_detail) e where
          (e.key = 'article' and (jsonb_typeof(e.value) <> 'string'
            or v_ref <> 'n:' || (e.value #>> '{}')))
          or (e.key <> 'article' and jsonb_typeof(e.value) not in ('string', 'null'))
          or not (e.key = 'article'
            or (e.key = 'mention' and v_name = 'pricing_line_with_mention')
            or (v_quantity and e.key in ('tender_quantity', 'tender_unit', 'baseline_quantity',
              'baseline_unit')))) then
      raise exception 'finding %: a detail of the names and short values of its kind', v_position
        using errcode = 'check_violation';
    end if;

    v_sources := coalesce(v_finding -> 'sources', '[]');
    if jsonb_typeof(v_sources) <> 'array' or jsonb_array_length(v_sources) not between 1 and 10
        or exists (select 1 from jsonb_array_elements(v_sources) s
          where jsonb_typeof(s) <> 'object'
            or coalesce(s ->> 'side', '') not in ('tender', 'baseline')
            or coalesce(s ->> 'fragment_id', '') !~
              '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            or s ->> 'passage' is null or s ->> 'passage' = ''
            or char_length(s ->> 'passage') > 4000) then
      raise exception 'finding %: sources, each a passage of a fragment', v_position
        using errcode = 'check_violation';
    end if;
    select count(*) filter (where s ->> 'side' = 'tender'),
      count(*) filter (where s ->> 'side' = 'baseline')
    into v_tender, v_baseline from jsonb_array_elements(v_sources) s;
    if not (
      (v_name = 'article_without_pricing_line' and v_tender = 0 and v_baseline >= 1)
      or (v_name = 'pricing_line_without_article' and v_tender = 1 and v_baseline = 0)
      or (v_quantity and v_tender = 1 and v_baseline = 1)
      or (v_name in ('pricing_line_without_price', 'pricing_line_with_mention')
        and v_tender = 1 and v_baseline >= 1)
    ) then
      raise exception 'finding %: the sides its kind cites', v_position
        using errcode = 'check_violation';
    end if;
    -- Each source is what the kind says of it, and each passage an exact substring.
    if exists (
      select 1 from jsonb_array_elements(v_sources) s
      where (s ->> 'side' = 'tender' and not exists (
          select 1 from public.tender_fragment f
          join public.tender_piece t on t.id = f.piece_id
          where f.id = (s ->> 'fragment_id')::uuid and f.project_id = p_project_id
            and f.row_number is not null
            and (t.kind::text = 'pricing_study' or (v_quantity and t.kind::text = 'takeoff'))
            and (v_name <> 'pricing_line_without_price' or f.price_state::text = 'empty')
            and (v_name <> 'pricing_line_with_mention' or f.price_state::text = 'mention')
            and position(s ->> 'passage' in f.text) > 0))
        or (s ->> 'side' = 'baseline' and not exists (
          select 1 from public.fragment f
          join public.document d on d.id = f.document_id
          where f.id = (s ->> 'fragment_id')::uuid and f.project_id = p_project_id
            and (d.piece_kind::text = 'dpgf' or (not v_quantity and d.piece_kind::text = 'cctp'))
            and d.id in (select b.document_id
              from public.tender_baseline_pieces(p_project_id, p_effective_on, now()) b)
            and position(s ->> 'passage' in f.text) > 0))
    ) then
      raise exception 'finding %: a source is a passage of a row or an article its kind cites',
        v_position using errcode = 'check_violation';
    end if;
    -- A written quantity, unit or mention is the one of the row cited: the column a person
    -- mapped on the tender side, a part of the row's text on the signed side.
    if exists (select 1 from jsonb_each(v_detail) e
        where e.key in ('tender_quantity', 'tender_unit', 'mention')
          and jsonb_typeof(e.value) = 'string'
          and not exists (select 1 from jsonb_array_elements(v_sources) s
            join public.tender_fragment f on f.id = (s ->> 'fragment_id')::uuid
            where s ->> 'side' = 'tender' and e.value #>> '{}' = left(case e.key
              when 'tender_quantity' then f.quantity when 'tender_unit' then f.unit
              else f.price_mention end, 50)))
      or exists (select 1 from jsonb_each(v_detail) e
        where e.key in ('baseline_quantity', 'baseline_unit')
          and jsonb_typeof(e.value) = 'string'
          and not exists (select 1 from jsonb_array_elements(v_sources) s
            join public.fragment f on f.id = (s ->> 'fragment_id')::uuid
            where s ->> 'side' = 'baseline' and e.value #>> '{}' <> ''
              and position(e.value #>> '{}' in f.text) > 0)) then
      raise exception 'finding %: a written value is the one of the row cited', v_position
        using errcode = 'check_violation';
    end if;

    select f.piece_id into v_piece from jsonb_array_elements(v_sources) s
    join public.tender_fragment f on f.id = (s ->> 'fragment_id')::uuid
    where s ->> 'side' = 'tender' limit 1;
    select f.document_id into v_document from jsonb_array_elements(v_sources) with ordinality s
    join public.fragment f on f.id = (s.value ->> 'fragment_id')::uuid
    where s.value ->> 'side' = 'baseline' order by s.ordinality limit 1;
    if v_tender = 0 then
      v_piece := null;
    end if;
    if v_baseline = 0 then
      v_document := null;
    end if;
    v_object := coalesce('line:' || v_piece::text || ':', 'coverage:')
      || coalesce(v_wp::text, 'common') || ':' || v_ref;
    select jsonb_agg(x.digest order by x.side, x.digest) into v_digests from (
      select distinct s ->> 'side' as side,
        encode(sha256(convert_to(public.tender_normal_text(
          case when s ->> 'side' = 'tender'
            then (select f.text from public.tender_fragment f
              where f.id = (s ->> 'fragment_id')::uuid)
            else (select f.text from public.fragment f
              where f.id = (s ->> 'fragment_id')::uuid)
          end), 'UTF8')), 'hex') as digest
      from jsonb_array_elements(v_sources) s
    ) x;
    v_rows := v_rows || jsonb_build_object(
      'kind', v_kind, 'work_package_id', v_wp, 'piece_id', v_piece, 'document_id', v_document,
      'object_key', v_object, 'detail', v_detail,
      'finding_key', encode(sha256(convert_to(
        jsonb_build_array(v_name, v_object, v_digests)::text, 'UTF8')), 'hex'),
      -- The piece and the document of a source are those of its fragment.
      'sources', (
        select jsonb_agg(jsonb_build_object(
          'side', s.value ->> 'side', 'fragment_id', s.value ->> 'fragment_id',
          'passage', s.value ->> 'passage',
          'piece_id', (select f.piece_id from public.tender_fragment f
            where s.value ->> 'side' = 'tender' and f.id = (s.value ->> 'fragment_id')::uuid),
          'document_id', (select f.document_id from public.fragment f
            where s.value ->> 'side' = 'baseline'
              and f.id = (s.value ->> 'fragment_id')::uuid)) order by s.ordinality)
        from jsonb_array_elements(v_sources) with ordinality s));
  end loop;

  if exists (
    select 1 from jsonb_array_elements(v_rows) r
    group by r ->> 'kind', r ->> 'object_key' having count(*) > 1
  ) then
    raise exception 'two findings of one kind on one object' using errcode = 'unique_violation';
  end if;

  insert into public.tender_reading (id, project_id, pass, effective_on, recorded_at, counts,
    content_digest, created_by)
  select v_id, p_project_id, p.pass, p_effective_on, v_now, coalesce(p_counts, '{}'),
    encode(sha256(convert_to(coalesce((
      select string_agg(r ->> 'finding_key', ',' order by r ->> 'finding_key')
      from jsonb_array_elements(v_rows) r), ''), 'UTF8')), 'hex'),
    auth.uid()
  from (select e.enumlabel::public.tender_pass as pass from pg_catalog.pg_enum e
    where e.enumtypid = 'public.tender_pass'::regtype and e.enumlabel = 'pricing_coverage') p;

  for v_row in select * from jsonb_array_elements(v_rows) loop
    v_kind := (v_row ->> 'kind')::public.tender_finding_kind;
    insert into public.tender_finding (reading_id, project_id, pass, kind, informative,
      work_package_id, piece_id, document_id, object_key, finding_key, detail, created_by)
    values (v_id, p_project_id, public.tender_finding_pass(v_kind), v_kind,
      public.tender_finding_informative(v_kind), (v_row ->> 'work_package_id')::uuid,
      (v_row ->> 'piece_id')::uuid, (v_row ->> 'document_id')::uuid, v_row ->> 'object_key',
      v_row ->> 'finding_key', coalesce(v_row -> 'detail', '{}'), auth.uid())
    returning id into v_finding_id;
    v_ordinal := 0;
    for v_source in select * from jsonb_array_elements(v_row -> 'sources') loop
      insert into public.tender_finding_source (finding_id, project_id, ordinal, side, piece_id,
        tender_fragment_id, document_id, fragment_id, passage)
      values (v_finding_id, p_project_id, v_ordinal,
        (v_source ->> 'side')::public.tender_source_side,
        (v_source ->> 'piece_id')::uuid,
        case when v_source ->> 'side' = 'tender' then (v_source ->> 'fragment_id')::uuid end,
        (v_source ->> 'document_id')::uuid,
        case when v_source ->> 'side' = 'baseline' then (v_source ->> 'fragment_id')::uuid end,
        v_source ->> 'passage');
      v_ordinal := v_ordinal + 1;
    end loop;
  end loop;
  return v_id;
end;
$$;

revoke execute on function public.record_tender_coverage
  from public, anon, authenticated, service_role;
grant execute on function public.record_tender_coverage to authenticated;
