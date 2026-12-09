-- R106 (docs/ROADMAP.md, "Calculation models after the 1.7 audit"; docs/RULES-HVAC.md and
-- docs/RULES-PIPING.md): three rules gain an input that their earlier model lacked, each at a new
-- version, so that a result computed by version 1 is to revalidate (public.rule_superseded) and
-- a practitioner's validation, when one is recorded, names the model it covers.
--
-- - insulation_heat_loss_consistency 2: the outer surface coefficient h, optional;
-- - heat_loss_consistency 2: the temperature on the far side of a wall or a bridge, optional;
-- - domestic_simultaneity 2: groups of identical outlets (a base flow and a number each) beside
--   the outlets one by one, so that a main is no longer cut at the 100 items of a list.
--
-- Without the new inputs each gives the result of its version 1. None is fire safety; each keeps
-- its fire safety alias (audit fix lot 3) at the same version.

insert into public.validation_subject (kind, key, version, fire_safety, enabled, rule) values
  ('rule', 'insulation_heat_loss_consistency', 2, false, true, 'insulation_heat_loss_consistency'),
  ('rule', 'heat_loss_consistency', 2, false, true, 'heat_loss_consistency'),
  ('rule', 'domestic_simultaneity', 2, false, true, 'domestic_simultaneity'),
  ('rule', 'fire_safety_insulation_heat_loss_consistency', 2, true, true,
    'fire_safety_insulation_heat_loss_consistency'),
  ('rule', 'fire_safety_heat_loss_consistency', 2, true, true, 'fire_safety_heat_loss_consistency'),
  ('rule', 'fire_safety_domestic_simultaneity', 2, true, true, 'fire_safety_domestic_simultaneity');

alter table public.validation_subject disable trigger validation_subject_refuse_update;
update public.validation_subject set enabled = false
where kind = 'rule' and version = 1 and key in (
  'insulation_heat_loss_consistency', 'heat_loss_consistency', 'domestic_simultaneity',
  'fire_safety_insulation_heat_loss_consistency', 'fire_safety_heat_loss_consistency',
  'fire_safety_domestic_simultaneity');
alter table public.validation_subject enable trigger validation_subject_refuse_update;

-- Optional single inputs: the outer surface coefficient of an insulated pipe.
create or replace function public.rule_optional_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'fan_pressure_vs_network' then array['density']
    when 'sprinkler_pressure_vs_path' then array['density']
    when 'pump_pressure_vs_network' then array['density']
    when 'power_balance' then array['power_factor']
    when 'permissible_current_vs_device' then array['device_factor']
    when 'voltage_drop' then array['phase_to_neutral_voltage', 'line_voltage']
    when 'heat_loss_consistency' then array['air_flow', 'air_heat_capacity']
    -- R106: the outer surface coefficient h.
    when 'insulation_heat_loss_consistency' then array['surface_coefficient']
    else array[]::text[]
  end;
$$;


-- List inputs: a far-side temperature per wall and per bridge, groups of identical outlets.
create or replace function public.rule_list_inputs(p_rule public.check_rule) returns text[]
language sql immutable set search_path = '' as $$
  select case public.engine_rule(p_rule)
    when 'sum_balance' then array['part']
    when 'supply_extract_overpressure' then array['supply', 'extract']
    when 'supply_extract_underpressure' then array['supply', 'extract']
    when 'installed_power_vs_load' then array['installed', 'load']
    when 'fan_pressure_vs_network' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    -- R66: the same most remote path as a fan's network, against the pressure available.
    when 'sprinkler_pressure_vs_path' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    -- R73: the pump's network, as a fan's or the most remote sprinkler path.
    when 'pump_pressure_vs_network' then array['section.loss_per_m', 'section.length',
      'fitting.zeta', 'fitting.velocity', 'component']
    -- R72: the power of each emitter or unit the flow feeds. R75: the base flow of each outlet.
    when 'transported_power_vs_emitters' then array['emitter']
    -- R106: groups of identical outlets, a base flow and a number each.
    when 'domestic_simultaneity' then array['outlet', 'group.flow', 'group.outlets']
    -- R65: each design area's density and area, and the allowances added to the demand.
    when 'sprinkler_design_flow' then array['design_area.density', 'design_area.area', 'allowance']
    when 'classification_match' then array['stated_class']
    when 'power_balance' then array['source', 'consumer.power', 'consumer.utilisation',
      'consumer.simultaneity']
    when 'permissible_current_vs_device' then array['correction']
    when 'breaking_capacity_vs_impedance' then array['factor']
    -- R26: a band's weighting is optional (zero when absent) and may be negative.
    when 'sound_level_sum' then array['band.level', 'band.weighting']
    when 'sound_room_level' then array['band.level', 'band.weighting']
    when 'sound_attenuation_chain' then array['attenuation']
    -- R106: the temperature on the far side of a wall or a bridge, optional.
    when 'heat_loss_consistency' then array['wall.transmittance', 'wall.area',
      'wall.temperature_beyond', 'bridge.transmittance', 'bridge.length',
      'bridge.temperature_beyond']
    when 'power_budget' then array['device.consumption', 'device.count']
    when 'battery_autonomy' then array['load.current', 'load.duration']
    when 'loop_capacity' then array['device']
    else array[]::text[]
  end;
$$;

