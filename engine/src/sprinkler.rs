//! R65: the discharge of a sprinkler head against the minimum flow the requirement states.
//!
//! The discharge is Q = K sqrt(P), K in litres per minute per square root of bar (as the note or
//! the datasheet states it), P in bar. A square root is not a rational, so the comparison is
//! decided by squaring, all values being positive: K^2 P >= Qmin^2 (Qmin in litres per minute),
//! strictly for `gt`. Both sides are exact rationals and the certificate is on them. The
//! discharge shown is Q rounded down to 12 decimals in cubic metres per second (a minimum is
//! never overstated): the greatest n / 10^12 whose square is at most (K sqrt(P) / 60000)^2, which
//! Lean checks itself (`greatestLowerRoot`).

use crate::kinds::{threshold, Computed, Inputs};
use crate::units::Dimension;
use crate::{units, Request};
use num_bigint::BigInt;
use num_rational::BigRational;

/// Digits after the point of the discharge shown, as the sine of R52 and the current of R53.
pub const DISCHARGE_DIGITS: u32 = 12;

/// The greatest n / 10^12 whose square is at most `x` (non-negative): n = floor(10^12 sqrt(x)).
/// With m = floor(10^24 x), floor(sqrt(m)) is floor(10^12 sqrt(x)): the integer square root of
/// a floor is the floor of the root.
pub fn root_lower(x: &BigRational) -> BigRational {
    let scale = BigInt::from(10u32).pow(DISCHARGE_DIGITS);
    let m = x.numer() * &scale * &scale / x.denom();
    BigRational::new(m.sqrt(), scale)
}

pub(crate) fn head_discharge(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let k = inputs.positive("k_factor", Dimension::KFactor)?;
    let pressure = inputs.positive("pressure", Dimension::Pressure)?;
    let (minimum, relative) = threshold(request, Dimension::VolumeFlow)?;
    if relative {
        // A share of what? The discharge is the quantity compared: a ratio has no reference.
        return Err("relative_threshold_not_supported".into());
    }
    let (_, bar_n, bar_d) = units::lookup("bar").expect("bar is a known unit");
    let (_, flow_n, flow_d) = units::lookup("l/min").expect("l/min is a known unit");
    let bar = units::factor(bar_n, bar_d);
    let litre_per_minute = units::factor(flow_n, flow_d);
    let p_bar = &pressure / &bar;
    let q_min = &minimum / &litre_per_minute;
    let discharge_squared = &k * &k * &p_bar;
    // K sqrt(P) in litres per minute, converted to cubic metres per second.
    let shown = root_lower(&(&discharge_squared * &litre_per_minute * &litre_per_minute));
    Ok(Computed {
        a: discharge_squared,
        b: &q_min * &q_min,
        unit: Dimension::VolumeFlow.si_unit(),
        computed: Some((shown.clone(), Dimension::VolumeFlow.si_unit())),
        ranks: None,
        shown: Some((shown, minimum)),
        witnesses: None,
        interval: None,
    })
}

