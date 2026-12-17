-- The guided tours of the simple interface (docs/UI-SIMPLE.md, "Guided tours"): which tours the
-- person has seen, whether they want tours offered at all (null: the deployment's default,
-- AXR_TOUR_OFFERS, on unless set to off), and how many offered tours they skipped in a row (two
-- skips stop the offers; the "?" button keeps every tour). Like the theme, a
-- preference is not project content: it is the person's own row, updated in place and not
-- audited, and nothing of it leaves the deployment.

alter table public.person_preference
  add column tours_seen text[] not null default '{}'
    check (cardinality(tours_seen) <= 200),
  add column tours_off boolean,
  add column tours_skipped smallint not null default 0 check (tours_skipped between 0 and 10);

grant update (tours_seen, tours_off, tours_skipped) on public.person_preference to authenticated;
