-- R11, fourth part: maintainer's corrections (2026-12-04).
--
-- 1. The design office sees the project manager's return on its own deliverables, to make the
--    changes asked for. An external account reads, for each register entry its party produces and
--    whose work package it holds, the client's returns of that entry's indices (review sheet,
--    annotated PDF, BCF topics: the `document` rows, their stored files and fragments), their
--    `review_return` rows and their remarks (`comment`, with their snapshot files). It still never
--    reads our assessment of a remark, our sort (`remark_sort`), replies, reply sheets, thread
--    links, the OCR of a remark, nor any return or remark of an entry its party does not produce.
--    A client's return is still never shared by hand (share_document refuses it, AR031): this
--    entry rule is the only way it reaches an external party.
-- 2. Decision D8 of the first part is dropped: signed download links keep their one hour
--    (docs/DEPLOY.md says a link already issued outlives a revocation by up to an hour).
-- 3. set_document_language (R16, 20261207100000), a role-guarded write on a document, checks the
--    scope of the document like the other role-guarded writes, when that function exists.

/** The client's returns of the entries the caller's external parties produce, in its packages. */
create function public.external_returns() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select distinct r.document_id
  from public.party_member m
  join public.party y on y.id = m.party_id and y.kind <> 'internal'
  join public.register_entry e on e.project_id = m.project_id
  join public.submission s on s.project_id = e.project_id and s.document_code = e.code
  join public.review_return r on r.submission_id = s.id
  join public.document d on d.id = r.document_id and d.type <> 'specification'
  where m.user_id = (select auth.uid()) and m.revoked_at is null
    and e.work_package_id in (
      select w.work_package_id from public.member_work_package w
      where w.project_id = m.project_id and w.user_id = m.user_id
    )
    and (
      select p.party_id from public.register_entry_party p
      where p.entry_id = e.id order by p.seq desc limit 1
    ) = m.party_id;
$$;
revoke execute on function public.external_returns from public, anon;
grant execute on function public.external_returns to authenticated;

create or replace function public.can_read_document(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case public.access_level(d.project_id)
      when 'full' then true
      -- Every type and kind: its own staff reads the CCAP and the client's returns of its packages.
      when 'limited' then not exists (
          select 1 from public.document_work_package l where l.document_id = d.id
        ) or exists (
          select 1 from public.document_work_package l
          where l.document_id = d.id
            and l.work_package_id = any (public.my_work_packages(d.project_id))
        )
      when 'external' then (public.shareable_kind(d.type, d.piece_kind) and (
          (public.default_external_kind(d.type, d.piece_kind) and exists (
            select 1 from public.document_work_package l
            where l.document_id = d.id
              and l.work_package_id = any (public.my_work_packages(d.project_id))
          ))
          or public.shared_with(d.id, public.my_party(d.project_id))
        ))
        or (d.type <> 'specification' and d.id in (select public.external_returns()))
      else false
    end
    from public.document d where d.id = p_document_id
  ), false);
$$;

create or replace function public.readable_documents() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  with mine as (
    select m.project_id, m.party_id, y.kind,
      coalesce(array(
        select w.work_package_id from public.member_work_package w
        where w.project_id = m.project_id and w.user_id = m.user_id
      ), '{}') as packages
    from public.party_member m join public.party y on y.id = m.party_id
    where m.user_id = (select auth.uid()) and m.revoked_at is null
      and not (y.kind = 'internal' and m.scope_all)
      and not exists (
        select 1 from public.project p where p.id = m.project_id and p.owner_id = m.user_id
      )
  )
  select d.id
  from mine join public.document d on d.project_id = mine.project_id
  where case
    when mine.kind = 'internal' then not exists (
        select 1 from public.document_work_package l where l.document_id = d.id
      ) or exists (
        select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = any (mine.packages)
      )
    else public.shareable_kind(d.type, d.piece_kind) and (
        (public.default_external_kind(d.type, d.piece_kind) and exists (
          select 1 from public.document_work_package l
          where l.document_id = d.id and l.work_package_id = any (mine.packages)
        ))
        or coalesce((
          select s.action = 'share' from public.document_share s
          where s.document_id = d.id and s.party_id = mine.party_id
          order by s.seq desc limit 1
        ), false)
      )
  end
  union
  select public.external_returns();
$$;

drop policy comment_member_select on public.comment;
create policy comment_member_select on public.comment for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and (work_package_id is null
        or work_package_id in (select public.my_listed_work_packages()))
      and document_id in (select public.readable_documents()))
    or (project_id in (select public.external_projects())
      and document_id in (select public.external_returns())));

drop policy review_return_member_select on public.review_return;
create policy review_return_member_select on public.review_return for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and document_id in (select public.readable_documents()))
    or (project_id in (select public.external_projects())
      and document_id in (select public.external_returns())));

-- The snapshot of a remark the caller reads, for an external account too.
create or replace function public.can_read_object(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select coalesce((
    select case
      when l.level is null then false
      when l.level = 'full' then true
      else exists (
          select 1 from public.document d
          where d.project_id = p.id and d.storage_path = p_name and public.can_read_document(d.id)
        )
        or (l.level = 'limited' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and public.in_scope(p.id, c.work_package_id)
            and public.can_read_document(c.document_id)
        ))
        or (l.level = 'external' and exists (
          select 1 from public.comment c
          where c.project_id = p.id and c.snapshot_path = p_name
            and c.document_id in (select public.external_returns())
        ))
        or exists (
          select 1 from public.intake_file i
          where i.project_id = p.id and p.id::text || '/' || i.sha256 = p_name
            and public.can_read_intake(p.id, i.work_package_ids)
        )
    end
    from public.project p
    cross join lateral (select public.access_level(p.id) as level) l
    where p.id::text = (storage.foldername(p_name))[1]
  ), false);
$$;

-- The activation list names the client's returns the party will read with its entries.
create or replace function public.party_read_list(p_party_id uuid,
  p_work_package_ids uuid[] default null)
returns table (item text, id uuid, kind text, label text, work_package_ids uuid[])
language plpgsql stable security definer set search_path = '' as $$
declare
  v_party public.party;
  v_packages uuid[];
begin
  perform public.require_aal2();
  select y.* into v_party from public.party y where y.id = p_party_id;
  perform public.require_role(v_party.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_party.project_id);
  if v_party.kind = 'internal' then
    raise exception 'the contractor''s party reads by account, not by list'
      using errcode = 'AR030';
  end if;
  v_packages := coalesce(p_work_package_ids, array(
    select w.work_package_id from public.member_work_package w
    join public.party_member m on m.project_id = w.project_id and m.user_id = w.user_id
    where m.party_id = p_party_id and m.revoked_at is null
  ));
  return query
  with entries as (
    select e.* from public.register_entry e
    where e.project_id = v_party.project_id and e.work_package_id = any (v_packages)
      and (select r.party_id from public.register_entry_party r
        where r.entry_id = e.id order by r.seq desc limit 1) = p_party_id
  )
  select 'document'::text, d.id, d.piece_kind::text, d.file_name,
    array(select l.work_package_id from public.document_work_package l
      where l.document_id = d.id and l.work_package_id = any (v_packages) order by 1)
  from public.document d
  where d.project_id = v_party.project_id
    and public.shareable_kind(d.type, d.piece_kind) and (
      (public.default_external_kind(d.type, d.piece_kind) and exists (
        select 1 from public.document_work_package l
        where l.document_id = d.id and l.work_package_id = any (v_packages)))
      or coalesce((select s.action = 'share' from public.document_share s
        where s.document_id = d.id and s.party_id = p_party_id order by s.seq desc limit 1), false)
    )
  union
  select 'document', d.id, d.type::text, d.file_name, array[e.work_package_id]
  from entries e
  join public.submission s on s.project_id = e.project_id and s.document_code = e.code
  join public.review_return r on r.submission_id = s.id
  join public.document d on d.id = r.document_id and d.type <> 'specification'
  union
  select 'register_entry', e.id, e.kind::text, e.code || ' ' || e.title, array[e.work_package_id]
  from entries e
  order by 1, 3, 4;
end;
$$;

-- R16's role-guarded write on a document, scoped like the others (skipped on a database without
-- it; its migration runs before this one).
do $$
declare
  f record;
  v_stmt text := 'perform public.require_scope_of(''document'', p_document_id);';
  v_def text;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_document_language'
      and position(v_stmt in p.prosrc) = 0
  loop
    v_def := pg_get_functiondef(f.oid);
    v_def := regexp_replace(v_def, '(\$function\$.*?\mbegin\M)\s*perform public\.require_aal2\(\);',
      '\1');
    v_def := regexp_replace(v_def, '(\$function\$.*?\mbegin\M)',
      E'\\1\n  perform public.require_aal2();\n  ' || v_stmt);
    execute v_def;
    if not (select position(v_stmt in p.prosrc) > 0
              and p.prosrc ~ '\mbegin\s+perform public\.require_aal2\(\);\s+perform public\.require_'
            from pg_proc p where p.oid = f.oid) then
      raise exception 'could not put the scope check first in set_document_language';
    end if;
  end loop;
end;
$$;
