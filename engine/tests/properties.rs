//! Property tests of the engine library. Every expectation is computed independently in the test
//! with `num-rational`; the unit factors and the pi bounds are restated here on purpose, so a typo
//! in the engine tables cannot hide behind the same typo in the test.
//!
//! The configuration is fixed (seed and case count) so a run is reproducible.

use axiomrivet_engine::{evaluate, parse_decimal, run_json, Outcome, Request, State};
use num_bigint::BigInt;
use num_rational::BigRational;
use proptest::prelude::*;
use proptest::test_runner::{Config as ProptestConfig, RngSeed};
use serde_json::json;

fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 512,
        rng_seed: RngSeed::Fixed(0x41_58_4d_52),
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

/// (unit as written, SI unit, factor numerator, factor denominator), stated independently.
type UnitRow = (&'static str, &'static str, u64, u64);

const LENGTH: &[UnitRow] = &[("m", "m", 1, 1), ("cm", "m", 1, 100), ("mm", "m", 1, 1000)];
const AREA: &[UnitRow] = &[
    ("m2", "m2", 1, 1),
    ("cm2", "m2", 1, 10_000),
    ("mm2", "m2", 1, 1_000_000),
];
const FLOW: &[UnitRow] = &[
    ("m3/s", "m3/s", 1, 1),
    ("m3/h", "m3/s", 1, 3600),
    ("l/s", "m3/s", 1, 1000),
    ("l/h", "m3/s", 1, 3_600_000),
];
const PRESSURE: &[UnitRow] = &[
    ("Pa", "Pa", 1, 1),
    ("kPa", "Pa", 1000, 1),
    ("bar", "Pa", 100_000, 1),
];
const POWER: &[UnitRow] = &[("W", "W", 1, 1), ("kW", "W", 1000, 1)];
const VELOCITY: &[UnitRow] = &[("m/s", "m/s", 1, 1)];

fn all_units() -> Vec<UnitRow> {
    [LENGTH, AREA, FLOW, PRESSURE, POWER, VELOCITY]
        .concat()
        .to_vec()
}

/// Units whose factor to SI is a power of ten: (unit, SI unit, exponent). m3/h and l/h are not.
const DECIMAL_UNITS: &[(&str, &str, i32)] = &[
    ("m", "m", 0),
    ("cm", "m", -2),
    ("mm", "m", -3),
    ("cm2", "m2", -4),
    ("mm2", "m2", -6),
    ("l/s", "m3/s", -3),
    ("kPa", "Pa", 3),
    ("bar", "Pa", 5),
    ("kW", "W", 3),
];

/// `n / 10^scale` written as a decimal with the given separator.
fn dec(n: u64, scale: usize, sep: char) -> String {
    let digits = format!("{n:0>width$}", width = scale + 1);
    let (int, frac) = digits.split_at(digits.len() - scale);
    if scale == 0 {
        int.to_string()
    } else {
        format!("{int}{sep}{frac}")
    }
}

fn sep() -> impl Strategy<Value = char> {
    prop::sample::select(vec!['.', ','])
}

fn comparator() -> impl Strategy<Value = &'static str> {
    prop::sample::select(vec!["le", "lt", "ge", "gt"])
}

fn exact(n: u64, scale: usize) -> BigRational {
    BigRational::new(BigInt::from(n), BigInt::from(10u32).pow(scale as u32))
}

fn factor(row: &UnitRow) -> BigRational {
    BigRational::new(BigInt::from(row.2), BigInt::from(row.3))
}

fn holds(comparator: &str, a: &BigRational, b: &BigRational) -> bool {
    match comparator {
        "le" => a <= b,
        "lt" => a < b,
        "ge" => a >= b,
        "gt" => a > b,
        other => panic!("test bug: comparator {other}"),
    }
}

fn holds_int(comparator: &str, a: &BigInt, b: &BigInt) -> bool {
    holds(
        comparator,
        &BigRational::from_integer(a.clone()),
        &BigRational::from_integer(b.clone()),
    )
}

fn request(
    rule: &str,
    inputs: &[(&str, &str, &str)],
    comparator: &str,
    threshold: (&str, &str),
) -> Request {
    let inputs: serde_json::Map<String, serde_json::Value> = inputs
        .iter()
        .map(|(name, value, unit)| (name.to_string(), json!({ "value": value, "unit": unit })))
        .collect();
    serde_json::from_value(json!({
        "rule": rule,
        "inputs": inputs,
        "requirement": {
            "comparator": comparator,
            "threshold": { "value": threshold.0, "unit": threshold.1 }
        }
    }))
    .expect("well-formed request")
}

fn rat(v: &axiomrivet_engine::Value) -> BigRational {
    BigRational::new(v.num.parse().unwrap(), v.den.parse().unwrap())
}

/// The state is the exact rational comparison, and the certificate is the cross-multiplication of
/// the two reduced fractions on which the same comparison holds as plain integers.
fn check_decided(
    out: &Outcome,
    comparator: &str,
    value: &BigRational,
    bound: &BigRational,
) -> Result<(), TestCaseError> {
    let expected = holds(comparator, value, bound);
    prop_assert_eq!(
        out.state,
        if expected {
            State::Satisfied
        } else {
            State::Violated
        }
    );
    prop_assert_eq!(out.reason.clone(), None);
    prop_assert_eq!(rat(out.value.as_ref().unwrap()), value.clone());
    prop_assert_eq!(rat(out.bound.as_ref().unwrap()), bound.clone());
    // No tolerance in these requests: the effective bound is the threshold.
    prop_assert_eq!(
        rat(out.tolerance.as_ref().unwrap()),
        BigRational::from_integer(0.into())
    );
    prop_assert_eq!(rat(out.effective_bound.as_ref().unwrap()), bound.clone());
    let cert = out.certificate.as_ref().unwrap();
    prop_assert_eq!(
        serde_json::to_value(cert.comparator).unwrap(),
        json!(comparator)
    );
    let lhs: BigInt = cert.lhs.parse().unwrap();
    let rhs: BigInt = cert.rhs.parse().unwrap();
    // BigRational is always reduced: a/b and c/d, lhs = a*d, rhs = c*b.
    prop_assert_eq!(&lhs, &(value.numer() * bound.denom()));
    prop_assert_eq!(&rhs, &(bound.numer() * value.denom()));
    prop_assert_eq!(
        holds_int(comparator, &lhs, &rhs),
        out.state == State::Satisfied
    );
    Ok(())
}

proptest! {
    #![proptest_config(config())]

    /// Every conversion is the exact rational factor: no rounding anywhere.
    #[test]
    fn conversion_to_si_is_exact(
        n in 0u64..1_000_000_000,
        scale in 0usize..=4,
        s in sep(),
        row in prop::sample::select(all_units()),
    ) {
        let text = dec(n, scale, s);
        let out = evaluate(&request("threshold", &[("value", &text, row.0)], "le", ("1", row.1)))
            .unwrap();
        prop_assert_ne!(out.state, State::NotVerifiable);
        let value = out.value.as_ref().unwrap();
        prop_assert_eq!(value.unit, row.1);
        prop_assert_eq!(rat(value), exact(n, scale) * factor(&row));
    }

    /// "a,b" and "a.b" are the same number, and the same request gives the same bytes.
    #[test]
    fn comma_and_dot_parse_identically(
        n in 0u64..1_000_000_000_000,
        scale in 1usize..=6,
        row in prop::sample::select(all_units()),
    ) {
        let (comma, dot) = (dec(n, scale, ','), dec(n, scale, '.'));
        prop_assert_eq!(parse_decimal(&comma), Some(exact(n, scale)));
        prop_assert_eq!(parse_decimal(&dot), Some(exact(n, scale)));
        let body = |text: &str| {
            json!({
                "rule": "threshold",
                "inputs": { "value": { "value": text, "unit": row.0 } },
                "requirement": { "comparator": "le", "threshold": { "value": "1", "unit": row.1 } }
            })
            .to_string()
        };
        prop_assert_eq!(run_json(&body(&comma)).unwrap(), run_json(&body(&dot)).unwrap());
    }

    /// x unit-A against the same quantity written in SI, one step off or exactly on the boundary.
    #[test]
    fn boundary_follows_the_exact_order_of_the_numbers(
        n in 1u64..1_000_000,
        scale in 0usize..=4,
        s in sep(),
        which in 0..DECIMAL_UNITS.len(),
        delta in -1i64..=1,
        cmp in comparator(),
    ) {
        let (unit, si, exp) = DECIMAL_UNITS[which];
        let m = (n as i64 + delta) as u64;
        // The threshold is `m / 10^scale` of the written unit, written in SI.
        let threshold = if exp >= 0 {
            dec(m * 10u64.pow(exp as u32), scale, s)
        } else {
            dec(m, scale + (-exp) as usize, s)
        };
        let out = evaluate(&request(
            "threshold",
            &[("value", &dec(n, scale, s), unit)],
            cmp,
            (&threshold, si),
        ))
        .unwrap();
        let expected = holds(cmp, &BigRational::from_integer(n.into()), &BigRational::from_integer(m.into()));
        prop_assert_eq!(out.state == State::Satisfied, expected);
        if delta == 0 {
            // Equality: le and ge hold, lt and gt do not.
            prop_assert_eq!(out.state, if matches!(cmp, "le" | "ge") { State::Satisfied } else { State::Violated });
            let cert = out.certificate.unwrap();
            prop_assert_eq!(cert.lhs, cert.rhs);
        }
    }

    /// Cubic metres per hour: 3600 k m3/h is exactly k m3/s (the factor 1/3600 is not decimal).
    #[test]
    fn cubic_metres_per_hour_boundary_is_exact(
        k in 1u64..1_000_000,
        delta in -1i64..=1,
        cmp in comparator(),
    ) {
        let x = (3600 * k as i64 + delta) as u64;
        let out = evaluate(&request(
            "threshold",
            &[("value", &x.to_string(), "m3/h")],
            cmp,
            (&k.to_string(), "m3/s"),
        ))
        .unwrap();
        let value = BigRational::new(x.into(), 3600.into());
        let bound = BigRational::from_integer(k.into());
        check_decided(&out, cmp, &value, &bound)?;
        if delta == 0 {
            prop_assert_eq!(out.state, if matches!(cmp, "le" | "ge") { State::Satisfied } else { State::Violated });
        }
    }

    /// Threshold rule on arbitrary pressures: state, certificate and value are the exact ones.
    #[test]
    fn threshold_rule_is_the_exact_rational_comparison(
        (n1, s1) in (0u64..1_000_000_000, 0usize..=4),
        (n2, s2) in (0u64..1_000_000_000, 0usize..=4),
        (u1, u2) in (0..PRESSURE.len(), 0..PRESSURE.len()),
        cmp in comparator(),
    ) {
        let (r1, r2) = (PRESSURE[u1], PRESSURE[u2]);
        let out = evaluate(&request(
            "threshold",
            &[("value", &dec(n1, s1, '.'), r1.0)],
            cmp,
            (&dec(n2, s2, ','), r2.0),
        ))
        .unwrap();
        check_decided(&out, cmp, &(exact(n1, s1) * factor(&r1)), &(exact(n2, s2) * factor(&r2)))?;
    }

    /// Duct rule: v = flow / area, compared exactly with an independent computation.
    #[test]
    fn duct_rule_matches_an_independent_computation(
        (nf, sf, uf) in (0u64..1_000_000_000, 0usize..=4, 0..FLOW.len()),
        (na, sa, ua) in (1u64..1_000_000_000, 0usize..=4, 0..AREA.len()),
        (nt, st) in (0u64..1_000_000_000, 0usize..=4),
        cmp in comparator(),
    ) {
        let (flow_row, area_row) = (FLOW[uf], AREA[ua]);
        let out = evaluate(&request(
            "duct_air_velocity_max",
            &[
                ("flow", &dec(nf, sf, '.'), flow_row.0),
                ("area", &dec(na, sa, ','), area_row.0),
            ],
            cmp,
            (&dec(nt, st, '.'), "m/s"),
        ))
        .unwrap();
        // Maximum and, since step 31, minimum velocity.
        let velocity = exact(nf, sf) * factor(&flow_row) / (exact(na, sa) * factor(&area_row));
        check_decided(&out, cmp, &velocity, &exact(nt, st))?;
        prop_assert!(out.interval.is_none() && out.pi_bound.is_none());
    }

    /// Pipe rule: pi is only known to lie in (333/106, 355/113), so the result is decided on the
    /// bracketing interval or not decided at all. The threshold is generated next to the value so
    /// that all three outcomes occur.
    #[test]
    fn pipe_rule_decides_on_the_bracketing_interval_only(
        flow_ls in 1u64..100_000,
        diameter_mm in 10u64..1500,
        places in 2usize..=8,
        wobble in -3i64..=3,
        cmp in comparator(),
    ) {
        // Floating point only picks a threshold close to the value; it takes no part in any check.
        let approx = 4.0 * (flow_ls as f64 / 1000.0)
            / (std::f64::consts::PI * (diameter_mm as f64 / 1000.0).powi(2));
        let threshold = format!("{:.*}", places, (approx + wobble as f64 * 10f64.powi(-(places as i32))).max(0.0));
        let flow_text = flow_ls.to_string();
        let diameter_text = diameter_mm.to_string();
        let out = evaluate(&request(
            "pipe_water_velocity_max",
            &[("flow", &flow_text, "l/s"), ("diameter", &diameter_text, "mm")],
            cmp,
            (&threshold, "m/s"),
        ))
        .unwrap();
        let bound = parse_decimal(&threshold).unwrap();
        let q = BigRational::new(flow_ls.into(), 1000.into());
        let d = BigRational::new(diameter_mm.into(), 1000.into());
        let four_q = q * BigRational::from_integer(4.into());
        let pi_low = BigRational::new(333.into(), 106.into());
        let pi_high = BigRational::new(355.into(), 113.into());
        // Independent: the larger value uses the smaller pi.
        let high = &four_q / (&pi_low * &d * &d);
        let low = &four_q / (&pi_high * &d * &d);
        prop_assert!(low <= high);

        let interval = out.interval.as_ref().expect("the interval is always reported");
        prop_assert_eq!(rat(&interval[0]), low.clone());
        prop_assert_eq!(rat(&interval[1]), high.clone());
        prop_assert!(rat(&interval[0]) <= rat(&interval[1]));
        prop_assert!(out.pi_bound.is_some());

        // A value of pi well inside the bounds (3.141592653) must agree with every decided state.
        let pi_true = BigRational::new(3_141_592_653u64.into(), 1_000_000_000u64.into());
        prop_assert!(pi_low < pi_true && pi_true < pi_high);
        let v_true = &four_q / (&pi_true * &d * &d);
        prop_assert!(low <= v_true && v_true <= high);

        // Against a maximum the value holds on its upper end and fails on its lower end; against
        // a minimum (version 3), the reverse.
        let is_max = matches!(cmp, "le" | "lt");
        let (holds_end, fails_end) = if is_max { (&high, &low) } else { (&low, &high) };
        match out.state {
            State::Satisfied => {
                // Satisfied implies every value of the interval holds.
                prop_assert!(holds(cmp, &high, &bound));
                prop_assert!(holds(cmp, &low, &bound));
                prop_assert!(holds(cmp, &v_true, &bound));
                check_decided(&out, cmp, holds_end, &bound)?;
            }
            State::Violated => {
                // Violated implies every value of the interval fails.
                prop_assert!(!holds(cmp, &low, &bound));
                prop_assert!(!holds(cmp, &high, &bound));
                prop_assert!(!holds(cmp, &v_true, &bound));
                check_decided(&out, cmp, fails_end, &bound)?;
            }
            State::NotVerifiable => {
                prop_assert_eq!(out.reason.as_deref(), Some("pi_bound_inconclusive"));
                prop_assert!(!holds(cmp, holds_end, &bound) && holds(cmp, fails_end, &bound));
                prop_assert!(out.value.is_none() && out.certificate.is_none());
                prop_assert_eq!(rat(out.bound.as_ref().unwrap()), bound);
            }
        }
    }

    /// With a tolerance, the value is compared with threshold + tolerance for a maximum and with
    /// threshold - tolerance floored at zero for a minimum; the certificate is on that bound.
    #[test]
    fn tolerance_moves_the_bound_exactly(
        (n1, s1) in (0u64..1_000_000, 0usize..=3),
        (n2, s2) in (0u64..1_000_000, 0usize..=3),
        (n3, s3) in (0u64..1_000_000, 0usize..=3),
        (u1, u2, u3) in (0..PRESSURE.len(), 0..PRESSURE.len(), 0..PRESSURE.len()),
        cmp in comparator(),
    ) {
        let (r1, r2, r3) = (PRESSURE[u1], PRESSURE[u2], PRESSURE[u3]);
        let mut req = request("threshold", &[("value", &dec(n1, s1, '.'), r1.0)], cmp, (&dec(n2, s2, ','), r2.0));
        req.requirement.tolerance = serde_json::from_value(json!({ "value": dec(n3, s3, ','), "unit": r3.0 })).unwrap();
        let out = evaluate(&req).unwrap();
        let value = exact(n1, s1) * factor(&r1);
        let threshold = exact(n2, s2) * factor(&r2);
        let tolerance = exact(n3, s3) * factor(&r3);
        let zero = BigRational::from_integer(0.into());
        let effective = if matches!(cmp, "le" | "lt") {
            &threshold + &tolerance
        } else if tolerance > threshold {
            zero.clone()
        } else {
            &threshold - &tolerance
        };
        prop_assert_eq!(out.state == State::Satisfied, holds(cmp, &value, &effective));
        prop_assert_eq!(rat(out.bound.as_ref().unwrap()), threshold);
        prop_assert_eq!(rat(out.tolerance.as_ref().unwrap()), tolerance);
        prop_assert_eq!(rat(out.effective_bound.as_ref().unwrap()), effective.clone());
        let cert = out.certificate.as_ref().unwrap();
        let lhs: BigInt = cert.lhs.parse().unwrap();
        let rhs: BigInt = cert.rhs.parse().unwrap();
        prop_assert_eq!(&lhs, &(value.numer() * effective.denom()));
        prop_assert_eq!(&rhs, &(effective.numer() * value.denom()));
    }

    /// Integer digits grouped by three with a space, a no-break space or a narrow no-break space
    /// read as the same number; the digit limit counts digits only.
    #[test]
    fn grouped_digits_parse_as_the_ungrouped_number(
        n in 0u64..1_000_000_000_000,
        scale in 0usize..=4,
        s in sep(),
        group in prop::sample::select(vec![' ', '\u{00a0}', '\u{202f}']),
    ) {
        let plain = dec(n, scale, s);
        let (int, frac) = plain.split_at(plain.find(s).unwrap_or(plain.len()));
        let mut grouped = String::new();
        for (i, c) in int.chars().enumerate() {
            if i > 0 && (int.len() - i) % 3 == 0 {
                grouped.push(group);
            }
            grouped.push(c);
        }
        grouped.push_str(frac);
        prop_assert_eq!(parse_decimal(&grouped), parse_decimal(&plain));
        prop_assert!(parse_decimal(&grouped).is_some());
    }
}
