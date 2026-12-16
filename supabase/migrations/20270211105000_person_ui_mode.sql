-- The interface each person works in (docs/UI-SIMPLE.md): `simple`, task first, or `full`, every
-- screen. Null means the deployment's default (AXR_DEFAULT_INTERFACE, `simple` unless set), so an
-- account created from now on opens on the simple interface. Accounts that exist when this runs
-- keep the interface they know: their choice is written as `full`, and they are offered the simple
-- one once (`ui_offer_hidden` records that they answered). Like the theme, a preference is not
-- project content: it is updated in place and not audited.

alter table public.person_preference
  add column ui_mode text check (ui_mode in ('simple', 'full')),
  add column ui_offer_hidden boolean not null default false;

update public.person_preference set ui_mode = 'full';

insert into public.person_preference (user_id, ui_mode)
select u.id, 'full'
from auth.users u
where not exists (select 1 from public.person_preference p where p.user_id = u.id);

grant update (ui_mode, ui_offer_hidden) on public.person_preference to authenticated;
