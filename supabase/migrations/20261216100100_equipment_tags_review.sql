-- R21, adversarial review: a page whose text layer cannot be read is listed with its own reason
-- (text_failed) rather than failing the whole reading; an occurrence's tag must be written as the
-- current pattern writes it (prefix, first separator, digits, suffix), not only start with a
-- prefix; a missing access level is refused explicitly. Same function otherwise.

create or replace function public.record_tag_reading(
  p_document_id uuid,
  p_pattern_id uuid,
  p_mode text,
  p_engine text,
  p_pages jsonb,
  p_occurrences jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_count integer;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('document', p_document_id);
  select d.project_id into v_project
  from public.document d join public.register_entry e on e.id = d.register_entry_id
  where d.id = p_document_id and d.type = 'execution_document' and e.kind = 'drawing';
  if v_project is null then
    raise exception 'document % is not a drawing of the register', p_document_id
      using errcode = 'AR080';
  end if;
  if auth.uid() is null
     or coalesce(public.access_level(v_project), 'none') not in ('full', 'limited') then
    raise exception 'only a person of the internal party reads tags'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_project, array['producer', 'checker']::public.project_role[]);
  if p_pattern_id is distinct from (select p.id from public.tag_pattern p
      where p.project_id = v_project order by p.seq desc limit 1) then
    raise exception 'pattern % is not the project''s current one', p_pattern_id
      using errcode = 'AR003';
  end if;
  if jsonb_typeof(p_pages) is distinct from 'array' or jsonb_typeof(p_occurrences) is distinct from 'array'
     or jsonb_array_length(p_occurrences) > 20000 then
    raise exception 'pages and occurrences are arrays' using errcode = 'AR080';
  end if;
  v_count := jsonb_array_length(p_pages);
  -- Every page once, in order, with a known source and a reason for an unreadable one only.
  if v_count = 0 or exists (
    select 1 from jsonb_array_elements(p_pages) with ordinality x(p, n)
    where jsonb_typeof(x.p) is distinct from 'object'
      or x.p -> 'page' is distinct from to_jsonb(x.n)
      or coalesce(x.p ->> 'source', '') not in ('text_layer', 'ocr', 'unreadable')
      or (x.p ->> 'source' = 'unreadable')
        is distinct from (coalesce(x.p ->> 'reason', '') in ('no_text', 'ocr_failed', 'ocr_limit',
        'text_failed'))
      or (x.p ->> 'source' <> 'unreadable' and x.p ? 'reason' and x.p -> 'reason' <> 'null')
      or (p_mode = 'ocr' and x.p ->> 'source' = 'text_layer')
  ) then
    raise exception 'every page is listed once with its source' using errcode = 'AR080';
  end if;
  -- Every occurrence on a page read by its own source, with a finite rectangle.
  if exists (
    select 1 from jsonb_array_elements(p_occurrences) o
    left join jsonb_array_elements(p_pages) with ordinality x(p, n)
      on jsonb_typeof(o -> 'page') = 'number' and x.n = (o ->> 'page')::numeric
    where jsonb_typeof(o) is distinct from 'object'
      or x.p is null
      or x.p ->> 'source' is distinct from o ->> 'source'
      or jsonb_typeof(o -> 'rect') is distinct from 'array'
      or jsonb_array_length(o -> 'rect') <> 4
      or exists (select 1 from jsonb_array_elements(o -> 'rect') r
                 where jsonb_typeof(r) <> 'number' or abs((r #>> '{}')::numeric) > 1e6)
      or (o ->> 'source' = 'ocr') is distinct from (jsonb_typeof(o -> 'confidence') = 'number')
  ) then
    raise exception 'an occurrence is not on a page read by its source' using errcode = 'AR080';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_occurrences) o, public.tag_pattern t
    where t.id = p_pattern_id
      and not exists (
        select 1 from unnest(t.prefixes) f
        where (o ->> 'tag') ~ ('^' || f
          || case when t.separators[1] = '' then '' else '[' || t.separators[1] || ']' end
          || format('[0-9]{%s,%s}[A-Z]{0,%s}$', t.digits_min, t.digits_max, t.suffix_letters))
      )
  ) then
    raise exception 'an occurrence is not a tag written as the pattern writes it'
      using errcode = 'AR080';
  end if;
  insert into public.tag_reading (project_id, document_id, pattern_id, mode, engine, page_count,
    pages, occurrence_count, author_id)
  values (v_project, p_document_id, p_pattern_id, p_mode, p_engine, v_count,
    (select jsonb_agg(jsonb_build_object('page', (x.p ->> 'page')::integer,
       'source', x.p ->> 'source', 'reason', x.p ->> 'reason') order by x.n)
     from jsonb_array_elements(p_pages) with ordinality x(p, n)),
    jsonb_array_length(p_occurrences), auth.uid())
  returning id into v_id;
  insert into public.tag_occurrence (project_id, reading_id, document_id, page, tag, found, rect,
    source, confidence)
  select v_project, v_id, p_document_id, (o ->> 'page')::integer, o ->> 'tag', o ->> 'found',
    array(select (r #>> '{}')::double precision from jsonb_array_elements(o -> 'rect') r),
    o ->> 'source', (o ->> 'confidence')::real
  from jsonb_array_elements(p_occurrences) o;
  return v_id;
end;
$$;

