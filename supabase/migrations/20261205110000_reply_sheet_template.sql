-- R7 (step 43 of docs/PLAN-v3.md): the project manager's own review sheet as the reply format.
-- Per project, the columns the contractor fills (reply, status, reference, date, author), each
-- with the header text it had in the template, so that a later return whose layout changed is
-- refused instead of filled in the wrong column. Insert-only: the latest row of a project is the
-- mapping in force, earlier ones stay readable.

create type public.unvalidated_reply as enum ('empty', 'marked');

/** {"reply": {"column": "E", "header": "Reponse"}, "date": {...}}: known keys, reply required. */
create function public.reply_columns_valid(p_columns jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_columns) = 'object'
    and p_columns ? 'reply'
    and not exists (
      select 1 from jsonb_each(p_columns) e
      where e.key not in ('reply', 'status', 'reference', 'date', 'author')
        or jsonb_typeof(e.value) <> 'object'
        or coalesce(e.value ->> 'column', '') !~ '^[A-Z]{1,3}$'
        or char_length(btrim(coalesce(e.value ->> 'header', ''))) not between 1 and 200
    )
    and (select count(distinct e.value ->> 'column') = count(*) from jsonb_each(p_columns) e);
$$;

create table public.reply_sheet_template (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  columns jsonb not null check (public.reply_columns_valid(columns)),
  unvalidated public.unvalidated_reply not null,
  -- Written in the author column, when one is mapped (the contractor's name as the sheet shows it).
  author_name text check (char_length(btrim(author_name)) between 1 and 200),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  check ((columns ? 'author') = (author_name is not null))
);
create index reply_sheet_template_project_idx on public.reply_sheet_template (project_id, seq desc);

create trigger reply_sheet_template_refuse_update before update on public.reply_sheet_template
for each row execute function public.refuse_update();
create trigger audit_reply_sheet_template after insert on public.reply_sheet_template
for each row execute function public.audit_row();

revoke all on public.reply_sheet_template from anon, authenticated;
grant select on public.reply_sheet_template to authenticated;
alter table public.reply_sheet_template enable row level security;
create policy reply_sheet_template_select on public.reply_sheet_template for select
  to authenticated using (public.is_member(project_id));

-- The mapping is a project setting: the roles that manage the project's pieces record it.
create function public.save_reply_sheet_template(
  p_project_id uuid, p_columns jsonb, p_unvalidated public.unvalidated_reply, p_author_name text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  insert into public.reply_sheet_template (project_id, columns, unvalidated, author_name)
  values (p_project_id, p_columns, p_unvalidated, nullif(btrim(p_author_name), ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.save_reply_sheet_template from public, anon;
grant execute on function public.save_reply_sheet_template to authenticated;
