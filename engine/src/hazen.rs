//! R66 with R25b: the loss per metre of a straight section of a sprinkler pipe, recomputed with
//! the Hazen-Williams formula in its metric form,
//!
//!   J = 605000 Q^1.85 / (C^1.85 d^4.87),
//!
//! J in bar per metre, Q in litres per minute, d the internal diameter in millimetres, C the
//! coefficient the note states for the pipe (it comes from the note, never from the code). The
//! constant is the unit conversion of the formula, not a table of any standard. The exponents are
//! 1.85 = 185/100 and 4.87 = 487/100, so a rational x is at most J exactly when
//!
//!   x^100 C^185 d^487 <= 605000^100 Q^185,
//!
//! integers once the fractions are cross-multiplied. The engine finds rationals lo <= J <= hi
//! (a floating point value only places them, every inequality is then checked with integers),
//! first with 12 significant digits, then with 24; Lean checks the two inequalities again. The
//! stated loss S is compared with every J of [lo, hi] in pascals per metre: |S - J| (or
//! |S - J| / J) at most the threshold for all of them proves that the requirement holds, above it
//! for all of them that it fails; otherwise the brackets are refined, then the result is
//! `too_close_to_decide`.

use crate::friction::to_f64;
use crate::kinds::{threshold, Computed, Inputs};
use crate::units::Dimension;
use crate::{certificate, units, Request};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{Signed, Zero};

/// The constant of the metric form (bar, litres per minute, millimetres).
pub const CONSTANT: u32 = 605_000;
/// J^100 = CONSTANT^100 Q^185 / (C^185 d^487).
pub const EXP_J: u32 = 100;
pub const EXP_Q: u32 = 185;
pub const EXP_D: u32 = 487;
/// Significant digits of the first and of the refined bracket.
pub const DIGITS: [u32; 2] = [12, 24];
/// Digits after the point of the first bracket, at most (the refined one has twelve more, so
/// that Lean's bound of 10^40 on a denominator holds): a loss below 10^-13 bar per metre is no
/// pipe.
const MAX_SCALE: i32 = 24;


/// The recomputed quantities, as the formula takes them.
struct Pipe {
    /// Litres per minute.
    q: BigRational,
    /// Millimetres.
    d: BigRational,
    c: BigRational,
}

impl Pipe {
    /// x (bar per metre, non-negative) <= J.
    fn at_most(&self, x: &BigRational) -> bool {
        let lhs = x.numer().pow(EXP_J)
            * self.c.numer().pow(EXP_Q)
            * self.d.numer().pow(EXP_D)
            * self.q.denom().pow(EXP_Q);
        let rhs = BigInt::from(CONSTANT).pow(EXP_J)
            * self.q.numer().pow(EXP_Q)
            * x.denom().pow(EXP_J)
            * self.c.denom().pow(EXP_Q)
            * self.d.denom().pow(EXP_D);
        lhs <= rhs
    }

    /// J <= x.
    fn at_least(&self, x: &BigRational) -> bool {
        let lhs = BigInt::from(CONSTANT).pow(EXP_J)
            * self.q.numer().pow(EXP_Q)
            * x.denom().pow(EXP_J)
            * self.c.denom().pow(EXP_Q)
            * self.d.denom().pow(EXP_D);
        let rhs = x.numer().pow(EXP_J)
            * self.c.numer().pow(EXP_Q)
            * self.d.numer().pow(EXP_D)
            * self.q.denom().pow(EXP_Q);
        lhs <= rhs
    }

    /// J in bar per metre in floating point, only to place the first bracket.
    fn estimate(&self) -> f64 {
        let (q, c, d) = (to_f64(&self.q), to_f64(&self.c), to_f64(&self.d));
        (f64::from(CONSTANT).ln() + 1.85 * q.ln() - 1.85 * c.ln() - 4.87 * d.ln()).exp()
    }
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

/// The bracket [k / 10^s, (k + 1) / 10^s] of J, from a guess of k: moves k by a few units until
/// k / 10^s <= J < (k + 1) / 10^s, each tested with integers.
fn first_bracket(pipe: &Pipe, s: u32, guess: BigInt) -> Option<BigInt> {
    let scale = BigInt::from(10u32).pow(s);
    let x = |k: &BigInt| BigRational::new(k.clone(), scale.clone());
    let mut k = guess;
    for _ in 0..8 {
        if !k.is_positive() {
            return None;
        }
        if !pipe.at_most(&x(&k)) {
            k -= 1;
        } else if pipe.at_most(&x(&(&k + 1))) {
            k += 1;
        } else {
            return Some(k);
        }
    }
    None
}

/// The refinement of a bracket by twelve digits, by bisection with integers: the greatest k'
/// with k' / 10^(s + 12) <= J in [k 10^12, (k + 1) 10^12).
fn refine(pipe: &Pipe, s: u32, k: &BigInt) -> BigInt {
    let step = BigInt::from(10u32).pow(12);
    let scale = BigInt::from(10u32).pow(s + 12);
    let mut lo = k * &step; // k' / 10^(s + 12) <= J holds here.
    let mut hi = (k + 1) * &step; // and fails here, J lying below (k + 1) / 10^s.
    while &hi - &lo > BigInt::from(1) {
        let mid: BigInt = (&lo + &hi) / 2;
        if pipe.at_most(&BigRational::new(mid.clone(), scale.clone())) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

pub(crate) fn hazen_williams(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let flow = inputs.positive("flow", Dimension::VolumeFlow)?;
    let diameter = inputs.positive("diameter", Dimension::Length)?;
    let c = inputs.positive("coefficient", Dimension::Ratio)?;
    let stated = inputs.read("stated", Dimension::PressurePerLength)?;
    let (t, relative) = threshold(request, Dimension::PressurePerLength)?;
    let comparator = request.requirement.comparator;
    let unit = if relative {
        Dimension::Ratio.si_unit()
    } else {
        Dimension::PressurePerLength.si_unit()
    };
    let (_, fn_, fd) = units::lookup("l/min").expect("l/min is a known unit");
    let (_, mn, md) = units::lookup("mm").expect("mm is a known unit");
    let (_, bn, bd) = units::lookup("bar").expect("bar is a known unit");
    let pipe = Pipe {
        q: flow / units::factor(fn_, fd),
        d: diameter / units::factor(mn, md),
        c,
    };
    // Lean works on values as written (12 digits at most on each side of the point); the reduced
    // fractions stay small. The loss shown is in pascals per metre: one bar is 100 000 pascals.
    let bar = units::factor(bn, bd);
    let estimate = pipe.estimate();
    if !estimate.is_finite() || estimate <= 0.0 || estimate >= 1e11 {
        return Err("out_of_range:result".into());
    }
    let s = 11 - estimate.log10().floor() as i32;
    let s = s.max(0);
    if s > MAX_SCALE {
        return Err("out_of_range:result".into());
    }
    let s = s as u32;
    let guess = BigInt::from((estimate * 10f64.powi(s as i32)).floor() as u64);
    let k = first_bracket(&pipe, s, guess).ok_or("out_of_range:result")?;
    let mut brackets = vec![(
        BigRational::new(k.clone(), BigInt::from(10u32).pow(s)),
        BigRational::new(&k + 1, BigInt::from(10u32).pow(s)),
    )];
    let refined = refine(&pipe, s, &k);
    let scale = BigInt::from(10u32).pow(s + 12);
    brackets.push((
        BigRational::new(refined.clone(), scale.clone()),
        BigRational::new(refined + 1, scale),
    ));
    for (lo_bar, hi_bar) in brackets {
        debug_assert!(pipe.at_most(&lo_bar) && pipe.at_least(&hi_bar));
        let (lo, hi) = (&lo_bar * &bar, &hi_bar * &bar);
        let (dev_lo, dev_hi) = (
            deviation(&stated, &lo, relative),
            deviation(&stated, &hi, relative),
        );
        let upper = if dev_lo > dev_hi {
            dev_lo.clone()
        } else {
            dev_hi.clone()
        };
        let inside = lo <= stated && stated <= hi;
        let lower = if inside {
            BigRational::zero()
        } else if dev_lo < dev_hi {
            dev_lo
        } else {
            dev_hi
        };
        let holds = |x: &BigRational| certificate(x, &t, comparator).1;
        let decided = if holds(&upper) {
            Some(upper)
        } else if !holds(&lower) {
            Some(lower)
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
                witnesses: Some(vec![lo_bar, hi_bar]),
                interval: Some((lo, hi, Dimension::PressurePerLength.si_unit())),
            });
        }
    }
    Err("too_close_to_decide".into())
}

