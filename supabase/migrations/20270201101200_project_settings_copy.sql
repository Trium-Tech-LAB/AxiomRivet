-- R105: settings taken from an earlier project. A person creating a project takes, each by its
-- own choice, settings of a project they administer. Each is written in the new project as an
-- inserted row by that person; nothing links the two projects afterwards. Never copied: a
-- duration read in the contract (it cites that project's contract) or calibrated (it belongs to
-- that project's history), the codes and mapping of a named reviewer (that project's party), and
-- any document, requirement, party, account or tender piece.

create type public.project_setting as enum (
  'review_codes', 'review_sheet_mapping', 'reply_sheet_template', 'tag_pattern', 'durations',
  'remark_due_rule', 'steering_windows', 'calibration'
);

/** Whether the caller administers a project: full access and the administrator role. */
create function public.administers_project(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce(public.access_level(p_project_id) = 'full', false)
    and public.has_role(p_project_id, array['administrator']::public.project_role[]);
$$;

/** The projects whose settings the caller may take: those they administer. */
create function public.settings_source_projects()
returns table (id uuid, name text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select p.id, p.name, p.created_at from public.project p
  where exists (
    select 1 from public.project_member m
    where m.project_id = p.id and m.user_id = (select auth.uid()) and m.role = 'administrator'
  ) and public.administers_project(p.id)
  order by p.created_at desc, p.id;
$$;

/**
 * Copies the chosen settings of p_source into p_target, the caller's own project, still without
 * any document. Returns the rows written per setting chosen (0: the source has none in force).
 */
create function public.copy_project_settings(
  p_target uuid, p_source uuid, p_settings public.project_setting[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_counts jsonb := '{}'::jsonb;
  v_rows integer;
  s public.project_setting;
begin
  perform public.require_aal2();
  if p_target is null or p_source is null or p_target = p_source
     or p_settings is null or cardinality(p_settings) = 0 or array_position(p_settings, null) is not null
  then
    raise exception 'a source project, another target and at least one setting are needed'
      using errcode = '22023';
  end if;
  -- The target: the caller's own project. The source: one they administer.
  if not exists (select 1 from public.project p where p.id = p_target and p.owner_id = v_me)
     or not public.administers_project(p_source)
  then
    raise exception 'project not found' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.project p where p.id = p_target for update;
  if exists (select 1 from public.document d where d.project_id = p_target) then
    raise exception 'settings are taken only by a project that holds no document yet'
      using errcode = 'AR232';
  end if;

  foreach s in array (select array_agg(distinct x) from unnest(p_settings) x) loop
    case s
    when 'review_codes' then
      -- The meaning in force of each code common to every reviewer.
      insert into public.review_code_meaning (project_id, code, meaning, created_by)
      select p_target, c.code, c.meaning, v_me from (
        select distinct on (m.code) m.code, m.meaning from public.review_code_meaning m
        where m.project_id = p_source and m.reviewer_id is null
        order by m.code, m.seq desc
      ) c order by c.code;
    when 'review_sheet_mapping' then
      insert into public.review_sheet_mapping (project_id, sheet, columns, code_cell, created_by)
      select p_target, m.sheet, m.columns, m.code_cell, v_me from public.review_sheet_mapping m
      where m.project_id = p_source and m.reviewer_id is null
      order by m.seq desc limit 1;
    when 'reply_sheet_template' then
      insert into public.reply_sheet_template (project_id, columns, unvalidated, author_name,
        created_by)
      select p_target, t.columns, t.unvalidated, t.author_name, v_me
      from public.reply_sheet_template t where t.project_id = p_source
      order by t.seq desc limit 1;
    when 'tag_pattern' then
      insert into public.tag_pattern (project_id, prefixes, separators, digits_min, digits_max,
        suffix_letters, created_by)
      select p_target, t.prefixes, t.separators, t.digits_min, t.digits_max, t.suffix_letters,
        v_me
      from public.tag_pattern t where t.project_id = p_source
      order by t.seq desc limit 1;
    when 'durations' then
      -- The value in force of each duration, only when a person entered it without citing the
      -- contract; a value read in the contract is not taken, nor an older entered one under it.
      insert into public.project_duration_value (project_id, duration, days, source, decided_by)
      select p_target, d.duration, d.days, 'entered', v_me from (
        select distinct on (v.duration) v.duration, v.days, v.source, v.citation_fragment_id
        from public.project_duration_value v where v.project_id = p_source
        order by v.duration, v.seq desc
      ) d
      where d.source = 'entered' and d.citation_fragment_id is null and d.days is not null
      order by d.duration;
    when 'remark_due_rule' then
      insert into public.remark_due_rule (project_id, basis, delay_days, decided_by)
      select p_target, r.basis, r.delay_days, v_me from public.remark_due_rule r
      where r.project_id = p_source order by r.seq desc limit 1;
    when 'steering_windows' then
      insert into public.steering_setting (project_id, due_soon_days, out_of_scope_days,
        decided_by)
      select p_target, w.due_soon_days, w.out_of_scope_days, v_me from public.steering_setting w
      where w.project_id = p_source order by w.seq desc limit 1;
    when 'calibration' then
      insert into public.calibration_setting (project_id, window_k, minimum_m, decided_by)
      select p_target, c.window_k, c.minimum_m, v_me from public.calibration_setting c
      where c.project_id = p_source order by c.seq desc limit 1;
    end case;
    get diagnostics v_rows = row_count;
    v_counts := v_counts || jsonb_build_object(s::text, v_rows);
  end loop;
  return v_counts;
end;
$$;

revoke execute on function public.administers_project, public.settings_source_projects,
  public.copy_project_settings from public, anon, authenticated;
grant execute on function public.settings_source_projects, public.copy_project_settings
  to authenticated;
