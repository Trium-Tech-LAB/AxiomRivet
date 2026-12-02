-- Test-suite audit of v0 (docs/reviews/test-audit-v0.md): findings 10, 11 and 15.

-- 1. Token usage of an LLM call, when the provider reports it (finding 10). Insert-only like the
--    rest of the row; null for human rows and for providers that give no count.
alter table public.assessment
  add column input_tokens integer check (input_tokens >= 0),
  add column output_tokens integer check (output_tokens >= 0);

-- The view expanded `a.*` when it was created: it must be replaced to expose the new columns.
-- The new columns come last, so the existing ones keep their position; grants are kept.
create or replace view public.current_assessment with (security_invoker = true) as
select distinct on (a.comment_id) a.*
from public.assessment a
order by a.comment_id, a.seq desc;

-- 2. record_assessment takes the usage. Same checks as before, with one change (finding 11): the
--    minimum citation length is counted like the application does (norm() in
--    src/lib/assessment/verify.ts): NFKC first, then letters and digits. Without it, a passage
--    with ligatures or superscripts passed the application check and was refused here, which
--    stopped the whole run.
drop function public.record_assessment(
  uuid, public.technical_merit, public.contract_status, text, public.assessment_origin,
  public.assessment_status, jsonb, text, text, text, text, uuid
);

create function public.record_assessment(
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
  p_revises_id uuid default null,
  p_input_tokens integer default null,
  p_output_tokens integer default null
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
    missing_information, undetermined_reason, origin, model, prompt_version, status, author_id,
    input_tokens, output_tokens
  ) values (
    v_project_id, p_comment_id, p_revises_id, p_technical_merit, p_contract_status,
    p_proposed_reply, p_missing_information, p_undetermined_reason, p_origin, p_model,
    p_prompt_version, p_status, auth.uid(), p_input_tokens, p_output_tokens
  ) returning id into v_id;
  for v_citation in select value from jsonb_array_elements(p_citations) loop
    if p_origin = 'llm' and length(regexp_replace(
         normalize(v_citation ->> 'passage', nfkc), '[^[:alnum:]]', '', 'g')) < 20 then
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

-- A new function gets the default privileges: grant it back exactly as it was.
revoke execute on function public.record_assessment from public, anon;
grant execute on function public.record_assessment to authenticated;

-- 3. No role, not even service_role, deletes an assessment or a citation on its own (finding 15).
--    Only the deletion of the whole project removes them: by then the project row is gone.
create function public.refuse_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.project p where p.id = old.project_id) then
    raise exception '% is insert-only: rows leave only with their project', tg_table_name
      using errcode = 'insufficient_privilege';
  end if;
  return old;
end;
$$;

create trigger assessment_refuse_delete before delete on public.assessment
for each row execute function public.refuse_delete();
create trigger citation_refuse_delete before delete on public.citation
for each row execute function public.refuse_delete();

-- Like every function of the schema, not executable by anonymous callers (a trigger needs no grant).
revoke execute on function public.refuse_delete from public, anon;
