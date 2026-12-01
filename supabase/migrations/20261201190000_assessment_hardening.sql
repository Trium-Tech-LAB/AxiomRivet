-- Hardening decided after the adversarial review of the LLM assessment (step 6).

-- 1. A human decision cannot be buried under a later LLM proposal, even by a concurrent run: the
--    comment row is locked, then the latest assessment is read. An LLM citation must also carry
--    enough text to prove something (same measure as the application: letters and digits).
create or replace function public.record_assessment(
  p_comment_id uuid,
  p_technical_merit public.technical_merit,
  p_contract_status public.contract_status,
  p_proposed_reply text,
  p_origin public.assessment_origin,
  p_status public.assessment_status,
  p_citations jsonb default '[]',
  p_missing_information text default null,
  p_undetermined_reason text default null,
  p_model text default null,
  p_prompt_version text default null,
  p_revises_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
  v_citation jsonb;
  v_ordinal integer := 0;
begin
  select c.project_id into v_project_id from public.comment c where c.id = p_comment_id;
  if v_project_id is null or not public.owns_project(v_project_id) then
    raise exception 'comment % not found', p_comment_id using errcode = 'foreign_key_violation';
  end if;
  -- Serializes the writers of one comment (owner checked above, so a stranger never locks it).
  perform 1 from public.comment c where c.id = p_comment_id for update;
  if jsonb_typeof(p_citations) <> 'array' then
    raise exception 'citations must be an array' using errcode = 'invalid_parameter_value';
  end if;
  -- Invariant 2: a proposal without a citation is undetermined on both axes.
  if p_origin = 'llm' and jsonb_array_length(p_citations) = 0
     and not (p_technical_merit = 'undetermined' and p_contract_status = 'undetermined') then
    raise exception 'an LLM proposal without citation must be undetermined'
      using errcode = 'check_violation';
  end if;
  -- The LLM proposes, the human decides (invariant 3): refused here as well as by the table check.
  if p_origin = 'llm' and p_status <> 'proposed' then
    raise exception 'an LLM row can only be proposed' using errcode = 'check_violation';
  end if;
  if p_origin = 'llm' and (
    select a.origin from public.assessment a
    where a.comment_id = p_comment_id order by a.seq desc limit 1
  ) = 'human' then
    raise exception 'human decision exists for comment %', p_comment_id using errcode = 'P0001';
  end if;
  if p_revises_id is not null and not exists (
    select 1 from public.assessment a where a.id = p_revises_id and a.comment_id = p_comment_id
  ) then
    raise exception 'revised assessment % is not one of this comment', p_revises_id
      using errcode = 'foreign_key_violation';
  end if;
  insert into public.assessment (
    project_id, comment_id, revises_id, technical_merit, contract_status, proposed_reply,
    missing_information, undetermined_reason, origin, model, prompt_version, status, author_id
  ) values (
    v_project_id, p_comment_id, p_revises_id, p_technical_merit, p_contract_status,
    p_proposed_reply, p_missing_information, p_undetermined_reason, p_origin, p_model,
    p_prompt_version, p_status, auth.uid()
  ) returning id into v_id;
  for v_citation in select value from jsonb_array_elements(p_citations) loop
    if p_origin = 'llm'
       and length(regexp_replace(v_citation ->> 'passage', '[^[:alnum:]]', '', 'g')) < 20 then
      raise exception 'citation passage has fewer than 20 letters or digits'
        using errcode = 'check_violation';
    end if;
    insert into public.citation (assessment_id, ordinal, project_id, fragment_id, passage)
    values (v_id, v_ordinal, v_project_id, (v_citation ->> 'fragment_id')::uuid,
      v_citation ->> 'passage');
    v_ordinal := v_ordinal + 1;
  end loop;
  return v_id;
end;
$$;

-- 2. The reason is a comma-separated list of identifiers, never free text. NOT VALID: rows are
--    insert-only, so an older free-text row cannot be rewritten; every new row is checked.
alter table public.assessment add constraint assessment_undetermined_reason_format
  check (undetermined_reason is null or undetermined_reason ~ '^[a-zA-Z]+(,[a-zA-Z]+)*$')
  not valid;

-- 3. Only a specification has fragments.
create function public.fragment_of_specification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d where d.id = new.document_id and d.type = 'specification'
  ) then
    raise exception 'fragments belong to a specification document'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger fragment_of_specification before insert on public.fragment
for each row execute function public.fragment_of_specification();

-- 4. Functions are not executable by anonymous callers: only the ones the application calls are
--    granted back, to signed-in users. (Trigger functions need no grant to fire.)
revoke execute on all functions in schema public from public, anon;
grant execute on function public.owns_project(uuid) to authenticated;
grant execute on function public.record_assessment to authenticated;
grant execute on function public.import_specification to authenticated;
grant execute on function public.import_comments to authenticated;
grant execute on function public.search_fragments to authenticated;
