//! R25a with R25b: the loss per metre of a straight section, recomputed. In laminar flow (the
//! Reynolds number Re = v D / nu below the stated limit) the friction factor is 64 / Re, a
//! rational. Otherwise it is the root of Colebrook's equation, written with x = 1 / sqrt(f):
//!
//!   g(x) = x + 2 log10(a + b x) = 0,  a = eps / (3.7 D),  b = 2.51 / Re,
//!
//! g increasing, so the root lies between two rationals x_lo < x_hi with g(x_lo) < 0 < g(x_hi).
//! With x = k / q, g(x) < 0 exactly when (a + b x)^(2q') 10^(p') < 1 for x / 2 = p' / q' reduced:
//! integers, which Lean checks. The loss J = rho v^2 / (2 D x^2) then lies between J(x_hi) and
//! J(x_lo), and the stated loss S is compared with every J of that interval: |S - J| (or
//! |S - J| / J for a relative threshold) at most the threshold for all of them proves that the
//! requirement holds, above it for all of them that it fails; otherwise the witnesses are refined,
//! then the result is `too_close_to_decide`.

use crate::kinds::{threshold, Computed, Inputs};
use crate::units::Dimension;
use crate::{certificate, Request};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{Signed, Zero};


/// Denominators of the witnesses, tried in turn: x to 1/500, then to 1/5000. Lean raises a
/// fraction to twice the denominator, so a finer step would only slow the proof.
pub const WITNESS_STEPS: [i64; 2] = [500, 5000];

fn r(n: i64, d: i64) -> BigRational {
    BigRational::new(BigInt::from(n), BigInt::from(d))
}

pub(crate) fn to_f64(x: &BigRational) -> f64 {
    let n: f64 = x.numer().to_string().parse().unwrap_or(f64::NAN);
    let d: f64 = x.denom().to_string().parse().unwrap_or(f64::NAN);
    n / d
}

/// The sign of g at a positive rational x: `Less` when a + b x < 10^(-x/2), checked with
/// integers only.
pub fn colebrook_sign(a: &BigRational, b: &BigRational, x: &BigRational) -> std::cmp::Ordering {
    let y = a + b * x;
    let e = x / r(2, 1);
    let p: u32 = e.numer().to_string().parse().expect("bounded witness");
    let q: u32 = e.denom().to_string().parse().expect("bounded witness");
    let lhs = y.numer().pow(q) * BigInt::from(10u32).pow(p);
    let rhs = y.denom().pow(q);
    lhs.cmp(&rhs)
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

pub(crate) fn friction(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let v = inputs.positive("velocity", Dimension::Velocity)?;
    let d = inputs.positive("diameter", Dimension::Length)?;
    let eps = inputs.read("roughness", Dimension::Length)?;
    let nu = inputs.positive("viscosity", Dimension::KinematicViscosity)?;
    let rho = inputs.positive("density", Dimension::Density)?;
    let stated = inputs.read("stated", Dimension::PressurePerLength)?;
    let limit = inputs.positive("laminar_limit", Dimension::Ratio)?;
    let (t, relative) = threshold(request, Dimension::PressurePerLength)?;
    let comparator = request.requirement.comparator;
    let unit = if relative {
        Dimension::Ratio.si_unit()
    } else {
        Dimension::PressurePerLength.si_unit()
    };
    let loss = |x2: &BigRational| &rho * &v * &v / (r(2, 1) * &d * x2);
    let re = &v * &d / &nu;
    if re < limit {
        // f = 64 / Re: J = f / D * rho v^2 / 2 = 32 nu rho v / D^2.
        let j = r(32, 1) * &nu * &rho * &v / (&d * &d);
        return Ok(Computed {
            a: deviation(&stated, &j, relative),
            b: t,
            unit,
            computed: Some((j, Dimension::PressurePerLength.si_unit())),
            ranks: None,
            shown: None,
            witnesses: None,
            interval: None,
        });
    }
    let a = r(10, 37) * &eps / &d;
    let b = r(251, 100) * &nu / (&v * &d);
    if a >= r(1, 1) {
        return Err("out_of_range:roughness".into());
    }
    // The root in floating point, only to place the witnesses; every sign is then exact.
    let (af, bf) = (to_f64(&a), to_f64(&b));
    let g = |x: f64| x + 2.0 * (af + bf * x).log10();
    let (mut lo, mut hi) = (1e-6_f64, 1e4_f64);
    for _ in 0..200 {
        let mid = 0.5 * (lo + hi);
        if g(mid) < 0.0 {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let root = 0.5 * (lo + hi);
    for step in WITNESS_STEPS {
        let mut k = (root * step as f64).floor() as i64;
        let mut found = None;
        for _ in 0..4 {
            if k < 1 {
                break;
            }
            let mut x_lo = r(k, step);
            let mut x_hi = r(k + 1, step);
            // An end exactly on the root (g increases with x): the bracket is widened by one
            // step on that side, so that both strict signs can hold.
            if colebrook_sign(&a, &b, &x_hi) == std::cmp::Ordering::Equal {
                x_hi = r(k + 2, step);
            }
            if k > 1 && colebrook_sign(&a, &b, &x_lo) == std::cmp::Ordering::Equal {
                x_lo = r(k - 1, step);
            }
            let below = colebrook_sign(&a, &b, &x_lo) == std::cmp::Ordering::Less;
            let above = colebrook_sign(&a, &b, &x_hi) == std::cmp::Ordering::Greater;
            match (below, above) {
                (true, true) => {
                    found = Some((x_lo, x_hi));
                    break;
                }
                (false, _) => k -= 1,
                (true, false) => k += 1,
            }
        }
        let Some((x_lo, x_hi)) = found else { continue };
        let j_hi = loss(&(&x_lo * &x_lo));
        let j_lo = loss(&(&x_hi * &x_hi));
        let (dev_lo, dev_hi) = (
            deviation(&stated, &j_lo, relative),
            deviation(&stated, &j_hi, relative),
        );
        let upper = if dev_lo > dev_hi { dev_lo.clone() } else { dev_hi.clone() };
        let inside = j_lo <= stated && stated <= j_hi;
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
                witnesses: Some(vec![x_lo, x_hi]),
                interval: Some((j_lo, j_hi, Dimension::PressurePerLength.si_unit())),
            });
        }
    }
    Err("too_close_to_decide".into())
}
