//! R26 with R25b: sound levels. A level in decibels is 10 log10 of a power ratio; summing levels
//! means summing powers of ten with rational exponents, which are not rationals. Each power of
//! ten is bracketed by rationals, lo <= 10^(p/q) <= hi, that Lean checks by raising them to the
//! integer power q; the rule is decided only when the brackets leave no doubt, and is otherwise
//! `too_close_to_decide`. The attenuation chain is a plain sum and needs no bracket.

use crate::kinds::{one, sum, zero, Computed, Inputs, KindDef};
use crate::units::{fold, lookup, Dimension};
use crate::{certificate, parse_decimal, rational, Quantity, Request, PI_HIGH, PI_LOW};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{Signed, Zero};

/// Significant digits of the brackets, tried in turn until the rule is decided. The last is
/// bounded so that the certificate stays within what Lean is given (80 digits).
const BRACKET_DIGITS: [u32; 4] = [12, 16, 20, 24];

/// A hundredth of a decibel: the step of the level shown, rounded up.
fn hundredth() -> BigRational {
    BigRational::new(1.into(), 100.into())
}

/// lo and hi with lo <= 10^e <= hi, with about `digits` significant digits; lo == hi when
/// 10^e is a rational (e an integer). The denominator of e must be at most 1000.
pub fn pow10_bracket(e: &BigRational, digits: u32) -> (BigRational, BigRational) {
    let q = e.denom().clone();
    let p = e.numer().clone();
    let q_u32: u32 = q.to_string().parse().expect("exponent denominator at most 1000");
    let floor: i64 = e.floor().to_integer().to_string().parse().expect("bounded exponent");
    let s = (i64::from(digits) - floor).max(0);
    // 10^(p/q) * 10^s = 10^((p + s q) / q), and p + s q >= 0.
    let exponent: u32 = (p + BigInt::from(s) * &q)
        .to_string()
        .parse()
        .expect("bounded exponent");
    let power = BigInt::from(10u32).pow(exponent);
    let n = power.nth_root(q_u32);
    let scale = BigInt::from(10u32).pow(s as u32);
    let exact = n.pow(q_u32) == power;
    let lo = BigRational::new(n.clone(), scale.clone());
    let hi = if exact {
        lo.clone()
    } else {
        BigRational::new(n + 1, scale)
    };
    (lo, hi)
}

/// A level in decibels as written, with two decimals at most so that its tenth has a
/// denominator of at most 1000; a correction may be negative.
fn level(q: &Quantity, name: &str, signed: bool) -> Result<BigRational, String> {
    match lookup(&q.unit) {
        Some((Dimension::SoundLevel | Dimension::Decibel, ..)) => {}
        Some(_) => return Err(format!("dimension_mismatch:{name}")),
        None => return Err(format!("unknown_unit:{name}")),
    }
    let text = q.value.trim();
    let (negative, digits) = match text.strip_prefix(['-', '\u{2212}']) {
        Some(rest) if signed => (true, rest),
        _ => (false, text),
    };
    let value = parse_decimal(digits).ok_or_else(|| format!("invalid_value:{name}"))?;
    if !(&value * BigRational::from_integer(100.into())).is_integer() {
        return Err(format!("too_many_decimals:{name}"));
    }
    Ok(if negative { -value } else { value })
}

/// The bound, a level in dB(A) or dB with two decimals at most; a relative threshold means
/// nothing here.
fn level_bound(request: &Request) -> Result<BigRational, String> {
    let q = request
        .requirement
        .threshold
        .as_ref()
        .ok_or("missing_threshold")?;
    level(q, "threshold", false)
}

/// The unit a level is shown in: the threshold's, dB(A) or dB.
fn level_unit(request: &Request) -> &'static str {
    match request.requirement.threshold.as_ref().map(|q| fold(&q.unit)) {
        Some(u) if u == "db" => "dB",
        _ => "dB(A)",
    }
}

fn tenth(x: &BigRational) -> BigRational {
    x / BigRational::from_integer(10.into())
}

/// log10 of a positive rational, approximately: only used to pick the level to show, which
/// Lean then checks exactly.
fn log10_approx(x: &BigRational) -> f64 {
    fn log10_int(n: &BigInt) -> f64 {
        let digits = n.to_string();
        let lead: String = digits.chars().take(17).collect();
        let lead_value: f64 = lead.parse().unwrap_or(1.0);
        lead_value.log10() + (digits.len() - lead.len()) as f64
    }
    log10_int(x.numer()) - log10_int(x.denom())
}

/// The room factor Q / (4 pi r^2) + 4 / R at the upper (pi low) or lower (pi high) end.
fn room_factor(room: &Option<[BigRational; 3]>, upper: bool) -> BigRational {
    match room {
        None => one(),
        Some([q, r, rc]) => {
            let pi = rational(if upper { PI_LOW } else { PI_HIGH });
            let four = BigRational::from_integer(4.into());
            q / (&four * pi * r * r) + four / rc
        }
    }
}

/// R26: the level of a sum of bands (or sources), each its level plus its optional weighting
/// (A weighting), and for `sound_room_level` the level in the room, against the bound M. The sum
/// S of the 10^((L + C) / 10), times the room factor F, is compared with 10^(M / 10): S F at its
/// upper end against 10^(M / 10) at its lower end decides that a maximum holds (or a minimum
/// fails), S F at its lower end against the upper end of 10^(M / 10) that it fails (or holds).
/// The level shown is the least d with two decimals and d - 0.01 < 10 log10(S F) <= d, checked by
/// Lean on brackets too (or exactly, for one band in no room).
pub(crate) fn level_sum(rule: &KindDef, request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let n = inputs.count("band", false)?;
    let mut exponents = Vec::with_capacity(n);
    for i in 1..=n {
        let name = format!("band.{i}.level");
        let l = level(inputs.get(&name)?, &name, false)?;
        let name = format!("band.{i}.weighting");
        let c = match inputs.map.get(&name) {
            None => zero(),
            Some(_) => level(inputs.get(&name)?, &name, true)?,
        };
        exponents.push(tenth(&(l + c)));
    }
    let room = if rule.id == "sound_room_level" {
        Some([
            inputs.positive("directivity", Dimension::Ratio)?,
            inputs.positive("distance", Dimension::Length)?,
            inputs.positive("room_constant", Dimension::Area)?,
        ])
    } else {
        None
    };
    let bound = level_bound(request)?;
    let comparator = request.requirement.comparator;
    let unit = level_unit(request);
    let (f_hi, f_lo) = (room_factor(&room, true), room_factor(&room, false));
    for digits in BRACKET_DIGITS {
        let brackets: Vec<_> = exponents
            .iter()
            .map(|e| pow10_bracket(e, digits))
            .collect();
        let hi = sum(&brackets.iter().map(|b| b.1.clone()).collect::<Vec<_>>()) * &f_hi;
        let lo = sum(&brackets.iter().map(|b| b.0.clone()).collect::<Vec<_>>()) * &f_lo;
        let (lo_m, hi_m) = pow10_bracket(&tenth(&bound), digits);
        let holds = |a: &BigRational, b: &BigRational| certificate(a, b, comparator).1;
        let decided = if comparator.is_max() {
            if holds(&hi, &lo_m) {
                Some((hi.clone(), lo_m.clone()))
            } else if !holds(&lo, &hi_m) {
                Some((lo.clone(), hi_m.clone()))
            } else {
                None
            }
        } else if holds(&lo, &hi_m) {
            Some((lo.clone(), hi_m.clone()))
        } else if !holds(&hi, &lo_m) {
            Some((hi.clone(), lo_m.clone()))
        } else {
            None
        };
        let Some((a, b)) = decided else { continue };
        let exact = if n == 1 && room.is_none() {
            Some(&exponents[0] * BigRational::from_integer(10.into()))
        } else {
            None
        };
        let Some((d, d_brackets)) = shown_level(exact, &lo, &hi, digits)? else {
            continue;
        };
        let mut witnesses = Vec::with_capacity(2 * n + 6);
        for (l, h) in brackets {
            witnesses.push(l);
            witnesses.push(h);
        }
        witnesses.push(lo_m);
        witnesses.push(hi_m);
        witnesses.extend(d_brackets);
        return Ok(Computed {
            a,
            b,
            unit,
            computed: None,
            ranks: None,
            shown: Some((d, bound)),
            witnesses: Some(witnesses),
            interval: None,
        });
    }
    Err("too_close_to_decide".into())
}

/// The level shown and the brackets of 10^(d / 10) and 10^((d - 0.01) / 10), in that order; or
/// None when the brackets of this precision cannot show the rounded level.
fn shown_level(
    exact: Option<BigRational>,
    lo: &BigRational,
    hi: &BigRational,
    digits: u32,
) -> Result<Option<(BigRational, Vec<BigRational>)>, String> {
    let brackets = |d: &BigRational| {
        let (lo_d, hi_d) = pow10_bracket(&tenth(d), digits);
        let (lo_e, hi_e) = pow10_bracket(&tenth(&(d - hundredth())), digits);
        (lo_d, hi_d, lo_e, hi_e)
    };
    if let Some(d) = exact {
        if d.is_negative() {
            return Err("level_below_zero".into());
        }
        let (lo_d, hi_d, lo_e, hi_e) = brackets(&d);
        return Ok(Some((d, vec![lo_d, hi_d, lo_e, hi_e])));
    }
    if lo.is_zero() {
        return Ok(None);
    }
    let estimate = 10.0 * log10_approx(lo);
    if estimate < -0.005 {
        return Err("level_below_zero".into());
    }
    let first = ((estimate * 100.0).ceil() as i64 - 1).max(0);
    for k in first..first + 3 {
        let d = BigRational::new(k.into(), 100.into());
        let (lo_d, hi_d, lo_e, hi_e) = brackets(&d);
        // The level is at most d: S F <= 10^(d / 10); and above d - 0.01.
        if hi <= &lo_d && &hi_e < lo {
            return Ok(Some((d, vec![lo_d, hi_d, lo_e, hi_e])));
        }
    }
    Ok(None)
}

/// R26: the source level less the attenuations along the path (duct, bend, silencer,
/// terminal), all in decibels, against the bound: source <= attenuations + bound. A rational sum;
/// the attenuations together may not exceed the source.
pub(crate) fn chain(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let source = level(inputs.get("source_level")?, "source_level", false)?;
    let n = inputs.count("attenuation", false)?;
    let mut attenuations = Vec::with_capacity(n);
    for i in 1..=n {
        let name = format!("attenuation.{i}");
        attenuations.push(level(inputs.get(&name)?, &name, false)?);
    }
    let attenuation = sum(&attenuations);
    if attenuation > source {
        return Err("out_of_range:attenuation".into());
    }
    let bound = level_bound(request)?;
    Ok(Computed {
        a: source.clone(),
        b: &attenuation + &bound,
        unit: level_unit(request),
        computed: None,
        ranks: None,
        shown: Some((source - attenuation, bound)),
        witnesses: None,
        interval: None,
    })
}

/// R112: each band's sound pressure level against the limit the deployer's NR curve gives for
/// that band (a value a person validated with its source), both in decibels. A = the largest
/// excess of a level over its limit, zero when every band is within; B = the threshold, a margin
/// in decibels, at most (`le` only: a strict comparison would fail on a room within every band
/// with a margin of zero). Only the excess is shown: the band in excess the most is not named.
pub(crate) fn band_excess(request: &Request, inputs: &Inputs) -> Result<Computed, String> {
    let n = inputs.count("band", false)?;
    let mut largest = zero();
    for i in 1..=n {
        let level_name = format!("band.{i}.level");
        let limit_name = format!("band.{i}.limit");
        // A curve is read in unweighted decibels, band by band: an A-weighted level is no
        // band level.
        let (lq, mq) = (inputs.get(&level_name)?, inputs.get(&limit_name)?);
        let l = level(lq, &level_name, false)?;
        let m = level(mq, &limit_name, false)?;
        if fold(&lq.unit) != "db" {
            return Err(format!("dimension_mismatch:{level_name}"));
        }
        if fold(&mq.unit) != "db" {
            return Err(format!("dimension_mismatch:{limit_name}"));
        }
        if l > m && &l - &m > largest {
            largest = &l - &m;
        }
    }
    let q = request
        .requirement
        .threshold
        .as_ref()
        .ok_or("missing_threshold")?;
    if fold(&q.unit) != "db" {
        // A margin over a curve is in unweighted decibels.
        return Err("dimension_mismatch:threshold".into());
    }
    let bound = level(q, "threshold", false)?;
    Ok(Computed {
        a: largest,
        b: bound,
        unit: "dB",
        computed: None,
        ranks: None,
        shown: None,
        witnesses: None,
        interval: None,
    })
}
