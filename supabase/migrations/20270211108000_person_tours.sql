-- The guided tours of the simple interface (docs/UI-SIMPLE.md, "Guided tours"): which tours the
-- person has seen, whether they want tours offered at all (null: the deployment's default,
-- AXR_TOUR_OFFERS, on unless set to off), and how many offered tours they skipped in a row (two
-- skips stop the offers; the "?" button keeps every tour). Like the theme, a
-- preference is not project content: it is the person's own row, updated in place and not
-- audited, and nothing of it leaves the deployment.

alter table public.person_preference
  add column tours_seen text[] not null default '{}'
    -- Tour ids are short (welcome:lead, screen:add): no null, and no room to store anything else.
    check (
      cardinality(tours_seen) <= 200
      and array_position(tours_seen, null) is null
      and octet_length(array_to_string(tours_seen, '')) <= 200 * 40
    ),
  add column tours_off boolean,
  add column tours_skipped smallint not null default 0 check (tours_skipped between 0 and 10);

grant update (tours_seen, tours_off, tours_skipped) on public.person_preference to authenticated;
