-- R142: passages of the contract and of the standards proposed for a passage of a design office
-- deliverable (maintainer, 2026-12-16).
--
-- A person who checks a deliverable of the register (a section of a calculation note, a datasheet)
-- asks, passage by passage, which passages of the contract and of the standards deal with the same
-- subject. The server searches them as the remark candidates are searched (full text, and the
-- vector index merged by reciprocal rank fusion in hybrid mode), under the caller's own rights,
-- and records what it proposed. A person confirms or rejects each pairing. Nothing here checks
-- anything: a pairing says that two passages deal with the same subject, never that they agree
-- (two flows of 4,200 and 2,400 m3/h read alike to a vector index). The rule engine stays the only
-- check, on values a person validated.
--
-- - `pairing_proposal`: one search for one passage of a deliverable, with the mode it ran in and
--   why a vector search fell back; `pairing_candidate`: each passage proposed, its side (contract
--   or standard) and its rank. Written by `record_pairing_proposal` only, from the caller's own
--   session: the passages it names must be ones the caller reads, so a member calling it directly
--   records nothing the screen would not have shown them.
-- - `pairing_decision`: a person's confirmation or rejection of one proposed pairing, insert-only;
--   the latest for a pair of passages holds, the earlier ones stay readable (invariant 6). Written
--   by `decide_pairing` only, never through the API (an outside model writes no decision).
-- - Who: a person of the internal party holding a working role on the project (producer, change
--   manager, checker or approver), who reads the deliverable's index and each passage proposed. A
--   design office reads none of it: it checks nothing here, as for the notes' requirements.
-- - The feature is the validation subject `deliverable_pairing`, version 1, not validated: every
--   proposal is shown "not validated, indicative result", with a feedback button, and drawn by the
--   sampled audit. No model is called: the embedding is computed on the server's own machine, and
--   a passage of a standard reaches no model provider through this feature.
-- - `search_reference_passages`: the full-text half of the standards side, as a remark's
--   candidates are searched but over the reference texts of R17, read with the caller's rights
--   (a standard's passage is hidden outside `licensed_text`, as everywhere).
--
-- The full text of a deliverable's passage is searched by its first distinct words only (the
-- server caps them, src/lib/pairing/search.server.ts): a long passage as an OR of hundreds of
-- lexemes would rank past the statement timeout; the vector search reads the whole passage.
--
-- Error codes: AR270 (not a passage of a deliverable of the register), AR271 (a proposed passage
-- is not a passage of the contract or of a standard the caller reads), AR272 (no such proposal).

-- 1. Tables ---------------------------------------------------------------------------------------

create table public.pairing_proposal (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The deliverable's index and the passage of it the search was run for.
  document_id uuid not null,
  fragment_id uuid not null,
  mode text not null check (mode in ('full_text', 'hybrid')),
  -- Why a side's vector search answered with full text alone, in hybrid mode.
  contract_fallback text
    check (contract_fallback in ('qdrant_unavailable', 'model_unavailable', 'index_stale')),
  reference_fallback text
    check (reference_fallback in ('qdrant_unavailable', 'model_unavailable', 'index_stale')),
  -- The author's access when searching: a search by an account limited to some work packages
  -- holds only the passages of those packages, and is shown again only to its author.
  author_access text not null check (author_access in ('full', 'limited')),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (id, project_id),
  check (mode = 'hybrid' or (contract_fallback is null and reference_fallback is null)),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade
);
create index pairing_proposal_fragment_idx on public.pairing_proposal (fragment_id, seq desc);
create index pairing_proposal_document_idx on public.pairing_proposal (document_id);

create table public.pairing_candidate (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  proposal_id uuid not null,
  -- The deliverable's index and passage, copied from the proposal: a pair is (fragment, source).
  document_id uuid not null,
  fragment_id uuid not null,
  source_fragment_id uuid not null,
  side text not null check (side in ('contract', 'reference')),
  rank integer not null check (rank between 1 and 20),
  created_at timestamptz not null default now(),
  unique (proposal_id, source_fragment_id),
  unique (proposal_id, side, rank),
  foreign key (proposal_id, project_id) references public.pairing_proposal (id, project_id)
    on delete cascade,
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (source_fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade
);
create index pairing_candidate_pair_idx
  on public.pairing_candidate (fragment_id, source_fragment_id);
create index pairing_candidate_source_idx on public.pairing_candidate (source_fragment_id);

create table public.pairing_decision (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  candidate_id uuid not null references public.pairing_candidate (id) on delete cascade,
  -- Copied from the candidate: the latest decision on a pair of passages holds, whichever search
  -- proposed it.
  document_id uuid not null,
  fragment_id uuid not null,
  source_fragment_id uuid not null,
  decision text not null check (decision in ('confirmed', 'rejected')),
  decided_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade,
  foreign key (source_fragment_id, project_id) references public.fragment (id, project_id)
    on delete cascade
);
create index pairing_decision_pair_idx
  on public.pairing_decision (fragment_id, source_fragment_id, seq desc);
create index pairing_decision_candidate_idx on public.pairing_decision (candidate_id);

-- 2. Helpers --------------------------------------------------------------------------------------

/**
 * Whether the caller may pair passages on this project: a person of the internal party (full or
 * limited access, never through the API) holding a working role.
 */
create function public.pairing_actor(p_project_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and not public.is_api_session()
    and coalesce(public.access_level(p_project_id) in ('full', 'limited'), false)
    and public.has_role(p_project_id,
      array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
$$;

/**
 * Whether the caller reads this passage as a source of a pairing: a passage of the contract, of a
 * change order or of a reference text (R17), of a piece the caller reads, and, for a standard,
 * held as text by the deployment (`fragment_held`, as the policy `fragment_reference_text`).
 * Invoker's rights: its callers are definer functions, and a caller of its own adds the row-level
 * security of `fragment` to these checks.
 */
create function public.pairing_source_readable(p_fragment_id uuid, p_project_id uuid)
returns text
language sql stable set search_path = '' as $$
  select case when f.phase = 'reference' then 'reference' else 'contract' end
  from public.fragment f
  where f.id = p_fragment_id and f.project_id = p_project_id
    and f.phase in ('contract', 'change_order', 'reference')
    -- A change order only while in force, as a remark's candidates and a citation (AR040).
    and (f.phase <> 'change_order' or public.change_order_in_force(f.document_id,
      (now() at time zone 'utc')::date, now()))
    and public.can_read_document(f.document_id)
    and public.fragment_held(f.id);
$$;

-- 3. Guards, insert-only, audit, row-level security ----------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['pairing_proposal', 'pairing_candidate', 'pairing_decision'] loop
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_delete before delete on public.%1$s
      for each row execute function public.refuse_delete()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy second_factor on public.%I as restrictive for all to authenticated '
      'using ((select public.require_aal2())) with check ((select public.require_aal2()))', t);
    -- An API session reads only the projects its token names (R119).
    execute format('create policy api_projects on public.%I as restrictive for all '
      'using ((select not public.is_api_session()) or public.api_reaches(project_id)) '
      'with check ((select not public.is_api_session()) or public.api_reaches(project_id))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%I from service_role', t);
  end loop;
end;
$$;
-- A search and a decision are acts; each candidate is part of its search's act.
create trigger audit after insert on public.pairing_proposal
for each row execute function public.audit_row();
create trigger audit after insert on public.pairing_decision
for each row execute function public.audit_row();

-- Read by a person of the internal party who reads the deliverable's index (every index with
-- full access, those of its packages with limited access: sets computed once per statement, as
-- the policies of `fragment`) and, for a candidate or a decision, the passage proposed, looked
-- up by its key under the caller's own row-level security.
create policy pairing_proposal_select on public.pairing_proposal for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents())));
create policy pairing_candidate_select on public.pairing_candidate for select to authenticated
  using ((project_id in (select public.full_projects())
      or (project_id in (select public.limited_projects())
        and document_id in (select public.readable_documents())))
    and exists (select 1 from public.fragment f where f.id = source_fragment_id));
create policy pairing_decision_select on public.pairing_decision for select to authenticated
  using ((project_id in (select public.full_projects())
      or (project_id in (select public.limited_projects())
        and document_id in (select public.readable_documents())))
    and exists (select 1 from public.fragment f where f.id = source_fragment_id));

-- The decision that holds on each pair of passages, read with the caller's rights.
create view public.current_pairing_decision with (security_invoker = true) as
select distinct on (d.fragment_id, d.source_fragment_id) d.id, d.project_id, d.document_id,
  d.candidate_id, d.fragment_id, d.source_fragment_id, d.decision, d.decided_by, d.decided_at
from public.pairing_decision d
order by d.fragment_id, d.source_fragment_id, d.seq desc;
revoke all on public.current_pairing_decision from anon, authenticated;
grant select on public.current_pairing_decision to authenticated;

revoke all on sequence public.pairing_proposal_seq_seq, public.pairing_decision_seq_seq
  from anon, authenticated;

-- 4. What a person writes -------------------------------------------------------------------------

/**
 * Records one search for one passage of a deliverable: the passages proposed on each side, best
 * first, as the server found them with the caller's own rights. Returns the candidates recorded,
 * each with its id, so that a person can decide on it and report on it.
 */
create function public.record_pairing_proposal(
  p_fragment_id uuid,
  p_mode text,
  p_contract uuid[],
  p_reference uuid[],
  p_contract_fallback text default null,
  p_reference_fallback text default null
) returns table (candidate_id uuid, source_fragment_id uuid, side text, rank integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_document uuid;
  v_proposal uuid;
  v_contract uuid[] := coalesce(p_contract, '{}');
  v_reference uuid[] := coalesce(p_reference, '{}');
begin
  perform public.require_aal2();
  select f.project_id, f.document_id into v_project, v_document
  from public.fragment f
  join public.document d on d.id = f.document_id and d.project_id = f.project_id
  where f.id = p_fragment_id and f.phase = 'execution'
    and d.type = 'execution_document' and d.register_entry_id is not null;
  if v_project is null then
    raise exception 'not a passage of a deliverable of the register' using errcode = 'AR270';
  end if;
  if not public.pairing_actor(v_project) or not public.can_read_document(v_document) then
    raise exception 'only a person of the internal party with a working role pairs passages'
      using errcode = 'insufficient_privilege';
  end if;
  if cardinality(v_contract) > 20 or cardinality(v_reference) > 20
     or (select count(distinct x) from unnest(v_contract || v_reference) x)
       <> cardinality(v_contract) + cardinality(v_reference)
     or exists (select 1 from unnest(v_contract) x
       where public.pairing_source_readable(x, v_project) is distinct from 'contract')
     or exists (select 1 from unnest(v_reference) x
       where public.pairing_source_readable(x, v_project) is distinct from 'reference') then
    raise exception 'a proposed passage is a passage of the contract or of a standard the caller reads, named once'
      using errcode = 'AR271';
  end if;
  insert into public.pairing_proposal (project_id, document_id, fragment_id, mode,
    contract_fallback, reference_fallback, author_access)
  values (v_project, v_document, p_fragment_id, p_mode,
    case when p_mode = 'hybrid' then p_contract_fallback end,
    case when p_mode = 'hybrid' then p_reference_fallback end,
    public.access_level(v_project))
  returning id into v_proposal;
  return query
  insert into public.pairing_candidate as c (project_id, proposal_id, document_id, fragment_id,
    source_fragment_id, side, rank)
  select v_project, v_proposal, v_document, p_fragment_id, s.id, s.side, s.rank::integer
  from (
    select x.id, 'contract' as side, x.n as rank from unnest(v_contract) with ordinality x(id, n)
    union all
    select x.id, 'reference', x.n from unnest(v_reference) with ordinality x(id, n)
  ) s
  returning c.id, c.source_fragment_id, c.side, c.rank;
end;
$$;

/**
 * A person's confirmation or rejection of one proposed pairing. The latest decision on a pair of
 * passages holds; it says that the two passages deal with the same subject, or not, never that
 * the deliverable meets the passage.
 */
create function public.decide_pairing(p_candidate_id uuid, p_decision text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_candidate public.pairing_candidate;
  v_document uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  select c.* into v_candidate from public.pairing_candidate c where c.id = p_candidate_id;
  v_document := v_candidate.document_id;
  if v_candidate.id is null or not public.pairing_actor(v_candidate.project_id)
     or not public.can_read_document(v_document) then
    raise exception 'no such proposal' using errcode = 'AR272';
  end if;
  if public.pairing_source_readable(v_candidate.source_fragment_id, v_candidate.project_id)
     is distinct from v_candidate.side then
    raise exception 'no such proposal' using errcode = 'AR272';
  end if;
  insert into public.pairing_decision (project_id, candidate_id, document_id, fragment_id,
    source_fragment_id, decision)
  values (v_candidate.project_id, v_candidate.id, v_candidate.document_id, v_candidate.fragment_id,
    v_candidate.source_fragment_id, p_decision)
  returning id into v_id;
  return v_id;
end;
$$;

-- 5. The full-text half of the standards side -----------------------------------------------------

/**
 * The passages of the reference texts (R17) of a project that share words with a query, best
 * first, as a remark's candidates are searched over the contract (`search_fragments`, any word of
 * the query, accents folded, the glossary arm applied): read with the caller's rights, so a
 * standard's passage outside `licensed_text`, or a piece outside the caller's packages, is not
 * there. The query's terms are computed once (materialized), not once per passage.
 */
create function public.search_reference_passages(
  p_project_id uuid,
  p_query text,
  p_limit integer default 5,
  p_arms public.search_arm[] default '{}'
) returns table (id uuid, rank real)
language sql stable set search_path = '' as $$
  with terms as materialized (
    select
      (select to_tsquery('simple'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(public.search_words(
          public.search_query_text(left(p_query, 5000), p_arms))) as lexeme) as fr,
      (select to_tsquery('english'::regconfig, string_agg(quote_literal(lexeme), ' | '))
        from unnest(to_tsvector('english'::regconfig,
          public.search_query_text(left(p_query, 5000), p_arms)))) as en
  )
  ,
  -- Two stages: the cheap rank over every match, then the cover-density rank of `search_fragments`
  -- over the best 200 only. ts_rank_cd's cost grows with the number of query terms times the
  -- matches, and a deliverable's passage holds many more terms than a remark.
  matched as materialized (
    select f.id, f.document_id, f.ordinal, d.imported_at, d.language, f.search,
      f.search_english
    from public.live_fragment f
    join public.document d on d.id = f.document_id
    cross join terms
    where f.project_id = p_project_id
      and f.phase = 'reference'
      and ((d.language = 'french' and f.search @@ terms.fr)
        or (d.language = 'english' and f.search_english @@ terms.en))
    order by case d.language when 'english' then ts_rank(f.search_english, terms.en)
      else ts_rank(f.search, terms.fr) end desc, d.imported_at, f.document_id, f.ordinal
    limit 200
  )
  select m.id,
    case m.language when 'english' then ts_rank_cd(m.search_english, terms.en)
      else ts_rank_cd(m.search, terms.fr) end as rank
  from matched m
  cross join terms
  order by 2 desc, m.imported_at, m.document_id, m.ordinal
  limit least(greatest(p_limit, 1), 20);
$$;

-- 6. The validation subject, feedback, the sampled audit --------------------------------------------

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'deliverable_pairing', 1, false, true);

do $$
declare
  v_def text;
  v_else constant text := E'    else\n      raise exception ';
  v_end constant text := 'p_period_end;';
begin
  -- Who may report on a proposal: who reads the deliverable's index and the passage proposed.
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position('''deliverable_pairing''' in v_def) = 0 then
    if position(v_else || '''no scope rule' in v_def) = 0 then
      raise exception 'require_scope_of: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''no scope rule',
      E'    when \'deliverable_pairing\' then\n'
      || E'      select c.project_id, public.can_read_document(p.document_id)\n'
      || E'          and public.pairing_source_readable(c.source_fragment_id, c.project_id)\n'
      || E'            is not distinct from c.side\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.pairing_candidate c\n'
      || E'      join public.pairing_proposal p on p.id = c.proposal_id\n'
      || E'      where c.id = p_id;\n'
      || v_else || '''no scope rule');
  end if;

  -- A proposed passage is a result; a design office reads none, so it reports on none.
  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, '
    'public.feedback_category, text)'::regprocedure);
  if position('''deliverable_pairing''' in v_def) = 0 then
    if position(v_else || '''result not found' in v_def) = 0 then
      raise exception 'send_feedback: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''result not found',
      E'    when \'deliverable_pairing\' then\n'
      || E'      select c.project_id, \'deliverable_pairing\', 1\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.pairing_candidate c\n'
      || E'      where c.id = p_subject_id\n'
      || E'        and coalesce(public.access_level(c.project_id) in (\'full\', \'limited\'), false);\n'
      || v_else || '''result not found');
  end if;

  -- The sampled audit draws the passages proposed in the period, as a branch after the last one:
  -- the query ends at the one `p_period_end;` of the function, whichever step added that last
  -- branch (note carry-over, R96, or site decisions, R141).
  v_def := pg_get_functiondef('public.audit_population(uuid, timestamptz, timestamptz)'::regprocedure);
  if position('''deliverable_pairing''' in v_def) = 0 then
    if (length(v_def) - length(replace(v_def, v_end, ''))) / length(v_end) <> 1 then
      raise exception 'audit_population: expected the end of its query once';
    end if;
    execute replace(v_def, v_end,
      E'p_period_end\n'
      || E'  union all\n'
      || E'  -- R142: a passage of the contract or of a standard proposed for a deliverable''s passage.\n'
      || E'  select \'deliverable_pairing\'::public.result_kind, c.id, s.kind, s.key, s.version,\n'
      || E'    \'finding\'::public.audit_stratum\n'
      || E'  from public.pairing_candidate c\n'
      || E'  join public.validation_subject s on s.kind = \'feature\'\n'
      || E'    and s.key = \'deliverable_pairing\' and s.version = 1 and s.enabled\n'
      || E'  where c.project_id = p_project_id\n'
      || E'    and c.created_at >= p_period_start and c.created_at < p_period_end;');
  end if;
end;
$$;

-- 7. Grants ---------------------------------------------------------------------------------------

revoke execute on function public.pairing_actor, public.pairing_source_readable,
  public.record_pairing_proposal, public.decide_pairing, public.search_reference_passages
  from public, anon;
grant execute on function public.record_pairing_proposal, public.decide_pairing,
  public.search_reference_passages to authenticated;
-- The policies and the scope rule call the helpers as the caller.
grant execute on function public.pairing_actor, public.pairing_source_readable to authenticated;
