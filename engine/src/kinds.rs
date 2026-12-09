//! The generic rule kinds of R20, the HVAC and smoke control formulas of R24, R25, R27 and R29,
//! and the electrical power formulas of R50 onwards. Every value is an exact rational; every comparison is one cross-multiplied inequality
//! between a value A and a bound B, both computed from the inputs as written and the threshold
//! a person validated. No threshold, coefficient or constant of any trade is written here: each
//! comes from the request (the contract, the deployer's standards or the note itself).

use crate::units::Dimension;
use crate::{
    certificate, empty_outcome, read, read_any, value_out, Comparator, Outcome, Quantity, Request,
    State,
};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{Signed, Zero};
use std::collections::BTreeMap;

/// Items of one list input (`supply.1` ... `supply.n`) at most. Larger networks are split by the
/// person who sets the check up.
pub const MAX_LIST_ITEMS: usize = 100;
/// Components of a class, labels of a scale, and characters of a label, at most.
pub const MAX_CLASS_COMPONENTS: usize = 6;
pub const MAX_SCALE_LABELS: usize = 50;
pub const MAX_LABEL_CHARS: usize = 40;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// A = numerator / denominator, B = threshold (R20 `ratio_min`, `ratio_max`).
    Ratio,
    /// A = |sum of the parts - total|, B = threshold, or threshold x total (R20 `sum_balance`).
    SumBalance,
    /// A = sum of one side, B = sum of the other side plus the threshold, or times one plus the
    /// threshold (R24 supply and extract per zone, R25 fan duty, R29 installed power, R50 power
    /// balance).
    Covers,
    /// A = |stated - recomputed|, B = threshold, or threshold x recomputed (R20
    /// `stated_result_consistency`).
    Consistency,
    /// A = |t_supply - t_outdoor| / |t_extract - t_outdoor|, B = threshold (R24).
    HeatRecovery,
    /// A = the voltage drop b I L (rho cos / S + x sin), or that drop over the voltage, B =
    /// threshold (R52). The sine is the root of 1 - cos^2, decided exactly by squaring.
    VoltageDrop,
    /// A = the breaking capacity, B = the short-circuit current recomputed from the stated
    /// impedances, F U / sqrt(R^2 + X^2), plus the threshold (R53); decided by squaring.
    ShortCircuit,
    /// A = components whose stated rank reaches the required rank, B = components (R20
    /// `classification_match`).
    Classification,
    /// R26 with R25b: 10 log10 of the sum of 10^((L + C) / 10) over the bands, times the room
    /// factor Q / (4 pi r^2) + 4 / R for a room level, against a level in decibels; decided on
    /// brackets of each power of ten (`levels`).
    LevelSum,
    /// R26: the source level less the attenuations along the path, against a level (`levels`).
    Chain,
    /// R25a: the stated loss per metre against the one recomputed from Colebrook, the friction
    /// factor bracketed by witnesses Lean checks (`friction`).
    Friction,
    /// R65: the discharge of a head, K sqrt(P), against the minimum flow of a head, decided by
    /// squaring (`sprinkler`); the discharge shown is rounded down.
    HeadDischarge,
    /// R66 with R25b: the stated loss per metre against the Hazen-Williams loss, bracketed by
    /// rationals Lean checks by integer powers (`hazen`).
    HazenWilliams,
    /// R75: the probable flow of the outlets of a domestic water network, c S / sqrt(n - 1)
    /// against the stated design flow, decided by squaring; the flow shown is rounded up
    /// (`piping`).
    Simultaneity,
    /// R76: the flow of a gravity pipe, K S Rh^(2/3) i^(1/2) (Manning-Strickler), against the
    /// flow it must carry, decided by sixth powers; the flow shown is rounded down (`piping`).
    GravityFlow,
    /// R77: the stated loss per metre of an insulated pipe against 2 pi lambda dT / ln(De / Di),
    /// the logarithm bracketed by witnesses Lean checks with integer powers (`piping`).
    Insulation,
    /// R112: the largest excess of a band's level over the limit of its band (zero when every
    /// band is within), against the threshold (`levels`).
    BandExcess,
    /// R113: k^2 S^2 against I^2 t, or against the let-through energy, plus the margin.
    Withstand,
}

pub struct KindDef {
    pub id: &'static str,
    pub version: u32,
    pub kind: Kind,
    /// Comparators accepted; others are `comparator_not_supported`.
    pub comparators: &'static [Comparator],
}

const ANY: &[Comparator] = &[
    Comparator::Le,
    Comparator::Lt,
    Comparator::Ge,
    Comparator::Gt,
];
const MIN: &[Comparator] = &[Comparator::Ge, Comparator::Gt];
const MAX: &[Comparator] = &[Comparator::Le, Comparator::Lt];
const AT_LEAST: &[Comparator] = &[Comparator::Ge];

pub const RULES: &[KindDef] = &[
    KindDef {
        id: "ratio_min",
        version: 1,
        kind: Kind::Ratio,
        comparators: MIN,
    },
    KindDef {
        id: "ratio_max",
        version: 1,
        kind: Kind::Ratio,
        comparators: MAX,
    },
    KindDef {
        id: "sum_balance",
        version: 1,
        kind: Kind::SumBalance,
        comparators: MAX,
    },
    KindDef {
        id: "supply_extract_overpressure",
        version: 1,
        kind: Kind::Covers,
        comparators: ANY,
    },
    KindDef {
        id: "supply_extract_underpressure",
        version: 1,
        kind: Kind::Covers,
        comparators: ANY,
    },
    KindDef {
        id: "fan_pressure_vs_network",
        version: 1,
        kind: Kind::Covers,
        comparators: ANY,
    },
    KindDef {
        id: "installed_power_vs_load",
        version: 1,
        kind: Kind::Covers,
        comparators: ANY,
    },
    KindDef {
        id: "power_balance",
        version: 1,
        kind: Kind::Covers,
        comparators: ANY,
    },
    // R58 to R60, low-current systems: a capacity against what it feeds.
    KindDef {
        id: "power_budget",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "battery_autonomy",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "loop_capacity",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "device_rating_vs_design_current",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "permissible_current_vs_device",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "breaking_capacity_vs_short_circuit",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "breaking_capacity_vs_impedance",
        version: 1,
        kind: Kind::ShortCircuit,
        comparators: MIN,
    },
    KindDef {
        id: "voltage_drop",
        version: 2,
        kind: Kind::VoltageDrop,
        comparators: MAX,
    },
    KindDef {
        id: "stated_duct_velocity",
        version: 1,
        kind: Kind::Consistency,
        comparators: MAX,
    },
    KindDef {
        id: "coil_power_consistency",
        version: 1,
        kind: Kind::Consistency,
        comparators: MAX,
    },
    KindDef {
        id: "water_flow_consistency",
        version: 1,
        kind: Kind::Consistency,
        comparators: MAX,
    },
    KindDef {
        id: "heat_recovery_efficiency",
        version: 1,
        kind: Kind::HeatRecovery,
        comparators: ANY,
    },
    KindDef {
        id: "sound_level_sum",
        version: 1,
        kind: Kind::LevelSum,
        comparators: ANY,
    },
    KindDef {
        id: "sound_room_level",
        version: 1,
        kind: Kind::LevelSum,
        comparators: ANY,
    },
    KindDef {
        id: "sound_attenuation_chain",
        version: 1,
        kind: Kind::Chain,
        comparators: ANY,
    },
    KindDef {
        id: "heat_loss_consistency",
        version: 2,
        kind: Kind::Consistency,
        comparators: MAX,
    },
    KindDef {
        id: "friction_loss_consistency",
        version: 1,
        kind: Kind::Friction,
        comparators: MAX,
    },
    // R65 to R67, sprinkler systems: a stated demand against density times area, a head's
    // discharge, the pressure along the most remote path, a water supply and a tank.
    KindDef {
        id: "sprinkler_design_flow",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "head_discharge",
        version: 1,
        kind: Kind::HeadDischarge,
        comparators: MIN,
    },
    KindDef {
        id: "sprinkler_pressure_vs_path",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "hazen_williams_consistency",
        version: 1,
        kind: Kind::HazenWilliams,
        comparators: MAX,
    },
    KindDef {
        id: "water_supply_vs_demand",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "tank_volume",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    // R72 to R77, piping: a capacity against what it feeds, a stated result against the one
    // recomputed.
    KindDef {
        id: "transported_power_vs_emitters",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "pump_pressure_vs_network",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "expansion_vessel",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "domestic_simultaneity",
        version: 2,
        kind: Kind::Simultaneity,
        comparators: MIN,
    },
    KindDef {
        id: "gravity_flow",
        version: 1,
        kind: Kind::GravityFlow,
        comparators: MIN,
    },
    KindDef {
        id: "insulation_heat_loss_consistency",
        version: 2,
        kind: Kind::Insulation,
        comparators: MAX,
    },
    KindDef {
        id: "classification_match",
        version: 1,
        kind: Kind::Classification,
        comparators: AT_LEAST,
    },
    // R108 to R114 (calculation models after the 1.7 audit): a coil by enthalpy, the drop
    // cumulated from the origin, a valve's drop from its Kv, the sprinkler demand from its heads,
    // the bands of an NR curve, the thermal withstand of a conductor and its section against a
    // table. R107 (the specific fan power) is `ratio_max` over a power and a flow.
    KindDef {
        id: "coil_enthalpy_consistency",
        version: 1,
        kind: Kind::Consistency,
        comparators: MAX,
    },
    KindDef {
        id: "cumulated_voltage_drop",
        version: 1,
        kind: Kind::Covers,
        comparators: MAX,
    },
    KindDef {
        id: "valve_pressure_drop_consistency",
        version: 1,
        kind: Kind::Consistency,
        comparators: MAX,
    },
    KindDef {
        id: "sprinkler_heads_flow",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
    KindDef {
        id: "nr_band_limit",
        version: 1,
        kind: Kind::BandExcess,
        comparators: &[Comparator::Le],
    },
    KindDef {
        id: "conductor_thermal_withstand",
        version: 1,
        kind: Kind::Withstand,
        comparators: MIN,
    },
    KindDef {
        id: "conductor_section_vs_table",
        version: 1,
        kind: Kind::Covers,
        comparators: MIN,
    },
];

/// Fixed inputs of each rule, in the order Lean receives them; list inputs are named below.
pub fn fixed_inputs(id: &str) -> &'static [&'static str] {
    match id {
        "ratio_min" | "ratio_max" => &["numerator", "denominator"],
        "sum_balance" => &["total"],
        "fan_pressure_vs_network" => &["fan_available", "density"],
        "power_balance" => &["power_factor"],
        "power_budget" => &["budget"],
        "battery_autonomy" | "loop_capacity" => &["capacity"],
        "sprinkler_design_flow" => &["design_flow"],
        "head_discharge" => &["k_factor", "pressure"],
        "sprinkler_pressure_vs_path" => &["available_pressure", "density"],
        "hazen_williams_consistency" => &["flow", "diameter", "coefficient", "stated"],
        "water_supply_vs_demand" => &["supply_pressure", "demand_pressure"],
        "tank_volume" => &["tank_volume", "flow", "duration"],
        "pump_pressure_vs_network" => &["pump_available", "density"],
        "transported_power_vs_emitters" => &[
            "flow",
            "density",
            "heat_capacity",
            "temperature_difference",
        ],
        "expansion_vessel" => &[
            "vessel_volume",
            "water_volume",
            "expansion",
            "initial_pressure",
            "final_pressure",
            "atmospheric_pressure",
        ],
        "domestic_simultaneity" => &["design_flow", "coefficient", "count"],
        "gravity_flow" => &["flow", "strickler", "wetted_area", "hydraulic_radius", "slope"],
        "insulation_heat_loss_consistency" => &[
            "conductivity",
            "temperature_difference",
            "outer_diameter",
            "inner_diameter",
            "stated",
            "surface_coefficient",
        ],
        "device_rating_vs_design_current" => &["device_rating", "design_current"],
        "permissible_current_vs_device" => &["tabulated_current", "device_rating", "device_factor"],
        "breaking_capacity_vs_short_circuit" => &["breaking_capacity", "short_circuit_current"],
        "breaking_capacity_vs_impedance" => &[
            "breaking_capacity",
            "voltage",
            "loop_resistance",
            "loop_reactance",
        ],
        "voltage_drop" => &[
            "phase_factor",
            "current",
            "length",
            "cross_section",
            "resistivity",
            "reactance",
            "power_factor",
            "phase_to_neutral_voltage",
            "line_voltage",
        ],
        "stated_duct_velocity" => &["flow", "area", "stated"],
        "coil_power_consistency" => &[
            "flow",
            "density",
            "heat_capacity",
            "temperature_in",
            "temperature_out",
            "stated",
        ],
        "water_flow_consistency" => &[
            "power",
            "density",
            "heat_capacity",
            "temperature_supply",
            "temperature_return",
            "stated",
        ],
        "sound_room_level" => &["directivity", "distance", "room_constant"],
        "heat_loss_consistency" => &[
            "temperature_inside",
            "temperature_outside",
            "air_flow",
            "air_heat_capacity",
            "stated",
        ],
        "friction_loss_consistency" => &[
            "velocity",
            "diameter",
            "roughness",
            "viscosity",
            "density",
            "stated",
            "laminar_limit",
        ],
        "sound_attenuation_chain" => &["source_level"],
        "heat_recovery_efficiency" => &[
            "temperature_outdoor",
            "temperature_extract",
            "temperature_supply",
        ],
        "coil_enthalpy_consistency" => &[
            "flow",
            "density",
            "enthalpy_in",
            "enthalpy_out",
            "stated",
        ],
        "valve_pressure_drop_consistency" => &["flow", "kv", "stated"],
        "sprinkler_heads_flow" => &["design_flow"],
        "conductor_thermal_withstand" => &[
            "adiabatic_factor",
            "cross_section",
            "fault_current",
            "breaking_time",
            "let_through_energy",
        ],
        "conductor_section_vs_table" => &["cross_section", "minimum_section"],
        _ => &[],
    }
}

/// List inputs of each rule: (prefix, fields of one item). An item with one field is named
/// `prefix.N`; with several, `prefix.N.field`. Items are numbered from 1 without gaps.
pub fn list_inputs(id: &str) -> &'static [(&'static str, &'static [&'static str])] {
    match id {
        "sum_balance" => &[("part", &[])],
        "supply_extract_overpressure" | "supply_extract_underpressure" => {
            &[("supply", &[]), ("extract", &[])]
        }
        "installed_power_vs_load" => &[("installed", &[]), ("load", &[])],
        "power_balance" => &[
            ("source", &[]),
            ("consumer", &["power", "utilisation", "simultaneity"]),
        ],
        "permissible_current_vs_device" => &[("correction", &[])],
        // R58: a device's consumption, times its number when one is given.
        "power_budget" => &[("device", &["consumption", "count"])],
        // R59: each state of the system (standby, alarm), its current and its duration.
        "battery_autonomy" => &[("load", &["current", "duration"])],
        // R60: the devices of each line of a loop.
        "loop_capacity" => &[("device", &[])],
        "breaking_capacity_vs_impedance" => &[("factor", &[])],
        // R26: a band's correction (A weighting) is optional and may be negative.
        "sound_level_sum" | "sound_room_level" => &[("band", &["level", "weighting"])],
        "sound_attenuation_chain" => &[("attenuation", &[])],
        // R29a: walls (U, area) and thermal bridges (psi, length), the latter optional.
        // R106: each with the temperature on its far side, optional.
        "heat_loss_consistency" => &[
            ("wall", &["transmittance", "area", "temperature_beyond"]),
            ("bridge", &["transmittance", "length", "temperature_beyond"]),
        ],
        // R65: each design area's density and area, and the allowances (hose streams) added to it.
        "sprinkler_design_flow" => &[
            ("design_area", &["density", "area"]),
            ("allowance", &[]),
        ],
        // R72: the power of each emitter or unit the flow feeds.
        "transported_power_vs_emitters" => &[("emitter", &[])],
        // R75: the base flow of each outlet.
        // R106: groups of identical outlets, a base flow and a number each.
        "domestic_simultaneity" => &[("outlet", &[]), ("group", &["flow", "outlets"])],
        // R109: the drop of each section from the origin, as the note states it.
        "cumulated_voltage_drop" => &[("section", &[])],
        // R111: groups of heads in operation, the flow of one head and their number, and the
        // allowances of R65.
        "sprinkler_heads_flow" => &[("head_group", &["flow", "heads"]), ("allowance", &[])],
        // R112: each band's level and the limit of the curve for that band.
        "nr_band_limit" => &[("band", &["level", "limit"])],
        "fan_pressure_vs_network" | "sprinkler_pressure_vs_path" | "pump_pressure_vs_network" => &[
            ("section", &["loss_per_m", "length"]),
            ("fitting", &["zeta", "velocity"]),
            ("component", &[]),
        ],
        _ => &[],
    }
}

/// One term of a sum, as Lean receives it.
#[derive(Clone, Debug)]
enum Term {
    /// A quantity taken as it is.
    Plain(BigRational),
    /// A pressure loss per metre times a length.
    Linear(BigRational, BigRational),
    /// A loss coefficient times the dynamic pressure, density x velocity^2 / 2.
    Fitting(BigRational, BigRational),
}

pub(crate) fn zero() -> BigRational {
    BigRational::zero()
}

pub(crate) fn one() -> BigRational {
    BigRational::from_integer(BigInt::from(1))
}

fn abs_diff(a: &BigRational, b: &BigRational) -> BigRational {
    (a - b).abs()
}

/// What the evaluation of one request gives before it becomes an outcome.
pub(crate) struct Computed {
    pub(crate) a: BigRational,
    pub(crate) b: BigRational,
    /// SI unit in which A and B are expressed.
    pub(crate) unit: &'static str,
    pub(crate) computed: Option<(BigRational, &'static str)>,
    pub(crate) ranks: Option<Vec<[usize; 2]>>,
    /// The value and bound displayed when they are not A and B themselves: the voltage drop
    /// decided by squaring (R52) shows the drop, not the squared sides of its certificate.
    pub(crate) shown: Option<(BigRational, BigRational)>,
    /// R25b: the brackets Lean checks, in the order `Check.Problem.wit` takes them.
    pub(crate) witnesses: Option<Vec<BigRational>>,
    /// R25a: the recomputed value lies between these two, shown beside the result.
    pub(crate) interval: Option<(BigRational, BigRational, &'static str)>,
}

/// Evaluates one request of a rule of this module. Errors of the request (a missing threshold
/// field where one is needed, classes given to a quantity rule) are errors; everything about the
/// inputs is a `not_verifiable` outcome with its reason.
pub fn evaluate(rule: &KindDef, request: &Request) -> Result<Outcome, String> {
    let requirement = &request.requirement;
    let classes = request.stated_class.is_some()
        || requirement.required_class.is_some()
        || requirement.scales.is_some();
    if rule.kind == Kind::Classification {
        if requirement.threshold.is_some() || requirement.tolerance.is_some() {
            return Err("invalid request: classification_match takes no threshold".into());
        }
    } else {
        if classes {
            return Err(format!(
                "invalid request: classes given to rule {}",
                rule.id
            ));
        }
        if requirement.threshold.is_none() {
            return Err("invalid request: missing field `threshold`".into());
        }
    }
    let comparator = requirement.comparator;
    let result = if !rule.comparators.contains(&comparator) {
        Err("comparator_not_supported".to_string())
    } else {
        compute(rule, request)
    };
    Ok(match result {
        Err(reason) => empty_outcome(rule.id, rule.version, reason),
        Ok(c) => {
            let (cert, holds) = certificate(&c.a, &c.b, comparator);
            let threshold = match &requirement.threshold {
                Some(q) => Some(read_any(q, "threshold").map_err(|e| e.to_string())?),
                None => None,
            };
            Outcome {
                rule: rule.id.to_string(),
                rule_version: rule.version,
                state: if holds {
                    State::Satisfied
                } else {
                    State::Violated
                },
                reason: None,
                value: Some(value_out(c.shown.as_ref().map_or(&c.a, |s| &s.0), c.unit)),
                bound: threshold.map(|(d, t)| value_out(&t, d.si_unit())),
                tolerance: None,
                effective_bound: Some(value_out(c.shown.as_ref().map_or(&c.b, |s| &s.1), c.unit)),
                interval: c
                    .interval
                    .map(|(lo, hi, unit)| [value_out(&lo, unit), value_out(&hi, unit)]),
                pi_bound: None,
                certificate: Some(cert),
                computed: c.computed.map(|(v, u)| value_out(&v, u)),
                ranks: c.ranks,
                witnesses: c.witnesses.map(|w| {
                    w.iter()
                        .map(|x| [x.numer().to_string(), x.denom().to_string()])
                        .collect()
                }),
            }
        }
    })
}

/// The inputs of a request, checked against the names the rule takes.
pub(crate) struct Inputs<'a> {
    pub(crate) map: &'a BTreeMap<String, Option<Quantity>>,
}

impl<'a> Inputs<'a> {
    pub(crate) fn get(&self, name: &str) -> Result<&'a Quantity, String> {
        self.map
            .get(name)
            .and_then(Option::as_ref)
            .ok_or_else(|| format!("missing_input:{name}"))
    }

    pub(crate) fn read(&self, name: &str, dimension: Dimension) -> Result<BigRational, String> {
        read(self.get(name)?, dimension, name)
    }

    pub(crate) fn positive(&self, name: &str, dimension: Dimension) -> Result<BigRational, String> {
        let value = self.read(name, dimension)?;
        if !value.is_positive() {
            return Err(format!("non_positive_input:{name}"));
        }
        Ok(value)
    }

    /// Number of items of a list, numbered from 1 without gaps; at least one unless `may_be_empty`.
    pub(crate) fn count(&self, prefix: &str, may_be_empty: bool) -> Result<usize, String> {
        let mut indices = Vec::new();
        for key in self.map.keys() {
            let Some(rest) = key.strip_prefix(prefix).and_then(|r| r.strip_prefix('.')) else {
                continue;
            };
            let index = rest.split('.').next().unwrap_or("");
            if let Some(n) = list_index(index) {
                if !indices.contains(&n) {
                    indices.push(n);
                }
            }
        }
        let n = indices.len();
        if n == 0 && !may_be_empty {
            return Err(format!("missing_input:{prefix}.1"));
        }
        if n > MAX_LIST_ITEMS {
            return Err(format!("too_many_items:{prefix}"));
        }
        if indices.iter().any(|&i| i > n) {
            return Err(format!("list_not_contiguous:{prefix}"));
        }
        Ok(n)
    }
}

/// A list index as written: a positive integer without a leading zero.
fn list_index(text: &str) -> Option<usize> {
    if text.is_empty() || text.starts_with('0') || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// Every input name the rule accepts given its lists, to refuse any other.
fn check_names(rule: &KindDef, map: &BTreeMap<String, Option<Quantity>>) -> Result<(), String> {
    let fixed = fixed_inputs(rule.id);
    let lists = list_inputs(rule.id);
    for name in map.keys() {
        if fixed.contains(&name.as_str()) {
            continue;
        }
        let known = lists.iter().any(|(prefix, fields)| {
            let Some(rest) = name.strip_prefix(prefix).and_then(|r| r.strip_prefix('.')) else {
                return false;
            };
            let mut parts = rest.splitn(2, '.');
            let index = parts.next().unwrap_or("");
            let field = parts.next();
            list_index(index).is_some()
                && match field {
                    None => fields.is_empty(),
                    Some(f) => fields.contains(&f),
                }
        });
        if !known {
            return Err(format!("unexpected_input:{name}"));
        }
    }
    Ok(())
}

/// The threshold, either of the given dimension or a ratio. Ok(None) for a ratio.
pub(crate) fn threshold(request: &Request, dimension: Dimension) -> Result<(BigRational, bool), String> {
    let q = request
        .requirement
        .threshold
        .as_ref()
        .ok_or("missing_threshold")?;
    let (d, value) = read_any(q, "threshold")?;
    if d == Dimension::Ratio && dimension != Dimension::Ratio {
        Ok((value, true))
    } else if d == dimension {
        Ok((value, false))
    } else {
        Err("dimension_mismatch:threshold".into())
    }
}

fn compute(rule: &KindDef, request: &Request) -> Result<Computed, String> {
    if rule.kind != Kind::Classification {
        if let Some(tolerance) = &request.requirement.tolerance {
            // The margin of these rules is their threshold; a second tolerance is refused rather
            // than combined in a way nobody validated.
            let t = match crate::units::lookup(&tolerance.unit) {
                Some((d, ..)) => crate::read_difference(tolerance, d, "tolerance")?,
                None => return Err("unknown_unit:tolerance".into()),
            };
            if !t.is_zero() {
                return Err("tolerance_not_supported".into());
            }
        }
        check_names(rule, &request.inputs)?;
    }
    let inputs = Inputs {
        map: &request.inputs,
    };
    match rule.kind {
        Kind::Ratio => ratio(request, &inputs),
        Kind::SumBalance => sum_balance(request, &inputs),
        Kind::Covers => covers(rule, request, &inputs),
        Kind::Consistency => consistency(rule, request, &inputs),
        Kind::HeatRecovery => heat_recovery(request, &inputs),
        Kind::VoltageDrop => voltage_drop(request, &inputs),
        Kind::ShortCircuit => short_circuit(request, &inputs),
        Kind::Classification => classification(request),
        Kind::LevelSum => crate::levels::level_sum(rule, request, &inputs),
        Kind::Chain => crate::levels::chain(request, &inputs),
        Kind::Friction => crate::friction::friction(request, &inputs),
        Kind::HeadDischarge => crate::sprinkler::head_discharge(request, &inputs),
        Kind::HazenWilliams => crate::hazen::hazen_williams(request, &inputs),
        Kind::Simultaneity => crate::piping::simultaneity(request, &inputs),
        Kind::GravityFlow => crate::piping::gravity_flow(request, &inputs),
        Kind::Insulation => crate::piping::insulation(request, &inputs),
        Kind::BandExcess => crate::levels::band_excess(request, &inputs),
        Kind::Withstand => withstand(request, &inputs),
    }
}

fn ratio(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let (nd, numerator) = read_any(inputs.get("numerator")?, "numerator")?;
    let (dd, denominator) = read_any(inputs.get("denominator")?, "denominator")?;
    if !denominator.is_positive() {
        return Err("non_positive_input:denominator".into());
    }
    let dimension =
        Dimension::quotient(nd, dd).ok_or("dimension_mismatch:denominator".to_string())?;
    let q = request
        .requirement
        .threshold
        .as_ref()
        .ok_or("missing_threshold")?;
    let (td, bound) = read_any(q, "threshold")?;
    if td != dimension {
        return Err("dimension_mismatch:threshold".into());
    }
    Ok(Computed {
        a: numerator / denominator,
        b: bound,
        unit: dimension.si_unit(),
        computed: None,
        ranks: None,
        shown: None,
        witnesses: None,
        interval: None,
    })
}

/// Reads every item of a one-field list, all of one dimension (the first item's).
pub(crate) fn plain_list(
    inputs: &Inputs,
    prefix: &str,
    dimension: Option<Dimension>,
) -> Result<(Dimension, Vec<BigRational>), String> {
    let n = inputs.count(prefix, false)?;
    let mut dim = dimension;
    let mut values = Vec::with_capacity(n);
    for i in 1..=n {
        let name = format!("{prefix}.{i}");
        let (d, v) = read_any(inputs.get(&name)?, &name)?;
        match dim {
            None => dim = Some(d),
            Some(expected) if expected != d => return Err(format!("dimension_mismatch:{name}")),
            _ => {}
        }
        values.push(v);
    }
    Ok((dim.expect("at least one item"), values))
}

pub(crate) fn sum(values: &[BigRational]) -> BigRational {
    values.iter().fold(zero(), |acc, v| acc + v)
}

fn sum_balance(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let (dimension, total) = read_any(inputs.get("total")?, "total")?;
    if matches!(
        dimension,
        Dimension::Temperature | Dimension::SoundLevel | Dimension::Decibel
    ) {
        return Err("dimension_not_supported:total".into());
    }
    let (_, parts) = plain_list(inputs, "part", Some(dimension))?;
    let (t, relative) = threshold(request, dimension)?;
    if relative && !total.is_positive() {
        return Err("non_positive_input:total".into());
    }
    Ok(Computed {
        a: abs_diff(&sum(&parts), &total),
        b: if relative { t * &total } else { t },
        unit: dimension.si_unit(),
        computed: None,
        ranks: None,
        shown: None,
        witnesses: None,
        interval: None,
    })
}

/// The value of a term, in SI.
fn term_value(term: &Term, density: &BigRational) -> BigRational {
    match term {
        Term::Plain(v) => v.clone(),
        Term::Linear(r, l) => r * l,
        Term::Fitting(zeta, v) => zeta * density * v * v / BigRational::from_integer(2.into()),
    }
}

fn covers(rule: &KindDef, request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let (a, b, dimension) = match rule.id {
        "supply_extract_overpressure" | "supply_extract_underpressure" => {
            let (_, supply) = plain_list(inputs, "supply", Some(Dimension::VolumeFlow))?;
            let (_, extract) = plain_list(inputs, "extract", Some(Dimension::VolumeFlow))?;
            let (supply, extract) = (sum(&supply), sum(&extract));
            if rule.id == "supply_extract_overpressure" {
                (supply, extract, Dimension::VolumeFlow)
            } else {
                (extract, supply, Dimension::VolumeFlow)
            }
        }
        "installed_power_vs_load" => {
            let (_, installed) = plain_list(inputs, "installed", Some(Dimension::Power))?;
            let (_, load) = plain_list(inputs, "load", Some(Dimension::Power))?;
            (sum(&installed), sum(&load), Dimension::Power)
        }
        "power_balance" => power_balance(inputs)?,
        "power_budget" => power_budget(inputs)?,
        "battery_autonomy" => battery_autonomy(inputs)?,
        "loop_capacity" => {
            let capacity = inputs.read("capacity", Dimension::Number)?;
            let (_, devices) = plain_list(inputs, "device", Some(Dimension::Number))?;
            for (i, d) in devices.iter().enumerate() {
                whole(d, &format!("device.{}", i + 1))?;
            }
            whole(&capacity, "capacity")?;
            (capacity, sum(&devices), Dimension::Number)
        }
        "sprinkler_design_flow" => sprinkler_design_flow(inputs)?,
        "sprinkler_heads_flow" => sprinkler_heads_flow(inputs)?,
        // R109: the sum of the drops of the sections from the origin, against the bound alone.
        "cumulated_voltage_drop" => {
            let (dimension, drops) = plain_list(inputs, "section", None)?;
            if !matches!(dimension, Dimension::Voltage | Dimension::Ratio) {
                return Err("dimension_not_supported:section.1".into());
            }
            for (i, d) in drops.iter().enumerate() {
                if d.is_negative() {
                    return Err(format!("non_positive_input:section.{}", i + 1));
                }
            }
            // A share of no voltage: a bound in percent over drops in volts is refused.
            if dimension == Dimension::Voltage && threshold(request, dimension)?.1 {
                return Err("dimension_mismatch:threshold".into());
            }
            (sum(&drops), zero(), dimension)
        }
        // R114: the section of a neutral or a protective conductor against the minimum the
        // deployer's table gives for its circuit, a value a person validated.
        "conductor_section_vs_table" => (
            inputs.positive("cross_section", Dimension::Area)?,
            inputs.positive("minimum_section", Dimension::Area)?,
            Dimension::Area,
        ),
        "water_supply_vs_demand" => (
            inputs.read("supply_pressure", Dimension::Pressure)?,
            inputs.read("demand_pressure", Dimension::Pressure)?,
            Dimension::Pressure,
        ),
        "tank_volume" => {
            // The flow times its duration, a duration being in hours: seconds in an hour.
            let flow = inputs.positive("flow", Dimension::VolumeFlow)?;
            let duration = inputs.positive("duration", Dimension::Duration)?;
            (
                inputs.read("tank_volume", Dimension::Volume)?,
                flow * duration * BigRational::from_integer(BigInt::from(3600)),
                Dimension::Volume,
            )
        }
        "device_rating_vs_design_current" => (
            inputs.read("device_rating", Dimension::Current)?,
            inputs.read("design_current", Dimension::Current)?,
            Dimension::Current,
        ),
        "permissible_current_vs_device" => permissible_current(inputs)?,
        "breaking_capacity_vs_short_circuit" => (
            inputs.read("breaking_capacity", Dimension::Current)?,
            inputs.read("short_circuit_current", Dimension::Current)?,
            Dimension::Current,
        ),
        "transported_power_vs_emitters" => crate::piping::transported_power(inputs)?,
        "expansion_vessel" => crate::piping::expansion_vessel(inputs)?,
        "fan_pressure_vs_network" | "sprinkler_pressure_vs_path" | "pump_pressure_vs_network" => {
            // The same network, against the fan's available pressure, the pressure available to
            // the sprinkler path (R66) or the pump's (R73): the capacity input is the only
            // difference.
            let capacity = match rule.id {
                "fan_pressure_vs_network" => "fan_available",
                "pump_pressure_vs_network" => "pump_available",
                _ => "available_pressure",
            };
            let fan = inputs.read(capacity, Dimension::Pressure)?;
            let sections = inputs.count("section", true)?;
            let fittings = inputs.count("fitting", true)?;
            let components = inputs.count("component", true)?;
            let mut terms = Vec::new();
            for i in 1..=sections {
                terms.push(Term::Linear(
                    inputs.read(
                        &format!("section.{i}.loss_per_m"),
                        Dimension::PressurePerLength,
                    )?,
                    inputs.read(&format!("section.{i}.length"), Dimension::Length)?,
                ));
            }
            let density = if fittings > 0 {
                inputs.positive("density", Dimension::Density)?
            } else {
                if inputs.map.contains_key("density") {
                    return Err("unexpected_input:density".into());
                }
                zero()
            };
            for i in 1..=fittings {
                terms.push(Term::Fitting(
                    inputs.read(&format!("fitting.{i}.zeta"), Dimension::Ratio)?,
                    inputs.read(&format!("fitting.{i}.velocity"), Dimension::Velocity)?,
                ));
            }
            for i in 1..=components {
                terms.push(Term::Plain(
                    inputs.read(&format!("component.{i}"), Dimension::Pressure)?,
                ));
            }
            if terms.is_empty() {
                return Err("missing_input:section.1".into());
            }
            let network = terms
                .iter()
                .fold(zero(), |acc, t| acc + term_value(t, &density));
            (fan, network, Dimension::Pressure)
        }
        _ => unreachable!("every covers rule has its sides"),
    };
    let (t, relative) = threshold(request, dimension)?;
    if relative && b.is_zero() {
        // A relative margin on nothing says nothing: refused, as sum_balance refuses it.
        return Err(format!("non_positive_input:{}", reference_side(rule.id)));
    }
    let bound = if relative { b * (one() + t) } else { b + t };
    Ok(Computed {
        a,
        b: bound,
        unit: dimension.si_unit(),
        computed: None,
        ranks: None,
        shown: None,
        witnesses: None,
        interval: None,
    })
}

/// The list whose sum a relative margin of a covers rule is taken on.
fn reference_side(id: &str) -> &'static str {
    match id {
        "supply_extract_overpressure" => "extract",
        "supply_extract_underpressure" => "supply",
        "installed_power_vs_load" => "load",
        "power_balance" => "consumer",
        "power_budget" | "loop_capacity" => "device",
        "battery_autonomy" => "load",
        "sprinkler_design_flow" => "design_area",
        "water_supply_vs_demand" => "demand_pressure",
        "tank_volume" => "flow",
        "transported_power_vs_emitters" => "emitter",
        "expansion_vessel" => "water_volume",
        "device_rating_vs_design_current" => "design_current",
        "permissible_current_vs_device" => "device_rating",
        "breaking_capacity_vs_short_circuit" => "short_circuit_current",
        "sprinkler_heads_flow" => "head_group",
        "cumulated_voltage_drop" => "section",
        "conductor_section_vs_table" => "minimum_section",
        _ => "network",
    }
}

/// R50: the power of the sources (A, the supply or transformers, summed) against the demand of
/// the consumers (B), each consumer its stated power times its stated utilisation and
/// simultaneity factors. Sources and consumers share one dimension, active or apparent power;
/// consumers in active power against sources in apparent power are divided by the stated power
/// factor, never an assumed one.
fn power_balance(inputs: &Inputs) -> Result<(BigRational, BigRational, Dimension), String> {
    let (source_dim, sources) = plain_list(inputs, "source", None)?;
    if !matches!(source_dim, Dimension::Power | Dimension::ApparentPower) {
        return Err("dimension_not_supported:source.1".into());
    }
    let consumers = inputs.count("consumer", false)?;
    let mut consumer_dim = None;
    let mut demand = zero();
    for i in 1..=consumers {
        let name = format!("consumer.{i}.power");
        let (d, power) = read_any(inputs.get(&name)?, &name)?;
        if !matches!(d, Dimension::Power | Dimension::ApparentPower) {
            return Err(format!("dimension_not_supported:{name}"));
        }
        match consumer_dim {
            None => consumer_dim = Some(d),
            Some(expected) if expected != d => return Err(format!("dimension_mismatch:{name}")),
            _ => {}
        }
        let utilisation = inputs.read(&format!("consumer.{i}.utilisation"), Dimension::Ratio)?;
        let simultaneity = inputs.read(&format!("consumer.{i}.simultaneity"), Dimension::Ratio)?;
        demand += power * utilisation * simultaneity;
    }
    let consumer_dim = consumer_dim.expect("at least one consumer");
    let demand = if consumer_dim == source_dim {
        if inputs.map.contains_key("power_factor") {
            return Err("unexpected_input:power_factor".into());
        }
        demand
    } else if consumer_dim == Dimension::Power && source_dim == Dimension::ApparentPower {
        let power_factor = inputs.positive("power_factor", Dimension::Ratio)?;
        if power_factor > one() {
            return Err("out_of_range:power_factor".into());
        }
        demand / power_factor
    } else {
        return Err("dimension_mismatch:source.1".into());
    };
    Ok((sum(&sources), demand, source_dim))
}

/// R65: the demand the note states for the design area (A) against the sum over the design areas
/// of density times area, plus the allowances (hose streams, B), each a plain volume flow.
fn sprinkler_design_flow(inputs: &Inputs) -> Result<(BigRational, BigRational, Dimension), String> {
    let stated = inputs.read("design_flow", Dimension::VolumeFlow)?;
    let areas = inputs.count("design_area", false)?;
    let mut demand = zero();
    for i in 1..=areas {
        demand += inputs.positive(&format!("design_area.{i}.density"), Dimension::FlowPerArea)?
            * inputs.positive(&format!("design_area.{i}.area"), Dimension::Area)?;
    }
    let allowances = inputs.count("allowance", true)?;
    for i in 1..=allowances {
        demand += inputs.read(&format!("allowance.{i}"), Dimension::VolumeFlow)?;
    }
    Ok((stated, demand, Dimension::VolumeFlow))
}

/// R111: the stated design flow, or the supply's (A), against the heads in operation, the flow
/// of one head times their number in each group, plus the allowances of R65 (B). The number of
/// heads and the flow of one come from the imported rule book or the note, through a person.
fn sprinkler_heads_flow(inputs: &Inputs) -> Result<(BigRational, BigRational, Dimension), String> {
    let stated = inputs.read("design_flow", Dimension::VolumeFlow)?;
    let groups = inputs.count("head_group", false)?;
    let mut demand = zero();
    for i in 1..=groups {
        let flow = inputs.positive(&format!("head_group.{i}.flow"), Dimension::VolumeFlow)?;
        let name = format!("head_group.{i}.heads");
        let heads = inputs.positive(&name, Dimension::Number)?;
        whole(&heads, &name)?;
        demand += flow * heads;
    }
    let allowances = inputs.count("allowance", true)?;
    for i in 1..=allowances {
        demand += inputs.read(&format!("allowance.{i}"), Dimension::VolumeFlow)?;
    }
    Ok((stated, demand, Dimension::VolumeFlow))
}

/// R113: the adiabatic check of a conductor during a fault, k^2 S^2 (A) against I^2 t, or
/// against the let-through energy the protective device's data states (B), plus the margin as a
/// ratio of B. k is the factor of the conductor's material and insulation from the deployer's
/// table, through a person; t is read in hours as every duration is, so I^2 t is times 3600.
fn withstand(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let k = inputs.positive("adiabatic_factor", Dimension::AdiabaticFactor)?;
    let section = inputs.positive("cross_section", Dimension::Area)?;
    let energy = match (
        inputs.map.contains_key("let_through_energy"),
        inputs.map.contains_key("fault_current"),
        inputs.map.contains_key("breaking_time"),
    ) {
        (true, false, false) => inputs.positive("let_through_energy", Dimension::LetThroughEnergy)?,
        (false, true, true) => {
            let current = inputs.positive("fault_current", Dimension::Current)?;
            let time = inputs.positive("breaking_time", Dimension::Duration)?;
            &current * &current * time * BigRational::from_integer(BigInt::from(3600))
        }
        // Either the energy, or the current and the time; never both, never a part.
        (true, true, _) => return Err("unexpected_input:fault_current".into()),
        (true, false, true) => return Err("unexpected_input:breaking_time".into()),
        (false, false, _) => return Err("missing_input:let_through_energy".into()),
        (false, true, false) => return Err("missing_input:breaking_time".into()),
    };
    let (t, relative) = threshold(request, Dimension::LetThroughEnergy)?;
    let bound = if relative { &energy * (one() + t) } else { &energy + t };
    let ks = k * section;
    Ok(Computed {
        a: &ks * &ks,
        b: bound,
        unit: Dimension::LetThroughEnergy.si_unit(),
        computed: None,
        ranks: None,
        shown: None,
        witnesses: None,
        interval: None,
    })
}

/// A number of devices is a whole number.
pub(crate) fn whole(value: &BigRational, name: &str) -> Result<(), String> {
    if value.is_integer() && !value.is_negative() {
        Ok(())
    } else {
        Err(format!("not_a_whole_number:{name}"))
    }
}

/// R58: the budget of a PoE switch or a power supply (A), in watts or in amperes, against the
/// consumptions of the devices it feeds (B), each its stated consumption times its stated number
/// when one is given. Consumptions share the budget's dimension.
fn power_budget(inputs: &Inputs) -> Result<(BigRational, BigRational, Dimension), String> {
    let (dimension, budget) = read_any(inputs.get("budget")?, "budget")?;
    if !matches!(dimension, Dimension::Power | Dimension::Current) {
        return Err("dimension_not_supported:budget".into());
    }
    let devices = inputs.count("device", false)?;
    let mut demand = zero();
    for i in 1..=devices {
        let consumption = inputs.read(&format!("device.{i}.consumption"), dimension)?;
        let name = format!("device.{i}.count");
        demand += if inputs.map.contains_key(&name) {
            let count = inputs.read(&name, Dimension::Number)?;
            whole(&count, &name)?;
            consumption * count
        } else {
            consumption
        };
    }
    Ok((budget, demand, dimension))
}

/// R59: the stated capacity of a battery (A) against the charge its loads draw (B), the sum over
/// the states of the system of the current times the duration, both as the note states them (the
/// durations from the governing text, imported). The governing text's coefficient on that charge
/// is the requirement's relative margin (a coefficient of 1.25 is a margin of 25 %).
fn battery_autonomy(inputs: &Inputs) -> Result<(BigRational, BigRational, Dimension), String> {
    let capacity = inputs.read("capacity", Dimension::Charge)?;
    let loads = inputs.count("load", false)?;
    let mut charge = zero();
    for i in 1..=loads {
        charge += inputs.read(&format!("load.{i}.current"), Dimension::Current)?
            * inputs.read(&format!("load.{i}.duration"), Dimension::Duration)?;
    }
    Ok((capacity, charge, Dimension::Charge))
}

/// R51, second link of the cable sizing chain: the permissible current of the cable (A, its
/// tabulated current times every stated correction factor) against the rated or set current of
/// its protective device (B), times the stated device factor when the governing text sets one
/// (for instance for fuses). Tabulated currents, correction factors and device factors come from
/// the deployer's imported tables, never from the code.
fn permissible_current(inputs: &Inputs) -> Result<(BigRational, BigRational, Dimension), String> {
    let tabulated = inputs.read("tabulated_current", Dimension::Current)?;
    let corrections = inputs.count("correction", true)?;
    let mut permissible = tabulated;
    for i in 1..=corrections {
        permissible *= inputs.read(&format!("correction.{i}"), Dimension::Ratio)?;
    }
    let rating = inputs.read("device_rating", Dimension::Current)?;
    let device = if inputs.map.contains_key("device_factor") {
        inputs.positive("device_factor", Dimension::Ratio)? * rating
    } else {
        rating
    };
    Ok((permissible, device, Dimension::Current))
}

/// R29a: the steady-state loss of a room, (sum of U A over the walls + sum of psi L over the
/// thermal bridges + air flow x volumetric heat capacity of air) x |t_inside - t_outside|. The air
/// term is taken when the flow is given, with its heat capacity; base temperatures and
/// conventional values come from the note or the imported text through a person.
///
/// Version 2 (R106): a wall or a bridge may give the temperature on its far side (an unheated
/// room, the ground, a neighbour); its term is then its conductance times t_inside less that
/// temperature, the others and the air term taking the outdoor temperature. The loss is the
/// absolute value of the sum, signed terms included: a neighbour warmer than the room reduces it.
/// Without any far-side temperature, it is the loss of version 1.
fn heat_loss(inputs: &Inputs) -> Result<BigRational, String> {
    let walls = inputs.count("wall", false)?;
    let bridges = inputs.count("bridge", true)?;
    let inside = inputs.read("temperature_inside", Dimension::Temperature)?;
    let outside = inputs.read("temperature_outside", Dimension::Temperature)?;
    let beyond = |name: String| -> Result<BigRational, String> {
        if inputs.map.contains_key(&name) {
            inputs.read(&name, Dimension::Temperature)
        } else {
            Ok(outside.clone())
        }
    };
    let mut total = zero();
    for i in 1..=walls {
        let conductance = inputs.read(
            &format!("wall.{i}.transmittance"),
            Dimension::ThermalTransmittance,
        )? * inputs.read(&format!("wall.{i}.area"), Dimension::Area)?;
        total += conductance * (&inside - beyond(format!("wall.{i}.temperature_beyond"))?);
    }
    for i in 1..=bridges {
        let conductance = inputs.read(
            &format!("bridge.{i}.transmittance"),
            Dimension::LinearTransmittance,
        )? * inputs.read(&format!("bridge.{i}.length"), Dimension::Length)?;
        total += conductance * (&inside - beyond(format!("bridge.{i}.temperature_beyond"))?);
    }
    match (
        inputs.map.contains_key("air_flow"),
        inputs.map.contains_key("air_heat_capacity"),
    ) {
        (true, _) => {
            total += inputs.read("air_flow", Dimension::VolumeFlow)?
                * inputs.positive("air_heat_capacity", Dimension::VolumetricHeatCapacity)?
                * (&inside - &outside);
        }
        (false, true) => return Err("unexpected_input:air_heat_capacity".into()),
        (false, false) => {}
    }
    let loss = total.abs();
    if loss.is_zero() {
        // Nothing to compare a stated loss with, absolutely or relatively.
        return Err("zero_heat_loss".into());
    }
    // A sum whose sign is not the sign of t_inside - t_outside is a net gain where a loss is
    // computed (or a net loss in summer): no stated loss is compared with it (expert review of
    // lot 6). Without any far-side temperature the two signs always agree.
    let reference = &inside - &outside;
    if reference.is_zero() || total.is_positive() != reference.is_positive() {
        return Err("net_heat_gain".into());
    }
    Ok(loss)
}

fn consistency(rule: &KindDef, request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let (computed, dimension) = match rule.id {
        "stated_duct_velocity" => {
            let flow = inputs.read("flow", Dimension::VolumeFlow)?;
            let area = inputs.positive("area", Dimension::Area)?;
            (flow / area, Dimension::Velocity)
        }
        "coil_power_consistency" => {
            let flow = inputs.read("flow", Dimension::VolumeFlow)?;
            let density = inputs.positive("density", Dimension::Density)?;
            let cp = inputs.positive("heat_capacity", Dimension::SpecificHeat)?;
            let t_in = inputs.read("temperature_in", Dimension::Temperature)?;
            let t_out = inputs.read("temperature_out", Dimension::Temperature)?;
            (
                density * cp * flow * abs_diff(&t_out, &t_in),
                Dimension::Power,
            )
        }
        "water_flow_consistency" => {
            let power = inputs.read("power", Dimension::Power)?;
            let density = inputs.positive("density", Dimension::Density)?;
            let cp = inputs.positive("heat_capacity", Dimension::SpecificHeat)?;
            let t_s = inputs.read("temperature_supply", Dimension::Temperature)?;
            let t_r = inputs.read("temperature_return", Dimension::Temperature)?;
            let dt = abs_diff(&t_s, &t_r);
            if dt.is_zero() {
                return Err("zero_temperature_difference".into());
            }
            (power / (density * cp * dt), Dimension::VolumeFlow)
        }
        "heat_loss_consistency" => (heat_loss(inputs)?, Dimension::Power),
        // R108: rho q |h_in - h_out|, the enthalpies of the air entering and leaving the coil.
        "coil_enthalpy_consistency" => {
            let flow = inputs.read("flow", Dimension::VolumeFlow)?;
            let density = inputs.positive("density", Dimension::Density)?;
            let h_in = inputs.read("enthalpy_in", Dimension::SpecificEnthalpy)?;
            let h_out = inputs.read("enthalpy_out", Dimension::SpecificEnthalpy)?;
            (density * flow * abs_diff(&h_in, &h_out), Dimension::Power)
        }
        // R110: (Q / Kv)^2 bar, Kv the flow of the valve under a drop of one bar, written as a
        // flow (m3/h): the quotient is a pure number and the drop exact.
        "valve_pressure_drop_consistency" => {
            let flow = inputs.read("flow", Dimension::VolumeFlow)?;
            let kv = inputs.positive("kv", Dimension::VolumeFlow)?;
            let r = flow / kv;
            (
                &r * &r * BigRational::from_integer(BigInt::from(100_000)),
                Dimension::Pressure,
            )
        }
        _ => unreachable!("every consistency rule has its formula"),
    };
    let stated = inputs.read("stated", dimension)?;
    let (t, relative) = threshold(request, dimension)?;
    let unit = dimension.si_unit();
    Ok(Computed {
        a: abs_diff(&stated, &computed),
        b: if relative { t * &computed } else { t },
        unit,
        computed: Some((computed, unit)),
        ranks: None,
        shown: None,
        witnesses: None,
        interval: None,
    })
}

fn heat_recovery(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let outdoor = inputs.read("temperature_outdoor", Dimension::Temperature)?;
    let extract = inputs.read("temperature_extract", Dimension::Temperature)?;
    let supply = inputs.read("temperature_supply", Dimension::Temperature)?;
    let available = abs_diff(&extract, &outdoor);
    if available.is_zero() {
        return Err("zero_temperature_difference".into());
    }
    // The supply after recovery must lie between outdoor and extract: outside, the ratio of
    // absolute differences is not an efficiency (it would turn -20 % into 20 %, or show 140 %).
    if abs_diff(&supply, &outdoor) + abs_diff(&extract, &supply) != available {
        return Err("temperature_outside_range:temperature_supply".into());
    }
    let (t, _) = threshold(request, Dimension::Ratio)?;
    Ok(Computed {
        a: abs_diff(&supply, &outdoor) / available,
        b: t,
        unit: Dimension::Ratio.si_unit(),
        computed: None,
        ranks: None,
        shown: None,
        witnesses: None,
        interval: None,
    })
}

/// The digits after the point of the sine derived from the power factor, rounded up, that a
/// voltage drop decided by squaring is displayed with (R52).
pub const SINE_DIGITS: u32 = 12;

/// The sine of the angle whose cosine is `cos` (0 < cos <= 1), rounded up to `SINE_DIGITS`
/// digits: the least n / 10^12 with (n / 10^12)^2 >= 1 - cos^2.
pub fn sine_upper(cos: &BigRational) -> BigRational {
    root_upper(&(one() - cos * cos))
}

/// The square root of a non-negative rational, rounded up to `SINE_DIGITS` digits: the least
/// n / 10^12 with (n / 10^12)^2 >= x.
pub fn root_upper(x: &BigRational) -> BigRational {
    let scale = BigInt::from(10u32).pow(SINE_DIGITS);
    let num = x.numer() * &scale * &scale;
    let den = x.denom().clone();
    let mut n = (&num / &den).sqrt();
    while &n * &n * &den < num {
        n += 1;
    }
    BigRational::new(n, scale)
}

/// R53: the breaking capacity of the device (A) against the short-circuit current recomputed from
/// the stated impedances of the fault loop, Ik = F U / sqrt(R^2 + X^2), F the product of the
/// stated factors (voltage factor, load factor, as the governing text sets them), U the stated
/// voltage; plus the threshold, or times one plus it. With E the capacity less the threshold (or
/// over one plus it), E >= Ik holds iff E >= 0 and E^2 (R^2 + X^2) >= (F U)^2 (strictly for `gt`):
/// squares, no root. The current shown is Ik rounded up to 12 digits (`root_upper`).
fn short_circuit(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let capacity = inputs.read("breaking_capacity", Dimension::Current)?;
    let voltage = inputs.positive("voltage", Dimension::Voltage)?;
    let factors = inputs.count("factor", true)?;
    let mut k = voltage;
    for i in 1..=factors {
        k *= inputs.positive(&format!("factor.{i}"), Dimension::Ratio)?;
    }
    let r = inputs.read("loop_resistance", Dimension::Resistance)?;
    let x = inputs.read("loop_reactance", Dimension::Resistance)?;
    let z2 = &r * &r + &x * &x;
    if z2.is_zero() {
        return Err("non_positive_input:loop_resistance".into());
    }
    let (t, relative) = threshold(request, Dimension::Current)?;
    let e = if relative {
        &capacity / (one() + &t)
    } else {
        &capacity - &t
    };
    let k2 = &k * &k;
    let (a, b) = if e.is_negative() {
        // The capacity does not reach the threshold alone: 0 against 1 fails either way.
        (zero(), one())
    } else {
        (&e * &e * &z2, k2.clone())
    };
    let current = root_upper(&(k2 / &z2));
    let bound = if relative {
        &current * (one() + &t)
    } else {
        &current + &t
    };
    Ok(Computed {
        a,
        b,
        unit: Dimension::Current.si_unit(),
        computed: Some((current, Dimension::Current.si_unit())),
        ranks: None,
        shown: Some((capacity, bound)),
        witnesses: None,
        interval: None,
    })
}

/// The square root of three rounded up to `SINE_DIGITS` digits, 1,732050807569: the factor of a
/// three-phase drop taken between phases, for the value shown only (R52). The decision never
/// rounds it.
pub fn root3_upper() -> BigRational {
    root_upper(&BigRational::from_integer(BigInt::from(3)))
}

/// R52, version 2: the voltage drop of a circuit, recomputed from the phase factor b (exactly 1
/// for a three-phase circuit, 2 for a single-phase one), current I, length L, section S,
/// resistivity rho, reactance per length x and power factor cos: dU = b I L (rho cos / S + x
/// sin). The reference voltage says between which conductors the drop is taken, and exactly one
/// is given: `phase_to_neutral_voltage` or `line_voltage`. With b = 1 the formula is the drop
/// between a phase and the neutral; taken between phases it is that times the square root of
/// three, which the engine applies itself. With b = 2 the formula is already the drop between
/// the two conductors of the circuit, whichever they are. Version 1 read a free factor and one
/// voltage of unstated nature: b = 1 with the voltage between phases understated the drop by the
/// square root of three.
///
/// Against a threshold in volts A is the drop; against a ratio A is the drop over the reference
/// voltage. The sine is the root of 1 - cos^2, never a stated one (a stated sine untied to the
/// cosine could prove a drop smaller than the true one), and the comparison is decided exactly,
/// on squares. With P the resistive part, Q the coefficient of the sine and D the bound (times
/// the voltage against a ratio):
/// - without the root of three, P + Q sin <= D iff P <= D and Q^2 (1 - cos^2) <= (D - P)^2;
/// - with it, sqrt(3) (P + Q sin) <= D is sqrt(A) + sqrt(B) <= D with A = 3 P^2 and
///   B = 3 Q^2 (1 - cos^2), which holds iff E = D^2 - A - B >= 0 and 4 A B <= E^2
///   (2 sqrt(A B) <= E).
/// Both strictly for `lt`. The certificate is on those squares; when the first condition fails
/// the drop exceeds the bound whatever the second, and the certificate is 1 against 0. The value
/// shown is the drop with the sine, and the root of three, rounded up (`sine_upper`,
/// `root3_upper`).
fn voltage_drop(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let b = inputs.positive("phase_factor", Dimension::Ratio)?;
    let three_phase = b == one();
    if !three_phase && b != one() + one() {
        return Err("out_of_range:phase_factor".into());
    }
    let current = inputs.read("current", Dimension::Current)?;
    let length = inputs.read("length", Dimension::Length)?;
    let section = inputs.positive("cross_section", Dimension::Area)?;
    let rho = inputs.read("resistivity", Dimension::Resistivity)?;
    let x = inputs.read("reactance", Dimension::ReactancePerLength)?;
    let cos = inputs.positive("power_factor", Dimension::Ratio)?;
    if cos > one() {
        return Err("out_of_range:power_factor".into());
    }
    let (t, relative) = threshold(request, Dimension::Voltage)?;
    // Exactly one reference voltage, in either mode: its name says between which conductors the
    // drop is taken, its value divides the drop against a ratio.
    let given = |name: &str| inputs.map.get(name).is_some_and(Option::is_some);
    let between_phases = match (given("phase_to_neutral_voltage"), given("line_voltage")) {
        (true, true) => return Err("conflicting_inputs:phase_to_neutral_voltage,line_voltage".into()),
        (false, false) => {
            return Err("missing_input:phase_to_neutral_voltage_or_line_voltage".into())
        }
        (_, line) => line,
    };
    let voltage = inputs.positive(
        if between_phases {
            "line_voltage"
        } else {
            "phase_to_neutral_voltage"
        },
        Dimension::Voltage,
    )?;
    let scale = if relative { voltage } else { one() };
    let unit = if relative {
        Dimension::Ratio.si_unit()
    } else {
        Dimension::Voltage.si_unit()
    };
    let factor = &b * &current * &length;
    let p = &factor * &rho * &cos / &section;
    let q = &factor * &x;
    let d = &t * &scale;
    let strict = request.requirement.comparator == crate::Comparator::Lt;
    let within = |low: &BigRational, high: &BigRational| {
        if strict {
            low < high
        } else {
            low <= high
        }
    };
    let sine2 = one() - &cos * &cos;
    let root3 = three_phase && between_phases;
    let (a, bound) = if root3 {
        let three = one() + one() + one();
        let a3 = &three * &p * &p;
        let b3 = &three * &q * &q * &sine2;
        let sum = &a3 + &b3;
        let d2 = &d * &d;
        if within(&sum, &d2) {
            let e = &d2 - &sum;
            ((one() + one()) * (one() + one()) * &a3 * &b3, &e * &e)
        } else {
            (one(), zero())
        }
    } else if within(&p, &d) {
        let r = &d - &p;
        (&q * &q * &sine2, &r * &r)
    } else {
        // The resistive part alone exceeds the bound: the drop does too, whatever the sine.
        (one(), zero())
    };
    let phase_drop = &p + &q * sine_upper(&cos);
    let shown = if root3 {
        phase_drop * root3_upper() / &scale
    } else {
        phase_drop / &scale
    };
    Ok(Computed {
        a,
        b: bound,
        unit,
        computed: None,
        ranks: None,
        shown: Some((shown, t)),
        witnesses: None,
        interval: None,
    })
}

/// A class label folded for comparison: no white space, lower case.
pub fn fold_label(label: &str) -> String {
    label
        .chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

fn classification(request: &Request) -> Result<Computed, String> {
    if !request.inputs.is_empty() {
        let name = request.inputs.keys().next().cloned().unwrap_or_default();
        return Err(format!("unexpected_input:{name}"));
    }
    let requirement = &request.requirement;
    let stated = request
        .stated_class
        .as_ref()
        .ok_or("missing_input:stated_class")?;
    let required = requirement
        .required_class
        .as_ref()
        .ok_or("missing_required_class")?;
    let scales = requirement.scales.as_ref().ok_or("missing_scales")?;
    if !requirement.scales_validated {
        return Err("scale_not_validated".into());
    }
    let n = scales.len();
    if n == 0 || n > MAX_CLASS_COMPONENTS {
        return Err("invalid_scales".into());
    }
    if stated.len() != n || required.len() != n {
        return Err("class_components_mismatch".into());
    }
    let mut ranks = Vec::with_capacity(n);
    for (i, scale) in scales.iter().enumerate() {
        let folded: Vec<String> = scale.iter().map(|l| fold_label(l)).collect();
        let duplicate = folded
            .iter()
            .enumerate()
            .any(|(j, l)| folded[..j].contains(l));
        if scale.is_empty()
            || scale.len() > MAX_SCALE_LABELS
            || duplicate
            || folded
                .iter()
                .any(|l| l.is_empty() || l.chars().count() > MAX_LABEL_CHARS)
        {
            return Err(format!("invalid_scale:{}", i + 1));
        }
        let rank = |label: &str| folded.iter().position(|l| *l == fold_label(label));
        let s = rank(&stated[i]).ok_or_else(|| format!("class_not_in_scale:stated.{}", i + 1))?;
        let r =
            rank(&required[i]).ok_or_else(|| format!("class_not_in_scale:required.{}", i + 1))?;
        ranks.push([s, r]);
    }
    let reached = ranks.iter().filter(|[s, r]| s >= r).count();
    let int = |k: usize| BigRational::from_integer(BigInt::from(k));
    Ok(Computed {
        a: int(reached),
        b: int(n),
        unit: "components",
        computed: None,
        ranks: Some(ranks),
        shown: None,
        witnesses: None,
        interval: None,
    })
}
