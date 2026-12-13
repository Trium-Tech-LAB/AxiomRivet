-- R134: labels of `other` grouped, unclassified files proposed again.
--
-- The free labels people typed for pieces confirmed as `other` are grouped and counted for a
-- deployment administrator: the evidence for a new piece kind, which stays a maintainer's
-- decision and an English identifier added to the code. Nothing here adds a kind.
--
-- A file left unclassified on the import screen, or a contract piece confirmed as `other`, can be
-- proposed again with the naming patterns and confirmed examples learned since (R132, R133). Each
-- new proposal is an inserted row beside the file: the staged row and the document keep their
-- classification (invariant 6), and nothing changes until a person confirms, on the import screen
-- for a staged file, through the correction of a piece's kind for a document (R13a).

-- 1. Labels of `other`, grouped --------------------------------------------------------------------

/**
 * A label as the groups compare it: accents folded, lower case, every run of characters other
 * than letters and digits made one space, trimmed.
 */
create function public.other_label_key(p_label text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(lower(translate(coalesce(p_label, ''),
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ',
    'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY')), '[^a-z0-9]+', ' ', 'g')), '');
$$;
revoke execute on function public.other_label_key(text)
  from public, anon, authenticated, service_role;

/**
 * The labels of pieces confirmed as `other`, grouped, for a deployment administrator: each group
 * with its most frequent spelling, the pieces and the projects it counts. Pieces without a label
 * form no group.
 */
create function public.other_label_groups()
returns table (label_key text, label text, pieces integer, projects integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.is_api_session() or auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'labels are read by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  select k.key, mode() within group (order by k.label), count(*)::integer,
    count(distinct k.project_id)::integer
  from (
    select public.other_label_key(d.piece_kind_label) as key, btrim(d.piece_kind_label) as label,
      d.project_id
    from public.document d
    where d.piece_kind = 'other'
  ) k
  where k.key is not null
  group by k.key
  order by 3 desc, 1;
end;
$$;
revoke execute on function public.other_label_groups()
  from public, anon, authenticated, service_role;
grant execute on function public.other_label_groups() to authenticated;

-- 2. Proposals made again ----------------------------------------------------------------------------

create table public.classification_reproposal (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  project_id uuid not null references public.project (id) on delete cascade,
  -- The file proposed again: a staged row of the import screen, or a contract piece.
  intake_file_id uuid references public.intake_file (id) on delete cascade,
  document_id uuid references public.document (id) on delete cascade,
  -- What was proposed: a kind, or none when nothing classified it this time either.
  kind public.piece_kind,
  kind_label text check (char_length(kind_label) <= 200),
  origin public.intake_origin,
  pattern_id uuid references public.classification_pattern (id),
  model text check (char_length(model) <= 200),
  prompt_version text check (char_length(prompt_version) <= 50),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  constraint classification_reproposal_one_file check (num_nonnulls(intake_file_id, document_id) = 1),
  constraint classification_reproposal_origin check ((kind is null) = (origin is null)
    and (origin is not distinct from 'pattern') = (pattern_id is not null)
    and (kind = 'other' or kind_label is null))
);
create index classification_reproposal_intake on public.classification_reproposal (intake_file_id)
  where intake_file_id is not null;
create index classification_reproposal_document on public.classification_reproposal (document_id)
  where document_id is not null;
create trigger classification_reproposal_refuse_update before update
  on public.classification_reproposal for each row execute function public.refuse_update();
create trigger classification_reproposal_refuse_delete before delete
  on public.classification_reproposal for each row execute function public.refuse_delete();
create trigger classification_reproposal_refuse_truncate before truncate
  on public.classification_reproposal for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.classification_reproposal
  for each row execute function public.audit_row();
alter table public.classification_reproposal enable row level security;
create policy second_factor on public.classification_reproposal as restrictive for all
  to authenticated using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Every project_id table carries the token's projects (migration 20270211100700).
create policy api_projects on public.classification_reproposal as restrictive for all
  using ((select not public.is_api_session()) or public.api_reaches(project_id))
  with check ((select not public.is_api_session()) or public.api_reaches(project_id));
-- A proposal made again is read by whoever reads its file: the staged row under its own policy,
-- the piece as readable_documents decides; sets computed once per statement.
create policy classification_reproposal_select on public.classification_reproposal
  for select to authenticated
  using (project_id in (select public.full_projects())
    or intake_file_id in (select i.id from public.intake_file i)
    or document_id in (select public.readable_documents()));
revoke all on public.classification_reproposal from anon, authenticated, service_role;
grant select on public.classification_reproposal to authenticated;
-- The archive of a project (R103) reads it as the server.
grant select on public.classification_reproposal to service_role;
revoke all on sequence public.classification_reproposal_seq_seq
  from anon, authenticated, service_role;

/**
 * Records the proposals made again for files of a project, by whoever may import its contract
 * pieces: staged rows of the project they read, not yet confirmed, and contract pieces confirmed
 * as `other` they read. A pattern origin names a pattern in force (AR256). At most 50 rows.
 */
create function public.record_reproposals(p_project_id uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_importer(p_project_id, 'contract_piece');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 50 then
    raise exception 'between 1 and 50 proposals' using errcode = 'invalid_parameter_value';
  end if;
  perform public.require_pattern_rows(p_rows);
  if exists (
    select 1 from jsonb_to_recordset(p_rows) as r(intake_file_id uuid, document_id uuid)
    where num_nonnulls(r.intake_file_id, r.document_id) <> 1
      or (r.intake_file_id is not null and not exists (
        select 1 from public.intake_file i
        where i.id = r.intake_file_id and i.project_id = p_project_id
          and public.can_read_intake(i.project_id, i.work_package_ids)
          and not exists (select 1 from public.document d
            where d.project_id = i.project_id and d.sha256 = i.sha256)))
      or (r.document_id is not null and not exists (
        select 1 from public.document d
        where d.id = r.document_id and d.project_id = p_project_id and d.phase = 'contract'
          and d.piece_kind = 'other' and public.can_read_document(d.id)))
  ) then
    raise exception 'a file proposed again is a staged file not yet confirmed or a piece '
      'confirmed as other, of this project' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.classification_reproposal (project_id, intake_file_id, document_id, kind,
    kind_label, origin, pattern_id, model, prompt_version, created_by)
  select p_project_id, r.intake_file_id, r.document_id, r.kind,
    case when r.kind = 'other' then nullif(btrim(r.kind_label), '') end, r.origin, r.pattern_id,
    r.model, r.prompt_version, auth.uid()
  from jsonb_to_recordset(p_rows) as r(intake_file_id uuid, document_id uuid,
    kind public.piece_kind, kind_label text, origin public.intake_origin, pattern_id uuid,
    model text, prompt_version text);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function public.record_reproposals(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.record_reproposals(uuid, jsonb) to authenticated;
