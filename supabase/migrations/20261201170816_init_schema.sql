-- Minimal data model of docs/PRD.md.
-- Every child row carries project_id, tied to its parent by a composite foreign key, so that a
-- row can never point to a parent of another project and row-level security filters on one column.

create type public.document_type as enum ('specification', 'review_sheet', 'annotated_pdf', 'bcf');
create type public.technical_merit as enum (
  'justified', 'partially_justified', 'unjustified', 'undetermined'
);
create type public.contract_status as enum (
  'in_scope', 'potentially_out_of_scope', 'disputed', 'undetermined'
);
create type public.assessment_origin as enum ('llm', 'human');
create type public.assessment_status as enum ('proposed', 'validated', 'rejected');

create table public.project (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index project_owner_idx on public.project (owner_id);

create table public.document (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.project (id) on delete cascade,
  type public.document_type not null,
  file_name text not null check (char_length(file_name) between 1 and 255),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path text not null,
  imported_at timestamptz not null default now(),
  -- A file already imported in the project (same digest) is not duplicated.
  unique (project_id, sha256),
  unique (id, project_id)
);

create table public.fragment (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  document_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  -- Headings from the root to this fragment, e.g. {"3 Ventilation", "3.2 Networks"}.
  section_path text[] not null default '{}',
  -- Number of the deepest numbered heading, e.g. '3.2.1'; null when none.
  article text,
  -- Null for a .docx source, which has no stable pages.
  page integer check (page > 0),
  text text not null check (char_length(text) > 0),
  search tsvector generated always as (to_tsvector('french'::regconfig, text)) stored,
  foreign key (document_id, project_id)
    references public.document (id, project_id) on delete cascade,
  unique (document_id, ordinal),
  unique (id, project_id)
);
create index fragment_search_idx on public.fragment using gin (search);
create index fragment_project_article_idx on public.fragment (project_id, article);

create table public.comment (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  document_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  -- {"kind":"cell","sheet":..,"cell":..} | {"kind":"pdf","page":..,"rect":[..]} | {"kind":"bcf","topic":..}
  anchor jsonb not null check (anchor ->> 'kind' in ('cell', 'pdf', 'bcf')),
  original_text text not null check (char_length(original_text) > 0),
  parent_id uuid,
  -- Review sheet columns mapped by the user.
  reviewed_document text,
  item_mark text,
  author text,
  -- BCF topic, as read; the IFC model is never read.
  bcf_status text,
  bcf_type text,
  snapshot_path text,
  model_file text,
  element_ids text[],
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id)
    references public.document (id, project_id) on delete cascade,
  foreign key (parent_id, project_id) references public.comment (id, project_id),
  check (parent_id is null or parent_id <> id),
  unique (document_id, ordinal),
  unique (id, project_id)
);
create index comment_project_idx on public.comment (project_id);

-- Insert-only: the most recent row per comment is authoritative (invariant 6).
create table public.assessment (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null,
  comment_id uuid not null,
  technical_merit public.technical_merit not null,
  contract_status public.contract_status not null,
  proposed_reply text not null default '',
  missing_information text,
  -- Why the axes were forced to undetermined (failed citation check, banned word...).
  undetermined_reason text,
  origin public.assessment_origin not null,
  model text,
  prompt_version text,
  status public.assessment_status not null,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (comment_id, project_id)
    references public.comment (id, project_id) on delete cascade,
  -- Model and prompt version are recorded exactly for LLM rows.
  check ((origin = 'llm') = (model is not null and prompt_version is not null)),
  -- The LLM proposes, the human decides (invariant 3).
  check (origin = 'human' or status = 'proposed'),
  unique (id, project_id)
);
create index assessment_comment_idx on public.assessment (comment_id, seq desc);

-- Citations of an assessment. The composite key forces the fragment into the same project, and
-- the trigger below forces the passage to be an exact substring of the fragment (invariant 2).
create table public.citation (
  assessment_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  project_id uuid not null,
  fragment_id uuid not null,
  passage text not null check (char_length(passage) > 0),
  primary key (assessment_id, ordinal),
  foreign key (assessment_id, project_id)
    references public.assessment (id, project_id) on delete cascade,
  foreign key (fragment_id, project_id)
    references public.fragment (id, project_id) on delete cascade
);

create function public.citation_passage_in_fragment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id and strpos(f.text, new.passage) > 0
  ) then
    raise exception 'citation passage is not an exact substring of fragment %', new.fragment_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger citation_passage_in_fragment
before insert on public.citation
for each row execute function public.citation_passage_in_fragment();

create view public.current_assessment with (security_invoker = true) as
select distinct on (a.comment_id) a.*
from public.assessment a
order by a.comment_id, a.seq desc;

-- Privileges: deny by default, then grant what the application needs.
revoke all on public.project, public.document, public.fragment, public.comment,
  public.assessment, public.citation, public.current_assessment from anon, authenticated;
grant select, insert on public.project, public.document, public.fragment, public.comment,
  public.assessment, public.citation to authenticated;
grant select on public.current_assessment to authenticated;
revoke execute on function public.citation_passage_in_fragment() from public, anon, authenticated;

-- Row-level security: a user only sees and writes rows of the projects they own.
alter table public.project enable row level security;
alter table public.document enable row level security;
alter table public.fragment enable row level security;
alter table public.comment enable row level security;
alter table public.assessment enable row level security;
alter table public.citation enable row level security;

create function public.owns_project(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project p where p.id = p_project_id and p.owner_id = (select auth.uid())
  );
$$;
revoke execute on function public.owns_project(uuid) from public, anon;
grant execute on function public.owns_project(uuid) to authenticated;

create policy project_select on public.project for select to authenticated
  using (owner_id = (select auth.uid()));
create policy project_insert on public.project for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy document_select on public.document for select to authenticated
  using (public.owns_project(project_id));
create policy document_insert on public.document for insert to authenticated
  with check (public.owns_project(project_id));

create policy fragment_select on public.fragment for select to authenticated
  using (public.owns_project(project_id));
create policy fragment_insert on public.fragment for insert to authenticated
  with check (public.owns_project(project_id));

create policy comment_select on public.comment for select to authenticated
  using (public.owns_project(project_id));
create policy comment_insert on public.comment for insert to authenticated
  with check (public.owns_project(project_id));

create policy assessment_select on public.assessment for select to authenticated
  using (public.owns_project(project_id));
create policy assessment_insert on public.assessment for insert to authenticated
  with check (public.owns_project(project_id) and author_id = (select auth.uid()));

create policy citation_select on public.citation for select to authenticated
  using (public.owns_project(project_id));
create policy citation_insert on public.citation for insert to authenticated
  with check (public.owns_project(project_id));

-- Storage: private bucket, objects under "<project_id>/...", same ownership rule.
insert into storage.buckets (id, name, public) values ('documents', 'documents', false);

create policy documents_select on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and exists (
      select 1 from public.project p
      where p.id::text = (storage.foldername(objects.name))[1] and p.owner_id = (select auth.uid())
    )
  );
create policy documents_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and exists (
      select 1 from public.project p
      where p.id::text = (storage.foldername(objects.name))[1] and p.owner_id = (select auth.uid())
    )
  );

-- Inserts an assessment and its citations in one transaction, with the caller's rights.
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
  p_prompt_version text default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_project_id uuid;
  v_id uuid;
  v_citation jsonb;
  v_ordinal integer := 0;
begin
  select c.project_id into v_project_id from public.comment c where c.id = p_comment_id;
  if v_project_id is null then
    raise exception 'comment % not found', p_comment_id using errcode = 'foreign_key_violation';
  end if;
  insert into public.assessment (
    project_id, comment_id, technical_merit, contract_status, proposed_reply,
    missing_information, undetermined_reason, origin, model, prompt_version, status
  ) values (
    v_project_id, p_comment_id, p_technical_merit, p_contract_status, p_proposed_reply,
    p_missing_information, p_undetermined_reason, p_origin, p_model, p_prompt_version, p_status
  ) returning id into v_id;
  for v_citation in select value from jsonb_array_elements(p_citations) loop
    insert into public.citation (assessment_id, ordinal, project_id, fragment_id, passage)
    values (v_id, v_ordinal, v_project_id, (v_citation ->> 'fragment_id')::uuid,
      v_citation ->> 'passage');
    v_ordinal := v_ordinal + 1;
  end loop;
  return v_id;
end;
$$;
revoke execute on function public.record_assessment from public, anon;
grant execute on function public.record_assessment to authenticated;
