//! R65 to R67, sprinkler systems: density times area against a stated demand, the discharge of a
//! head, the pressure along the most remote path, the Hazen-Williams loss bracketed by integer
//! powers, a water supply against its demand and a tank against flow times duration. Every value
//! is fabricated; every expectation is worked out by hand or in floating point beforehand.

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

fn rat(v: &Value) -> BigRational {
    BigRational::new(
        v["num"].as_str().unwrap().parse().unwrap(),
        v["den"].as_str().unwrap().parse().unwrap(),
    )
}

fn pair(v: &Value) -> BigRational {
    BigRational::new(
        v[0].as_str().unwrap().parse().unwrap(),
        v[1].as_str().unwrap().parse().unwrap(),
    )
}

fn r(n: i64, d: i64) -> BigRational {
    BigRational::new(BigInt::from(n), BigInt::from(d))
}

fn f(x: &BigRational) -> f64 {
    x.numer().to_string().parse::<f64>().unwrap() / x.denom().to_string().parse::<f64>().unwrap()
}

fn req(rule: &str, comparator: &str, inputs: Value, threshold: Value) -> Value {
    json!({
        "rule": rule,
        "inputs": inputs,
        "requirement": { "comparator": comparator, "threshold": threshold }
    })
}

fn min(rule: &str, inputs: Value, threshold: Value) -> Value {
    req(rule, "ge", inputs, threshold)
}

/// Densities in mm/min and litres per minute per square metre are the same litres per minute per
/// square metre.
#[test]
fn flow_units() {
    let inputs = |d1: Value, flow: &str| {
        json!({
            "design_flow": q(flow, "l/min"),
            "design_area.1.density": d1,
            "design_area.1.area": q("150", "m2"),
        })
    };
    for density in [
        q("6", "mm/min"),
        q("6", "l/min/m2"),
        q("6", "l/(min.m2)"),
        q("0,1", "l/s/m2").clone(),
    ] {
        let out = eval(min("sprinkler_design_flow", inputs(density, "900"), q("0", "l/min")));
        assert_eq!(out["state"], "satisfied", "{out}");
        // 900 l/min is 15/1000 m3/s = 3/200.
        assert_eq!(rat(&out["value"]), r(3, 200));
    }
}

/// A design area of 150 m2 at 6 mm/min (900 l/min), and a hose allowance of 250 l/min: 1150 l/min.
fn design(flow: &str) -> Value {
    json!({
        "design_flow": q(flow, "l/min"),
        "design_area.1.density": q("6", "mm/min"),
        "design_area.1.area": q("150", "m2"),
        "allowance.1": q("250", "l/min"),
    })
}

#[test]
fn design_flow_with_a_reserve() {
    // An absolute reserve of 30 l/min: 1180 l/min.
    let out = eval(min("sprinkler_design_flow", design("1200"), q("30", "l/min")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(1180, 60_000));
    assert_eq!(out["value"]["unit"], "m3/s");
    let out = eval(min("sprinkler_design_flow", design("1170"), q("30", "l/min")));
    assert_eq!(out["state"], "violated", "{out}");
    // A relative reserve of 5 %: 1207.5 l/min.
    let out = eval(min("sprinkler_design_flow", design("1210"), q("5", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(12075, 600_000));
    let out = eval(min("sprinkler_design_flow", design("1200"), q("5", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    // The demand itself: 1150 against 1150 holds for "ge", not for "gt".
    let out = eval(min("sprinkler_design_flow", design("1150"), q("0", "l/min")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = eval(req("sprinkler_design_flow", "gt", design("1150"), q("0", "l/min")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn design_flow_over_several_areas() {
    // 5 mm/min on 100 m2 and 7.5 l/min/m2 on 20 m2: 500 + 150 = 650 l/min, no allowance.
    let inputs = |flow: &str| {
        json!({
            "design_flow": q(flow, "l/min"),
            "design_area.1.density": q("5", "mm/min"),
            "design_area.1.area": q("100", "m2"),
            "design_area.2.density": q("7,5", "l/min/m2"),
            "design_area.2.area": q("20", "m2"),
        })
    };
    let out = eval(min("sprinkler_design_flow", inputs("650"), q("0", "l/min")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = eval(min("sprinkler_design_flow", inputs("649"), q("0", "l/min")));
    assert_eq!(out["state"], "violated", "{out}");
}

/// K = 80 l/min/bar^0.5 at 0.5 bar: 56.5685 l/min.
fn head(k: &str, unit: &str, pressure: Value) -> Value {
    json!({ "k_factor": q(k, unit), "pressure": pressure })
}

#[test]
fn head_discharge_by_squaring() {
    let at = |threshold: &str, comparator: &str| {
        eval(req(
            "head_discharge",
            comparator,
            head("80", "l/min/bar^0.5", q("0,5", "bar")),
            q(threshold, "l/min"),
        ))
    };
    let out = at("56", "ge");
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = at("57", "ge");
    assert_eq!(out["state"], "violated", "{out}");
    // The discharge shown is rounded down to 12 decimals, in m3/s: 56.568542494923804 / 60000.
    let shown = rat(&out["value"]);
    let scale = BigInt::from(10u64).pow(12);
    assert_eq!(shown.denom().clone() % &scale, BigInt::from(0));
    let (n, d) = (shown.numer().clone(), shown.denom().clone());
    // (n / d)^2 <= K^2 P / 60000^2 < ((n + 1/10^12) / d)^2, with K^2 P = 6400 x 0.5 = 3200.
    let true_sq = r(3200, 60_000 * 60_000);
    assert!(shown.clone() * shown.clone() <= true_sq);
    let above = shown.clone() + BigRational::new(BigInt::from(1), scale);
    assert!(above.clone() * above > true_sq);
    assert!((f(&shown) - 80.0 * 0.5_f64.sqrt() / 60_000.0).abs() < 1e-12, "{n}/{d}");
    assert_eq!(out["effective_bound"]["unit"], "m3/s");
    assert_eq!(rat(&out["effective_bound"]), r(57, 60_000));
    // Exactly the threshold: K 80 at 1 bar is 80 l/min, "ge" holds and "gt" fails.
    let exact = |comparator: &str, pressure: Value| {
        eval(req(
            "head_discharge",
            comparator,
            head("80", "l/min/bar^0.5", pressure),
            q("80", "l/min"),
        ))
    };
    assert_eq!(exact("ge", q("1", "bar"))["state"], "satisfied");
    assert_eq!(exact("gt", q("100", "kPa"))["state"], "violated");
    assert_eq!(exact("ge", q("99,999", "kPa"))["state"], "violated");
    // The shown discharge of a perfect square is exact: 80 l/min is 80 / 60000 m3/s, whose twelve
    // decimals are 0.001333333333 rounded down, never up.
    let out = exact("ge", q("1", "bar"));
    assert_eq!(rat(&out["value"]), r(1_333_333_333, 1_000_000_000_000));
    // Written another way, the K factor reads the same.
    for unit in [
        "l/min/bar0.5",
        "l/min/bar^0.5",
        "l/min/bar\u{00bd}",
        "L/min/\u{221a}bar",
        "l/min/bar^0,5",
    ] {
        let out = eval(req(
            "head_discharge",
            "ge",
            head("80", unit, q("1", "bar")),
            q("80", "l/min"),
        ));
        assert_eq!(out["state"], "satisfied", "{unit}: {out}");
    }
}

#[test]
fn head_discharge_refusals() {
    let run = |inputs: Value, threshold: Value| {
        eval(min("head_discharge", inputs, threshold))["reason"].clone()
    };
    let ok = head("80", "l/min/bar^0.5", q("1", "bar"));
    assert_eq!(run(ok.clone(), q("10", "%")), "relative_threshold_not_supported");
    assert_eq!(
        run(head("0", "l/min/bar^0.5", q("1", "bar")), q("80", "l/min")),
        "non_positive_input:k_factor"
    );
    assert_eq!(
        run(head("80", "l/min/bar^0.5", q("0", "bar")), q("80", "l/min")),
        "non_positive_input:pressure"
    );
    assert_eq!(
        run(head("80", "l/min", q("1", "bar")), q("80", "l/min")),
        "dimension_mismatch:k_factor"
    );
    assert_eq!(
        run(head("80", "l/min/bar^0.5", q("1", "m")), q("80", "l/min")),
        "dimension_mismatch:pressure"
    );
    assert_eq!(run(ok.clone(), q("80", "m3")), "dimension_mismatch:threshold");
    // A K factor cannot stand for another quantity.
    let wrong = json!({ "flow": q("80", "l/min/bar^0.5") });
    assert!(eval(min("duct_air_velocity_max", wrong, q("1", "m/s")))["state"] == "not_verifiable");
    let max = req("head_discharge", "le", ok, q("80", "l/min"));
    assert_eq!(eval(max)["reason"], "comparator_not_supported");
}

/// The most remote path: 40 m of pipe at 1200 Pa/m (48000 Pa), a fitting of 0.5 at 4 m/s in water
/// (0.5 x 998 x 16 / 2 = 3992 Pa), the pressure at the most remote head 0.5 bar, a static head of
/// 0.3 bar and a valve set of 0.2 bar: 151 992 Pa. The pressure available is stated.
fn path(available: &str) -> Value {
    json!({
        "available_pressure": q(available, "bar"),
        "density": q("998", "kg/m3"),
        "section.1.loss_per_m": q("1200", "Pa/m"),
        "section.1.length": q("40", "m"),
        "fitting.1.zeta": q("0,5", "1"),
        "fitting.1.velocity": q("4", "m/s"),
        "component.1": q("0,5", "bar"),
        "component.2": q("0,3", "bar"),
        "component.3": q("0,2", "bar"),
    })
}

#[test]
fn pressure_along_the_path() {
    // A reserve of 0.05 bar: 156 992 Pa.
    let out = eval(min("sprinkler_pressure_vs_path", path("1,6"), q("0,05", "bar")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(156_992, 1));
    assert_eq!(rat(&out["value"]), r(160_000, 1));
    let out = eval(min("sprinkler_pressure_vs_path", path("1,55"), q("0,05", "bar")));
    assert_eq!(out["state"], "violated", "{out}");
    // Relative: 151992 x 1.05 = 159591.6.
    let out = eval(min("sprinkler_pressure_vs_path", path("1,6"), q("5", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(1_595_916, 10));
    // The fan rule keeps its own capacity input.
    let mut as_fan = path("1,6");
    let capacity = as_fan.as_object_mut().unwrap().remove("available_pressure").unwrap();
    as_fan["fan_available"] = capacity;
    let out = eval(min("fan_pressure_vs_network", as_fan.clone(), q("0,05", "bar")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // And a rule does not take the other's input name.
    let out = eval(min("sprinkler_pressure_vs_path", as_fan, q("0,05", "bar")));
    assert_eq!(out["state"], "not_verifiable", "{out}");
    // No density without a fitting, none missing with one.
    let mut no_density = path("1,6");
    no_density.as_object_mut().unwrap().remove("density");
    let out = eval(min("sprinkler_pressure_vs_path", no_density, q("0,05", "bar")));
    assert_eq!(out["reason"], "missing_input:density");
    let max = req("sprinkler_pressure_vs_path", "le", path("1,6"), q("0", "bar"));
    assert_eq!(eval(max)["reason"], "comparator_not_supported");
}

#[test]
fn supply_against_demand() {
    let inputs = |supply: &str| json!({ "supply_pressure": q(supply, "bar"), "demand_pressure": q("6,4", "bar") });
    let out = eval(min("water_supply_vs_demand", inputs("7,2"), q("0,5", "bar")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(690_000, 1));
    let out = eval(min("water_supply_vs_demand", inputs("7,2"), q("0,9", "bar")));
    assert_eq!(out["state"], "violated", "{out}");
    // Relative: 6.4 x 1.10 = 7.04.
    let out = eval(min("water_supply_vs_demand", inputs("7,2"), q("10", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(704_000, 1));
    let out = eval(min("water_supply_vs_demand", inputs("7"), q("10", "%")));
    assert_eq!(out["state"], "violated", "{out}");
}

/// 1200 l/min for 90 min: 108 m3.
fn tank(volume: &str, duration: Value) -> Value {
    json!({ "tank_volume": q(volume, "m3"), "flow": q("1200", "l/min"), "duration": duration })
}

#[test]
fn tank_against_flow_times_duration() {
    for duration in [q("90", "min"), q("1,5", "h"), q("5400", "s")] {
        let out = eval(min("tank_volume", tank("108", duration.clone()), q("0", "m3")));
        assert_eq!(out["state"], "satisfied", "{out}");
        assert_eq!(rat(&out["effective_bound"]), r(108, 1));
        assert_eq!(out["value"]["unit"], "m3");
        let out = eval(min("tank_volume", tank("107,9", duration), q("0", "m3")));
        assert_eq!(out["state"], "violated", "{out}");
    }
    // A reserve of 10 %: 118.8 m3; absolute, 10 m3: 118 m3.
    let out = eval(min("tank_volume", tank("120", q("90", "min")), q("10", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(1188, 10));
    let out = eval(min("tank_volume", tank("110", q("90", "min")), q("10", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    let out = eval(min("tank_volume", tank("120", q("90", "min")), q("10", "m3")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // A tank in litres.
    let mut litres = tank("0", q("90", "min"));
    litres["tank_volume"] = q("108000", "l");
    let out = eval(min("tank_volume", litres, q("0", "m3")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // A duration that is no duration.
    let out = eval(min("tank_volume", tank("108", q("90", "m")), q("0", "m3")));
    assert_eq!(out["reason"], "dimension_mismatch:duration");
    let out = eval(min("tank_volume", tank("108", q("0", "min")), q("0", "m3")));
    assert_eq!(out["reason"], "non_positive_input:duration");
}

/// Q = 300 l/min, C = 120, d = 52.5 mm: J = 0.0138282933221 bar/m = 1382.8293 Pa/m.
fn pipe(stated: &str) -> Value {
    json!({
        "flow": q("300", "l/min"),
        "diameter": q("52,5", "mm"),
        "coefficient": q("120", "1"),
        "stated": q(stated, "Pa/m"),
    })
}

fn hw(inputs: Value, threshold: Value) -> Value {
    req("hazen_williams_consistency", "le", inputs, threshold)
}

/// The brackets the engine gives are checked here with integers, independently of the engine:
/// lo^100 C^185 d^487 <= 605000^100 Q^185 <= hi^100 C^185 d^487, with Q in litres per minute, d in
/// millimetres (tenths of millimetres here) and C whole numbers.
fn bracket_holds(out: &Value, flow: u64, tenths: u64, c: u64) -> bool {
    let w = out["witnesses"].as_array().expect("witnesses");
    let (lo, hi) = (pair(&w[0]), pair(&w[1]));
    let big = |x: u64| BigInt::from(x);
    let k = big(c).pow(185) * big(tenths).pow(487);
    let m = big(605_000).pow(100) * big(flow).pow(185) * big(10).pow(487);
    let below = lo.numer().pow(100) * &k <= &m * lo.denom().pow(100);
    let above = &m * hi.denom().pow(100) <= hi.numer().pow(100) * &k;
    below && above && lo < hi
}

#[test]
fn hazen_williams_against_the_stated_loss() {
    // 1380 Pa/m is 2.83 Pa/m below: within 5 Pa/m; 1400 is 17.17 above.
    let out = eval(hw(pipe("1380"), q("5", "Pa/m")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(out["value"]["unit"], "Pa/m");
    let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
    assert!(lo <= r(1_382_830, 1000) && r(1_382_829, 1000) <= hi, "{out}");
    let j = 605_000_f64 * 300_f64.powf(1.85) / (120_f64.powf(1.85) * 52.5_f64.powf(4.87)) * 1e5;
    assert!(f(&lo) <= j * (1.0 + 1e-13) && j * (1.0 - 1e-13) <= f(&hi));
    assert_eq!(out["interval"][0]["unit"], "Pa/m");
    let out = eval(hw(pipe("1400"), q("5", "Pa/m")));
    assert_eq!(out["state"], "violated", "{out}");
    // The deviation shown is the smallest one over the bracket: 17.17 Pa/m.
    assert!((f(&rat(&out["value"])) - (1400.0 - j)).abs() < 1e-6, "{out}");
    // Relative: 17.17 / 1382.83 is 1.24 %.
    let out = eval(hw(pipe("1400"), q("2", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(out["value"]["unit"], "1");
    let out = eval(hw(pipe("1400"), q("1", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    // Strictly below, and a stated loss inside the bracket shows a zero deviation at best.
    let out = eval(req("hazen_williams_consistency", "lt", pipe("1380"), q("2", "Pa/m")));
    assert_eq!(out["state"], "violated", "{out}");
    // Another pipe: 1000 l/min, d = 102.3 mm, C = 120: 497.94 Pa/m.
    let other = json!({
        "flow": q("16,6666666667", "l/s"),
        "diameter": q("0,1023", "m"),
        "coefficient": q("120", "1"),
        "stated": q("500", "Pa/m"),
    });
    let out = eval(hw(other, q("5", "Pa/m")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // A coefficient in percent is the same number divided by 100: 1.2 % is not 120.
    let mut odd = pipe("1380");
    odd["coefficient"] = q("120", "%");
    let out = eval(hw(odd, q("5", "Pa/m")));
    assert_ne!(out["state"], "satisfied", "{out}");
}

#[test]
fn stated_loss_in_bar_mbar_and_kpa_per_metre() {
    // 1380 Pa/m written as 13,8 mbar/m, 0,0138 bar/m and 1,38 kPa/m: the same result.
    for (value, unit) in [("13,8", "mbar/m"), ("0,0138", "bar/m"), ("1,38", "kPa/m")] {
        let mut inputs = pipe("0");
        inputs["stated"] = q(value, unit);
        let out = eval(hw(inputs, q("5", "Pa/m")));
        assert_eq!(out["state"], "satisfied", "{unit}: {out}");
    }
    // A threshold in mbar/m: 1400 Pa/m is 0.17 mbar/m above 1382.83.
    let out = eval(hw(pipe("1400"), q("0,2", "mbar/m")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = eval(hw(pipe("1400"), q("0,1", "mbar/m")));
    assert_eq!(out["state"], "violated", "{out}");
    // A capital M is a mega prefix, never read as milli.
    let mut mega = pipe("0");
    mega["stated"] = q("13,8", "Mbar/m");
    assert_eq!(eval(hw(mega, q("5", "Pa/m")))["state"], "not_verifiable");
    // A space after the M changes nothing: "M bar/m" is still a mega prefix.
    let mut spaced = pipe("0");
    spaced["stated"] = q("13,8", "M bar/m");
    assert_eq!(eval(hw(spaced, q("5", "Pa/m")))["state"], "not_verifiable");
    // A pressure in millibars.
    let inputs = json!({ "supply_pressure": q("7200", "mbar"), "demand_pressure": q("6,4", "bar") });
    let out = eval(min("water_supply_vs_demand", inputs, q("0,5", "bar")));
    assert_eq!(out["state"], "satisfied", "{out}");
}

#[test]
fn hazen_williams_too_close_to_decide() {
    // One litre per minute in a one millimetre pipe with C = 1: J = 605000 bar/m exactly, a
    // rational. A stated loss equal to it, against a threshold of zero, is neither above nor below
    // however thin the bracket: the engine says so rather than guess.
    let exact = json!({
        "flow": q("1", "l/min"),
        "diameter": q("1", "mm"),
        "coefficient": q("1", "1"),
        "stated": q("60500000000", "Pa/m"),
    });
    let out = eval(hw(exact.clone(), q("0", "Pa/m")));
    assert_eq!(out["state"], "not_verifiable", "{out}");
    assert_eq!(out["reason"], "too_close_to_decide");
    // One pascal per metre away, it is decided.
    let mut away = exact;
    away["stated"] = q("60500000001", "Pa/m");
    let out = eval(hw(away, q("0", "Pa/m")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn hazen_williams_refines_to_24_digits() {
    // A stated loss 30 % above the recomputed one, written to 12 decimals, against a relative
    // threshold of 30 %: the deviation is within 1e-14 of the threshold, so the first bracket
    // (12 significant digits) cannot decide and the second (24) must.
    let j = 605_000_f64 * 300_f64.powf(1.85) / (120_f64.powf(1.85) * 52.5_f64.powf(4.87)) * 1e5;
    let out = eval(hw(pipe(&format!("{:.9}", j * 1.3)), q("30", "%")));
    assert!(out["state"] == "satisfied" || out["state"] == "violated", "{out}");
    assert!(bracket_holds(&out, 300, 525, 120), "{out}"); // d = 52.5 mm
    let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
    assert!(f(&(&hi - &lo)) / f(&lo) < 1e-20, "{out}");
}

#[test]
fn hazen_williams_refusals() {
    let run = |inputs: Value| eval(hw(inputs, q("5", "Pa/m")))["reason"].clone();
    let mut zero = pipe("1380");
    zero["flow"] = q("0", "l/min");
    assert_eq!(run(zero), "non_positive_input:flow");
    let mut c = pipe("1380");
    c["coefficient"] = q("0", "1");
    assert_eq!(run(c), "non_positive_input:coefficient");
    let mut d = pipe("1380");
    d["diameter"] = q("0", "mm");
    assert_eq!(run(d), "non_positive_input:diameter");
    let mut unit = pipe("1380");
    unit["coefficient"] = q("120", "m");
    assert_eq!(run(unit), "dimension_mismatch:coefficient");
    let mut stated = pipe("1380");
    stated["stated"] = q("1380", "Pa");
    assert_eq!(run(stated), "dimension_mismatch:stated");
    let mut extra = pipe("1380");
    extra["roughness"] = q("0,045", "mm");
    assert_eq!(run(extra), "unexpected_input:roughness");
    let min = req("hazen_williams_consistency", "ge", pipe("1380"), q("5", "Pa/m"));
    assert_eq!(eval(min)["reason"], "comparator_not_supported");
    // A pipe whose loss is no pipe's: 1e-20 bar per metre.
    let tiny = json!({
        "flow": q("0,000001", "l/min"),
        "diameter": q("999999999999", "mm"),
        "coefficient": q("150", "1"),
        "stated": q("0", "Pa/m"),
    });
    assert_eq!(run(tiny), "out_of_range:result");
}

proptest! {
    /// The bracket of the loss contains the floating point value and passes the integer checks
    /// (bounds stated in whole units so the check above applies exactly).
    #[test]
    fn hazen_williams_bracket_contains_the_value(
        flow in 5u64..3000,
        diameter in 15u64..400,
        c in 60u64..160,
        spread in 1u32..40,
    ) {
        let j = 605_000_f64 * (flow as f64).powf(1.85)
            / ((c as f64).powf(1.85) * (diameter as f64).powf(4.87)) * 1e5;
        // The stated loss is off by some percent, decided with a wide relative threshold.
        let stated = format!("{:.6}", j * (1.0 + f64::from(spread) / 100.0));
        let inputs = json!({
            "flow": q(&flow.to_string(), "l/min"),
            "diameter": q(&diameter.to_string(), "mm"),
            "coefficient": q(&c.to_string(), "1"),
            "stated": q(&stated, "Pa/m"),
        });
        let out = eval(hw(inputs, q("50", "%")));
        prop_assert!(out["state"] == "satisfied" || out["state"] == "violated", "{}", out);
        prop_assert!(bracket_holds(&out, flow, diameter * 10, c), "{}", out);
        let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
        prop_assert!(f(&lo) <= j * (1.0 + 1e-13) && j * (1.0 - 1e-13) <= f(&hi), "{}", out);
        // 12 significant digits: relative width at most 1e-10.
        prop_assert!(f(&(&hi - &lo)) / f(&lo) < 1e-10, "{}", out);
        prop_assert_eq!(out["state"] == "satisfied", f64::from(spread) <= 50.0);
    }

    /// The discharge shown is the greatest n / 10^12 whose square does not exceed the true one.
    #[test]
    fn discharge_is_rounded_down(k in 10u64..400, p in 1u64..2000) {
        let inputs = json!({
            "k_factor": q(&k.to_string(), "l/min/bar^0.5"),
            "pressure": q(&format!("{}", p as f64 / 100.0), "bar"),
        });
        let out = eval(min("head_discharge", inputs, q("1", "l/min")));
        let shown = rat(&out["value"]);
        let scale = BigInt::from(10u64).pow(12);
        let sq = r((k * k * p) as i64, 100 * 60_000 * 60_000);
        prop_assert!(shown.clone() * shown.clone() <= sq);
        let above = shown + BigRational::new(BigInt::from(1), scale);
        prop_assert!(above.clone() * above > sq);
    }
}
