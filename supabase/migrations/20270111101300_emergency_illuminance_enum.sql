-- R54, maintainer's decision (2026-12-07): the stated emergency lighting illuminance is a fire
-- safety check. Its rule, in a migration of its own: a new enum value cannot be used in the
-- transaction that adds it.
alter type public.check_rule add value 'emergency_illuminance';
