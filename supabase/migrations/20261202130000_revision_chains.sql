-- Revision chains (step 12 of docs/PLAN-v1.md). A submission is one revision of one contractor
-- document; a review return is the client's annotated return of a submission, imported as an
-- annotated PDF. The chain of a document code is the set of its submissions: no table of its own.
-- Same rules as the initial schema: project_id on every row, composite foreign keys, row-level
-- security through owns_project, insert-only. Documents and comments outside a chain are untouched.

create table public.submission (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  -- As read from the file name through the user's pattern; no naming convention in code.
  document_code text not null check (char_length(btrim(document_code)) between 1 and 200),
  revision text not null check (char_length(btrim(revision)) between 1 and 50),
  created_at timestamptz not null default now(),
  unique (project_id, document_code, revision),
  unique (id, project_id)
);

create table public.review_return (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  submission_id uuid not null,
  -- The annotated PDF that holds the client's remarks on that revision.
  document_id uuid not null,
  review_code text check (char_length(btrim(review_code)) between 1 and 50),
  returned_on date,
  created_at timestamptz not null default now(),
  foreign key (submission_id, project_id) references public.submission (id, project_id)
    on delete cascade,
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  -- One return per revision, one revision per returned file.
  unique (submission_id),
  unique (document_id),
  unique (id, project_id)
);
create index review_return_project_idx on public.review_return (project_id);

-- A return is an annotated PDF of the same project, checked whatever the write path.
create function public.review_return_of_annotated_pdf() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.document d
    where d.id = new.document_id and d.project_id = new.project_id and d.type = 'annotated_pdf'
  ) then
    raise exception 'a review return is an annotated PDF of the project'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger review_return_of_annotated_pdf before insert on public.review_return
for each row execute function public.review_return_of_annotated_pdf();

-- Insert-only, as assessments: no update, no delete except through the deletion of the project.
create trigger submission_refuse_update before update on public.submission
for each row execute function public.refuse_update();
create trigger review_return_refuse_update before update on public.review_return
for each row execute function public.refuse_update();
create trigger submission_refuse_delete before delete on public.submission
for each row execute function public.refuse_delete();
create trigger review_return_refuse_delete before delete on public.review_return
for each row execute function public.refuse_delete();

revoke all on public.submission, public.review_return from anon, authenticated;
grant select, insert on public.submission, public.review_return to authenticated;

alter table public.submission enable row level security;
alter table public.review_return enable row level security;

create policy submission_select on public.submission for select to authenticated
  using (public.owns_project(project_id));
create policy submission_insert on public.submission for insert to authenticated
  with check (public.owns_project(project_id));
create policy review_return_select on public.review_return for select to authenticated
  using (public.owns_project(project_id));
create policy review_return_insert on public.review_return for insert to authenticated
  with check (public.owns_project(project_id));

-- Attaches an imported annotated PDF to its revision, creating the submission when it is the first
-- return of that revision. Runs with the caller's rights: row-level security applies.
create function public.attach_review_return(
  p_document_id uuid,
  p_document_code text,
  p_revision text,
  p_review_code text default null,
  p_returned_on date default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_project_id uuid;
  v_submission_id uuid;
  v_id uuid;
begin
  select d.project_id into v_project_id from public.document d where d.id = p_document_id;
  if v_project_id is null then
    raise exception 'document % not found', p_document_id using errcode = 'foreign_key_violation';
  end if;
  insert into public.submission (project_id, document_code, revision)
  values (v_project_id, btrim(p_document_code), btrim(p_revision))
  on conflict (project_id, document_code, revision) do nothing;
  select s.id into v_submission_id from public.submission s
  where s.project_id = v_project_id
    and s.document_code = btrim(p_document_code)
    and s.revision = btrim(p_revision);
  insert into public.review_return (project_id, submission_id, document_id, review_code, returned_on)
  values (v_project_id, v_submission_id, p_document_id, nullif(btrim(p_review_code), ''),
    p_returned_on)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.attach_review_return from public, anon;
grant execute on function public.attach_review_return to authenticated;
