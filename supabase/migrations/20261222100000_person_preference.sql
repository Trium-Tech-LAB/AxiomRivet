-- R32 (docs/ROADMAP.md): what each person chooses for their own screens. The theme and the accent
-- colour (docs/mockups/README.md), and whether the first-project guide is hidden. One row per
-- person, read and written by that person only: another person's choice never reaches anyone's
-- screens. A preference is not project content: it is updated in place and not audited.

create table public.person_preference (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  theme text not null default 'light' check (theme in ('light', 'dark')),
  accent text not null default 'blue'
    check (accent in ('blue', 'heather', 'sky', 'sage', 'petrol', 'graphite_lime')),
  guide_hidden boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.person_preference enable row level security;
create policy second_factor on public.person_preference as restrictive for all to authenticated
using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy own_row on public.person_preference for all to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.person_preference from anon, authenticated;
grant select, insert, update (theme, accent, guide_hidden, updated_at)
  on public.person_preference to authenticated;
