-- The model's proposed sort of a remark at import (audit of 1.2). The table and the view exist
-- since 20261205140000: a model row is a proposal, only a person's row sets the action
-- (invariant 3), and every function that acts on a sort reads origin 'human' only. Until now no
-- model row was ever written. The server writes them with the service role after a return is
-- imported, from one bounded call per batch of remarks; this migration adds what the proposal
-- needs to be reported on and audited like every other model result (ROADMAP.md, "Continuous
-- improvement").

-- 1. Which model and prompt proposed it ------------------------------------------------------------

alter table public.remark_sort
  add column model text check (model is null or length(model) between 1 and 200),
  add column prompt_version text
    check (prompt_version is null or prompt_version ~ '^[a-z]+-[0-9]{1,6}$'),
  add constraint remark_sort_model_named
    check ((origin = 'model') = (model is not null and prompt_version is not null)) not valid;
-- Not valid: no application code wrote a model row before, but a deployment's tests or a hand
-- insert may have; such a row stays readable and cannot be reported on (no prompt version).

/** The latest proposal per remark, with its id and prompt, for feedback and the indicative label. */
create or replace view public.remark_sort_state with (security_invoker = true) as
select c.id as comment_id, c.project_id, c.document_id,
  coalesce(h.action::text, 'to_sort') as action,
  p.action as proposed_action,
  h.author_id as sorted_by,
  h.created_at as sorted_at,
  p.id as proposal_id,
  p.prompt_version as proposal_prompt_version
from public.comment c
left join lateral (
  select s.action, s.author_id, s.created_at from public.remark_sort s
  where s.comment_id = c.id and s.origin = 'human' order by s.seq desc limit 1
) h on true
left join lateral (
  select s.id, s.action, s.prompt_version from public.remark_sort s
  where s.comment_id = c.id and s.origin = 'model' order by s.seq desc limit 1
) p on true;

-- 2. The subject -------------------------------------------------------------------------------------

-- The sort prompt's versions (src/lib/register/sort-prompt.ts "sort-N").
insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'remark_sort', 1, false, true);

-- 3. Who may report on a proposal: who reads the remark (as for an assessment) -------------------

do $$
declare
  v_def text;
  v_else constant text := E'    else\n      raise exception ';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position('''remark_sort''' in v_def) = 0 then
    if position(v_else || '''no scope rule' in v_def) = 0 then
      raise exception 'require_scope_of: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''no scope rule',
      E'    when \'remark_sort\' then\n'
      || E'      select c.project_id, public.in_scope(c.project_id, c.work_package_id)\n'
      || E'          and public.can_read_document(c.document_id)\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.remark_sort s join public.comment c on c.id = s.comment_id\n'
      || E'      where s.id = p_id;\n'
      || v_else || '''no scope rule');
  end if;

  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, '
    'public.feedback_category, text)'::regprocedure);
  if position('''remark_sort''' in v_def) = 0 then
    if position(v_else || '''result not found' in v_def) = 0 then
      raise exception 'send_feedback: expected its else branch';
    end if;
    -- A person's sort is a decision, not a result: only the model's proposal is reported on.
    execute replace(v_def, v_else || '''result not found',
      E'    when \'remark_sort\' then\n'
      || E'      select s.project_id, \'remark_sort\', public.prompt_number(s.prompt_version)\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.remark_sort s\n'
      || E'      where s.id = p_subject_id and s.origin = \'model\'\n'
      || E'        and s.prompt_version is not null;\n'
      || v_else || '''result not found');
  end if;
end;
$$;

-- 4. The sampled audit: same body as 20270105100100, plus the proposals -------------------------

do $$
declare
  v_def text;
  v_tail constant text := E'    and t.created_at >= p_period_start and t.created_at < p_period_end;\n';
begin
  v_def := pg_get_functiondef('public.audit_population(uuid, timestamptz, timestamptz)'::regprocedure);
  if position('''remark_sort''' in v_def) = 0 then
    if position(v_tail in v_def) = 0 then
      raise exception 'audit_population: expected its last branch (tag_reading)';
    end if;
    execute replace(v_def, v_tail,
      E'    and t.created_at >= p_period_start and t.created_at < p_period_end\n'
      || E'  union all\n'
      || E'  -- The model''s proposed sort of a remark; a person''s sort is a decision, not a result.\n'
      || E'  select \'remark_sort\'::public.result_kind, r.id, s.kind, s.key, s.version,\n'
      || E'    \'finding\'::public.audit_stratum\n'
      || E'  from public.remark_sort r\n'
      || E'  join public.validation_subject s on s.kind = \'feature\' and s.key = \'remark_sort\'\n'
      || E'    and s.version = public.prompt_number(r.prompt_version) and s.enabled\n'
      || E'  where r.project_id = p_project_id and r.origin = \'model\'\n'
      || E'    and r.created_at >= p_period_start and r.created_at < p_period_end;\n');
  end if;
end;
$$;
