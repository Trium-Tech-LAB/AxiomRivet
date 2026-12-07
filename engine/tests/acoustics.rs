//! R26 with R25b: acoustic levels. Each bracket of a power of ten is checked here independently,
//! by raising it to the integer power of its exponent's denominator, as Lean checks it; the
//! decisions are restated from the brackets; the levels are worked out by hand in the comments.
//! Every value is fabricated.

use axiomrivet_engine::levels::pow10_bracket;
use axiomrivet_engine::{evaluate, Request};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::{One, Signed, Zero};
use proptest::prelude::*;
use serde_json::{json, Map, Value};

fn q(value: &str, unit: &str) -> Value {
    json!({ "value": value, "unit": unit })
}

fn eval(request: Value) -> Value {
    let request: Request = serde_json::from_value(request).expect("request parses");
    serde_json::to_value(evaluate(&request).expect("no request error")).unwrap()
}

fn req(rule: &str, inputs: Value, comparator: &str, threshold: Value) -> Value {
    json!({
        "rule": rule,
        "inputs": inputs,
        "requirement": { "comparator": comparator, "threshold": threshold }
    })
}

fn r(n: i64, d: i64) -> BigRational {
    BigRational::new(BigInt::from(n), BigInt::from(d))
}

fn rat(v: &Value) -> BigRational {
    let n: BigInt = v["num"].as_str().unwrap().parse().unwrap();
    let d: BigInt = v["den"].as_str().unwrap().parse().unwrap();
    BigRational::new(n, d)
}

fn pair(v: &Value) -> BigRational {
    let n: BigInt = v[0].as_str().unwrap().parse().unwrap();
    let d: BigInt = v[1].as_str().unwrap().parse().unwrap();
    BigRational::new(n, d)
}

/// lo <= 10^e <= hi, checked with integers only: for e = p / q, lo^q <= 10^p <= hi^q (both sides
/// multiplied out when p is negative).
fn brackets(lo: &BigRational, hi: &BigRational, e: &BigRational) -> bool {
    let (p, qd) = (e.numer().clone(), e.denom().clone());
    let qn: u32 = qd.to_string().parse().unwrap();
    let ten = BigInt::from(10);
    let pow10 = |k: &BigInt| ten.pow(k.abs().to_string().parse::<u32>().unwrap());
    let le_pow = |x: &BigRational| {
        // x^q <= 10^p
        let (n, d) = (x.numer().pow(qn), x.denom().pow(qn));
        if p.is_negative() {
            n * pow10(&p) <= d
        } else {
            n <= pow10(&p) * d
        }
    };
    let ge_pow = |x: &BigRational| {
        let (n, d) = (x.numer().pow(qn), x.denom().pow(qn));
        if p.is_negative() {
            n * pow10(&p) >= d
        } else {
            n >= pow10(&p) * d
        }
    };
    lo.is_positive() && le_pow(lo) && ge_pow(hi) && lo <= hi
}

fn tenth(x: &BigRational) -> BigRational {
    x / BigRational::from_integer(10.into())
}

fn level(text: &str) -> BigRational {
    let (neg, digits) = match text.strip_prefix(['-', '\u{2212}']) {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let v = axiomrivet_engine::parse_decimal(digits).unwrap();
    if neg {
        -v
    } else {
        v
    }
}

/// Every bracket of a level result checked; the certificate restated from them: the sum of the
/// bands' upper (or lower) ends times the room factor against the bound's lower (or upper) end.
fn check_level(
    out: &Value,
    bands: &[(&str, Option<&str>)],
    room: Option<(BigRational, BigRational, BigRational)>,
    bound: &str,
) {
    let wit: Vec<BigRational> = out["witnesses"].as_array().unwrap().iter().map(pair).collect();
    let n = bands.len();
    assert_eq!(wit.len(), 2 * n + 6, "{out}");
    let mut hi_sum = BigRational::zero();
    let mut lo_sum = BigRational::zero();
    for (i, (l, c)) in bands.iter().enumerate() {
        let e = tenth(&(level(l) + c.map_or(BigRational::zero(), level)));
        assert!(brackets(&wit[2 * i], &wit[2 * i + 1], &e), "band {i} of {out}");
        lo_sum += &wit[2 * i];
        hi_sum += &wit[2 * i + 1];
    }
    let m = level(bound);
    let (lo_m, hi_m) = (&wit[2 * n], &wit[2 * n + 1]);
    assert!(brackets(lo_m, hi_m, &tenth(&m)), "bound of {out}");
    let d = rat(&out["value"]);
    assert!((&d * r(100, 1)).is_integer(), "two decimals: {out}");
    assert!(brackets(&wit[2 * n + 2], &wit[2 * n + 3], &tenth(&d)));
    assert!(brackets(&wit[2 * n + 4], &wit[2 * n + 5], &tenth(&(&d - r(1, 100)))));
    let (f_hi, f_lo) = match &room {
        None => (BigRational::one(), BigRational::one()),
        Some((qq, rr, rc)) => {
            let f = |pi: BigRational| qq / (r(4, 1) * pi * rr * rr) + r(4, 1) / rc;
            (f(r(333, 106)), f(r(355, 113)))
        }
    };
    let (hi, lo) = (hi_sum * f_hi, lo_sum * f_lo);
    let lhs: BigInt = out["certificate"]["lhs"].as_str().unwrap().parse().unwrap();
    let rhs: BigInt = out["certificate"]["rhs"].as_str().unwrap().parse().unwrap();
    let cert = |a: &BigRational, b: &BigRational| lhs == a.numer() * b.denom() && rhs == b.numer() * a.denom();
    assert!(cert(&hi, lo_m) || cert(&lo, hi_m), "certificate of {out}");
    // The level shown: at most d, above d - 0.01 (one band in no room: exactly L + C).
    if !(n == 1 && room.is_none()) {
        assert!(hi <= wit[2 * n + 2] && wit[2 * n + 5] < lo, "level shown of {out}");
    }
}

fn bands_json(bands: &[(&str, Option<&str>)]) -> Map<String, Value> {
    let mut m = Map::new();
    for (i, (l, c)) in bands.iter().enumerate() {
        m.insert(format!("band.{}.level", i + 1), q(l, "dB"));
        if let Some(c) = c {
            m.insert(format!("band.{}.weighting", i + 1), q(c, "dB"));
        }
    }
    m
}

fn sum_of(bands: &[(&str, Option<&str>)], cmp: &str, bound: &str) -> Value {
    let out = eval(req(
        "sound_level_sum",
        Value::Object(bands_json(bands)),
        cmp,
        q(bound, "dB(A)"),
    ));
    if out["state"] != "not_verifiable" {
        check_level(&out, bands, None, bound);
    }
    out
}

#[test]
fn brackets_hold_and_are_exact_for_integer_exponents() {
    for (p, d) in [(53, 10), (-262, 100), (1, 1000), (5, 1), (-3, 1), (12345, 1000), (0, 1)] {
        let e = r(p, d);
        for digits in [12, 16, 20, 24] {
            let (lo, hi) = pow10_bracket(&e, digits);
            assert!(brackets(&lo, &hi, &e), "{e} at {digits}");
            if e.is_integer() {
                assert_eq!(lo, hi);
            } else {
                // About `digits` significant digits: hi - lo is one unit of the last place.
                assert!((&hi - &lo) * BigInt::from(10).pow(digits - 1) <= hi, "{e} at {digits}");
            }
        }
    }
}

#[test]
fn an_altered_bracket_fails_the_check() {
    let e = r(53, 10);
    let (lo, hi) = pow10_bracket(&e, 12);
    let unit = BigRational::new(1.into(), lo.denom().clone());
    assert!(!brackets(&(&hi + &unit), &hi, &e) || hi == lo);
    assert!(!brackets(&lo, &(&lo - &unit), &e));
}

#[test]
fn two_equal_bands_add_three_decibels() {
    // 10 log10(2 x 10^5) = 53.0103 dB: shown 53.02, at most 55 holds, at most 53.01 fails, at
    // most 53.02 holds, at least 53 holds.
    let bands = [("50", None), ("50", None)];
    let out = sum_of(&bands, "le", "55");
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(5302, 100));
    assert_eq!(out["value"]["unit"], "dB(A)");
    assert_eq!(sum_of(&bands, "le", "53.01")["state"], "violated");
    assert_eq!(sum_of(&bands, "le", "53,02")["state"], "satisfied");
    assert_eq!(sum_of(&bands, "ge", "53")["state"], "satisfied");
    assert_eq!(sum_of(&bands, "gt", "53.02")["state"], "violated");
}

#[test]
fn a_weighted_level_of_four_octave_bands() {
    // 70 - 26.2 = 43.8, 65 - 8.6 = 56.4, 60 + 0 = 60, 55 + 1.2 = 56.2: 10^4.38 + 10^5.64 + 10^6 +
    // 10^5.62 = 23 988 + 436 516 + 1 000 000 + 416 869 = 1 877 373, 62.7356 dB(A): shown 62.74.
    let bands = [
        ("70", Some("-26,2")),
        ("65", Some("\u{2212}8.6")),
        ("60", Some("0")),
        ("55", Some("1.2")),
    ];
    let out = sum_of(&bands, "le", "62");
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["value"]), r(6274, 100));
    assert_eq!(sum_of(&bands, "le", "63")["state"], "satisfied");
    assert_eq!(sum_of(&bands, "lt", "62.74")["state"], "satisfied");
}

#[test]
fn exact_powers_decide_at_the_bound() {
    // Ten bands of 50 dB: exactly 10^6, 60 dB; every bracket is exact.
    let bands = [("50", None); 10];
    assert_eq!(sum_of(&bands, "le", "60")["state"], "satisfied");
    assert_eq!(sum_of(&bands, "ge", "60")["state"], "satisfied");
    assert_eq!(sum_of(&bands, "lt", "60")["state"], "violated");
    assert_eq!(rat(&sum_of(&bands, "le", "60")["value"]), r(60, 1));
}

#[test]
fn a_single_band_at_its_bound_is_too_close_to_decide() {
    // 10^5.3 is not a rational: no bracket shows that it is at most itself.
    let out = sum_of(&[("53", None)], "le", "53");
    assert_eq!(out["state"], "not_verifiable");
    assert_eq!(out["reason"], "too_close_to_decide");
    assert!(out["certificate"].is_null());
    // Its level is shown exactly, 53 and not 53.01.
    let out = sum_of(&[("53", None)], "le", "54");
    assert_eq!(out["state"], "satisfied");
    assert_eq!(rat(&out["value"]), r(53, 1));
}

#[test]
fn room_level_from_the_sound_power() {
    // 60 + 10 log10(2 / (4 pi 1.5^2) + 4 / 20) = 60 + 10 log10(0.07074 + 0.2) = 54.325: shown
    // 54.33; at most 35 fails, at most 55 holds.
    let inputs = |bound: &str, cmp: &str| {
        let mut m = bands_json(&[("60", None)]);
        m.insert("directivity".into(), q("2", "1"));
        m.insert("distance".into(), q("1,5", "m"));
        m.insert("room_constant".into(), q("20", "m2"));
        let out = eval(req("sound_room_level", Value::Object(m), cmp, q(bound, "dB(A)")));
        check_level(&out, &[("60", None)], Some((r(2, 1), r(3, 2), r(20, 1))), bound);
        out
    };
    let out = inputs("35", "le");
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["value"]), r(5433, 100));
    assert_eq!(inputs("55", "le")["state"], "satisfied");
    assert_eq!(inputs("54", "ge")["state"], "satisfied");
}

#[test]
fn attenuation_chain() {
    // 75 - 12 - 20.5 = 42.5 dB: at most 40 fails, at most 45 holds.
    let inputs = json!({
        "source_level": q("75", "dB"),
        "attenuation.1": q("12", "dB"),
        "attenuation.2": q("20,5", "dB"),
    });
    let out = eval(req("sound_attenuation_chain", inputs.clone(), "le", q("40", "dB(A)")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["value"]), r(85, 2));
    assert_eq!(rat(&out["effective_bound"]), r(40, 1));
    // The certificate: 75 against 32.5 + 40.
    assert_eq!(out["certificate"]["lhs"], "150");
    assert_eq!(out["certificate"]["rhs"], "145");
    let out = eval(req("sound_attenuation_chain", inputs, "le", q("45", "dB")));
    assert_eq!(out["state"], "satisfied");
    assert_eq!(out["value"]["unit"], "dB");
    let over = json!({ "source_level": q("30", "dB"), "attenuation.1": q("31", "dB") });
    let out = eval(req("sound_attenuation_chain", over, "le", q("45", "dB")));
    assert_eq!(out["reason"], "out_of_range:attenuation");
}

#[test]
fn refusals() {
    let reason = |inputs: Value, threshold: Value| {
        eval(req("sound_level_sum", inputs, "le", threshold))["reason"].clone()
    };
    let two = Value::Object(bands_json(&[("50", None), ("50", None)]));
    assert_eq!(
        reason(json!({ "band.1.level": q("50.125", "dB") }), q("55", "dB(A)")),
        "too_many_decimals:band.1.level"
    );
    assert_eq!(reason(two.clone(), q("55.001", "dB(A)")), "too_many_decimals:threshold");
    assert_eq!(reason(two.clone(), q("5", "%")), "dimension_mismatch:threshold");
    assert_eq!(
        reason(json!({ "band.1.level": q("-50", "dB") }), q("55", "dB(A)")),
        "invalid_value:band.1.level"
    );
    assert_eq!(
        reason(json!({ "band.1.level": q("50", "Pa") }), q("55", "dB(A)")),
        "dimension_mismatch:band.1.level"
    );
    assert_eq!(
        reason(json!({ "band.1.level": q("50", "dB"), "band.1.other": q("1", "dB") }), q("55", "dB(A)")),
        "unexpected_input:band.1.other"
    );
    let out = eval(req("sound_room_level", two, "le", q("55", "dB(A)")));
    assert_eq!(out["reason"], "missing_input:directivity");
}

/// 10 log10 of the sum, in floating point, to compare with the engine's decisions far from the
/// bound.
fn approx_level(bands: &[(i64, i64)]) -> f64 {
    let s: f64 = bands.iter().map(|(l, c)| 10f64.powf((l + c) as f64 / 1000.0)).sum();
    10.0 * s.log10()
}

fn hundredths(x: i64) -> String {
    let sign = if x < 0 { "-" } else { "" };
    format!("{sign}{}.{:02}", x.abs() / 100, x.abs() % 100)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 64, ..ProptestConfig::default() })]

    /// Differential: the engine's decision agrees with floating point wherever the level is not
    /// within a thousandth of a decibel of its bound, every bracket checks, and "too close" only
    /// happens near the bound.
    #[test]
    fn level_sum_agrees_with_floating_point(
        bands in prop::collection::vec((2000i64..9000, -3000i64..500), 1..6),
        bound in 2000i64..10000,
        cmp in prop::sample::select(vec!["le", "lt", "ge", "gt"]),
    ) {
        let written: Vec<(String, String)> =
            bands.iter().map(|(l, c)| (hundredths(*l), hundredths(*c))).collect();
        let refs: Vec<(&str, Option<&str>)> =
            written.iter().map(|(l, c)| (l.as_str(), Some(c.as_str()))).collect();
        let bound_text = hundredths(bound);
        let out = sum_of(&refs, cmp, &bound_text);
        let level = approx_level(&bands);
        let m = bound as f64 / 100.0;
        let state = out["state"].as_str().unwrap();
        if state == "not_verifiable" && out["reason"] == "level_below_zero" {
            prop_assert!(level < 0.01, "{} refused as below zero", level);
        } else if state == "not_verifiable" {
            prop_assert_eq!(out["reason"].as_str().unwrap(), "too_close_to_decide");
            prop_assert!((level - m).abs() < 1e-3, "{} against {}", level, m);
        } else if (level - m).abs() > 1e-6 {
            let holds = match cmp { "le" | "lt" => level < m, _ => level > m };
            prop_assert_eq!(state == "satisfied", holds, "{} {} {}: {}", level, cmp, m, out);
            let shown = rat(&out["value"]);
            let shown = shown.numer().to_string().parse::<f64>().unwrap()
                / shown.denom().to_string().parse::<f64>().unwrap();
            prop_assert!(shown >= level - 1e-9 && shown - 0.01 < level + 1e-9, "{} shown {}", level, shown);
        }
    }
}

/// A total level below 0 dB(A) is not shown (its brackets would need negative exponents): the
/// engine refuses it rather than decide. Found by the differential below on CI.
#[test]
fn total_below_zero_is_refused() {
    let out = sum_of(&[("20.00", Some("-20.01"))], "le", "20.00");
    assert_eq!(out["state"], "not_verifiable");
    assert_eq!(out["reason"], "level_below_zero");
}
