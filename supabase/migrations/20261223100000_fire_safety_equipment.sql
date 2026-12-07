-- R28, maintainer's decision (2026-12-05): a fire or smoke damper datasheet follows the fire
-- safety exception in any work package. The application decides it from a damper term in the
-- datasheet (src/lib/datasheet/fire-safety.ts) unless a person of ours marked it either way.
-- The marking is its own insert-only table, per datasheet document (one index of the entry): a
-- "No" on index A says nothing of index B (review S3). The latest row of a document is current,
-- and a row with no value gives it back to the automatic reading.
--
-- Review M1: the comparison of a fire safety datasheet is a fire safety feature of its own. Its
-- "within" rows are shown only once a validator holding the fire safety right validates
-- `datasheet_comparison_fire_safety`; validating `datasheet_comparison` alone no longer lifts it.

insert into public.validation_subject (kind, key, version, fire_safety, enabled) values
  ('feature', 'datasheet_comparison_fire_safety', 1, true, true);

create table public.datasheet_fire_safety (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  entry_id uuid not null,
  document_id uuid not null references public.document (id) on delete cascade,
  -- true or false: a person's choice; null: back to the automatic reading.
  equipment boolean,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (entry_id, project_id) references public.register_entry (id, project_id)
    on delete cascade
);
create index datasheet_fire_safety_document_idx
  on public.datasheet_fire_safety (document_id, seq desc);

create trigger datasheet_fire_safety_refuse_update before update on public.datasheet_fire_safety
for each row execute function public.refuse_update();
create trigger datasheet_fire_safety_refuse_delete before delete on public.datasheet_fire_safety
for each row execute function public.refuse_delete();
create trigger datasheet_fire_safety_refuse_truncate before truncate
on public.datasheet_fire_safety for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.datasheet_fire_safety
for each row execute function public.audit_row();

alter table public.datasheet_fire_safety enable row level security;
create policy second_factor on public.datasheet_fire_safety as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- Our accounts, within their work packages; a design office reads nothing of it, as of the
-- comparison it bears on.
create policy datasheet_fire_safety_select on public.datasheet_fire_safety for select
  to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and entry_id in (select public.readable_entries())));

revoke all on public.datasheet_fire_safety from anon, authenticated;
grant select on public.datasheet_fire_safety to authenticated;
revoke insert, update, delete, truncate on public.datasheet_fire_safety from service_role;
revoke all on sequence public.datasheet_fire_safety_seq_seq from anon, authenticated;

/**
 * Marks a datasheet document (one index of a datasheet of the register) as fire safety equipment
 * (true), as not (false), or gives it back to the automatic reading (null). The roles that
 * compare datasheets, within the entry's scope; never an external party.
 */
create function public.set_fire_safety_equipment(p_document_id uuid, p_equipment boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_entry public.register_entry;
  v_id uuid;
begin
  perform public.require_aal2();
  select e.* into v_entry from public.document d
  join public.register_entry e on e.id = d.register_entry_id
  where d.id = p_document_id;
  if v_entry.id is null or v_entry.kind <> 'datasheet' then
    raise exception 'only a datasheet of the register is marked'
      using errcode = 'invalid_parameter_value';
  end if;
  perform public.require_scope_of('register_entry', v_entry.id);
  if public.access_level(v_entry.project_id) = 'external' then
    raise exception 'an external party marks no datasheet' using errcode = 'insufficient_privilege';
  end if;
  perform public.require_role(v_entry.project_id,
    array['producer', 'change_manager', 'checker', 'approver']::public.project_role[]);
  perform public.lock_project_access(v_entry.project_id);
  insert into public.datasheet_fire_safety (project_id, entry_id, document_id, equipment, author_id)
  values (v_entry.project_id, v_entry.id, p_document_id, p_equipment, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_fire_safety_equipment from public, anon, authenticated;
grant execute on function public.set_fire_safety_equipment to authenticated;
