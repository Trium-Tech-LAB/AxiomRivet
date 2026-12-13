-- R131: agreement between the classification proposed at intake (R8) and the kind a person
-- confirmed, counted. Both are already stored: the proposal is `intake_file.kind` with its origin,
-- model and prompt version, and the confirmed kind is `document.piece_kind` of the document the
-- file became (same project, same SHA-256, imported after it was staged).
--
-- One proposal counts per file of a project: the latest staged before its document was imported,
-- or the latest at all while it is not confirmed. A file staged again after its document existed
-- (an already known file) is not a proposal waiting for a person and is left out. Counts only: no
-- file name, path, label or project leaves the function.

/**
 * The counts, for one project (a member with full access, or a deployment administrator) or, with
 * no project, for the whole deployment (a deployment administrator only). Never from an API
 * session. `outcome` is `confirmed` (the kind proposed is the kind confirmed), `corrected` (a
 * person chose another kind, or a kind for an unclassified file) or `unconfirmed` (no document).
 */
create function public.intake_agreement(p_project_id uuid default null)
returns table (proposed_kind public.piece_kind, origin public.intake_origin, model text,
  prompt_version text, outcome text, confirmed_kind public.piece_kind, files integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  if auth.uid() is null or not (public.is_deployment_admin()
    or (p_project_id is not null and p_project_id in (select public.full_projects())))
  then
    raise exception 'the agreement is read by a deployment administrator or a project''s member'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  with staged as (
    select distinct on (i.project_id, i.sha256) i.project_id, i.sha256, i.kind, i.origin,
      i.model, i.prompt_version, i.created_at
    from public.intake_file i
    where (p_project_id is null or i.project_id = p_project_id)
      and not exists (
        select 1 from public.document d
        where d.project_id = i.project_id and d.sha256 = i.sha256
          and d.imported_at < i.created_at)
    order by i.project_id, i.sha256, i.seq desc
  )
  select s.kind, s.origin, s.model, s.prompt_version,
    case
      when d.id is null then 'unconfirmed'
      when d.piece_kind is not distinct from s.kind then 'confirmed'
      else 'corrected'
    end,
    d.piece_kind, count(*)::integer
  from staged s
  left join public.document d on d.project_id = s.project_id and d.sha256 = s.sha256
  group by 1, 2, 3, 4, 5, 6
  order by 1 nulls last, 2, 3, 4, 5, 6 nulls last;
end;
$$;
revoke execute on function public.intake_agreement(uuid) from public, anon, authenticated,
  service_role;
grant execute on function public.intake_agreement(uuid) to authenticated;
