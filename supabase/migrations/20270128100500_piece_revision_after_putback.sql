-- Audit lot 5 (J2): a piece whose replacement a put-back undid can be revised again.
-- piece_revision held one row per piece (unique document_id), so once a put-back made a piece
-- the latest index again, the orders screen offered it but record_piece_revision failed on the
-- unique key, and replace_piece recorded no new revision for the orders. A piece now holds one
-- row per revision, the latest in effect (piece_revised already reads any row not undone);
-- both writers insert only while no revision is in effect, under the project lock.

alter table public.piece_revision drop constraint piece_revision_document_id_key;
create index piece_revision_document_idx on public.piece_revision (document_id, created_at, id);

create or replace function public.replace_piece(
  p_document_id uuid, p_by_document_id uuid, p_reason text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.document;
  v_new public.document;
  v_latest public.baseline_entry;
  v_id uuid;
begin
  perform public.require_aal2();
  select d.* into v_old from public.document d where d.id = p_document_id;
  perform public.require_role(v_old.project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  perform public.require_full_access(v_old.project_id);
  select d.* into v_new from public.document d where d.id = p_by_document_id;
  if v_new.id is null or v_new.project_id <> v_old.project_id or v_new.id = v_old.id
     or v_old.phase <> 'contract' or v_new.phase <> 'contract'
     or v_new.piece_kind is distinct from v_old.piece_kind then
    raise exception 'a piece is replaced by another piece of the same kind of the contract'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.lock_project_access(v_old.project_id);
  select b.* into v_latest from public.baseline_entry b
  where b.document_id = v_old.id order by b.seq desc limit 1;
  if not coalesce(v_latest.in_baseline, false) then
    raise exception 'a piece out of the baseline is not replaced' using errcode = 'AR050';
  end if;
  if not coalesce((select b.in_baseline from public.baseline_entry b
                   where b.document_id = v_new.id order by b.seq desc limit 1), false)
     or public.piece_revised(v_new.id) then
    raise exception 'the piece that replaces is the latest index, in the baseline'
      using errcode = 'AR050';
  end if;
  -- The revision the orders read (R12): recorded once, here or from the orders screen, and
  -- again after a put-back undid the earlier one.
  if not public.piece_revised(v_old.id) then
    insert into public.piece_revision (project_id, document_id, revised_by_document_id, author_id)
    values (v_old.project_id, v_old.id, v_new.id, auth.uid());
  end if;
  insert into public.baseline_entry (project_id, document_id, in_baseline, effective_on,
    supersedes_id, reason, superseded_by_document_id)
  values (v_old.project_id, v_old.id, false, null, v_latest.id, nullif(btrim(p_reason), ''),
    v_new.id)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.revised_pieces(p_project_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select r.document_id from public.piece_revision r
  where r.project_id = p_project_id
    and (r.project_id in (select public.full_projects())
      or (r.project_id in (select public.limited_projects())
        and r.document_id in (select public.readable_documents())
        and r.revised_by_document_id in (select public.readable_documents())))
    and public.piece_revised(r.document_id)
    -- The revision in effect: the latest row of the piece.
    and not exists (select 1 from public.piece_revision n
      where n.document_id = r.document_id
        and (n.created_at, n.id) > (r.created_at, r.id))
  order by r.document_id;
$$;

create or replace function public.order_input_changes(p_project_id uuid)
returns table (order_id uuid, document_id uuid, file_name text, revised_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select x.order_id, x.document_id, x.file_name, x.revised_at from (
    select p.order_id, p.document_id, p.file_name, r.created_at as revised_at, o.seq
    from public.party_order_piece p
    join public.party_order o on o.id = p.order_id
    join public.piece_revision r on r.document_id = p.document_id
      and public.piece_revised(p.document_id)
      -- The revision in effect, dated by its own row: the latest row of the piece.
      and not exists (select 1 from public.piece_revision n
        where n.document_id = r.document_id
          and (n.created_at, n.id) > (r.created_at, r.id))
    cross join lateral (select public.access_level(p_project_id) as level) l
    where p.project_id = p_project_id
      and (l.level = 'full'
        or (l.level = 'external' and o.party_id = public.my_party(p_project_id)))
    union all
    select o.id, d.id, d.file_name, s.recorded_at, o.seq
    from public.party_order o
    join public.change_order c on c.project_id = o.project_id
    join public.document d on d.id = c.document_id
    -- In force today as now recorded, but not as recorded when the order was sent (or the
    -- reverse: withdrawn since); dated by the latest status recorded after the order.
    join lateral (
      select t.recorded_at from public.change_order_status_entry t
      where t.document_id = c.document_id and t.recorded_at > o.created_at
      order by t.seq desc limit 1
    ) s on public.change_order_in_force(c.document_id, (now() at time zone 'utc')::date, now())
      is distinct from public.change_order_in_force(c.document_id,
        (now() at time zone 'utc')::date, o.created_at)
    where o.project_id = p_project_id and public.access_level(p_project_id) = 'full'
      and (not exists (select 1 from public.document_work_package w
          where w.document_id = c.document_id)
        or exists (select 1 from public.document_work_package w
          join public.party_order_entry e on e.order_id = o.id
          join public.register_entry r on r.id = e.entry_id
          where w.document_id = c.document_id and w.work_package_id = r.work_package_id))
  ) x
  order by x.seq, x.file_name;
$$;
