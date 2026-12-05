-- R37b (docs/ROADMAP.md, maintainer, 2026-12-04): recurring remarks and the checklist before
-- sending.
--
-- The project manager's remarks that come back from one deliverable or project to the next are
-- proposed as groups by the application server (never stored); a person confirms, names or splits
-- each one, and only confirmed themes are counted. A confirmed theme can become an item of an
-- internal checklist that the checker marks at verification, before approval and deposit.
--
-- One deployment serves one organisation: a theme and a checklist item belong to it, not to a
-- project. A theme is read only by an account that reads one of its remarks (its name was written
-- while reading them); a checklist item's text is the one deliberate publication to every
-- internal account, and the screen says so when it is written.

-- 1. The project manager of a project, as a person names it ---------------------------------------

create table public.project_manager_label (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  label text not null check (public.clean_label(label, 200)),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now()
);
create index project_manager_label_idx on public.project_manager_label (project_id, seq desc);

-- 2. Themes, their names, and the theme of each remark ------------------------------------------

create table public.remark_theme (
  id uuid primary key default gen_random_uuid(),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now()
);

create table public.remark_theme_name (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  theme_id uuid not null references public.remark_theme (id) on delete cascade,
  name text not null check (public.clean_label(name, 200)),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now()
);
create index remark_theme_name_idx on public.remark_theme_name (theme_id, seq desc);

-- One row per act; the latest row of a remark is its theme, a null theme takes it out of any.
create table public.remark_theme_assignment (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  comment_id uuid not null,
  theme_id uuid references public.remark_theme (id) on delete cascade,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
    on delete cascade
);
create index remark_theme_assignment_idx on public.remark_theme_assignment (comment_id, seq desc);
create index remark_theme_assignment_theme_idx on public.remark_theme_assignment (theme_id);

-- 3. The checklist ----------------------------------------------------------------------------

create table public.checklist_item (
  id uuid primary key default gen_random_uuid(),
  theme_id uuid not null references public.remark_theme (id) on delete cascade,
  text text not null check (char_length(btrim(text)) between 1 and 500
    and text !~ '[[:cntrl:]]'),
  -- Null: every trade, every kind of entry.
  trade public.trade,
  entry_kind public.register_kind,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now()
);

create table public.checklist_item_state (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  item_id uuid not null references public.checklist_item (id) on delete cascade,
  active boolean not null,
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now()
);
create index checklist_item_state_idx on public.checklist_item_state (item_id, seq desc);

create type public.checklist_mark as enum ('handled', 'not_applicable', 'cleared');

-- A mark of one item for one drafting round of an entry (its latest `drafted` event): an index
-- returned at verification and drafted again is a new round, with no mark carried over.
create table public.checklist_tick (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  entry_id uuid not null,
  drafted_event_id uuid not null references public.register_index_event (id) on delete cascade,
  item_id uuid not null references public.checklist_item (id) on delete cascade,
  mark public.checklist_mark not null,
  note text check (char_length(note) <= 2000),
  decided_by uuid not null references auth.users (id) on delete cascade,
  decided_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade
);
create index checklist_tick_idx on public.checklist_tick (drafted_event_id, item_id, seq desc);

-- 4. Every table: a signed-in person's insert-only rows, audited, second factor ----------------

do $$
declare
  t text;
begin
  foreach t in array array['project_manager_label', 'remark_theme', 'remark_theme_name',
    'remark_theme_assignment', 'checklist_item', 'checklist_item_state', 'checklist_tick']
  loop
    execute format('create trigger %1$s_person before insert on public.%1$s
      for each row execute function public.require_person_act()', t);
    execute format('create trigger %1$s_refuse_update before update on public.%1$s
      for each row execute function public.refuse_update()', t);
    execute format('create trigger %1$s_refuse_truncate before truncate on public.%1$s
      for each statement execute function public.refuse_truncate()', t);
    execute format('create trigger audit after insert on public.%1$s
      for each row execute function public.audit_row()', t);
    execute format('alter table public.%1$s enable row level security', t);
    execute format('create policy second_factor on public.%1$s as restrictive for all
      to authenticated using ((select public.require_aal2()))
      with check ((select public.require_aal2()))', t);
    execute format('revoke all on public.%1$s from anon, authenticated', t);
    execute format('grant select on public.%1$s to authenticated', t);
    execute format('revoke insert, update, delete, truncate on public.%1$s from service_role', t);
  end loop;
end;
$$;
-- Project rows leave only with their project; deployment rows never.
create trigger project_manager_label_refuse_delete before delete on public.project_manager_label
  for each row execute function public.refuse_delete();
create trigger remark_theme_assignment_refuse_delete before delete
  on public.remark_theme_assignment for each row execute function public.refuse_delete();
create trigger checklist_tick_refuse_delete before delete on public.checklist_tick
  for each row execute function public.refuse_delete();
create trigger remark_theme_refuse_delete before delete on public.remark_theme
  for each row execute function public.audit_refuse_delete();
create trigger remark_theme_name_refuse_delete before delete on public.remark_theme_name
  for each row execute function public.audit_refuse_delete();
create trigger checklist_item_refuse_delete before delete on public.checklist_item
  for each row execute function public.audit_refuse_delete();
create trigger checklist_item_state_refuse_delete before delete on public.checklist_item_state
  for each row execute function public.audit_refuse_delete();
revoke all on sequence public.project_manager_label_seq_seq, public.remark_theme_name_seq_seq,
  public.remark_theme_assignment_seq_seq, public.checklist_item_state_seq_seq,
  public.checklist_tick_seq_seq from anon, authenticated;

-- 5. Who reads what ---------------------------------------------------------------------------

/** The current theme of each remark the caller reads (RLS applies), when it has one. */
create view public.remark_theme_current with (security_invoker = true) as
  select a.comment_id, a.project_id, a.theme_id, a.decided_by, a.decided_at
  from (
    select distinct on (x.comment_id) x.comment_id, x.project_id, x.theme_id, x.decided_by,
      x.decided_at
    from public.remark_theme_assignment x order by x.comment_id, x.seq desc
  ) a
  where a.theme_id is not null;
grant select on public.remark_theme_current to authenticated;

/** Whether a theme holds a remark now, whoever may read it. */
create function public.theme_has_remarks(p_theme_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select exists (
    select 1 from (
      select distinct on (x.comment_id) x.theme_id from public.remark_theme_assignment x
      order by x.comment_id, x.seq desc
    ) a where a.theme_id = p_theme_id);
$$;
revoke execute on function public.theme_has_remarks from public, anon;
grant execute on function public.theme_has_remarks to authenticated;


create policy project_manager_label_select on public.project_manager_label for select
  to authenticated using (project_id in (select public.full_projects())
    or project_id in (select public.limited_projects()));

-- A remark's theme, read with the remark.
create policy remark_theme_assignment_select on public.remark_theme_assignment for select
  to authenticated using ((project_id in (select public.full_projects())
      or project_id in (select public.limited_projects()))
    and exists (select 1 from public.comment c where c.id = comment_id));

-- A theme and its names, by an internal account that reads one of its current remarks; its
-- creator only while it holds none (a theme emptied by a split), never once others use it.
create policy remark_theme_select on public.remark_theme for select to authenticated
  using (not (select public.is_external_account())
    and (id in (select c.theme_id from public.remark_theme_current c)
      or (decided_by = (select auth.uid()) and not public.theme_has_remarks(id))));
create policy remark_theme_name_select on public.remark_theme_name for select to authenticated
  using (theme_id in (select t.id from public.remark_theme t));

-- The checklist, published to every internal account.
create policy checklist_item_select on public.checklist_item for select to authenticated
  using (not (select public.is_external_account()));
create policy checklist_item_state_select on public.checklist_item_state for select
  to authenticated using (not (select public.is_external_account()));

create policy checklist_tick_select on public.checklist_tick for select to authenticated
  using ((project_id in (select public.full_projects())
      or project_id in (select public.limited_projects()))
    and exists (select 1 from public.register_entry e where e.id = entry_id));


-- 6. Acts -----------------------------------------------------------------------------------

/** Whether the caller follows a remark (R37's rule, without its locks): an internal account with
 * a role that works on remarks, the remark in scope. */
create function public.follows_remark(p_comment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.comment c
    where c.id = p_comment_id
      and public.access_level(c.project_id) in ('full', 'limited')
      and public.in_scope(c.project_id, c.work_package_id)
      and (public.owns_project(c.project_id) or public.has_role(c.project_id,
        array['administrator', 'change_manager', 'checker', 'approver', 'producer']
          ::public.project_role[])));
$$;
revoke execute on function public.follows_remark from public, anon, authenticated;

/** Whether the caller follows one of the theme's current remarks, or created the theme while it
 * holds none. */
create function public.follows_theme(p_theme_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.remark_theme t
      where t.id = p_theme_id and t.decided_by = auth.uid()
        and not public.theme_has_remarks(p_theme_id))
    or exists (
      select 1 from (
        select distinct on (x.comment_id) x.comment_id, x.theme_id
        from public.remark_theme_assignment x order by x.comment_id, x.seq desc
      ) a
      where a.theme_id = p_theme_id and public.follows_remark(a.comment_id));
$$;
revoke execute on function public.follows_theme from public, anon, authenticated;

/**
 * A person puts remarks in a theme: a new one (p_theme_id null, named p_name) or one they follow.
 * Splitting a theme is putting some of its remarks in a new one. Each remark must be followed by
 * the caller.
 */
create function public.assign_remark_theme(
  p_theme_id uuid, p_name text, p_comment_ids uuid[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_theme uuid := p_theme_id;
  v_comment uuid;
  v_project uuid;
  v_current uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null then
    raise exception 'a signed-in person groups remarks' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(cardinality(p_comment_ids), 0) = 0 or cardinality(p_comment_ids) > 500 then
    raise exception 'one to 500 remarks' using errcode = 'invalid_parameter_value';
  end if;
  if v_theme is null then
    if p_name is null or not public.clean_label(btrim(p_name), 200) then
      raise exception 'a new theme is named' using errcode = 'check_violation';
    end if;
  elsif not public.follows_theme(v_theme) then
    raise exception 'theme % not found', v_theme using errcode = 'insufficient_privilege';
  end if;
  -- The projects first, in their order, so that two calls over the same projects never wait on
  -- each other in a loop; then every remark followed before anything is written.
  perform public.lock_project_access(c.project_id) from (
    select distinct c.project_id from public.comment c where c.id = any (p_comment_ids)
    order by c.project_id
  ) c;
  for v_comment in select distinct u from unnest(p_comment_ids) u order by u loop
    perform public.require_remark_follower(v_comment);
  end loop;
  if v_theme is null then
    insert into public.remark_theme (decided_by) values (auth.uid()) returning id into v_theme;
    insert into public.remark_theme_name (theme_id, name, decided_by)
    values (v_theme, btrim(p_name), auth.uid());
  end if;
  for v_comment in select distinct u from unnest(p_comment_ids) u order by u loop
    select x.theme_id into v_current from public.remark_theme_assignment x
    where x.comment_id = v_comment order by x.seq desc limit 1;
    if v_current is distinct from v_theme then
      select c.project_id into v_project from public.comment c where c.id = v_comment;
      insert into public.remark_theme_assignment (project_id, comment_id, theme_id, decided_by)
      values (v_project, v_comment, v_theme, auth.uid());
    end if;
  end loop;
  return v_theme;
end;
$$;

/** A person takes remarks out of their theme. */
create function public.unassign_remark_theme(p_comment_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_comment uuid;
  v_project uuid;
  v_current uuid;
begin
  perform public.require_aal2();
  if coalesce(cardinality(p_comment_ids), 0) = 0 or cardinality(p_comment_ids) > 500 then
    raise exception 'one to 500 remarks' using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(c.project_id) from (
    select distinct c.project_id from public.comment c where c.id = any (p_comment_ids)
    order by c.project_id
  ) c;
  for v_comment in select distinct u from unnest(p_comment_ids) u order by u loop
    v_project := public.require_remark_follower(v_comment);
    select x.theme_id into v_current from public.remark_theme_assignment x
    where x.comment_id = v_comment order by x.seq desc limit 1;
    if v_current is not null then
      insert into public.remark_theme_assignment (project_id, comment_id, theme_id, decided_by)
      values (v_project, v_comment, null, auth.uid());
    end if;
  end loop;
end;
$$;

/** A person renames a theme they follow. */
create function public.rename_remark_theme(p_theme_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is null or not public.follows_theme(p_theme_id) then
    raise exception 'theme % not found', p_theme_id using errcode = 'insufficient_privilege';
  end if;
  if p_name is null or not public.clean_label(btrim(p_name), 200) then
    raise exception 'a theme is named' using errcode = 'check_violation';
  end if;
  if btrim(p_name) is distinct from (select n.name from public.remark_theme_name n
      where n.theme_id = p_theme_id order by n.seq desc limit 1) then
    insert into public.remark_theme_name (theme_id, name, decided_by)
    values (p_theme_id, btrim(p_name), auth.uid());
  end if;
end;
$$;

/** The project's owner or administrator names its project manager. */
create function public.set_project_manager(p_project_id uuid, p_label text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if auth.uid() is null or public.access_level(p_project_id) is distinct from 'full'
     or not (public.owns_project(p_project_id)
       or public.has_role(p_project_id, array['administrator']::public.project_role[])) then
    raise exception 'project % not found', p_project_id using errcode = 'insufficient_privilege';
  end if;
  if p_label is null or not public.clean_label(btrim(p_label), 200) then
    raise exception 'a project manager is named' using errcode = 'check_violation';
  end if;
  if btrim(p_label) is distinct from (select l.label from public.project_manager_label l
      where l.project_id = p_project_id order by l.seq desc limit 1) then
    insert into public.project_manager_label (project_id, label, decided_by)
    values (p_project_id, btrim(p_label), auth.uid());
  end if;
end;
$$;

/**
 * A person turns a theme they follow into a checklist item, its text published to every internal
 * account, for one trade or all and one kind of entry or all.
 */
create function public.create_checklist_item(
  p_theme_id uuid, p_text text, p_trade public.trade default null,
  p_entry_kind public.register_kind default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if auth.uid() is null or public.is_external_account() or not public.follows_theme(p_theme_id)
  then
    raise exception 'theme % not found', p_theme_id using errcode = 'insufficient_privilege';
  end if;
  insert into public.checklist_item (theme_id, text, trade, entry_kind, decided_by)
  values (p_theme_id, btrim(p_text), p_trade, p_entry_kind, auth.uid())
  returning id into v_id;
  insert into public.checklist_item_state (item_id, active, decided_by)
  values (v_id, true, auth.uid());
  return v_id;
end;
$$;

/** Its author or a deployment administrator retires a checklist item, or brings it back. */
create function public.set_checklist_item_active(p_item_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_item public.checklist_item;
begin
  perform public.require_aal2();
  select * into v_item from public.checklist_item i where i.id = p_item_id;
  if auth.uid() is null or v_item.id is null
     or not (v_item.decided_by = auth.uid() or public.is_deployment_admin()) then
    raise exception 'item % not found', p_item_id using errcode = 'insufficient_privilege';
  end if;
  if p_active is distinct from (select s.active from public.checklist_item_state s
      where s.item_id = p_item_id order by s.seq desc limit 1) then
    insert into public.checklist_item_state (item_id, active, decided_by)
    values (p_item_id, p_active, auth.uid());
  end if;
end;
$$;

/** The checklist items that apply to an entry: active, of its trade (or all) and kind (or all). */
create function public.entry_checklist_items(p_entry_id uuid)
returns setof public.checklist_item
language sql stable security invoker set search_path = '' as $$
  select i.* from public.checklist_item i
  join public.register_entry e on e.id = p_entry_id
  left join public.work_package w on w.id = e.work_package_id
  where (i.trade is null or i.trade = w.trade)
    and (i.entry_kind is null or i.entry_kind = e.kind)
    and coalesce((select s.active from public.checklist_item_state s
      where s.item_id = i.id order by s.seq desc limit 1), false)
  order by i.decided_at, i.id;
$$;

/**
 * The checker marks a checklist item for the index under verification: handled, not applicable,
 * or cleared (taking a mark back). Recorded against the entry's current drafting round.
 */
create function public.mark_checklist_item(
  p_entry_id uuid, p_item_id uuid, p_mark public.checklist_mark, p_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_step text;
  v_round uuid;
  v_id uuid;
begin
  perform public.require_aal2();
  perform public.require_scope_of('register_entry', p_entry_id);
  select * into v_entry from public.register_entry e where e.id = p_entry_id;
  if auth.uid() is null or v_entry.id is null
     or public.access_level(v_entry.project_id) not in ('full', 'limited') then
    raise exception 'entry % not found', p_entry_id using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_entry.project_id, array['checker']::public.project_role[]);
  perform 1 from public.register_entry e where e.id = p_entry_id for no key update;
  select s.step into v_step from public.register_entry_state s where s.entry_id = p_entry_id;
  if v_step is distinct from 'verification' then
    raise exception 'entry % is not at verification', p_entry_id using errcode = 'AR005';
  end if;
  if not exists (select 1 from public.entry_checklist_items(p_entry_id) i where i.id = p_item_id)
  then
    raise exception 'item % does not apply to this entry', p_item_id
      using errcode = 'check_violation';
  end if;
  select v.id into v_round from public.register_index_event v
  where v.entry_id = p_entry_id and v.kind = 'drafted' order by v.seq desc limit 1;
  insert into public.checklist_tick (project_id, entry_id, drafted_event_id, item_id, mark, note,
    decided_by)
  values (v_entry.project_id, p_entry_id, v_round, p_item_id, p_mark, nullif(btrim(p_note), ''),
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

/** For an entry, each applicable item with its latest mark in the current drafting round. */
create function public.entry_checklist(p_entry_id uuid)
returns table (item_id uuid, text text, theme_id uuid, mark public.checklist_mark,
  note text, marked_by uuid, marked_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with round as (
    select v.id from public.register_index_event v
    where v.entry_id = p_entry_id and v.kind = 'drafted' order by v.seq desc limit 1
  )
  select i.id, i.text, i.theme_id, t.mark, t.note, t.decided_by, t.decided_at
  from public.entry_checklist_items(p_entry_id) i
  left join lateral (
    select k.mark, k.note, k.decided_by, k.decided_at from public.checklist_tick k
    where k.entry_id = p_entry_id and k.item_id = i.id
      and k.drafted_event_id = (select r.id from round r)
    order by k.seq desc limit 1
  ) t on true;
$$;

/** The latest name of each theme the caller reads, and the latest project manager of each
 * project it reads. */
create view public.remark_theme_latest_name with (security_invoker = true) as
  select distinct on (n.theme_id) n.theme_id, n.name from public.remark_theme_name n
  order by n.theme_id, n.seq desc;
grant select on public.remark_theme_latest_name to authenticated;
create view public.project_manager_current with (security_invoker = true) as
  select distinct on (l.project_id) l.project_id, l.label from public.project_manager_label l
  order by l.project_id, l.seq desc;
grant select on public.project_manager_current to authenticated;

/** A deliverable: the project and the document code of the return, or the returned document when
 * it belongs to no chain. The occurrences of one remark on the indices of a deliverable are one. */
create view public.remark_theme_member with (security_invoker = true) as
  select a.theme_id, c.id as comment_id, c.project_id, c.original_text, c.created_at,
    c.project_id::text || '|' || coalesce(s.document_code, c.document_id::text) as deliverable,
    w.trade, m.label as project_manager
  from public.remark_theme_current a
  join public.comment c on c.id = a.comment_id
  left join public.review_return r on r.document_id = c.document_id
  left join public.submission s on s.id = r.submission_id
  left join public.work_package w on w.id = c.work_package_id
  left join public.project_manager_current m on m.project_id = c.project_id;
grant select on public.remark_theme_member to authenticated;

/**
 * Confirmed themes counted on the remarks the caller reads: deliverables, projects, and the
 * occurrences (remarks) beside them. A theme no person confirmed does not exist, so nothing else
 * is counted.
 */
create function public.remark_theme_counts()
returns table (theme_id uuid, occurrences bigint, deliverables bigint, projects bigint)
language sql stable security invoker set search_path = '' as $$
  select m.theme_id, count(*), count(distinct m.deliverable), count(distinct m.project_id)
  from public.remark_theme_member m group by m.theme_id;
$$;

/** Per confirmed theme, the deliverables per trade and per project manager (null: not set). */
create function public.remark_theme_breakdown()
returns table (theme_id uuid, axis text, key text, deliverables bigint)
language sql stable security invoker set search_path = '' as $$
  select m.theme_id, 'trade', m.trade::text, count(distinct m.deliverable)
  from public.remark_theme_member m group by m.theme_id, m.trade
  union all
  select m.theme_id, 'manager', m.project_manager, count(distinct m.deliverable)
  from public.remark_theme_member m group by m.theme_id, m.project_manager;
$$;

/** The three latest remarks of each confirmed theme the caller reads. */
create function public.remark_theme_samples()
returns table (theme_id uuid, original_text text)
language sql stable security invoker set search_path = '' as $$
  select x.theme_id, x.original_text from (
    select m.theme_id, m.original_text,
      row_number() over (partition by m.theme_id order by m.created_at desc, m.comment_id) as n
    from public.remark_theme_member m
  ) x where x.n <= 3;
$$;

revoke execute on function public.assign_remark_theme, public.unassign_remark_theme,
  public.rename_remark_theme, public.set_project_manager, public.create_checklist_item,
  public.set_checklist_item_active, public.entry_checklist_items, public.mark_checklist_item,
  public.entry_checklist, public.remark_theme_counts, public.remark_theme_breakdown,
  public.remark_theme_samples from public, anon;
grant execute on function public.assign_remark_theme, public.unassign_remark_theme,
  public.rename_remark_theme, public.set_project_manager, public.create_checklist_item,
  public.set_checklist_item_active, public.entry_checklist_items, public.mark_checklist_item,
  public.entry_checklist, public.remark_theme_counts, public.remark_theme_breakdown,
  public.remark_theme_samples to authenticated;
