-- Feedback on every result of a rule or model-based feature that is not validated (ROADMAP.md,
-- "Continuous improvement"), for the results that had no button, after an expert schema review
-- (2026-12-06). Enum values in 20270105100000.
--
-- Stored results go through send_feedback, as before: the model's proposal of a calculation-note
-- item (R19, feature `note_inventory`), a precedence the rule decided (R18, R36, `precedence`), a
-- reading of a drawing's tags (R21, `tag_reading`). They are drawn in the sampled audit.
--
-- Computed results have no row: a calibrated duration (R40, `duration_calibration`) and an item of
-- the smoke control reconciliation (R27, `smoke_reconciliation`, fire safety). send_item_feedback
-- names the row the value is computed from (the project, or a document) and a locator, checks both
-- under the caller's rights, and keeps what was displayed in `feedback.detail`, written by the
-- server from rows it checks again: the duration recomputed, a smoke item's zone on the note and a
-- drawing's tag among that drawing's read tags. One item cannot be checked again, a tag on a
-- listing that no zone names (`schedules_extra`): the listing is parsed when the screen reads it,
-- so that tag is kept as the person reported it, on a listing the caller reads. They are not drawn in the sampled audit: a value computed when read
-- has no population a seed can draw again (evals/AUDIT.md says so).

-- 1. What a computed result was when the person reported it --------------------------------------

alter table public.feedback
  add column detail jsonb
    check (detail is null or (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 1000)),
  add constraint feedback_detail_computed
    check ((subject_kind in ('duration_value', 'smoke_reconciliation_item')) = (detail is not null));

-- 2. The subjects -----------------------------------------------------------------------------------

-- The inventory's prompt versions (src/lib/calc-note/prompt.ts "inventory-N"); the first is no
-- longer run. Precedence is a rule of the database (precedence_proposal), version 1 until it is
-- versioned; tag readings carry their engine "tags-N" (src/lib/tags/read.server.ts).
insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'note_inventory', 1, false, false),
  ('feature', 'note_inventory', 2, false, true),
  ('feature', 'precedence', 1, false, true),
  ('feature', 'tag_reading', 1, false, true),
  ('feature', 'smoke_reconciliation', 1, true, true);

-- 3. Who may report on a stored result --------------------------------------------------------------

-- require_scope_of ignores v_ok for a full account and returns when no row is found, so each new
-- branch puts its test in v_ok and send_feedback repeats the row filters (expert review).
do $$
declare
  v_def text;
  v_else constant text := E'    else\n      raise exception ';
begin
  v_def := pg_get_functiondef('public.require_scope_of(text, uuid)'::regprocedure);
  if position('''note_item''' in v_def) = 0 then
    if position(v_else || '''no scope rule' in v_def) = 0 then
      raise exception 'require_scope_of: expected its else branch';
    end if;
    execute replace(v_def, v_else || '''no scope rule',
      E'    when \'note_item\' then\n'
      || E'      select n.project_id, public.can_read_note(n.document_id)\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.note_item n where n.id = p_id;\n'
      || E'    when \'precedence_decision\' then\n'
      || E'      select d.project_id, false\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.precedence_decision d where d.id = p_id;\n'
      || E'    when \'tag_reading\' then\n'
      || E'      select t.project_id, public.can_read_document(t.document_id)\n'
      || E'      into v_project, v_ok\n'
      || E'      from public.tag_reading t where t.id = p_id;\n'
      || E'    when \'duration_value\', \'smoke_reconciliation_item\' then\n'
      || E'      -- Computed when read: send_item_feedback checks them, send_feedback refuses them.\n'
      || E'      return;\n'
      || v_else || '''no scope rule');
  end if;

  v_def := pg_get_functiondef('public.send_feedback(public.result_kind, uuid, '
    'public.feedback_category, text)'::regprocedure);
  if position('''note_item''' in v_def) = 0 then
    if position(v_else || '''result not found' in v_def) = 0 then
      raise exception 'send_feedback: expected its else branch';
    end if;
    -- An assistant answer is reported by the person who asked, or by an auditor, as its scope
    -- rule says (the select did not repeat it).
    if position(E'where x.id = p_subject_id and x.status <> \'error\';' in v_def) = 0 then
      raise exception 'send_feedback: expected the assistant branch';
    end if;
    v_def := replace(v_def, E'where x.id = p_subject_id and x.status <> \'error\';',
      E'where x.id = p_subject_id and x.status <> \'error\'\n'
      || E'        and (x.asked_by = auth.uid() or public.may_audit(x.project_id));');
    execute replace(v_def, v_else || '''result not found',
      E'    when \'note_item\' then\n'
      || E'      select n.project_id, \'note_inventory\', public.prompt_number(n.prompt_version)\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.note_item n\n'
      || E'      where n.id = p_subject_id and n.origin = \'llm\' and n.revises_id is null;\n'
      || E'    when \'precedence_decision\' then\n'
      || E'      select d.project_id, \'precedence\', 1\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.precedence_decision d\n'
      || E'      where d.id = p_subject_id and d.basis = \'rule\';\n'
      || E'    when \'tag_reading\' then\n'
      || E'      select t.project_id, \'tag_reading\',\n'
      || E'        (substring(t.engine from \'tags-([0-9]{1,6})\'))::integer\n'
      || E'      into v_project, v_key, v_version\n'
      || E'      from public.tag_reading t where t.id = p_subject_id;\n'
      || v_else || '''result not found');
  end if;
end;
$$;

-- 4. Feedback on a computed result ------------------------------------------------------------------

/**
 * A report on a value computed when read. p_anchor_id names the row it is computed from (the
 * project for a calibrated duration or a whole smoke control list, the note, schedule or drawing
 * for a smoke control item) and p_locator which value; both are checked under the caller's
 * rights, and what was displayed is recomputed here (a duration) or named (a smoke control item)
 * and kept in `detail`. Every refusal is the same 42501 "result not found".
 */
create function public.send_item_feedback(
  p_subject_kind public.result_kind,
  p_anchor_id uuid,
  p_locator jsonb,
  p_category public.feedback_category,
  p_comment text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_project uuid;
  v_key text;
  v_detail jsonb;
  v_id uuid;
  v_duration text;
  v_kind text;
  v_wp uuid;
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_value integer;
  v_level text;
  v_n integer;
  v_total integer;
  v_k integer;
  v_m integer;
  v_found boolean := false;
  v_list text;
  v_tag text;
  v_zone uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or p_anchor_id is null or p_locator is null
     or jsonb_typeof(p_locator) <> 'object' then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  case p_subject_kind
    when 'duration_value' then
      -- A calibrated value as resolved_durations gives it to this caller (an external account
      -- reads none, a limited one its own packages and the common scope); an entered or
      -- overridden value is a person's, not a result.
      v_duration := p_locator ->> 'duration';
      v_kind := p_locator ->> 'kind';
      if coalesce(p_locator ->> 'work_package_id', '') !~ ('(' || v_uuid || ')|^$') then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      v_wp := nullif(p_locator ->> 'work_package_id', '')::uuid;
      if not public.is_member(p_anchor_id) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      select true, r.value, r.level, r.n, r.total, r.window_k, r.minimum_m
      into v_found, v_value, v_level, v_n, v_total, v_k, v_m
      from public.resolved_durations(p_anchor_id, v_today) r
      where r.duration::text = v_duration and r.kind::text = v_kind
        and r.work_package_id is not distinct from v_wp
        and r.override_id is null and r.level in ('scope', 'kind', 'computed')
      limit 1;
      if not coalesce(v_found, false) then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      v_project := p_anchor_id;
      v_key := 'duration_calibration';
      v_detail := jsonb_build_object('duration', v_duration, 'work_package_id', v_wp,
        'kind', v_kind, 'value', v_value, 'level', v_level, 'n', v_n, 'total', v_total,
        'window_k', v_k, 'minimum_m', v_m, 'as_of', v_today);
    when 'smoke_reconciliation_item' then
      -- A possible gap of the reconciliation, or the list itself (no tag) for a "missed": never
      -- an item found, which the screen counts and does not list (fire safety).
      v_list := p_locator ->> 'list';
      v_tag := p_locator ->> 'tag';
      if v_list is null or v_list not in ('not_sought', 'schedules_missing', 'schedules_extra',
          'drawings_missing', 'drawings_extra')
        or (v_tag is not null and v_tag !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,39}$')
        or coalesce(p_locator ->> 'zone_id', '') !~ ('(' || v_uuid || ')|^$') then
        raise exception 'result not found' using errcode = 'insufficient_privilege';
      end if;
      v_zone := nullif(p_locator ->> 'zone_id', '')::uuid;
      if v_tag is null then
        -- The list as a whole, of the project's reconciliation: the anchor is the project.
        if v_zone is not null then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
        v_project := p_anchor_id;
      else
        -- An item: the note that lists it, or the schedule or drawing that shows it, read by the
        -- caller (one refusal whether it does not exist or is not readable).
        select d.project_id into v_project from public.document d where d.id = p_anchor_id;
        if v_project is null or not public.can_read_document(p_anchor_id) then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
        if v_list in ('not_sought', 'schedules_missing', 'drawings_missing') then
          -- An item of a calculation note: the zone of that note that lists the tag.
          if v_zone is null or not exists (
              select 1 from public.smoke_zone z
              where z.id = v_zone and z.document_id = p_anchor_id
                and v_tag = any (z.fans || z.devices)) then
            raise exception 'result not found' using errcode = 'insufficient_privilege';
          end if;
        elsif v_zone is not null then
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        elsif v_list = 'drawings_extra' and not exists (
            select 1 from public.tag_occurrence o
            where o.document_id = p_anchor_id and o.tag = v_tag) then
          -- A tag read on that drawing.
          raise exception 'result not found' using errcode = 'insufficient_privilege';
        end if;
        -- schedules_extra: the listing's rows are parsed when the screen reads them, not stored,
        -- so the tag is kept as the person reported it, on a listing the caller reads.
      end if;
      v_key := 'smoke_reconciliation';
      v_detail := jsonb_build_object('list', v_list, 'tag', v_tag, 'zone_id', v_zone,
        'anchor_id', p_anchor_id);
    else
      raise exception 'result not found' using errcode = 'insufficient_privilege';
  end case;
  if v_project is null or not public.is_member(v_project) then
    raise exception 'result not found' using errcode = 'insufficient_privilege';
  end if;
  insert into public.feedback (project_id, subject_kind, subject_id, subject_key, subject_version,
    category, comment, author_id, detail)
  values (v_project, p_subject_kind, p_anchor_id, v_key, 1, p_category,
    nullif(btrim(p_comment), ''), auth.uid(), v_detail)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.send_item_feedback from public, anon;
grant execute on function public.send_item_feedback to authenticated;

-- 5. The sampled audit ------------------------------------------------------------------------------

-- Same body as 20270103100100, plus the three stored results above.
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
    and i.created_at >= p_period_start and i.created_at < p_period_end
  union all
  select 'datasheet_row'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.flag = 'within' then 'no_gap' when x.flag = 'to_compare' then 'other'
      else 'finding' end::public.audit_stratum
  from public.datasheet_row x
  join public.datasheet_comparison c on c.id = x.comparison_id
  join public.validation_subject s on s.kind = 'feature' and s.key = 'datasheet_comparison'
    and s.version = public.prompt_number(c.prompt_version) and s.enabled
  where x.project_id = p_project_id
    and c.created_at >= p_period_start and c.created_at < p_period_end
  union all
  select 'interface_item_version'::public.result_kind, v.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.interface_item_version v
  join public.validation_subject s on s.kind = 'feature' and s.key = 'interface_proposal'
    and s.version = public.prompt_number(v.prompt_version) and s.enabled
  where v.project_id = p_project_id and v.origin = 'llm'
    and v.decided_at >= p_period_start and v.decided_at < p_period_end
  union all
  select 'assistant_exchange'::public.result_kind, x.id, s.kind, s.key, s.version,
    case when x.status = 'not_found' then 'not_found'
      when 'no_opinion' = any (x.fixed) then 'other'
      else 'finding' end::public.audit_stratum
  from public.assistant_exchange x
  join public.validation_subject s on s.kind = 'feature' and s.key = 'assistant'
    and s.version = public.prompt_number(x.prompt_version) and s.enabled
  where x.project_id = p_project_id and x.kind = 'question' and x.status <> 'error'
    and x.asked_at >= p_period_start and x.asked_at < p_period_end
  union all
  -- R19: the model's proposal of an item, never a person's decision copied from it.
  select 'note_item'::public.result_kind, n.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.note_item n
  join public.validation_subject s on s.kind = 'feature' and s.key = 'note_inventory'
    and s.version = public.prompt_number(n.prompt_version) and s.enabled
  where n.project_id = p_project_id and n.origin = 'llm' and n.revises_id is null
    and n.created_at >= p_period_start and n.created_at < p_period_end
  union all
  -- R18, R36: what the rule decided; a person's decision with a reason is not a result.
  select 'precedence_decision'::public.result_kind, d.id, s.kind, s.key, s.version,
    'finding'::public.audit_stratum
  from public.precedence_decision d
  join public.validation_subject s on s.kind = 'feature' and s.key = 'precedence'
    and s.version = 1 and s.enabled
  where d.project_id = p_project_id and d.basis = 'rule'
    and d.decided_at >= p_period_start and d.decided_at < p_period_end
  union all
  -- R21: a reading of a drawing; one that found no tag is drawn as "not found".
  select 'tag_reading'::public.result_kind, t.id, s.kind, s.key, s.version,
    case when t.occurrence_count > 0 then 'finding' else 'not_found' end::public.audit_stratum
  from public.tag_reading t
  join public.validation_subject s on s.kind = 'feature' and s.key = 'tag_reading'
    and s.version = (substring(t.engine from 'tags-([0-9]{1,6})'))::integer and s.enabled
  where t.project_id = p_project_id
    and t.created_at >= p_period_start and t.created_at < p_period_end;
$$;
