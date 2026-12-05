-- R42 (step 51 item 3 of docs/PLAN-v3.md): the daily digest. Each person may turn it off (on by
-- default) and the digest is written in the locale they last chose while signed in. Both are
-- preferences (R32): updated in place by their person, never audited. A send is the server's
-- act, not a person's: `digest_sent` records the day each person was sent one, so that a second
-- run of the same day sends nothing. Nobody reads it through the API.

alter table public.person_preference
  add column digest boolean not null default true,
  add column locale text check (locale ~ '^[a-z]{2}(-[A-Z]{2})?$');
grant update (digest, locale) on public.person_preference to authenticated;

create table public.digest_sent (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, day)
);
create trigger digest_sent_refuse_update before update on public.digest_sent
  for each row execute function public.refuse_update();
create trigger digest_sent_refuse_truncate before truncate on public.digest_sent
  for each statement execute function public.refuse_truncate();
alter table public.digest_sent enable row level security;
create policy second_factor on public.digest_sent as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
-- No permissive policy: no account reads or writes it; only the digest command, as the service
-- role, claims a day before sending.
revoke all on public.digest_sent from anon, authenticated, service_role;
grant select, insert on public.digest_sent to service_role;
