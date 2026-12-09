-- R98 (docs/ROADMAP.md, version 1.9): long-lead supplies on the equipment list.
--
-- A person records on a piece of equipment of the list (R22b), as inserted rows: the day it is
-- needed on site, the lead time in weeks and, once placed, the day the order was placed. The
-- latest row is the one in force; an earlier one stays readable. The server derives the latest
-- day to order and the latest day to send the datasheet when read (src/lib/supplies/build.ts):
-- nothing derived is stored.
--
-- Three dates and a number of weeks: no price, no supplier, no order number, no document
-- (decision D3, "the tool estimates no cost"). Readers are those of the equipment: our full
-- accounts, a limited one within its work packages, never a design office.
--
-- Error codes: 42501 refusal; AR220 a supply date rule (an order placed in the future).

create table public.equipment_supply (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  equipment_id uuid not null,
  needed_on date not null check (needed_on between date '2000-01-01' and date '2100-12-31'),
  lead_weeks integer not null check (lead_weeks between 1 and 260),
  ordered_on date check (ordered_on between date '2000-01-01' and date '2100-12-31'),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (equipment_id, project_id) references public.equipment (id, project_id)
    on delete cascade
);
create index equipment_supply_equipment_idx on public.equipment_supply (equipment_id, seq desc);
create index equipment_supply_project_idx on public.equipment_supply (project_id, seq desc);

create trigger equipment_supply_refuse_update before update on public.equipment_supply
  for each row execute function public.refuse_update();
create trigger equipment_supply_refuse_delete before delete on public.equipment_supply
  for each row execute function public.refuse_delete();
create trigger equipment_supply_refuse_truncate before truncate on public.equipment_supply
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.equipment_supply
  for each row execute function public.audit_row();
alter table public.equipment_supply enable row level security;
create policy second_factor on public.equipment_supply as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));

revoke all on public.equipment_supply from anon, authenticated;
grant select on public.equipment_supply to authenticated;
revoke insert, update, delete, truncate on public.equipment_supply from service_role;
revoke all on sequence public.equipment_supply_seq_seq from anon, authenticated;

-- The readers of the piece of equipment: our full accounts, a limited one within its packages.
create policy equipment_supply_select on public.equipment_supply for select to authenticated
  using (equipment_id in (select q.id from public.equipment q));

/**
 * A person records the supply dates of a piece of equipment: one of ours with a role on the
 * project, within its work package (require_equipment_writer). An order date is today or earlier;
 * a null order date records that no order is placed (a correction of an earlier row).
 */
create function public.record_equipment_supply(
  p_equipment_id uuid,
  p_needed_on date,
  p_lead_weeks integer,
  p_ordered_on date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_equipment record;
  v_id uuid;
begin
  perform public.require_aal2();
  select q.id, q.project_id, q.work_package_id into v_equipment
  from public.equipment q where q.id = p_equipment_id;
  if v_equipment.id is null then
    raise exception 'only a person of the internal party writes the equipment list'
      using errcode = 'insufficient_privilege';
  end if;
  perform public.require_equipment_writer(v_equipment.work_package_id);
  if p_needed_on is null or p_lead_weeks is null then
    raise exception 'a supply names the day needed on site and the lead time'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_ordered_on is not null and p_ordered_on > public.paris_today() then
    raise exception 'an order date is today or earlier' using errcode = 'AR220';
  end if;
  insert into public.equipment_supply (project_id, equipment_id, needed_on, lead_weeks, ordered_on,
    author_id)
  values (v_equipment.project_id, p_equipment_id, p_needed_on, p_lead_weeks, p_ordered_on,
    auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.record_equipment_supply from public, anon, authenticated,
  service_role;
grant execute on function public.record_equipment_supply to authenticated;
