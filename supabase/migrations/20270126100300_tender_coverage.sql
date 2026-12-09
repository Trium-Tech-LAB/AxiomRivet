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
 * cited. A refusal names the position of the finding, never a text. The checks run over the
 * whole list at once: a call has a few seconds, and a reading may hold thousands of findings.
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
  v_in_force uuid[];
  v_position integer;
  v_reason text;
  v_rows jsonb;
  c_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  c_kinds constant text[] := array['article_without_pricing_line', 'pricing_line_without_price',
    'pricing_line_with_mention', 'pricing_line_without_article', 'quantity_differs',
    'quantity_units_differ', 'pricing_quantity_not_compared'];
  c_quantity constant text[] := array['quantity_differs', 'quantity_units_differ',
    'pricing_quantity_not_compared'];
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
          'pieces_without_work_package', 'pieces_without_baseline', 'reference_rows',
          'rows_without_number', 'leaf_articles', 'general_articles', 'articles_without_number',
          'articles_other_numbering', 'pricing_rows', 'pricing_rows_without_number',
          'pricing_rows_other_numbering', 'takeoff_rows', 'prices_unread',
          'quantities_compared', 'quantities_identical', 'quantities_one_side',
          'rows_ambiguous'])) then
    raise exception 'findings are a list of at most 5000, counts are whole numbers by name'
      using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tender_pair:' || p_project_id::text, 0));
  v_now := clock_timestamp();
  -- The pieces in force on the day, as the reading's own instant sees them.
  select coalesce(array_agg(b.document_id), '{}') into v_in_force
  from public.tender_baseline_pieces(p_project_id, p_effective_on, v_now) b;

  -- Every finding is checked in one pass over the list (a reading holds thousands of them, and
  -- a call has a few seconds). First what a finding is made of, before anything is looked up.
  select f.pos, f.reason into v_position, v_reason from (
    select e.ordinality::integer as pos, case
      when jsonb_typeof(e.value) is distinct from 'object'
          or jsonb_typeof(e.value -> 'kind') is distinct from 'string'
          or coalesce(jsonb_typeof(e.value -> 'work_package_id'), 'null')
            not in ('null', 'string')
          or coalesce(e.value ->> 'work_package_id' !~ c_uuid, false)
        then 'a kind and a work package'
      when e.value ->> 'kind' <> all (c_kinds) then 'not a finding of this pass'
      when e.value ->> 'work_package_id' is not null and not exists (
          select 1 from public.work_package w
          where w.id = (e.value ->> 'work_package_id')::uuid and w.project_id = p_project_id)
        then 'a work package of the project'
      -- A row without a number is known by its designation, for a quantity only.
      when coalesce(e.value ->> 'ref', '') !~ '^(n:[0-9A-Z.]{1,50}|d:[0-9a-f]{32})$'
          or (e.value ->> 'kind' <> all (c_quantity) and e.value ->> 'ref' not like 'n:%')
        then 'an article or a row reference'
      -- A detail holds the names this pass writes for the kind, and nothing else.
      when not coalesce(public.tender_detail_ok(coalesce(e.value -> 'detail', '{}')), false)
          or exists (select 1 from jsonb_each(coalesce(e.value -> 'detail', '{}')) d where
            (d.key = 'article' and (jsonb_typeof(d.value) <> 'string'
              or e.value ->> 'ref' <> 'n:' || (d.value #>> '{}')))
            or (d.key <> 'article' and jsonb_typeof(d.value) not in ('string', 'null'))
            or not (d.key = 'article'
              or (d.key = 'mention' and e.value ->> 'kind' = 'pricing_line_with_mention')
              or (e.value ->> 'kind' = any (c_quantity) and d.key in ('tender_quantity',
                'tender_unit', 'baseline_quantity', 'baseline_unit'))))
        then 'a detail of the names and short values of its kind'
      when jsonb_typeof(e.value -> 'sources') is distinct from 'array'
          or jsonb_array_length(e.value -> 'sources') not between 1 and 10
          or exists (select 1 from jsonb_array_elements(e.value -> 'sources') s
            where jsonb_typeof(s) <> 'object'
              or coalesce(s ->> 'side', '') not in ('tender', 'baseline')
              or coalesce(s ->> 'fragment_id', '') !~ c_uuid
              or coalesce(s ->> 'passage', '') = ''
              or char_length(s ->> 'passage') > 4000)
        then 'sources, each a passage of a fragment'
      end as reason
    from jsonb_array_elements(coalesce(p_findings, '[]')) with ordinality e
  ) f where f.reason is not null order by f.pos limit 1;
  if v_position is not null then
    raise exception 'finding %: %', v_position, v_reason using errcode = 'check_violation';
  end if;

  -- Then each source against the row or the fragment it names, and the finding as it is stored.
  with finding as materialized (
    select e.ordinality::integer as pos, e.value ->> 'kind' as kind,
      (e.value ->> 'work_package_id')::uuid as wp, e.value ->> 'ref' as ref,
      coalesce(e.value -> 'detail', '{}') as detail,
      e.value ->> 'kind' = any (c_quantity) as quantity, e.value -> 'sources' as sources
    from jsonb_array_elements(coalesce(p_findings, '[]')) with ordinality e
  ), source as materialized (
    select f.pos, f.kind, f.quantity, (s.ordinality - 1)::integer as ordinal,
      s.value ->> 'side' as side, (s.value ->> 'fragment_id')::uuid as fragment_id,
      s.value ->> 'passage' as passage
    from finding f cross join lateral jsonb_array_elements(f.sources) with ordinality s
  ), cited as materialized (
    -- The row or the fragment each source names, when it is what the kind cites.
    select s.*, tf.piece_id, bf.document_id, coalesce(tf.text, bf.text) as text,
      tf.quantity as row_quantity, tf.unit as row_unit, tf.price_mention as row_mention,
      -- Unknown is unsound: a row without a price state is neither empty nor a mention.
      coalesce(case s.side
        when 'tender' then tf.id is not null
          and (tp.kind::text = 'pricing_study' or (s.quantity and tp.kind::text = 'takeoff'))
          and (s.kind <> 'pricing_line_without_price' or tf.price_state::text = 'empty')
          and (s.kind <> 'pricing_line_with_mention' or tf.price_state::text = 'mention')
          and position(s.passage in tf.text) > 0
        else bf.id is not null
          and (d.piece_kind::text = 'dpgf' or (not s.quantity and d.piece_kind::text = 'cctp'))
          and position(s.passage in bf.text) > 0
      end, false) as sound
    from source s
    left join public.tender_fragment tf on s.side = 'tender' and tf.id = s.fragment_id
      and tf.project_id = p_project_id and tf.row_number is not null
    left join public.tender_piece tp on tp.id = tf.piece_id
    left join public.fragment bf on s.side = 'baseline' and bf.id = s.fragment_id
      and bf.project_id = p_project_id and bf.document_id = any (v_in_force)
    left join public.document d on d.id = bf.document_id
  ), per_finding as materialized (
    select c.pos,
      count(*) filter (where c.side = 'tender') as tender,
      count(*) filter (where c.side = 'baseline') as baseline,
      coalesce(bool_and(c.sound), false) as sound,
      (array_agg(c.piece_id order by c.ordinal) filter (where c.side = 'tender'))[1] as piece_id,
      (array_agg(c.document_id order by c.ordinal)
        filter (where c.side = 'baseline'))[1] as document_id,
      -- What the rows cited on the tender side write, and the text of those of the signed side.
      coalesce(array_agg(left(c.row_quantity, 50)) filter (where c.side = 'tender'), '{}')
        as quantities,
      coalesce(array_agg(left(c.row_unit, 50)) filter (where c.side = 'tender'), '{}') as units,
      coalesce(array_agg(left(c.row_mention, 50)) filter (where c.side = 'tender'), '{}')
        as mentions,
      coalesce(array_agg(c.text) filter (where c.side = 'baseline'), '{}') as signed_texts,
      jsonb_agg(jsonb_build_object('side', c.side, 'fragment_id', c.fragment_id,
        'passage', c.passage, 'piece_id', c.piece_id, 'document_id', c.document_id)
        order by c.ordinal) as sources
    from cited c group by c.pos
  ), digest as materialized (
    select x.pos, jsonb_agg(x.digest order by x.side, x.digest) as digests from (
      select distinct c.pos, c.side, encode(sha256(convert_to(
        public.tender_normal_text(c.text), 'UTF8')), 'hex') as digest
      from cited c) x group by x.pos
  ), checked as (
    select f.pos, f.kind, f.wp, f.ref, f.detail, p.piece_id, p.document_id, g.digests, p.sources,
      case
        when not (
            (f.kind = 'article_without_pricing_line' and p.tender = 0 and p.baseline >= 1)
            or (f.kind = 'pricing_line_without_article' and p.tender = 1 and p.baseline = 0)
            or (f.quantity and p.tender = 1 and p.baseline = 1)
            or (f.kind in ('pricing_line_without_price', 'pricing_line_with_mention')
              and p.tender = 1 and p.baseline >= 1))
          then 'the sides its kind cites'
        when not p.sound then 'a source is a passage of a row or an article its kind cites'
        -- A written quantity, unit or mention is the one of the row cited: the column a person
        -- mapped on the tender side, a part of the row's text on the signed side.
        when exists (select 1 from jsonb_each(f.detail) d
            where d.key in ('tender_quantity', 'tender_unit', 'mention')
              and jsonb_typeof(d.value) = 'string'
              and not coalesce(d.value #>> '{}' = any (case d.key
                when 'tender_quantity' then p.quantities when 'tender_unit' then p.units
                else p.mentions end), false))
          or exists (select 1 from jsonb_each(f.detail) d
            where d.key in ('baseline_quantity', 'baseline_unit')
              and jsonb_typeof(d.value) = 'string'
              and not exists (select 1 from unnest(p.signed_texts) t
                where d.value #>> '{}' <> '' and position(d.value #>> '{}' in t) > 0))
          then 'a written value is the one of the row cited'
      end as reason
    from finding f join per_finding p on p.pos = f.pos join digest g on g.pos = f.pos
  )
  select jsonb_agg(jsonb_build_object(
    'pos', c.pos, 'reason', c.reason, 'id', gen_random_uuid(), 'kind', c.kind,
    'work_package_id', c.wp, 'piece_id', c.piece_id, 'document_id', c.document_id,
    'detail', c.detail, 'sources', c.sources, 'object_key', o.object_key,
    'finding_key', encode(sha256(convert_to(
      jsonb_build_array(c.kind, o.object_key, c.digests)::text, 'UTF8')), 'hex')) order by c.pos)
  into v_rows
  from checked c
  cross join lateral (select coalesce('line:' || c.piece_id::text || ':', 'coverage:')
    || coalesce(c.wp::text, 'common') || ':' || c.ref as object_key) o;
  v_rows := coalesce(v_rows, '[]');

  select (r ->> 'pos')::integer, r ->> 'reason' into v_position, v_reason
  from jsonb_array_elements(v_rows) r where r ->> 'reason' is not null
  order by (r ->> 'pos')::integer limit 1;
  if v_position is not null then
    raise exception 'finding %: %', v_position, v_reason using errcode = 'check_violation';
  end if;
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

  insert into public.tender_finding (id, reading_id, project_id, pass, kind, informative,
    work_package_id, piece_id, document_id, object_key, finding_key, detail, created_by)
  select (r ->> 'id')::uuid, v_id, p_project_id, public.tender_finding_pass(k.kind), k.kind,
    public.tender_finding_informative(k.kind), (r ->> 'work_package_id')::uuid,
    (r ->> 'piece_id')::uuid, (r ->> 'document_id')::uuid, r ->> 'object_key',
    r ->> 'finding_key', r -> 'detail', auth.uid()
  from jsonb_array_elements(v_rows) r
  cross join lateral (select (r ->> 'kind')::public.tender_finding_kind as kind) k
  order by (r ->> 'pos')::integer;

  -- The piece and the document of a source are those of its fragment.
  insert into public.tender_finding_source (finding_id, project_id, ordinal, side, piece_id,
    tender_fragment_id, document_id, fragment_id, passage)
  select (r ->> 'id')::uuid, p_project_id, (s.ordinality - 1)::smallint,
    (s.value ->> 'side')::public.tender_source_side, (s.value ->> 'piece_id')::uuid,
    case when s.value ->> 'side' = 'tender' then (s.value ->> 'fragment_id')::uuid end,
    (s.value ->> 'document_id')::uuid,
    case when s.value ->> 'side' = 'baseline' then (s.value ->> 'fragment_id')::uuid end,
    s.value ->> 'passage'
  from jsonb_array_elements(v_rows) r
  cross join lateral jsonb_array_elements(r -> 'sources') with ordinality s;
  return v_id;
end;
$$;

revoke execute on function public.record_tender_coverage
  from public, anon, authenticated, service_role;
grant execute on function public.record_tender_coverage to authenticated;
