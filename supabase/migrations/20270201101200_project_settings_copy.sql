-- R105: settings taken from an earlier project. A person creating a project takes, each by its
-- own choice, settings of a project they administer. Each is written in the new project as an
-- inserted row by that person; nothing links the two projects afterwards. Never copied: a
-- duration read in the contract (it cites that project's contract) or calibrated (it belongs to
-- that project's history), the codes and mappings of a named reviewer (that project's party), and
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
 * Copies the chosen settings of p_source into p_target: the caller's own project, which they
 * administer, still without a document, a member other than them or an invitation. Returns, per
 * setting chosen, the rows written (`taken`) and the values in force left in the source (`left`:
 * read in its contract, or held for a named reviewer only).
 */
create function public.copy_project_settings(
  p_target uuid, p_source uuid, p_settings public.project_setting[]
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := (select auth.uid());
  v_counts jsonb := '{}'::jsonb;
  v_rows integer;
  v_left integer;
  s public.project_setting;
begin
  perform public.require_aal2();
  if p_target is null or p_source is null or p_target = p_source
     or p_settings is null or cardinality(p_settings) = 0 or array_position(p_settings, null) is not null
  then
    raise exception 'a source project, another target and at least one setting are needed'
      using errcode = '22023';
  end if;
  -- Serialised with the changes of access (roles, scope, ownership) of both projects, in a fixed
  -- order; the checks below then read them as they stand.
  perform public.lock_project_access(least(p_target, p_source));
  perform public.lock_project_access(greatest(p_target, p_source));
  perform 1 from public.project p where p.id = p_target for update;
  -- The target: the caller's own project, which they administer. The source: one they administer.
  if not exists (select 1 from public.project p where p.id = p_target and p.owner_id = v_me)
     or not public.administers_project(p_target)
     or not public.administers_project(p_source)
     or ('review_sheet_mapping' = any (p_settings) and not public.has_role(p_target,
       array['change_manager', 'producer']::public.project_role[]))
  then
    raise exception 'project not found' using errcode = 'insufficient_privilege';
  end if;
  -- Settings are taken by a project being created: nobody but its owner reads it yet.
  if exists (select 1 from public.document d where d.project_id = p_target)
     or exists (select 1 from public.party_member m
       where m.project_id = p_target and m.user_id <> v_me)
     or exists (select 1 from public.project_member m
       where m.project_id = p_target and m.user_id <> v_me)
     or exists (select 1 from public.invitation i where i.project_id = p_target)
     -- Taken once, before any setting of its own: never over a setting already in force there.
     or exists (select 1 from public.review_code_meaning x where x.project_id = p_target)
     or exists (select 1 from public.review_sheet_mapping x where x.project_id = p_target)
     or exists (select 1 from public.reply_sheet_template x where x.project_id = p_target)
     or exists (select 1 from public.tag_pattern x where x.project_id = p_target)
     or exists (select 1 from public.project_duration_value x where x.project_id = p_target)
     or exists (select 1 from public.remark_due_rule x where x.project_id = p_target)
     or exists (select 1 from public.steering_setting x where x.project_id = p_target)
     or exists (select 1 from public.calibration_setting x where x.project_id = p_target)
     -- Nor over a project-wide setting this copy does not offer.
     or exists (select 1 from public.duration_override x where x.project_id = p_target)
     or exists (select 1 from public.pm_question_sheet_template x where x.project_id = p_target)
     or exists (select 1 from public.approval_form_template x where x.project_id = p_target)
     or exists (select 1 from public.snag_sheet_mapping x where x.project_id = p_target)
  then
    raise exception 'settings are taken only by a project being created' using errcode = 'AR232';
  end if;

  foreach s in array (select array_agg(distinct x) from unnest(p_settings) x) loop
    v_left := 0;
    case s
    when 'review_codes' then
      -- The meaning in force of each code common to every reviewer.
      insert into public.review_code_meaning (project_id, code, meaning, created_by)
      select p_target, c.code, c.meaning, v_me from (
        select distinct on (m.code) m.code, m.meaning from public.review_code_meaning m
        where m.project_id = p_source and m.reviewer_id is null
        order by m.code, m.seq desc
      ) c order by c.code;
      get diagnostics v_rows = row_count;
      -- Codes a named reviewer alone gives meaning to stay with that reviewer.
      select count(distinct m.code) into v_left from public.review_code_meaning m
      where m.project_id = p_source and m.reviewer_id is not null
        and not exists (select 1 from public.review_code_meaning o
          where o.project_id = p_source and o.reviewer_id is null and o.code = m.code);
    when 'review_sheet_mapping' then
      -- Every layout the import still recognises (its latest 20 rows), each once at its latest,
      -- written oldest first so that the latest stays the latest. A named reviewer's layout
      -- stays with that reviewer, like its codes.
      insert into public.review_sheet_mapping (project_id, sheet, columns, code_cell, created_by)
      select p_target, l.sheet, l.columns, l.code_cell, v_me from (
        select distinct on (r.sheet, r.columns, r.code_cell) r.sheet, r.columns, r.code_cell, r.seq
        from (select m.* from public.review_sheet_mapping m where m.project_id = p_source
              order by m.seq desc limit 20) r
        where r.reviewer_id is null
        order by r.sheet, r.columns, r.code_cell, r.seq desc
      ) l order by l.seq;
      get diagnostics v_rows = row_count;
      select count(*) into v_left from (
        select distinct r.sheet, r.columns, r.code_cell
        from (select m.* from public.review_sheet_mapping m where m.project_id = p_source
              order by m.seq desc limit 20) r
        where r.reviewer_id is not null
          and not exists (select 1 from public.review_sheet_mapping o
            where o.project_id = p_source and o.reviewer_id is null and o.sheet = r.sheet
              and o.columns = r.columns and o.code_cell is not distinct from r.code_cell)
      ) x;
    when 'reply_sheet_template' then
      -- Every layout of the reply sheet, each once at its latest, oldest first.
      insert into public.reply_sheet_template (project_id, columns, unvalidated, author_name,
        created_by)
      select p_target, l.columns, l.unvalidated, l.author_name, v_me from (
        select distinct on (t.columns, t.unvalidated, t.author_name) t.columns, t.unvalidated,
          t.author_name, t.seq
        from public.reply_sheet_template t where t.project_id = p_source
        order by t.columns, t.unvalidated, t.author_name, t.seq desc
      ) l order by l.seq;
      get diagnostics v_rows = row_count;
    when 'tag_pattern' then
      insert into public.tag_pattern (project_id, prefixes, separators, digits_min, digits_max,
        suffix_letters, created_by)
      select p_target, t.prefixes, t.separators, t.digits_min, t.digits_max, t.suffix_letters,
        v_me
      from public.tag_pattern t where t.project_id = p_source
      order by t.seq desc limit 1;
      get diagnostics v_rows = row_count;
    when 'durations' then
      -- The value in force of each duration, only when a person entered it without citing the
      -- contract; a value read in the contract is not taken, nor an older entered one under it.
      -- Calibrated values and the overrides over them belong to the source's history: never read.
      insert into public.project_duration_value (project_id, duration, days, source, decided_by)
      select p_target, d.duration, d.days, 'entered', v_me from (
        select distinct on (v.duration) v.duration, v.days, v.source, v.citation_fragment_id
        from public.project_duration_value v where v.project_id = p_source
        order by v.duration, v.seq desc
      ) d
      where d.source = 'entered' and d.citation_fragment_id is null and d.days is not null
      order by d.duration;
      get diagnostics v_rows = row_count;
      select count(*) into v_left from (
        select distinct on (v.duration) v.days, v.source, v.citation_fragment_id
        from public.project_duration_value v where v.project_id = p_source
        order by v.duration, v.seq desc
      ) d
      where d.days is not null
        and (d.source is distinct from 'entered' or d.citation_fragment_id is not null);
    when 'remark_due_rule' then
      insert into public.remark_due_rule (project_id, basis, delay_days, decided_by)
      select p_target, r.basis, r.delay_days, v_me from public.remark_due_rule r
      where r.project_id = p_source order by r.seq desc limit 1;
      get diagnostics v_rows = row_count;
    when 'steering_windows' then
      insert into public.steering_setting (project_id, due_soon_days, out_of_scope_days,
        decided_by)
      select p_target, w.due_soon_days, w.out_of_scope_days, v_me from public.steering_setting w
      where w.project_id = p_source order by w.seq desc limit 1;
      get diagnostics v_rows = row_count;
    when 'calibration' then
      insert into public.calibration_setting (project_id, window_k, minimum_m, decided_by)
      select p_target, c.window_k, c.minimum_m, v_me from public.calibration_setting c
      where c.project_id = p_source order by c.seq desc limit 1;
      get diagnostics v_rows = row_count;
    end case;
    v_counts := v_counts || jsonb_build_object(s::text,
      jsonb_build_object('taken', v_rows, 'left', coalesce(v_left, 0)));
  end loop;
  return v_counts;
end;
$$;

revoke execute on function public.administers_project, public.settings_source_projects,
  public.copy_project_settings from public, anon, authenticated;
grant execute on function public.settings_source_projects, public.copy_project_settings
  to authenticated;
