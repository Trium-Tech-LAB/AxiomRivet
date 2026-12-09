//! R72 to R77, piping: the power a flow carries against the emitters it feeds, the volume of an
//! expansion vessel, the probable flow of the outlets of a domestic water network, the flow of a
//! gravity pipe and the loss per metre of an insulated pipe. Every coefficient (the simultaneity
//! coefficient, the Strickler coefficient, the conductivity, the expansion coefficient of water)
//! is an input read from the note or the requirement; the only constants here are mathematical
//! (pi and e, bracketed by rationals).
//!
//! - R72 and R74 are exact rationals: a capacity against a sum plus the validated reserve.
//! - R75, Qp = c S / sqrt(n - 1): a square root is not a rational, so the comparison is decided by
//!   squaring, all values being positive. The probable flow shown is rounded up to 12 decimals (a
//!   demand is never understated).
//! - R76, Qc = K S Rh^(2/3) i^(1/2): decided by sixth powers (Qc^6 = K^6 S^6 Rh^4 i^3). The flow
//!   shown is rounded down to 12 decimals (a capacity is never overstated).
//! - R77, q = 2 pi lambda dT / ln(De / Di): ln r is bracketed by rationals p / q checked with
//!   integer powers of e (itself bracketed by two rationals written below), pi as the pipe rule
//!   brackets it; the bracket is refined once, then the result is `too_close_to_decide`.

use crate::friction::to_f64;
use crate::kinds::{one, plain_list, root_upper, sum, threshold, whole, zero, Computed, Inputs};
use crate::units::Dimension;
use crate::{certificate, rational, read_difference, Request, PI_HIGH, PI_LOW};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{Signed, Zero};

/// Digits after the point of the flows shown by R75 and R76.
pub const FLOW_DIGITS: u32 = 12;

fn int(n: u32) -> BigRational {
    BigRational::from_integer(BigInt::from(n))
}

fn powu(x: &BigRational, n: u32) -> BigRational {
    BigRational::new(x.numer().pow(n), x.denom().pow(n))
}

/// The temperature difference of a water network, as the note states it, in kelvin. A difference
/// in degrees Celsius is the same number of kelvin; the value is never taken in absolute value, so
/// a negative one (a sign, or a swapped supply and return) is refused, and so is zero.
fn temperature_difference(inputs: &Inputs) -> Result<BigRational, String> {
    let name = "temperature_difference";
    let dt = read_difference(inputs.get(name)?, Dimension::Temperature, name)?;
    if !dt.is_positive() {
        return Err(format!("non_positive_input:{name}"));
    }
    Ok(dt)
}

/// R72: the power the flow carries, rho cp Q dT (A), against the sum of the powers of the
/// emitters or units it feeds (B). The reserve is added by the caller (`covers`).
pub(crate) fn transported_power(
    inputs: &Inputs,
) -> Result<(BigRational, BigRational, Dimension), String> {
    let flow = inputs.positive("flow", Dimension::VolumeFlow)?;
    let density = inputs.positive("density", Dimension::Density)?;
    let capacity = inputs.positive("heat_capacity", Dimension::SpecificHeat)?;
    let dt = temperature_difference(inputs)?;
    let (_, emitters) = plain_list(inputs, "emitter", Some(Dimension::Power))?;
    Ok((density * capacity * flow * dt, sum(&emitters), Dimension::Power))
}

/// R74: the stated volume of the vessel (A) against the volume required, V e Pf / (Pf - Pi) (B),
/// V the water volume of the installation, e its expansion coefficient (a pure number the note
/// states), Pi and Pf the initial and final pressures in absolute terms. A note that states gauge
/// pressures gives the atmospheric pressure it assumes, added to both; no value of it is written
/// here. The final pressure must exceed the initial one.
pub(crate) fn expansion_vessel(
    inputs: &Inputs,
) -> Result<(BigRational, BigRational, Dimension), String> {
    let vessel = inputs.read("vessel_volume", Dimension::Volume)?;
    let water = inputs.positive("water_volume", Dimension::Volume)?;
    let expansion = inputs.positive("expansion", Dimension::Ratio)?;
    let initial = inputs.read("initial_pressure", Dimension::Pressure)?;
    let fin = inputs.read("final_pressure", Dimension::Pressure)?;
    // Required: an absent value would silently take gauge pressures as absolute. An explicit 0
    // states that the pressures are already absolute (a negative value does not parse).
    let atmospheric = inputs.read("atmospheric_pressure", Dimension::Pressure)?;
    let (initial_abs, final_abs) = (&initial + &atmospheric, &fin + &atmospheric);
    if !initial_abs.is_positive() {
        return Err("non_positive_input:initial_pressure".into());
    }
    if fin <= initial {
        return Err("non_positive_input:pressure_difference".into());
    }
    let required = water * expansion * final_abs / (fin - initial);
    Ok((vessel, required, Dimension::Volume))
}

/// The greatest n / 10^12 whose k-th power is at most `x` (non-negative): n = floor(10^12 x^(1/k)),
/// which is the integer k-th root of floor(10^(12 k) x).
fn root_lower(x: &BigRational, k: u32) -> BigRational {
    let scale = BigInt::from(10u32).pow(FLOW_DIGITS);
    let m = x.numer() * scale.pow(k) / x.denom();
    BigRational::new(m.nth_root(k), scale)
}

/// R75: the probable flow of the outlets of a domestic water network, Qp = c S / sqrt(n - 1), c
/// the simultaneity coefficient the note states (a pure number), S the sum of the base flows of
/// the n outlets listed, n the stated count (a whole number, two at least, equal to the number
/// of outlets listed). Version 2 (R106): a group of identical outlets counts its number of
/// outlets in n and its base flow times that number in S, so that a main is not cut at the 100
/// items of a list. The stated design flow (A) must cover Qp plus the validated reserve. With E
/// the design flow less the reserve (or over one plus it), E >= Qp holds iff E >= 0 and
/// E^2 (n - 1) >= c^2 S^2, strictly for `gt`: squares, no root. The probable flow shown is rounded
/// up to 12 digits (`root_upper`).
pub(crate) fn simultaneity(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let c = inputs.positive("coefficient", Dimension::Ratio)?;
    let count = inputs.read("count", Dimension::Number)?;
    whole(&count, "count")?;
    if count < int(2) {
        // One outlet has no simultaneity: the formula divides by n - 1.
        return Err("out_of_range:count".into());
    }
    // R106: outlets one by one, and groups of identical outlets, a base flow and a number each;
    // either list may be empty, not both.
    let singles = inputs.count("outlet", true)?;
    let groups = inputs.count("group", true)?;
    if singles + groups == 0 {
        return Err("missing_input:outlet.1".into());
    }
    let mut outlets = Vec::with_capacity(singles + groups);
    let mut listed = BigRational::from_integer(BigInt::from(singles));
    for i in 1..=singles {
        let name = format!("outlet.{i}");
        let flow = inputs.read(&name, Dimension::VolumeFlow)?;
        if !flow.is_positive() {
            return Err(format!("non_positive_input:{name}"));
        }
        outlets.push(flow);
    }
    for i in 1..=groups {
        let flow = inputs.positive(&format!("group.{i}.flow"), Dimension::VolumeFlow)?;
        let name = format!("group.{i}.outlets");
        let number = inputs.positive(&name, Dimension::Number)?;
        whole(&number, &name)?;
        outlets.push(flow * &number);
        listed += number;
    }
    if listed != count {
        // A stated count that is not the number of outlets listed: the sum and the count do not
        // describe one network.
        return Err("count_mismatch:count".into());
    }
    let design = inputs.read("design_flow", Dimension::VolumeFlow)?;
    let (t, relative) = threshold(request, Dimension::VolumeFlow)?;
    let cs2 = powu(&(c * sum(&outlets)), 2);
    let n_less_one = &count - one();
    let e = if relative {
        &design / (one() + &t)
    } else {
        &design - &t
    };
    let (a, b) = if e.is_negative() {
        // The design flow does not reach the reserve alone: 0 against 1 fails either way.
        (zero(), one())
    } else {
        (&e * &e * &n_less_one, cs2.clone())
    };
    let probable = root_upper(&(cs2 / n_less_one));
    let bound = if relative {
        &probable * (one() + &t)
    } else {
        &probable + &t
    };
    Ok(Computed {
        a,
        b,
        unit: Dimension::VolumeFlow.si_unit(),
        computed: Some((probable, Dimension::VolumeFlow.si_unit())),
        ranks: None,
        shown: Some((design, bound)),
        witnesses: None,
        interval: None,
    })
}

/// The slope of a gravity pipe, a ratio written with a unit (a percentage, millimetres or
/// centimetres per metre). A bare number is refused: "1,2" in a note is a percentage as often as
/// a ratio, so no slope is read from a number without a unit. Not read through a pure number input.
fn slope(inputs: &Inputs) -> Result<BigRational, String> {
    let q = inputs.get("slope")?;
    if matches!(crate::units::fold(&q.unit).as_str(), "1" | "-") {
        return Err("unit_required:slope".into());
    }
    let value = crate::read(q, Dimension::Ratio, "slope")?;
    if !value.is_positive() {
        return Err("non_positive_input:slope".into());
    }
    Ok(value)
}

/// R76: the flow a gravity pipe carries, Qc = K S Rh^(2/3) i^(1/2) (Manning-Strickler), K the
/// Strickler coefficient the note states (a pure number, the formula in SI: m^(1/3) per second),
/// S the wetted area, Rh the hydraulic radius, i the slope. Against the flow it must carry plus the
/// validated reserve, B: Qc >= B iff Qc^6 >= B^6, all values being positive, with Qc^6 = K^6 S^6
/// Rh^4 i^3: integers once cross-multiplied. The capacity shown is rounded down to 12 digits.
pub(crate) fn gravity_flow(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let k = inputs.positive("strickler", Dimension::Ratio)?;
    let area = inputs.positive("wetted_area", Dimension::Area)?;
    let radius = inputs.positive("hydraulic_radius", Dimension::Length)?;
    let slope = slope(inputs)?;
    let flow = inputs.positive("flow", Dimension::VolumeFlow)?;
    let (t, relative) = threshold(request, Dimension::VolumeFlow)?;
    let demand = if relative {
        flow * (one() + t)
    } else {
        flow + t
    };
    let capacity6 = powu(&k, 6) * powu(&area, 6) * powu(&radius, 4) * powu(&slope, 3);
    let capacity = root_lower(&capacity6, 6);
    Ok(Computed {
        a: capacity6,
        b: powu(&demand, 6),
        unit: Dimension::VolumeFlow.si_unit(),
        computed: Some((capacity.clone(), Dimension::VolumeFlow.si_unit())),
        ranks: None,
        shown: Some((capacity, demand)),
        witnesses: None,
        interval: None,
    })
}

/// Rationals e_lo < e < e_hi, written once; Lean has its own copy of them in `Check/Rules.lean`.
/// e = 2.718281828459045235...
pub const E_LO: (u64, u64) = (2_718_281_828_459_045, 1_000_000_000_000_000);
pub const E_HI: (u64, u64) = (2_718_281_828_459_046, 1_000_000_000_000_000);
/// Denominators of the brackets of ln r, tried in turn.
pub const LEVELS: [u32; 2] = [1000, 10_000];
/// The numerator of a bracket of ln r, at most: ln r below 5 at the finest level. A larger ratio of
/// diameters is no pipe insulation.
pub const MAX_NUMERATOR: u32 = 50_000;

/// p / q <= ln r, certified: e_hi^p <= r^q.
fn below(r: &BigRational, p: u32, q: u32) -> bool {
    let lhs = BigInt::from(E_HI.0).pow(p) * r.denom().pow(q);
    let rhs = r.numer().pow(q) * BigInt::from(E_HI.1).pow(p);
    lhs <= rhs
}

/// ln r <= p / q, certified: r^q <= e_lo^p.
fn above(r: &BigRational, p: u32, q: u32) -> bool {
    let lhs = r.numer().pow(q) * BigInt::from(E_LO.1).pow(p);
    let rhs = BigInt::from(E_LO.0).pow(p) * r.denom().pow(q);
    lhs <= rhs
}

/// The deviation of the stated loss from a recomputed one, absolute or relative to it.
fn deviation(stated: &BigRational, j: &BigRational, relative: bool) -> BigRational {
    let d = (stated - j).abs();
    if relative {
        d / j
    } else {
        d
    }
}

/// R77: the stated loss per metre of an insulated pipe (W/m) against q = 2 pi lambda dT /
/// ln(De / Di), lambda the conductivity of the insulation the note states, dT the temperature
/// difference between the fluid and the ambient it states, De and Di the outer (with the
/// insulation) and inner diameters. Version 2 (R106): with the outer surface coefficient h, when
/// the note states one, q = 2 pi lambda dT / (ln(De / Di) + 2 lambda / (h De)), the same as
/// pi dT / (ln(De / Di) / (2 lambda) + 1 / (h De)). The stated loss S is compared with every q of the bracket
/// [q_lo, q_hi] the witnesses give: |S - q| (or |S - q| / q) at most the threshold for all of them
/// proves that the requirement holds, above it for all of them that it fails; otherwise the
/// bracket is refined, then the result is `too_close_to_decide`.
pub(crate) fn insulation(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let conductivity = inputs.positive("conductivity", Dimension::LinearTransmittance)?;
    let dt = temperature_difference(inputs)?;
    let outer = inputs.positive("outer_diameter", Dimension::Length)?;
    let inner = inputs.positive("inner_diameter", Dimension::Length)?;
    let stated = inputs.read("stated", Dimension::PowerPerLength)?;
    if outer <= inner {
        return Err("outer_diameter_not_above_inner".into());
    }
    // R106: the outer surface resistance 1 / (h De), as 2 lambda / (h De) added to ln(De / Di) in
    // q = 2 pi lambda dT / (ln(De / Di) + 2 lambda / (h De)); zero without h (R77 unchanged).
    let shift = if inputs.map.contains_key("surface_coefficient") {
        let h = inputs.positive("surface_coefficient", Dimension::ThermalTransmittance)?;
        int(2) * &conductivity / (h * &outer)
    } else {
        BigRational::zero()
    };
    let (t, relative) = threshold(request, Dimension::PowerPerLength)?;
    let unit = if relative {
        Dimension::Ratio.si_unit()
    } else {
        Dimension::PowerPerLength.si_unit()
    };
    let comparator = request.requirement.comparator;
    let r = &outer / &inner;
    let r_float = to_f64(&r);
    if !r_float.is_finite() {
        return Err("out_of_range:result".into());
    }
    let two_lambda_dt = int(2) * conductivity * dt;
    for q in LEVELS {
        // The greatest p with p / q <= ln r, and the least p' with ln r <= p' / q, each tested
        // with integers; a floating point value only places them.
        let mut p = (f64::from(q) * r_float.ln()).floor().max(0.0) as u32;
        p = p.min(MAX_NUMERATOR);
        while p > 0 && !below(&r, p, q) {
            p -= 1;
        }
        while p < MAX_NUMERATOR && below(&r, p + 1, q) {
            p += 1;
        }
        let mut upper = p + 1;
        while upper <= MAX_NUMERATOR && !above(&r, upper, q) {
            upper += 1;
        }
        if upper > MAX_NUMERATOR {
            return Err("out_of_range:result".into());
        }
        if p == 0 {
            // No lower bound of the logarithm: the loss has no upper bound at this step.
            continue;
        }
        let log_lo = BigRational::new(BigInt::from(p), BigInt::from(q));
        let log_hi = BigRational::new(BigInt::from(upper), BigInt::from(q));
        let lo = &two_lambda_dt * rational(PI_LOW) / (log_hi + &shift);
        let hi = &two_lambda_dt * rational(PI_HIGH) / (log_lo + &shift);
        let (dev_lo, dev_hi) = (
            deviation(&stated, &lo, relative),
            deviation(&stated, &hi, relative),
        );
        let largest = if dev_lo > dev_hi {
            dev_lo.clone()
        } else {
            dev_hi.clone()
        };
        let smallest = if lo <= stated && stated <= hi {
            BigRational::zero()
        } else if dev_lo < dev_hi {
            dev_lo
        } else {
            dev_hi
        };
        let holds = |x: &BigRational| certificate(x, &t, comparator).1;
        let decided = if holds(&largest) {
            Some(largest)
        } else if !holds(&smallest) {
            Some(smallest)
        } else {
            None
        };
        if let Some(value) = decided {
            return Ok(Computed {
                a: value,
                b: t,
                unit,
                computed: None,
                ranks: None,
                shown: None,
                witnesses: Some(vec![
                    BigRational::new(BigInt::from(p), BigInt::from(q)),
                    BigRational::new(BigInt::from(upper), BigInt::from(q)),
                ]),
                interval: Some((lo, hi, Dimension::PowerPerLength.si_unit())),
            });
        }
    }
    Err("too_close_to_decide".into())
}
