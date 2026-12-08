//! R25a with R25b: the linear pressure loss recomputed through Colebrook's equation. The
//! witnesses are checked here independently with integers, as Lean checks them; the expected
//! losses were computed beforehand in floating point (Colebrook by bisection). Every value is
//! fabricated.

use axiomrivet_engine::{evaluate, Request};
use num_bigint::BigInt;
use num_rational::BigRational;
use proptest::prelude::*;
use serde_json::{json, Value};

fn q(value: &str, unit: &str) -> Value {
    json!({ "value": value, "unit": unit })
}

fn eval(request: Value) -> Value {
    let request: Request = serde_json::from_value(request).expect("request parses");
    serde_json::to_value(evaluate(&request).expect("no request error")).unwrap()
}

fn r(n: i64, d: i64) -> BigRational {
    BigRational::new(BigInt::from(n), BigInt::from(d))
}

fn pair(v: &Value) -> BigRational {
    BigRational::new(
        v[0].as_str().unwrap().parse().unwrap(),
        v[1].as_str().unwrap().parse().unwrap(),
    )
}

fn rat(v: &Value) -> BigRational {
    BigRational::new(
        v["num"].as_str().unwrap().parse().unwrap(),
        v["den"].as_str().unwrap().parse().unwrap(),
    )
}

fn f(x: &BigRational) -> f64 {
    x.numer().to_string().parse::<f64>().unwrap() / x.denom().to_string().parse::<f64>().unwrap()
}

/// Water at 1.5 m/s in a 100 mm steel pipe: Re = 150 000, f = 0.019129, J = 214.775 Pa/m.
fn water(stated: &str) -> Value {
    json!({
        "velocity": q("1,5", "m/s"),
        "diameter": q("100", "mm"),
        "roughness": q("0,045", "mm"),
        "viscosity": q("1", "mm2/s"),
        "density": q("998", "kg/m3"),
        "stated": q(stated, "Pa/m"),
        "laminar_limit": q("2300", "1"),
    })
}

/// Air at 5 m/s in a 400 mm duct: Re = 133 333, f = 0.019037, J = 0.71390 Pa/m.
fn air(stated: &str) -> Value {
    json!({
        "velocity": q("5", "m/s"),
        "diameter": q("400", "mm"),
        "roughness": q("0,15", "mm"),
        "viscosity": q("15", "mm2/s"),
        "density": q("1,2", "kg/m3"),
        "stated": q(stated, "Pa/m"),
        "laminar_limit": q("2300", "1"),
    })
}

fn req(inputs: Value, comparator: &str, threshold: Value) -> Value {
    json!({
        "rule": "friction_loss_consistency",
        "inputs": inputs,
        "requirement": { "comparator": comparator, "threshold": threshold }
    })
}

/// g(x) = x + 2 log10(a + b x) below zero (Less) or above (Greater), with integers: for x / 2 =
/// p / q, (a + b x)^q 10^p against 1.
fn sign(a: &BigRational, b: &BigRational, x: &BigRational) -> std::cmp::Ordering {
    let y = a + b * x;
    let e = x / r(2, 1);
    let p: u32 = e.numer().to_string().parse().unwrap();
    let qq: u32 = e.denom().to_string().parse().unwrap();
    (y.numer().pow(qq) * BigInt::from(10).pow(p)).cmp(&y.denom().pow(qq))
}

/// The witnesses bracket the root of Colebrook's equation for these inputs (SI), and the
/// interval shown is the losses at the witnesses.
fn check_witnesses(out: &Value, v: BigRational, d: BigRational, eps: BigRational, nu: BigRational, rho: BigRational) {
    let w: Vec<BigRational> = out["witnesses"].as_array().unwrap().iter().map(pair).collect();
    assert_eq!(w.len(), 2, "{out}");
    assert!(w[0] < w[1] && w[1].denom() <= &BigInt::from(5000));
    let a = r(10, 37) * &eps / &d;
    let b = r(251, 100) * &nu / (&v * &d);
    assert_eq!(sign(&a, &b, &w[0]), std::cmp::Ordering::Less, "{out}");
    assert_eq!(sign(&a, &b, &w[1]), std::cmp::Ordering::Greater, "{out}");
    let loss = |x: &BigRational| &rho * &v * &v / (r(2, 1) * &d * x * x);
    let interval = out["interval"].as_array().unwrap();
    assert_eq!(rat(&interval[0]), loss(&w[1]));
    assert_eq!(rat(&interval[1]), loss(&w[0]));
}

/// A root exactly on the witness grid (x = 6, J = 1.5 Pa/m): the bracket is widened around it
/// instead of returning too close to decide.
#[test]
fn a_root_exactly_on_the_witness_grid() {
    let inputs = json!({
        "velocity": q("3", "m/s"),
        "diameter": q("0,1", "m"),
        "roughness": q("0,00009139", "m"),
        "viscosity": q("0,000015", "m2/s"),
        "density": q("1,2", "kg/m3"),
        "stated": q("1,5", "Pa/m"),
        "laminar_limit": q("2300", "1"),
    });
    let out = eval(req(inputs, "le", q("5", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    check_witnesses(&out, r(3, 1), r(1, 10), r(9139, 100_000_000), r(15, 1_000_000), r(6, 5));
}

#[test]
fn water_in_a_steel_pipe() {
    let si = || (r(3, 2), r(1, 10), r(45, 1_000_000), r(1, 1_000_000), r(998, 1));
    // 215 against 214.775: 0.1 %, within 2 %.
    let out = eval(req(water("215"), "le", q("2", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let (v, d, e, n, rho) = si();
    check_witnesses(&out, v, d, e, n, rho);
    let [lo, hi] = [&out["interval"][0], &out["interval"][1]].map(rat);
    assert!(f(&lo) < 214.7748 && 214.7748 < f(&hi), "{lo} {hi}");
    // 230: 7.1 %, beyond 2 %.
    let out = eval(req(water("230"), "le", q("2", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    let (v, d, e, n, rho) = si();
    check_witnesses(&out, v, d, e, n, rho);
    // 219.07 is 1.99990 % above: the witnesses at 1/5000 cannot tell it from 2 %.
    let out = eval(req(water("219,07"), "le", q("2", "%")));
    assert_eq!(out["reason"], "too_close_to_decide", "{out}");
}

#[test]
fn air_in_a_duct_with_an_absolute_threshold() {
    let out = eval(req(air("0,72"), "le", q("0,05", "Pa/m")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(out["value"]["unit"], "Pa/m");
    let out = eval(req(air("0,8"), "lt", q("0,05", "Pa/m")));
    assert_eq!(out["state"], "violated", "{out}");
    check_witnesses(&out, r(5, 1), r(2, 5), r(15, 100_000), r(15, 1_000_000), r(6, 5));
}

#[test]
fn laminar_flow_takes_64_over_re() {
    // Re = 0.1 x 0.02 / 1e-6 = 2000 < 2300: J = 32 nu rho v / D^2 = 7.984 Pa/m exactly.
    let mut inputs = water("8");
    inputs["velocity"] = q("0,1", "m/s");
    inputs["diameter"] = q("20", "mm");
    let out = eval(req(inputs.clone(), "le", q("1", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(998, 125));
    assert!(out.get("witnesses").is_none());
    // At the limit itself the flow is not laminar: Colebrook.
    inputs["laminar_limit"] = q("2000", "1");
    let out = eval(req(inputs, "le", q("1", "%")));
    assert!(out["witnesses"].is_array(), "{out}");
}

#[test]
fn refusals() {
    let reason = |inputs: Value, cmp: &str, t: Value| eval(req(inputs, cmp, t))["reason"].clone();
    assert_eq!(reason(water("215"), "ge", q("2", "%")), "comparator_not_supported");
    let mut no_limit = water("215");
    no_limit.as_object_mut().unwrap().remove("laminar_limit");
    assert_eq!(reason(no_limit, "le", q("2", "%")), "missing_input:laminar_limit");
    let mut still = water("215");
    still["velocity"] = q("0", "m/s");
    assert_eq!(reason(still, "le", q("2", "%")), "non_positive_input:velocity");
    let mut rough = water("215");
    rough["roughness"] = q("400", "mm");
    assert_eq!(reason(rough, "le", q("2", "%")), "out_of_range:roughness");
    let mut wrong = water("215");
    wrong["viscosity"] = q("1", "m2");
    assert_eq!(reason(wrong, "le", q("2", "%")), "dimension_mismatch:viscosity");
}

/// Colebrook in floating point, for the differential test.
fn colebrook_loss(v: f64, d: f64, eps: f64, nu: f64, rho: f64) -> f64 {
    let (a, b) = (eps / (3.7 * d), 2.51 * nu / (v * d));
    let (mut lo, mut hi) = (1e-6, 1e4);
    for _ in 0..200 {
        let m = 0.5 * (lo + hi);
        if m + 2.0 * (a + b * m).log10() < 0.0 {
            lo = m
        } else {
            hi = m
        }
    }
    let x = 0.5 * (lo + hi);
    rho * v * v / (2.0 * d * x * x)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 48, ..ProptestConfig::default() })]

    /// Differential: the decision agrees with floating point wherever the deviation is not within
    /// a part in ten thousand of the threshold, and "too close" happens only near it.
    #[test]
    fn friction_agrees_with_floating_point(
        v in 50u32..600, d in 20u32..600, eps in 0u32..500, nu in 1u32..2000,
        rho in 1u32..1000, stated in 1u32..100_000, pct in 1u32..20,
    ) {
        // v in cm/s, d in mm, eps in micrometres, nu in hundredths of mm2/s, rho in kg/m3,
        // stated in hundredths of Pa/m, threshold in %.
        let inputs = json!({
            "velocity": q(&format!("{},{:02}", v / 100, v % 100), "m/s"),
            "diameter": q(&d.to_string(), "mm"),
            "roughness": q(&format!("0,{eps:03}"), "mm"),
            "viscosity": q(&format!("{},{:02}", nu / 100, nu % 100), "mm2/s"),
            "density": q(&rho.to_string(), "kg/m3"),
            "stated": q(&format!("{},{:02}", stated / 100, stated % 100), "Pa/m"),
            "laminar_limit": q("2300", "1"),
        });
        let out = eval(req(inputs, "le", q(&pct.to_string(), "%")));
        let (vf, df, ef, nf) = (v as f64 / 100.0, d as f64 / 1000.0, eps as f64 / 1e6, nu as f64 / 1e8);
        let re = vf * df / nf;
        let j = if re < 2300.0 { 32.0 * nf * rho as f64 * vf / (df * df) }
            else { colebrook_loss(vf, df, ef, nf, rho as f64) };
        let dev = ((stated as f64 / 100.0) - j).abs() / j;
        let t = pct as f64 / 100.0;
        match out["state"].as_str().unwrap() {
            "not_verifiable" => {
                prop_assert_eq!(out["reason"].as_str().unwrap(), "too_close_to_decide");
                prop_assert!((dev - t).abs() < 1e-3 * (1.0 + t), "{} against {}", dev, t);
            }
            state if (dev - t).abs() > 1e-4 => {
                prop_assert_eq!(state == "satisfied", dev <= t, "{} against {}: {}", dev, t, out);
            }
            _ => {}
        }
    }
}
