-- R115 (docs/ROADMAP.md, "Reverse questions and the code-mode API", 1.11): a trade glossary
-- applied to the query, no model call. A term and its equivalent (an abbreviation and its
-- expansion, a site word and the specification's word), in French or English, seeded with generic
-- trade terms only and edited by a deployment administrator. When the glossary arm is on, the
-- three searches (a remark's candidates, the search screen, the assistant) add the equivalents of
-- the query's terms to the query, in the document's full-text configuration.
--
-- The arms of 1.11's search (the glossary here, the questions written per passage of R116, the
-- reformulation of R117) are switched on per deployment, each off until R118 measures it. The
-- searches never read the switches themselves: the server reads them and passes the arms in force
-- (`p_arms`), so that with no arm the searches run exactly as they did, and so that a measurement
-- runs the arms side by side without switching the deployment.
--
-- Error codes: 42501 refusal (not a deployment administrator); AR240 the term is already in the
-- glossary, in either direction; AR241 a term or an equivalent with no word the search can use.

-- 1. The deployment's switches --------------------------------------------------------------------

create type public.search_arm as enum ('glossary', 'reverse_questions', 'reformulation');

create table public.search_arm_setting (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  arm public.search_arm not null,
  enabled boolean not null,
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
create index search_arm_setting_arm_idx on public.search_arm_setting (arm, seq desc);

/** The arms switched on: the latest row of each arm, off when none. */
create function public.search_arms() returns public.search_arm[]
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(array_agg(a.arm order by a.arm), '{}'::public.search_arm[])
  from (
    select distinct on (s.arm) s.arm, s.enabled
    from public.search_arm_setting s
    order by s.arm, s.seq desc
  ) a
  where a.enabled;
$$;

/** A deployment administrator switches one arm on or off, under a name. */
create function public.set_search_arm(
  p_arm public.search_arm, p_enabled boolean, p_operator_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the search settings are set by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_arm is null or p_enabled is null then
    raise exception 'an arm, on or off' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(726211);
  insert into public.search_arm_setting (arm, enabled, operator_name, created_by)
  values (p_arm, p_enabled, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create trigger search_arm_setting_refuse_update before update on public.search_arm_setting
for each row execute function public.refuse_update();
create trigger search_arm_setting_refuse_delete before delete on public.search_arm_setting
for each row execute function public.audit_refuse_delete();
create trigger search_arm_setting_refuse_truncate before truncate on public.search_arm_setting
for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.search_arm_setting
for each row execute function public.audit_row();
alter table public.search_arm_setting enable row level security;
create policy second_factor on public.search_arm_setting as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy search_arm_setting_select on public.search_arm_setting for select
  to authenticated using ((select public.is_deployment_admin()));
revoke all on public.search_arm_setting from anon, authenticated, service_role;
grant select on public.search_arm_setting to authenticated;
revoke all on sequence public.search_arm_setting_seq_seq from anon, authenticated, service_role;

-- 2. The glossary -----------------------------------------------------------------------------------

-- Insert-only (invariant 6): a term is retired by a row of its own, never changed or deleted.
-- A term added by the migration has no author (`created_by` null); one added on the screen has.
create table public.search_glossary_term (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  language public.document_language not null,
  term text not null
    check (char_length(btrim(term)) between 1 and 100 and term !~ '[\r\n\t]' and term = btrim(term)),
  equivalent text not null
    check (char_length(btrim(equivalent)) between 1 and 200 and equivalent !~ '[\r\n\t]'
      and equivalent = btrim(equivalent)),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  check (lower(term) <> lower(equivalent))
);

create table public.search_glossary_retirement (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  term_id uuid not null unique references public.search_glossary_term (id),
  retired_by uuid not null references auth.users (id),
  retired_at timestamptz not null default now()
);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['search_glossary_term', 'search_glossary_retirement'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$I '
      'for each row execute function public.refuse_update()', v_table);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$I '
      'for each row execute function public.audit_refuse_delete()', v_table);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$I '
      'for each statement execute function public.refuse_truncate()', v_table);
    execute format('create trigger audit after insert on public.%I '
      'for each row execute function public.audit_row()', v_table);
    execute format('alter table public.%I enable row level security', v_table);
    execute format('create policy second_factor on public.%I as restrictive for all '
      'to authenticated using ((select public.require_aal2())) '
      'with check ((select public.require_aal2()))', v_table);
    -- Generic trade words, read by every signed-in account: the searches run as the caller.
    execute format('create policy %1$s_select on public.%1$I for select to authenticated '
      'using (true)', v_table);
    execute format('revoke all on public.%I from anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to authenticated, service_role', v_table);
    execute format('revoke all on sequence public.%I_seq_seq from anon, authenticated, '
      'service_role', v_table);
  end loop;
end;
$$;

/** The words of a text as one full-text configuration reads them. */
create function public.search_glossary_words(p_language public.document_language, p_text text)
returns text[]
language sql immutable parallel safe set search_path = '' as $$
  select tsvector_to_array(case p_language
    when 'english' then to_tsvector('english'::regconfig, p_text)
    else to_tsvector('french'::regconfig, p_text) end);
$$;

/**
 * The glossary's terms found in a text, in either direction: `found` is the side whose every word
 * is among the text's words (in the entry's own language), `other` the side to add. Terms in force
 * only (not retired).
 */
create function public.search_glossary_matches(p_text text)
returns table (language public.document_language, found text, other text)
language sql stable set search_path = '' as $$
  with active as (
    select g.language, g.term, g.equivalent
    from public.search_glossary_term g
    where not exists (
      select 1 from public.search_glossary_retirement r where r.term_id = g.id)
  ),
  sides as (
    select a.language, a.term as found, a.equivalent as other from active a
    union all
    select a.language, a.equivalent, a.term from active a
  ),
  text_words as (
    select l.language, public.search_glossary_words(l.language, left(p_text, 5000)) as words
    from unnest(enum_range(null::public.document_language)) as l(language)
  )
  select s.language, s.found, s.other
  from sides s
  join text_words w on w.language = s.language
  where cardinality(public.search_glossary_words(s.language, s.found)) > 0
    and public.search_glossary_words(s.language, s.found) <@ w.words;
$$;

/**
 * A query's text as a search of R115 reads it: the text itself, then, when the glossary arm is
 * passed, the equivalents of the glossary terms it holds. For the searches that take any word of
 * the query (a remark's candidates, the assistant).
 */
create function public.search_query_text(p_text text, p_arms public.search_arm[])
returns text
language sql stable set search_path = '' as $$
  select case
    when p_text is null or not ('glossary' = any(coalesce(p_arms, '{}'))) then p_text
    else p_text || coalesce((
      select ' ' || string_agg(distinct m.other, ' ')
      from public.search_glossary_matches(p_text) m
    ), '')
  end;
$$;

/**
 * A full-text query as a search of R115 reads it: when the glossary arm is passed, each glossary
 * term the text holds, in the query's own language, is rewritten as "the term or its equivalent",
 * the equivalent as a phrase. For the search screen, whose query takes every word of the text.
 */
create function public.search_glossary_query(
  p_config regconfig, p_text text, p_query tsquery, p_arms public.search_arm[]
) returns tsquery
language plpgsql stable set search_path = '' as $$
declare
  v_query tsquery := p_query;
  v_match record;
begin
  if p_query is null or p_text is null or numnode(p_query) = 0
    or not ('glossary' = any(coalesce(p_arms, '{}'))) then
    return p_query;
  end if;
  for v_match in
    select m.found, m.other from public.search_glossary_matches(p_text) m
    where m.language::text::regconfig = p_config
    order by m.found, m.other
  loop
    if numnode(phraseto_tsquery(p_config, v_match.other)) > 0 then
      v_query := ts_rewrite(v_query, plainto_tsquery(p_config, v_match.found),
        plainto_tsquery(p_config, v_match.found) || phraseto_tsquery(p_config, v_match.other));
    end if;
  end loop;
  return v_query;
end;
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array['search_glossary_words', 'search_glossary_matches',
    'search_query_text', 'search_glossary_query']
  loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to authenticated, service_role',
      v_function);
  end loop;
end;
$$;

/** A deployment administrator adds a term and its equivalent. */
create function public.add_search_glossary_term(
  p_language public.document_language, p_term text, p_equivalent text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_term text := btrim(regexp_replace(coalesce(p_term, ''), '\s+', ' ', 'g'));
  v_equivalent text := btrim(regexp_replace(coalesce(p_equivalent, ''), '\s+', ' ', 'g'));
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the glossary is edited by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if p_language is null then
    raise exception 'a language' using errcode = 'invalid_parameter_value';
  end if;
  if cardinality(public.search_glossary_words(p_language, v_term)) = 0
    or cardinality(public.search_glossary_words(p_language, v_equivalent)) = 0 then
    raise exception 'a term and an equivalent with a word the search can use'
      using errcode = 'AR241';
  end if;
  perform pg_advisory_xact_lock(726212);
  if exists (
    select 1 from public.search_glossary_term g
    where g.language = p_language
      and not exists (
        select 1 from public.search_glossary_retirement r where r.term_id = g.id)
      and ((lower(g.term) = lower(v_term) and lower(g.equivalent) = lower(v_equivalent))
        or (lower(g.term) = lower(v_equivalent) and lower(g.equivalent) = lower(v_term)))
  ) then
    raise exception 'already in the glossary' using errcode = 'AR240';
  end if;
  insert into public.search_glossary_term (language, term, equivalent, created_by)
  values (p_language, v_term, v_equivalent, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** A deployment administrator retires a term; it stays readable, no search uses it. */
create function public.retire_search_glossary_term(p_term_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the glossary is edited by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.search_glossary_term g where g.id = p_term_id) then
    raise exception 'no such term' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.search_glossary_retirement (term_id, retired_by)
  values (p_term_id, auth.uid())
  on conflict (term_id) do nothing;
end;
$$;

do $$
declare
  v_function text;
begin
  foreach v_function in array array['search_arms', 'set_search_arm', 'add_search_glossary_term',
    'retire_search_glossary_term']
  loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to authenticated', v_function);
  end loop;
end;
$$;

-- 3. The seed: generic trade terms, no text of any standard -----------------------------------------

insert into public.search_glossary_term (language, term, equivalent) values
  -- HVAC and smoke control
  ('french', 'CTA', 'centrale de traitement d''air'),
  ('french', 'UTA', 'unité de traitement d''air'),
  ('french', 'VMC', 'ventilation mécanique contrôlée'),
  ('french', 'CVC', 'chauffage ventilation climatisation'),
  ('french', 'PAC', 'pompe à chaleur'),
  ('french', 'VRV', 'volume de réfrigérant variable'),
  ('french', 'DRV', 'débit de réfrigérant variable'),
  ('french', 'VAV', 'volume d''air variable'),
  ('french', 'ECS', 'eau chaude sanitaire'),
  ('french', 'EFS', 'eau froide sanitaire'),
  ('french', 'CCF', 'clapet coupe-feu'),
  ('french', 'DAS', 'dispositif actionné de sécurité'),
  ('french', 'SSI', 'système de sécurité incendie'),
  ('french', 'CMSI', 'centralisateur de mise en sécurité incendie'),
  ('french', 'SDI', 'système de détection incendie'),
  ('french', 'RIA', 'robinet d''incendie armé'),
  ('french', 'GTC', 'gestion technique centralisée'),
  ('french', 'GTB', 'gestion technique du bâtiment'),
  ('french', 'DN', 'diamètre nominal'),
  ('french', 'PN', 'pression nominale'),
  ('french', 'clim', 'climatisation'),
  ('french', 'gaine', 'conduit'),
  ('french', 'tuyauterie', 'canalisation'),
  ('french', 'désenfumage', 'évacuation des fumées'),
  ('french', 'sprinkler', 'sprinkleur'),
  -- Electrical power and low current
  ('french', 'CFO', 'courants forts'),
  ('french', 'CFA', 'courants faibles'),
  ('french', 'TGBT', 'tableau général basse tension'),
  ('french', 'BT', 'basse tension'),
  ('french', 'HTA', 'haute tension A'),
  ('french', 'BAES', 'bloc autonome d''éclairage de sécurité'),
  ('french', 'DDR', 'dispositif différentiel résiduel'),
  ('french', 'Icc', 'courant de court-circuit'),
  -- The job and its pieces
  ('french', 'CCTP', 'cahier des clauses techniques particulières'),
  ('french', 'CCAP', 'cahier des clauses administratives particulières'),
  ('french', 'DPGF', 'décomposition du prix global et forfaitaire'),
  ('french', 'DOE', 'dossier des ouvrages exécutés'),
  ('french', 'MOE', 'maîtrise d''œuvre'),
  ('french', 'MOA', 'maîtrise d''ouvrage'),
  ('french', 'BET', 'bureau d''études techniques'),
  ('french', 'OPR', 'opérations préalables à la réception'),
  ('french', 'ERP', 'établissement recevant du public'),
  ('french', 'IGH', 'immeuble de grande hauteur'),
  ('french', 'FT', 'fiche technique'),
  -- English
  ('english', 'AHU', 'air handling unit'),
  ('english', 'FCU', 'fan coil unit'),
  ('english', 'VAV', 'variable air volume'),
  ('english', 'VRF', 'variable refrigerant flow'),
  ('english', 'HVAC', 'heating ventilation and air conditioning'),
  ('english', 'MVHR', 'mechanical ventilation with heat recovery'),
  ('english', 'DHW', 'domestic hot water'),
  ('english', 'CHW', 'chilled water'),
  ('english', 'LTHW', 'low temperature hot water'),
  ('english', 'BMS', 'building management system'),
  ('english', 'LV', 'low voltage'),
  ('english', 'MCC', 'motor control centre'),
  ('english', 'RCD', 'residual current device'),
  ('english', 'duct', 'ductwork'),
  ('english', 'fire damper', 'fire shutter');

-- 4. The three searches take the arms ---------------------------------------------------------------

-- Rebuilds a function from its own definition with the given edits, each expected a given number
-- of times, then drops the old signature. The new signature adds `p_arms` with an empty default, so
-- a caller that passes no arm runs the search exactly as before.
create function pg_temp.rebuild(p_signature text, p_edits text[], p_counts int[])
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
  v_seen int;
begin
  for i in 1 .. array_length(p_counts, 1) loop
    v_seen := (length(v_def) - length(replace(v_def, p_edits[2 * i - 1], '')))
      / length(p_edits[2 * i - 1]);
    if v_seen <> p_counts[i] then
      raise exception '%: edit % found % times, expected %', p_signature, i, v_seen, p_counts[i];
    end if;
    v_def := replace(v_def, p_edits[2 * i - 1], p_edits[2 * i]);
  end loop;
  execute format('drop function %s', p_signature::regprocedure);
  execute v_def;
end;
$$;

select pg_temp.rebuild(
  'public.search_fragments(uuid, text, text[], integer)',
  array[
    'p_limit integer DEFAULT 8)',
    'p_limit integer DEFAULT 8, p_arms public.search_arm[] DEFAULT ''{}''::public.search_arm[])',
    'left(p_query, 5000)',
    'public.search_query_text(left(p_query, 5000), p_arms)'
  ],
  array[1, 2]
);

select pg_temp.rebuild(
  'public.search_project_fragments(uuid, text, public.fragment_phase, uuid, public.piece_kind, date, integer)',
  array[
    'p_limit integer DEFAULT 50)',
    'p_limit integer DEFAULT 50, p_arms public.search_arm[] DEFAULT ''{}''::public.search_arm[])',
    'websearch_to_tsquery(''french''::regconfig, left(p_query, 500)) as fr',
    'public.search_glossary_query(''french''::regconfig, left(p_query, 500), '
      || 'websearch_to_tsquery(''french''::regconfig, left(p_query, 500)), p_arms) as fr',
    'websearch_to_tsquery(''english''::regconfig, left(p_query, 500)) as en',
    'public.search_glossary_query(''english''::regconfig, left(p_query, 500), '
      || 'websearch_to_tsquery(''english''::regconfig, left(p_query, 500)), p_arms) as en'
  ],
  array[1, 1, 1]
);

select pg_temp.rebuild(
  'public.assistant_search(uuid, text, public.fragment_phase[], public.piece_kind[], uuid, date, timestamp with time zone, integer, boolean, integer)',
  array[
    'p_limit integer DEFAULT 8)',
    'p_limit integer DEFAULT 8, p_arms public.search_arm[] DEFAULT ''{}''::public.search_arm[])',
    'left(p_question, 2000)',
    'public.search_query_text(left(p_question, 2000), p_arms)'
  ],
  array[1, 2]
);

do $$
declare
  v_function text;
begin
  foreach v_function in array array['search_fragments', 'search_project_fragments',
    'assistant_search']
  loop
    execute format('revoke execute on function public.%I from public, anon, authenticated, '
      'service_role', v_function);
    execute format('grant execute on function public.%I to authenticated, service_role',
      v_function);
  end loop;
end;
$$;
