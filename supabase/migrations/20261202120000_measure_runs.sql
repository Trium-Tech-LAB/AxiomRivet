-- Step 11: reproducible measurement. Tagged run rows measure the model in place without ever
-- becoming the current assessment of a comment, and the wall time of each call is recorded.

-- 1. run_id tags the rows of one `pnpm measure` run (always LLM rows); duration_ms is the wall
--    time of the model call, null when no call was made. Both stay insert-only like the row.
alter table public.assessment
  add column run_id uuid,
  add column duration_ms integer check (duration_ms >= 0),
  add constraint assessment_run_is_llm check (run_id is null or origin = 'llm');
create index assessment_run_idx on public.assessment (project_id, run_id) where run_id is not null;

-- 2. A run row is never the current assessment, so the review screen, the export and the
--    assessment loop stay as they were. The new columns come last: grants are kept.
create or replace view public.current_assessment with (security_invoker = true) as
select distinct on (a.comment_id) a.*
from public.assessment a
where a.run_id is null
order by a.comment_id, a.seq desc;

-- 3. record_assessment takes the tag and the duration. Same checks as before, with two changes:
--    the human-decision check and the revised-row check read only untagged rows, so that a run
--    row never hides or fakes a human decision.
drop function public.record_assessment(
  uuid, public.technical_merit, public.contract_status, text, public.assessment_origin,
  public.assessment_status, jsonb, text, text, text, text, uuid, integer, integer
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
  p_output_tokens integer default null,
  p_run_id uuid default null,
  p_duration_ms integer default null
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
    where a.comment_id = p_comment_id and a.run_id is null order by a.seq desc limit 1
  ) = 'human' then
    raise exception 'human decision exists for comment %', p_comment_id using errcode = 'P0001';
  end if;
  if p_revises_id is not null and not exists (
    select 1 from public.assessment a
    where a.id = p_revises_id and a.comment_id = p_comment_id and a.run_id is null
  ) then
    raise exception 'revised assessment % is not one of this comment', p_revises_id
      using errcode = 'foreign_key_violation';
  end if;
  insert into public.assessment (
    project_id, comment_id, revises_id, technical_merit, contract_status, proposed_reply,
    missing_information, undetermined_reason, origin, model, prompt_version, status, author_id,
    input_tokens, output_tokens, run_id, duration_ms
  ) values (
    v_project_id, p_comment_id, p_revises_id, p_technical_merit, p_contract_status,
    p_proposed_reply, p_missing_information, p_undetermined_reason, p_origin, p_model,
    p_prompt_version, p_status, auth.uid(), p_input_tokens, p_output_tokens, p_run_id,
    p_duration_ms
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
