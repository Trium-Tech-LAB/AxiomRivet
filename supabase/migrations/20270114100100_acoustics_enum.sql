-- R26 (docs/RULES-HVAC.md): the acoustic rules (engine/src/levels.rs). Their own migration: a new
-- enum value cannot be used in the transaction that adds it.
alter type public.check_rule add value 'sound_level_sum';
alter type public.check_rule add value 'sound_room_level';
alter type public.check_rule add value 'sound_attenuation_chain';
