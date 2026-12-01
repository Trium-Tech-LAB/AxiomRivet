-- Minimal data model of docs/PRD.md.
-- Every child row carries project_id, tied to its parent by a composite foreign key, so that a
-- row can never point to a parent of another project and row-level security filters on one column.

-- Nothing created later in public is reachable by API roles unless granted explicitly.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;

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
  storage_path text not null check (starts_with(storage_path, project_id::text || '/')),
  imported_at timestamptz not null default now(),
  -- Reconciliation of a comment source (invariant 5): entries counted in the source, and the
  -- entries that produced no comment, each with its anchor and reason. Null for a specification.
  source_entry_count integer check (source_entry_count >= 0),
  skipped_entries jsonb not null default '[]' check (jsonb_typeof(skipped_entries) = 'array'),
  check ((type = 'specification') = (source_entry_count is null)),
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
  -- NFC so that a cited passage compares byte for byte with the fragment.
  text text not null check (char_length(text) > 0 and text is nfc normalized),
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
  anchor jsonb not null check (coalesce(anchor ->> 'kind', '') in ('cell', 'pdf', 'bcf')),
  original_text text not null check (char_length(original_text) > 0),
  parent_id uuid,
  -- Review sheet columns mapped by the user.
  reviewed_document text,
  item_mark text,
  author text,
  -- BCF topic, as read; the IFC model is never read.
  bcf_status text,
  bcf_type text,
  snapshot_path text check (starts_with(snapshot_path, project_id::text || '/')),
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

-- Insert-only: the most recent row per comment is authoritative (invariant 6). Rows are written
-- only through record_assessment(). Deleting a comment or a fragment never erases an assessment:
-- only the deletion of the whole project does.
create table public.assessment (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  comment_id uuid not null,
  -- The row this one accepts, corrects or rejects (provenance of human decisions).
  revises_id uuid,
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
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id),
  foreign key (revises_id, project_id) references public.assessment (id, project_id),
  -- Model and prompt version are recorded exactly for LLM rows.
  check ((origin = 'llm') = (model is not null and prompt_version is not null)),
  -- The LLM proposes, the human decides (invariant 3).
  check (origin = 'human' or status = 'proposed'),
  check (
    undetermined_reason is null
    or (technical_merit = 'undetermined' and contract_status = 'undetermined')
  ),
  unique (id, project_id)
);
create index assessment_comment_idx on public.assessment (comment_id, seq desc);

-- Citations of an assessment. The composite key forces the fragment into the same project, and
-- the trigger below forces the passage to be an exact substring of the fragment (invariant 2).
create table public.citation (
  assessment_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  project_id uuid not null references public.project (id) on delete cascade,
  fragment_id uuid not null,
  passage text not null check (btrim(passage) <> ''),
  primary key (assessment_id, ordinal),
  foreign key (assessment_id, project_id) references public.assessment (id, project_id),
  foreign key (fragment_id, project_id) references public.fragment (id, project_id)
);

create function public.citation_passage_in_fragment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.fragment f
    where f.id = new.fragment_id
      and f.project_id = new.project_id
      and strpos(f.text, new.passage) > 0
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

-- No role, not even service_role, rewrites an assessment, a citation or the text it cites.
create function public.refuse_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% is insert-only', tg_table_name using errcode = 'insufficient_privilege';
end;
$$;

create trigger assessment_refuse_update before update on public.assessment
for each row execute function public.refuse_update();
create trigger citation_refuse_update before update on public.citation
for each row execute function public.refuse_update();
create trigger fragment_refuse_update before update on public.fragment
for each row execute function public.refuse_update();

create view public.current_assessment with (security_invoker = true) as
select distinct on (a.comment_id) a.*
from public.assessment a
order by a.comment_id, a.seq desc;

-- Privileges: deny by default, then grant what the application needs.
revoke all on public.project, public.document, public.fragment, public.comment,
  public.assessment, public.citation, public.current_assessment from anon, authenticated;
revoke all on sequence public.assessment_seq_seq from anon, authenticated;
grant select, insert on public.project, public.document, public.fragment, public.comment
  to authenticated;
grant select on public.assessment, public.citation, public.current_assessment to authenticated;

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

create policy citation_select on public.citation for select to authenticated
  using (public.owns_project(project_id));

-- The only write path for assessments: one transaction, the caller's ownership checked, the
-- author and the date set here, never by the client.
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
  p_revises_id uuid default null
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
  if jsonb_typeof(p_citations) <> 'array' then
    raise exception 'citations must be an array' using errcode = 'invalid_parameter_value';
  end if;
  -- Invariant 2: a proposal without a citation is undetermined on both axes.
  if p_origin = 'llm' and jsonb_array_length(p_citations) = 0
     and not (p_technical_merit = 'undetermined' and p_contract_status = 'undetermined') then
    raise exception 'an LLM proposal without citation must be undetermined'
      using errcode = 'check_violation';
  end if;
  if p_revises_id is not null and not exists (
    select 1 from public.assessment a where a.id = p_revises_id and a.comment_id = p_comment_id
  ) then
    raise exception 'revised assessment % is not one of this comment', p_revises_id
      using errcode = 'foreign_key_violation';
  end if;
  insert into public.assessment (
    project_id, comment_id, revises_id, technical_merit, contract_status, proposed_reply,
    missing_information, undetermined_reason, origin, model, prompt_version, status, author_id
  ) values (
    v_project_id, p_comment_id, p_revises_id, p_technical_merit, p_contract_status,
    p_proposed_reply, p_missing_information, p_undetermined_reason, p_origin, p_model,
    p_prompt_version, p_status, auth.uid()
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
grant execute on function public.record_assessment to authenticated;

-- Stores a specification and its fragments in one transaction, with the caller's rights, so that
-- a failed import leaves nothing behind and can be retried.
create function public.import_specification(
  p_project_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_fragments jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_document_id uuid;
begin
  insert into public.document (project_id, type, file_name, sha256, storage_path)
  values (p_project_id, 'specification', p_file_name, p_sha256, p_storage_path)
  returning id into v_document_id;
  insert into public.fragment (project_id, document_id, ordinal, section_path, article, page, text)
  select p_project_id, v_document_id, f.ordinal, coalesce(f.section_path, '{}'), f.article,
    f.page, f.text
  from jsonb_to_recordset(p_fragments)
    as f(ordinal integer, section_path text[], article text, page integer, text text);
  return v_document_id;
end;
$$;
grant execute on function public.import_specification to authenticated;

-- Storage: private bucket, objects under "<project_id>/...", same ownership rule.
insert into storage.buckets (id, name, public) values ('documents', 'documents', false);

create policy documents_select on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and exists (
      select 1 from public.project p
      where p.id::text = (storage.foldername(objects.name))[1]
        and p.owner_id = (select auth.uid())
    )
  );
create policy documents_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and exists (
      select 1 from public.project p
      where p.id::text = (storage.foldername(objects.name))[1]
        and p.owner_id = (select auth.uid())
    )
  );
