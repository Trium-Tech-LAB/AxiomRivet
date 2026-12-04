-- R8, bulk intake: a kind the model proposed is a result of the feature piece_classification. Like
-- every model result it takes feedback and is drawn in the sampled audit. A kind the rules gave is
-- not a model result and takes neither.

create or replace function public.send_feedback(
  p_subject_kind public.result_kind,
  p_subject_id uuid,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
  v_key text;
  v_version integer;
  v_id uuid;
begin
  case p_subject_kind
    when 'check_result' then
      select r.project_id, r.rule::text, r.rule_version into v_project, v_key, v_version
      from public.check_result r where r.id = p_subject_id;
    when 'assessment' then
      select a.project_id, 'assessment', public.prompt_number(a.prompt_version)
      into v_project, v_key, v_version
      from public.assessment a where a.id = p_subject_id;
    when 'requirement_version' then
      select v.project_id, 'requirement_proposal', public.prompt_number(v.prompt_version)
      into v_project, v_key, v_version
      from public.requirement_version v where v.id = p_subject_id;
    when 'intake_file' then
      select i.project_id, 'piece_classification', public.prompt_number(i.prompt_version)
      into v_project, v_key, v_version
      from public.intake_file i where i.id = p_subject_id and i.origin = 'model';
    else
      raise exception 'result not found' using errcode = 'insufficient_privilege';
  end case;
  if auth.uid() is null or v_project is null or not public.is_member(v_project) then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id)
  values (v_project, p_subject_kind, p_subject_id, v_key, v_version, p_category,
    nullif(btrim(p_comment), ''), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.audit_population(
  p_project_id uuid, p_period_start timestamptz, p_period_end timestamptz
) returns table (
  result_kind public.result_kind, result_id uuid, subject_kind public.subject_kind,
  subject_key text, subject_version integer, stratum public.audit_stratum
)
language sql stable security definer set search_path = '' as $$
  select 'check_result'::public.result_kind, r.id, s.kind, s.key, s.version,
    case public.displayed_check_state(r.state::text, r.rule, r.rule_version)
      when 'violated' then 'finding' when 'possible_gap' then 'finding'
      when 'satisfied' then 'no_gap' when 'not_shown_fire_safety' then 'no_gap'
      else 'other'
    end::public.audit_stratum
  from public.check_result r
  join public.validation_subject s on s.rule = r.rule and s.version = r.rule_version and s.enabled
  where r.project_id = p_project_id
    and r.created_at >= p_period_start and r.created_at < p_period_end
  union all
  select 'assessment'::public.result_kind, a.id, s.kind, s.key, s.version,
    case a.contract_status
      when 'in_scope' then 'no_gap' when 'undetermined' then 'other' else 'finding'
    end::public.audit_stratum
  from public.assessment a
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assessment'
    and s.version = public.prompt_number(a.prompt_version) and s.enabled
  where a.project_id = p_project_id and a.origin = 'llm'
    and a.created_at >= p_period_start and a.created_at < p_period_end
  union all
  select 'requirement_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.requirement_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'requirement_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.created_at >= p_period_start and v.created_at < p_period_end
  union all
  select 'intake_file'::public.result_kind, i.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.intake_file i
  join public.validation_subject s on s.kind = 'feature' and s.key = 'piece_classification'
    and s.version = public.prompt_number(i.prompt_version) and s.enabled
  where i.project_id = p_project_id and i.origin = 'model'
    and i.created_at >= p_period_start and i.created_at < p_period_end;
$$;
