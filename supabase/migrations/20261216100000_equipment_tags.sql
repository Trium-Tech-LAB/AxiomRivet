-- R21 (step 73 of docs/PLAN-v3.md): equipment tags on drawings.
--
-- A person sets the project's tag pattern: prefixes, the separators written between a prefix and
-- its number, a number of digits and trailing letters. Never a regular expression typed by a
-- person: the server builds one from these fields, so its complexity stays bounded. The server
-- reads each drawing of the register (R15) by its text layer, and a page without one by the local
-- OCR, and records one reading per drawing with every page (read by its text layer, by the OCR,
-- or unreadable with its reason) and every occurrence with its page and position. The counts
-- reconcile (invariant 5): every page is listed once, every occurrence sits on a page read by its
-- own source. Results are candidates a person reads, never a verdict. Insert-only. Internal
-- accounts only, within their work packages: a design office reads none of it (R11).

-- 1. Tables -------------------------------------------------------------------------------------------

-- Prefixes in capitals and digits, starting with a letter, each once.
create function public.tag_prefixes_valid(p_prefixes text[]) returns boolean
language sql immutable set search_path = '' as $$
  select cardinality(p_prefixes) between 1 and 20
    and (select bool_and(coalesce(p ~ '^[A-Z][A-Z0-9]{0,9}$', false))
         and count(distinct p) = count(*) from unnest(p_prefixes) p);
$$;

-- The latest row of a project is its pattern.
create table public.tag_pattern (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  prefixes text[] not null check (public.tag_prefixes_valid(prefixes)),
  -- The first one is written in the tag the screens show; '' is no separator.
  separators text[] not null check (cardinality(separators) between 1 and 6
    and separators <@ array['', '-', '_', '.', '/', ' ']),
  digits_min smallint not null check (digits_min between 1 and 6),
  digits_max smallint not null check (digits_max between digits_min and 6),
  suffix_letters smallint not null check (suffix_letters between 0 and 2),
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id)
);
create index tag_pattern_project_idx on public.tag_pattern (project_id, seq desc);

-- One reading of one drawing with one pattern; the latest reading of a drawing with the project's
-- current pattern is the one shown.
create table public.tag_reading (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  document_id uuid not null,
  pattern_id uuid not null,
  -- auto: the text layer, and the OCR for a page without one; ocr: the OCR on every page.
  mode text not null check (mode in ('auto', 'ocr')),
  engine text not null check (char_length(engine) between 1 and 200),
  page_count integer not null check (page_count between 1 and 2000),
  -- One element per page, in page order: {page, source, reason}; source text_layer, ocr or
  -- unreadable, reason (unreadable only) no_text, ocr_failed or ocr_limit.
  pages jsonb not null check (jsonb_typeof(pages) = 'array'
    and jsonb_array_length(pages) = page_count),
  occurrence_count integer not null check (occurrence_count >= 0),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id),
  foreign key (pattern_id, project_id) references public.tag_pattern (id, project_id),
  unique (id, project_id)
);
create index tag_reading_document_idx on public.tag_reading (document_id, seq desc);

create table public.tag_occurrence (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  reading_id uuid not null,
  document_id uuid not null,
  page integer not null check (page > 0),
  -- The tag as the screens write it, and the text as found on the page.
  tag text not null check (tag ~ '^[A-Z][A-Z0-9]{0,9}[-_./ ]?[0-9]{1,6}[A-Z]{0,2}$'),
  found text not null check (char_length(found) between 1 and 60),
  -- [x1, y1, x2, y2] in PDF points, for the source viewer.
  rect double precision[] not null check (cardinality(rect) = 4),
  source text not null check (source in ('text_layer', 'ocr')),
  -- Tesseract's word confidence (0-100), for an occurrence read by the OCR only.
  confidence real check (confidence between 0 and 100),
  foreign key (reading_id, project_id) references public.tag_reading (id, project_id),
  foreign key (document_id, project_id) references public.document (id, project_id),
  check ((source = 'ocr') = (confidence is not null))
);
create index tag_occurrence_reading_idx on public.tag_occurrence (reading_id, page);

do $$
declare
  t text;
begin
  foreach t in array array['tag_pattern', 'tag_reading', 'tag_occurrence'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
  end loop;
  -- The occurrences come with their reading, in its transaction: the reading row stands for them.
  foreach t in array array['tag_pattern', 'tag_reading'] loop
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
  end loop;
end;
$$;

-- Our accounts; a limited one reads the readings of the drawings of its work packages only.
create policy tag_pattern_select on public.tag_pattern for select to authenticated
  using (project_id in (select public.full_projects())
    or project_id in (select public.limited_projects()));
create policy tag_reading_select on public.tag_reading for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));
create policy tag_occurrence_select on public.tag_occurrence for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));

revoke all on public.tag_pattern, public.tag_reading, public.tag_occurrence from anon, authenticated;
grant select on public.tag_pattern, public.tag_reading, public.tag_occurrence to authenticated;
revoke insert, update, delete, truncate on public.tag_pattern, public.tag_reading,
  public.tag_occurrence from service_role;
revoke all on sequence public.tag_pattern_seq_seq, public.tag_reading_seq_seq
  from anon, authenticated;

-- 2. Functions ----------------------------------------------------------------------------------------

-- An administrator or change manager of ours with every work package sets the project's pattern.
create function public.set_tag_pattern(
  p_project_id uuid,
  p_prefixes text[],
  p_separators text[],
  p_digits_min integer,
  p_digits_max integer,
  p_suffix_letters integer
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_full_access(p_project_id);
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if exists (select 1 from unnest(p_separators) s group by s having count(*) > 1) then
    raise exception 'a separator is listed once' using errcode = 'check_violation';
  end if;
  insert into public.tag_pattern (project_id, prefixes, separators, digits_min, digits_max,
    suffix_letters, created_by)
  values (p_project_id, (select array_agg(upper(btrim(p))) from unnest(p_prefixes) p),
    p_separators, p_digits_min, p_digits_max, p_suffix_letters, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- One reading of a drawing of the register, by one of ours with a producer or checker role within
-- the drawing's work packages, with the project's current pattern. Refused (AR080) unless every
-- page is listed once and every occurrence sits on a page read by its own source.
create function public.record_tag_reading(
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
  if auth.uid() is null or public.access_level(v_project) not in ('full', 'limited') then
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
        is distinct from (coalesce(x.p ->> 'reason', '') in ('no_text', 'ocr_failed', 'ocr_limit'))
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
      and not exists (select 1 from unnest(t.prefixes) f where starts_with(o ->> 'tag', f))
  ) then
    raise exception 'an occurrence does not start with a prefix of the pattern'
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

-- 3. Grants -------------------------------------------------------------------------------------------

revoke execute on function public.tag_prefixes_valid, public.set_tag_pattern,
  public.record_tag_reading from public, anon, authenticated;
grant execute on function public.tag_prefixes_valid to authenticated;
grant execute on function public.set_tag_pattern, public.record_tag_reading to authenticated;
