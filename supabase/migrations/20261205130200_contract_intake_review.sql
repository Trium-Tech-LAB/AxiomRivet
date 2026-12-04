-- R8 review: staging a drop needs what importing its pieces needs. The document and storage
-- policies let only the project's owner import, so a change manager who is not the owner staged
-- batches nobody could confirm, which hid the owner's open drop. The owner alone stages now, with
-- the roles that decide on the baseline as before; R11 widens both together if it ever does.

create or replace function public.stage_intake(p_project_id uuid, p_batch_id uuid, p_files jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_project_id is null or not public.owns_project(p_project_id) then
    raise exception 'only the owner of the project stages a drop'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files) = 0
    or jsonb_array_length(p_files) > 300 then
    raise exception 'a drop stages 1 to 300 files' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.intake_file i where i.batch_id = p_batch_id) then
    raise exception 'this drop is already staged' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.intake_file (project_id, batch_id, ordinal, path, file_name, sha256,
    byte_size, read_error, kind, kind_label, work_package_ids, piece_index, dated_on, origin,
    model, prompt_version, sheets)
  select p_project_id, p_batch_id, f.ordinal, f.path, f.file_name, f.sha256, f.byte_size,
    f.read_error, f.kind, f.kind_label, coalesce(f.work_package_ids, '{}'), f.piece_index,
    f.dated_on, f.origin, f.model, f.prompt_version, f.sheets
  from jsonb_to_recordset(p_files) as f(ordinal integer, path text, file_name text, sha256 text,
    byte_size bigint, read_error text, kind public.piece_kind, kind_label text,
    work_package_ids uuid[], piece_index text, dated_on date, origin public.intake_origin,
    model text, prompt_version text, sheets jsonb);
  if exists (
    select 1 from public.intake_file i cross join unnest(i.work_package_ids) w (id)
    where i.batch_id = p_batch_id and not exists (
      select 1 from public.work_package p where p.id = w.id and p.project_id = p_project_id
    )
  ) then
    raise exception 'a proposed work package is not of this project'
      using errcode = 'foreign_key_violation';
  end if;
end;
$$;
