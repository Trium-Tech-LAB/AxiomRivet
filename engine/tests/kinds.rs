//! The generic rule kinds of R20 and the HVAC and smoke control rules of R24, R25, R27 and R29:
//! one worked example satisfied and one violated per rule, the refusals, and properties checked
//! against an independent computation. Every value is fabricated; every expectation is worked out
//! by hand in the comments and restated with `num-rational`, never read from the engine.

use axiomrivet_engine::{evaluate, run_json, Request, State};
use num_bigint::BigInt;
use num_rational::BigRational;
use proptest::prelude::*;
use proptest::test_runner::{Config as ProptestConfig, RngSeed};
use serde_json::{json, Value};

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

/// The state, the value A, the bound B, and the certificate checked as A against B.
fn assert_decided(out: &Value, state: &str, a: BigRational, b: BigRational) {
    assert_eq!(out["state"], state, "{out}");
    assert_eq!(rat(&out["value"]), a, "value of {out}");
    assert_eq!(rat(&out["effective_bound"]), b, "bound of {out}");
    let lhs: BigInt = out["certificate"]["lhs"].as_str().unwrap().parse().unwrap();
    let rhs: BigInt = out["certificate"]["rhs"].as_str().unwrap().parse().unwrap();
    assert_eq!(lhs, a.numer() * b.denom());
    assert_eq!(rhs, b.numer() * a.denom());
    assert_eq!(out["rule_version"], 1);
}

fn assert_not_verifiable(out: &Value, reason: &str) {
    assert_eq!(out["state"], "not_verifiable", "{out}");
    assert_eq!(out["reason"], reason, "{out}");
    assert!(out["certificate"].is_null());
}

fn assert_request_error(request: Value) {
    let (code, out) = {
        let text = request.to_string();
        match run_json(&text) {
            Ok(o) => (0, o),
            Err(e) => (2, e),
        }
    };
    assert_eq!(code, 2, "{out}");
}

// R23: one conversion per unit of the dictionary.

#[test]
fn every_unit_of_the_hvac_dictionary_converts_exactly() {
    // (unit as written, value, expected SI value, SI unit), stated independently of the engine.
    let rows: &[(&str, &str, BigRational, &str)] = &[
        ("pers", "30", r(30, 1), "pers"),
        ("m3", "120", r(120, 1), "m3"),
        ("l", "500", r(1, 2), "m3"),
        ("%", "75", r(3, 4), "1"),
        ("1", "0,5", r(1, 2), "1"),
        ("-", "1,2", r(6, 5), "1"),
        ("m3/h/pers", "36", r(1, 100), "m3/s/pers"),
        ("m3/(h.pers)", "36", r(1, 100), "m3/s/pers"),
        ("l/s/pers", "7", r(7, 1000), "m3/s/pers"),
        ("m3/s/pers", "1", r(1, 1), "m3/s/pers"),
        ("m3/h/m2", "36", r(1, 100), "m3/s/m2"),
        ("m3/(h.m2)", "36", r(1, 100), "m3/s/m2"),
        ("l/s/m2", "2", r(1, 500), "m3/s/m2"),
        ("m3/s/m2", "1", r(1, 1), "m3/s/m2"),
        ("vol/h", "4", r(1, 900), "1/s"),
        ("1/h", "4", r(1, 900), "1/s"),
        ("1/s", "2", r(2, 1), "1/s"),
        ("W/m2", "60", r(60, 1), "W/m2"),
        ("kg/m3", "1,2", r(6, 5), "kg/m3"),
        ("J/(kg.K)", "1006", r(1006, 1), "J/(kg.K)"),
        ("J/(kg·K)", "1006", r(1006, 1), "J/(kg.K)"),
        ("J/kg/K", "1006", r(1006, 1), "J/(kg.K)"),
        ("kJ/(kg.K)", "4,186", r(4186, 1), "J/(kg.K)"),
        ("kJ/kg/K", "4,186", r(4186, 1), "J/(kg.K)"),
        ("K", "293,15", r(29315, 100), "K"),
        ("°C", "20", r(29315, 100), "K"),
        ("°C", "-7", r(26615, 100), "K"),
        ("°C", "\u{2212}7", r(26615, 100), "K"),
        ("degC", "0", r(27315, 100), "K"),
        ("Pa/m", "1,2", r(6, 5), "Pa/m"),
    ];
    for (unit, value, expected, si) in rows {
        let out = eval(req(
            "threshold",
            json!({ "value": q(value, unit) }),
            "ge",
            q("0", si_written(si)),
        ));
        assert_ne!(out["state"], "not_verifiable", "{unit}: {out}");
        assert_eq!(rat(&out["value"]), *expected, "{unit}");
        assert_eq!(out["value"]["unit"], *si, "{unit}");
    }
}

// R49: one conversion per unit of the electrical power dictionary.

#[test]
fn every_unit_of_the_electrical_dictionary_converts_exactly() {
    // (unit as written, value, expected SI value, SI unit), stated independently of the engine.
    let rows: &[(&str, &str, BigRational, &str)] = &[
        ("A", "32", r(32, 1), "A"),
        ("kA", "6", r(6000, 1), "A"),
        ("mA", "30", r(3, 100), "A"),
        ("V", "230", r(230, 1), "V"),
        ("kV", "20", r(20000, 1), "V"),
        ("VA", "500", r(500, 1), "VA"),
        ("kVA", "630", r(630000, 1), "VA"),
        ("lx", "300", r(300, 1), "lx"),
        ("lux", "500", r(500, 1), "lx"),
        // A cross-section is an area, a cable length a length.
        ("mm2", "2,5", r(1, 400_000), "m2"),
        ("mm²", "16", r(1, 62_500), "m2"),
    ];
    for (unit, value, expected, si) in rows {
        let out = eval(req(
            "threshold",
            json!({ "value": q(value, unit) }),
            "ge",
            q("0", si_written(si)),
        ));
        assert_ne!(out["state"], "not_verifiable", "{unit}: {out}");
        assert_eq!(rat(&out["value"]), *expected, "{unit}");
        assert_eq!(out["value"]["unit"], *si, "{unit}");
    }
}

#[test]
fn apparent_and_active_power_are_never_compared() {
    // 100 kVA against a 50 kW threshold: no power factor is assumed, the dimensions differ.
    let out = eval(req(
        "threshold",
        json!({ "value": q("100", "kVA") }),
        "ge",
        q("50", "kW"),
    ));
    assert_eq!(out["state"], "not_verifiable", "{out}");
}

/// A unit of the same dimension, as written, for the zero threshold of the conversion test.
fn si_written(si: &str) -> &str {
    match si {
        "J/(kg.K)" => "J/kg/K",
        other => other,
    }
}

#[test]
fn temperatures_below_absolute_zero_or_signed_kelvin_are_refused() {
    let out = eval(req(
        "threshold",
        json!({ "value": q("-300", "°C") }),
        "ge",
        q("0", "K"),
    ));
    assert_not_verifiable(&out, "below_absolute_zero:value");
    let out = eval(req(
        "threshold",
        json!({ "value": q("-5", "K") }),
        "ge",
        q("0", "K"),
    ));
    assert_not_verifiable(&out, "invalid_value:value");
    // A minus sign is refused on any other unit.
    let out = eval(req(
        "threshold",
        json!({ "value": q("-5", "Pa") }),
        "ge",
        q("0", "Pa"),
    ));
    assert_not_verifiable(&out, "invalid_value:value");
}

#[test]
fn a_tolerance_in_degrees_celsius_is_a_difference_not_a_temperature() {
    // Expert review: read as a temperature, a tolerance of 0 °C added 273.15 K to the bound.
    let tol = |value: &str, t: &str, cmp: &str, tolerance: Value| {
        let mut request = req(
            "threshold",
            json!({ "value": q(value, "°C") }),
            cmp,
            q(t, "°C"),
        );
        request["requirement"]["tolerance"] = tolerance;
        eval(request)
    };
    let out = tol("200", "20", "le", q("0", "°C"));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(29315, 100));
    let out = tol("5", "20", "ge", q("2", "°C"));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(29115, 100));
    // 21 °C at most 20 °C with a tolerance of 2 K: the bound is 22 °C.
    let out = tol("21", "20", "le", q("2", "K"));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = tol("21", "20", "le", q("2", "°C"));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["tolerance"]), r(2, 1));
    let mut kelvin = req(
        "threshold",
        json!({ "value": q("500", "K") }),
        "le",
        q("20", "°C"),
    );
    kelvin["requirement"]["tolerance"] = q("0", "°C");
    assert_eq!(eval(kelvin)["state"], "violated");
    let out = tol("21", "20", "le", q("-2", "°C"));
    assert_not_verifiable(&out, "invalid_value:tolerance");
    let mut pressure = req(
        "threshold",
        json!({ "value": q("5", "Pa") }),
        "le",
        q("20", "Pa"),
    );
    pressure["requirement"]["tolerance"] = q("1", "°C");
    assert_not_verifiable(&eval(pressure), "dimension_mismatch:tolerance");
}

// R20 ratio_min / ratio_max, applied by R24 (flow per occupant, per area, air changes) and R27
// (make-up air against extraction, extraction rate per area).

#[test]
fn flow_per_occupant_on_the_boundary_holds_for_ge_and_fails_for_gt() {
    // 750 m3/h for 30 occupants = 25 m3/h/pers = 1/144 m3/s/pers, against 25 m3/h/pers.
    let inputs = json!({ "numerator": q("750", "m3/h"), "denominator": q("30", "pers") });
    let out = eval(req("ratio_min", inputs.clone(), "ge", q("25", "m3/h/pers")));
    assert_decided(&out, "satisfied", r(1, 144), r(1, 144));
    let out = eval(req("ratio_min", inputs, "gt", q("25", "m3/h/pers")));
    assert_decided(&out, "violated", r(1, 144), r(1, 144));
}

#[test]
fn flow_per_occupant_under_the_minimum_is_violated() {
    // 750 m3/h for 32 occupants = 23.4375 m3/h/pers < 25.
    let inputs = json!({ "numerator": q("750", "m3/h"), "denominator": q("32", "pers") });
    let out = eval(req("ratio_min", inputs, "ge", q("25", "m3/h/pers")));
    assert_decided(&out, "violated", r(750, 3600 * 32), r(25, 3600));
}

#[test]
fn air_change_rate_is_flow_over_volume() {
    // 360 m3/h in 120 m3 = 3 vol/h, against a minimum of 4 vol/h and a maximum of 4 vol/h.
    let inputs = json!({ "numerator": q("360", "m3/h"), "denominator": q("120", "m3") });
    let out = eval(req("ratio_min", inputs.clone(), "ge", q("4", "vol/h")));
    assert_decided(&out, "violated", r(1, 1200), r(1, 900));
    let out = eval(req("ratio_max", inputs, "le", q("4", "vol/h")));
    assert_decided(&out, "satisfied", r(1, 1200), r(1, 900));
}

#[test]
fn make_up_air_against_extraction_is_a_dimensionless_ratio() {
    // 6 m3/s of make-up air for 10 m3/s extracted: 0.6, against a maximum of 60 %.
    let ok = json!({ "numerator": q("6", "m3/s"), "denominator": q("10", "m3/s") });
    let out = eval(req("ratio_max", ok, "le", q("60", "%")));
    assert_decided(&out, "satisfied", r(3, 5), r(3, 5));
    let over = json!({ "numerator": q("6,5", "m3/s"), "denominator": q("10", "m3/s") });
    let out = eval(req("ratio_max", over, "le", q("60", "%")));
    assert_decided(&out, "violated", r(13, 20), r(3, 5));
}

#[test]
fn ratio_refuses_a_quotient_outside_its_table_and_a_zero_denominator() {
    let mixed = json!({ "numerator": q("6", "m3/s"), "denominator": q("10", "kW") });
    let out = eval(req("ratio_min", mixed, "ge", q("1", "%")));
    assert_not_verifiable(&out, "dimension_mismatch:denominator");
    let wrong_threshold = json!({ "numerator": q("750", "m3/h"), "denominator": q("30", "pers") });
    let out = eval(req("ratio_min", wrong_threshold, "ge", q("25", "m3/h/m2")));
    assert_not_verifiable(&out, "dimension_mismatch:threshold");
    let zero = json!({ "numerator": q("750", "m3/h"), "denominator": q("0", "pers") });
    let out = eval(req("ratio_min", zero, "ge", q("25", "m3/h/pers")));
    assert_not_verifiable(&out, "non_positive_input:denominator");
    let temperatures = json!({ "numerator": q("20", "°C"), "denominator": q("10", "°C") });
    let out = eval(req("ratio_min", temperatures, "ge", q("1", "%")));
    assert_not_verifiable(&out, "dimension_mismatch:denominator");
}

#[test]
fn ratio_min_takes_only_a_minimum_and_ratio_max_only_a_maximum() {
    let inputs = json!({ "numerator": q("750", "m3/h"), "denominator": q("30", "pers") });
    let out = eval(req("ratio_min", inputs.clone(), "le", q("25", "m3/h/pers")));
    assert_not_verifiable(&out, "comparator_not_supported");
    let out = eval(req("ratio_max", inputs, "ge", q("25", "m3/h/pers")));
    assert_not_verifiable(&out, "comparator_not_supported");
}

// R20 sum_balance: a network balance (R24), and a balancing report, one measured flow against
// its design flow (R24, with the tolerance of R3 as its threshold).

#[test]
fn network_balance_within_five_percent_is_satisfied() {
    // 100 + 150 + 250 l/s = 0.5 m3/s against a unit of 0.5 m3/s: A = 0, B = 5 % x 0.5.
    let inputs = json!({
        "part.1": q("100", "l/s"), "part.2": q("150", "l/s"), "part.3": q("250", "l/s"),
        "total": q("0,5", "m3/s")
    });
    let out = eval(req("sum_balance", inputs, "le", q("5", "%")));
    assert_decided(&out, "satisfied", r(0, 1), r(1, 40));
}

#[test]
fn network_balance_off_by_fifty_litres_is_violated_in_percent_and_in_flow() {
    // 100 + 150 + 200 = 450 l/s against 500 l/s: A = 0.05 m3/s.
    let inputs = json!({
        "part.1": q("100", "l/s"), "part.2": q("150", "l/s"), "part.3": q("200", "l/s"),
        "total": q("0,5", "m3/s")
    });
    let out = eval(req("sum_balance", inputs.clone(), "le", q("5", "%")));
    assert_decided(&out, "violated", r(1, 20), r(1, 40));
    let out = eval(req("sum_balance", inputs, "le", q("30", "l/s")));
    assert_decided(&out, "violated", r(1, 20), r(3, 100));
}

#[test]
fn balancing_report_measured_flow_within_ten_percent_of_design() {
    // Measured 920 m3/h against a design of 1000 m3/h: A = 80 m3/h, B = 100 m3/h.
    let ok = json!({ "part.1": q("920", "m3/h"), "total": q("1000", "m3/h") });
    let out = eval(req("sum_balance", ok, "le", q("10", "%")));
    assert_decided(&out, "satisfied", r(80, 3600), r(100, 3600));
    let low = json!({ "part.1": q("880", "m3/h"), "total": q("1000", "m3/h") });
    let out = eval(req("sum_balance", low, "le", q("10", "%")));
    assert_decided(&out, "violated", r(120, 3600), r(100, 3600));
}

#[test]
fn list_inputs_are_numbered_from_one_without_gaps() {
    let gap = json!({ "part.1": q("1", "l/s"), "part.3": q("1", "l/s"), "total": q("2", "l/s") });
    let out = eval(req("sum_balance", gap, "le", q("5", "%")));
    assert_not_verifiable(&out, "list_not_contiguous:part");
    let none = json!({ "total": q("2", "l/s") });
    let out = eval(req("sum_balance", none, "le", q("5", "%")));
    assert_not_verifiable(&out, "missing_input:part.1");
    let zero_index = json!({ "part.01": q("1", "l/s"), "total": q("2", "l/s") });
    let out = eval(req("sum_balance", zero_index, "le", q("5", "%")));
    assert_not_verifiable(&out, "unexpected_input:part.01");
    let mixed = json!({ "part.1": q("1", "l/s"), "part.2": q("1", "kW"), "total": q("2", "l/s") });
    let out = eval(req("sum_balance", mixed, "le", q("5", "%")));
    assert_not_verifiable(&out, "dimension_mismatch:part.2");
    let mut many = serde_json::Map::new();
    for i in 1..=101 {
        many.insert(format!("part.{i}"), q("1", "l/s"));
    }
    many.insert("total".into(), q("101", "l/s"));
    let out = eval(req("sum_balance", Value::Object(many), "le", q("5", "%")));
    assert_not_verifiable(&out, "too_many_items:part");
}

#[test]
fn sum_balance_takes_only_a_maximum_and_refuses_a_tolerance() {
    let inputs = json!({ "part.1": q("920", "m3/h"), "total": q("1000", "m3/h") });
    let out = eval(req("sum_balance", inputs.clone(), "ge", q("10", "%")));
    assert_not_verifiable(&out, "comparator_not_supported");
    let mut request = req("sum_balance", inputs.clone(), "le", q("10", "%"));
    request["requirement"]["tolerance"] = q("1", "%");
    assert_not_verifiable(&eval(request), "tolerance_not_supported");
    let mut request = req("sum_balance", inputs, "le", q("10", "%"));
    request["requirement"]["tolerance"] = q("0", "%");
    assert_eq!(eval(request)["state"], "satisfied");
}

// R24 supply and extract per zone, with the required over- or under-pressure.

#[test]
fn overpressure_of_ten_percent_over_extract_is_satisfied() {
    // Supply 1000 + 500 = 1500 m3/h, extract 1200 m3/h: B = 1200 x 1.1 = 1320 m3/h.
    let inputs = json!({
        "supply.1": q("1000", "m3/h"), "supply.2": q("500", "m3/h"), "extract.1": q("1200", "m3/h")
    });
    let out = eval(req(
        "supply_extract_overpressure",
        inputs.clone(),
        "ge",
        q("10", "%"),
    ));
    assert_decided(&out, "satisfied", r(1500, 3600), r(1320, 3600));
    // 30 %: B = 1560 m3/h.
    let out = eval(req(
        "supply_extract_overpressure",
        inputs,
        "ge",
        q("30", "%"),
    ));
    assert_decided(&out, "violated", r(1500, 3600), r(1560, 3600));
}

#[test]
fn underpressure_takes_extract_against_supply_plus_a_flow_margin() {
    // Extract 1200 m3/h against supply 1000 m3/h + 100 m3/h.
    let inputs = json!({ "supply.1": q("1000", "m3/h"), "extract.1": q("1200", "m3/h") });
    let out = eval(req(
        "supply_extract_underpressure",
        inputs.clone(),
        "ge",
        q("100", "m3/h"),
    ));
    assert_decided(&out, "satisfied", r(1200, 3600), r(1100, 3600));
    // The same zone has no overpressure at all.
    let out = eval(req(
        "supply_extract_overpressure",
        inputs,
        "ge",
        q("0", "m3/h"),
    ));
    assert_decided(&out, "violated", r(1000, 3600), r(1200, 3600));
}

#[test]
fn a_relative_margin_on_a_zero_side_is_refused() {
    // Expert review: 0 >= 0 x 1.1 is true and says nothing about an overpressure.
    let zero = json!({ "supply.1": q("0", "m3/h"), "extract.1": q("0", "m3/h") });
    let out = eval(req(
        "supply_extract_overpressure",
        zero.clone(),
        "ge",
        q("10", "%"),
    ));
    assert_not_verifiable(&out, "non_positive_input:extract");
    let out = eval(req(
        "supply_extract_underpressure",
        zero.clone(),
        "ge",
        q("10", "%"),
    ));
    assert_not_verifiable(&out, "non_positive_input:supply");
    // An absolute margin on zero is still a plain comparison.
    let out = eval(req(
        "supply_extract_overpressure",
        zero,
        "ge",
        q("0", "m3/h"),
    ));
    assert_decided(&out, "satisfied", r(0, 1), r(0, 1));
}

// R29 heat losses and gains against installed power.

#[test]
fn installed_power_against_load_with_a_ten_percent_margin() {
    // Installed 2 kW + 1.5 kW = 3500 W, load 3000 W x 1.1 = 3300 W.
    let ok = json!({
        "installed.1": q("2", "kW"), "installed.2": q("1,5", "kW"), "load.1": q("3000", "W")
    });
    let out = eval(req("installed_power_vs_load", ok, "ge", q("10", "%")));
    assert_decided(&out, "satisfied", r(3500, 1), r(3300, 1));
    // Load 3300 W: B = 3630 W.
    let short = json!({
        "installed.1": q("2", "kW"), "installed.2": q("1,5", "kW"), "load.1": q("3300", "W")
    });
    let out = eval(req("installed_power_vs_load", short, "ge", q("10", "%")));
    assert_decided(&out, "violated", r(3500, 1), r(3630, 1));
}

// R25 pressure drops of the index circuit against the fan's available pressure.

fn network(fan: &str) -> Value {
    json!({
        "fan_available": q(fan, "Pa"),
        "density": q("1,2", "kg/m3"),
        "section.1.loss_per_m": q("1,2", "Pa/m"), "section.1.length": q("25", "m"),
        "section.2.loss_per_m": q("0,8", "Pa/m"), "section.2.length": q("40", "m"),
        "fitting.1.zeta": q("0,5", "1"), "fitting.1.velocity": q("5", "m/s"),
        "fitting.2.zeta": q("1,2", "1"), "fitting.2.velocity": q("4", "m/s"),
        "component.1": q("150", "Pa"), "component.2": q("30", "Pa")
    })
}

#[test]
fn fan_pressure_covers_the_index_circuit_with_a_margin() {
    // 1.2 x 25 + 0.8 x 40 = 62 Pa; 0.5 x 1.2 x 25 / 2 = 7.5 Pa; 1.2 x 1.2 x 16 / 2 = 11.52 Pa;
    // 150 + 30 Pa: 261.02 Pa, times 1.1 = 287.122 Pa.
    let out = eval(req(
        "fan_pressure_vs_network",
        network("400"),
        "ge",
        q("10", "%"),
    ));
    assert_decided(&out, "satisfied", r(400, 1), r(287_122, 1000));
    let out = eval(req(
        "fan_pressure_vs_network",
        network("280"),
        "ge",
        q("10", "%"),
    ));
    assert_decided(&out, "violated", r(280, 1), r(287_122, 1000));
}

#[test]
fn fan_network_needs_a_density_only_with_fittings() {
    let only_sections = json!({
        "fan_available": q("100", "Pa"),
        "section.1.loss_per_m": q("1", "Pa/m"), "section.1.length": q("50", "m")
    });
    let out = eval(req(
        "fan_pressure_vs_network",
        only_sections.clone(),
        "ge",
        q("0", "Pa"),
    ));
    assert_decided(&out, "satisfied", r(100, 1), r(50, 1));
    let mut with_density = only_sections;
    with_density["density"] = q("1,2", "kg/m3");
    let out = eval(req(
        "fan_pressure_vs_network",
        with_density,
        "ge",
        q("0", "Pa"),
    ));
    assert_not_verifiable(&out, "unexpected_input:density");
    let mut no_density = network("400");
    no_density.as_object_mut().unwrap().remove("density");
    let out = eval(req(
        "fan_pressure_vs_network",
        no_density,
        "ge",
        q("10", "%"),
    ));
    assert_not_verifiable(&out, "missing_input:density");
    let half_section = json!({ "fan_available": q("100", "Pa"), "section.1.length": q("50", "m") });
    let out = eval(req(
        "fan_pressure_vs_network",
        half_section,
        "ge",
        q("0", "Pa"),
    ));
    assert_not_verifiable(&out, "missing_input:section.1.loss_per_m");
    let unknown_field = json!({ "fan_available": q("100", "Pa"), "section.1.zeta": q("1", "1") });
    let out = eval(req(
        "fan_pressure_vs_network",
        unknown_field,
        "ge",
        q("0", "Pa"),
    ));
    assert_not_verifiable(&out, "unexpected_input:section.1.zeta");
}

// R20 stated_result_consistency: a stated velocity (R24), a coil power (R24), a water flow (R29).

#[test]
fn stated_duct_velocity_recomputed_from_flow_and_section() {
    // 2000 m3/h in 0.2 m2 = 25/9 m/s; stated 2.78 m/s: A = |2.78 - 25/9| = 1/450.
    let ok =
        json!({ "flow": q("2000", "m3/h"), "area": q("0,2", "m2"), "stated": q("2,78", "m/s") });
    let out = eval(req("stated_duct_velocity", ok, "le", q("0,01", "m/s")));
    assert_decided(&out, "satisfied", r(1, 450), r(1, 100));
    assert_eq!(rat(&out["computed"]), r(25, 9));
    let wrong =
        json!({ "flow": q("2000", "m3/h"), "area": q("0,2", "m2"), "stated": q("3,1", "m/s") });
    let out = eval(req("stated_duct_velocity", wrong, "le", q("1", "%")));
    // A = 3.1 - 25/9 = 29/90; B = 1 % x 25/9 = 1/36.
    assert_decided(&out, "violated", r(29, 90), r(1, 36));
}

fn coil(stated: &str) -> Value {
    json!({
        "flow": q("3600", "m3/h"), "density": q("1,2", "kg/m3"),
        "heat_capacity": q("1006", "J/(kg.K)"),
        "temperature_in": q("-5", "°C"), "temperature_out": q("18", "°C"),
        "stated": q(stated, "kW")
    })
}

#[test]
fn coil_power_recomputed_from_flow_and_temperatures() {
    // 1.2 x 1006 x 1 m3/s x 23 K = 27765.6 W; stated 27.8 kW: A = 34.4 W; B = 2 % = 555.312 W.
    let out = eval(req(
        "coil_power_consistency",
        coil("27,8"),
        "le",
        q("2", "%"),
    ));
    assert_decided(&out, "satisfied", r(344, 10), r(555_312, 1000));
    assert_eq!(rat(&out["computed"]), r(277_656, 10));
    // Stated 30 kW: A = 2234.4 W.
    let out = eval(req("coil_power_consistency", coil("30"), "le", q("2", "%")));
    assert_decided(&out, "violated", r(22344, 10), r(555_312, 1000));
}

fn water(stated: &str, supply: &str, ret: &str) -> Value {
    json!({
        "power": q("20", "kW"), "density": q("1000", "kg/m3"),
        "heat_capacity": q("4,186", "kJ/(kg.K)"),
        "temperature_supply": q(supply, "°C"), "temperature_return": q(ret, "°C"),
        "stated": q(stated, "m3/h")
    })
}

#[test]
fn water_flow_recomputed_from_power_and_temperature_difference() {
    // 20000 / (1000 x 4186 x 10) = 1/2093 m3/s, about 1.720 m3/h.
    let computed = r(1, 2093);
    let stated = r(172, 360_000);
    let out = eval(req(
        "water_flow_consistency",
        water("1,72", "45", "35"),
        "le",
        q("3", "%"),
    ));
    let a = if stated > computed {
        &stated - &computed
    } else {
        &computed - &stated
    };
    assert_decided(&out, "satisfied", a, r(3, 100) * &computed);
    assert_eq!(rat(&out["computed"]), computed.clone());
    let out = eval(req(
        "water_flow_consistency",
        water("2", "45", "35"),
        "le",
        q("3", "%"),
    ));
    assert_decided(
        &out,
        "violated",
        r(2, 3600) - &computed,
        r(3, 100) * &computed,
    );
    let out = eval(req(
        "water_flow_consistency",
        water("2", "40", "40"),
        "le",
        q("3", "%"),
    ));
    assert_not_verifiable(&out, "zero_temperature_difference");
}

// R24 heat recovery efficiency.

#[test]
fn heat_recovery_efficiency_is_a_ratio_of_temperature_differences() {
    // Outdoor -7 °C, extract 20 °C, supply after recovery 13.6 °C: 20.6 / 27 = 103/135.
    let inputs = json!({
        "temperature_outdoor": q("-7", "°C"), "temperature_extract": q("20", "°C"),
        "temperature_supply": q("13,6", "°C")
    });
    let out = eval(req(
        "heat_recovery_efficiency",
        inputs.clone(),
        "ge",
        q("75", "%"),
    ));
    assert_decided(&out, "satisfied", r(103, 135), r(3, 4));
    let out = eval(req("heat_recovery_efficiency", inputs, "ge", q("80", "%")));
    assert_decided(&out, "violated", r(103, 135), r(4, 5));
    // Expert review: a supply outside [outdoor, extract] is not an efficiency (-20 % or 140 %).
    for supply in ["-10", "30"] {
        let outside = json!({
            "temperature_outdoor": q("-5", "°C"), "temperature_extract": q("20", "°C"),
            "temperature_supply": q(supply, "°C")
        });
        let out = eval(req("heat_recovery_efficiency", outside, "ge", q("15", "%")));
        assert_not_verifiable(&out, "temperature_outside_range:temperature_supply");
    }
    // Supply at the extract temperature: 100 %, allowed.
    let full = json!({
        "temperature_outdoor": q("-5", "°C"), "temperature_extract": q("20", "°C"),
        "temperature_supply": q("20", "°C")
    });
    let out = eval(req("heat_recovery_efficiency", full, "le", q("100", "%")));
    assert_decided(&out, "satisfied", r(1, 1), r(1, 1));
    let flat = json!({
        "temperature_outdoor": q("20", "°C"), "temperature_extract": q("293,15", "K"),
        "temperature_supply": q("20", "°C")
    });
    let out = eval(req("heat_recovery_efficiency", flat, "ge", q("75", "%")));
    assert_not_verifiable(&out, "zero_temperature_difference");
}

// R20 classification_match, applied by R27 to smoke fans and dampers.

fn classes(stated: Value, required: Value, validated: bool) -> Value {
    json!({
        "rule": "classification_match",
        "stated_class": stated,
        "requirement": {
            "comparator": "ge",
            "required_class": required,
            "scales": [["F200", "F300", "F400", "F600"], ["30", "60", "90", "120"]],
            "scales_validated": validated
        }
    })
}

#[test]
fn a_class_reaching_every_component_is_satisfied() {
    let out = eval(classes(
        json!(["F 400", "120"]),
        json!(["F300", "60"]),
        true,
    ));
    assert_decided(&out, "satisfied", r(2, 1), r(2, 1));
    assert_eq!(out["ranks"], json!([[2, 1], [3, 1]]));
}

#[test]
fn a_class_short_on_one_component_is_violated() {
    let out = eval(classes(json!(["F400", "30"]), json!(["F300", "60"]), true));
    assert_decided(&out, "violated", r(1, 1), r(2, 1));
    assert_eq!(out["ranks"], json!([[2, 1], [0, 1]]));
}

#[test]
fn a_class_outside_its_scale_or_an_unvalidated_scale_is_not_verifiable() {
    let out = eval(classes(json!(["F842", "120"]), json!(["F300", "60"]), true));
    assert_not_verifiable(&out, "class_not_in_scale:stated.1");
    let out = eval(classes(json!(["F400", "120"]), json!(["F300", "45"]), true));
    assert_not_verifiable(&out, "class_not_in_scale:required.2");
    let out = eval(classes(
        json!(["F400", "120"]),
        json!(["F300", "60"]),
        false,
    ));
    assert_not_verifiable(&out, "scale_not_validated");
    let out = eval(classes(json!(["F400"]), json!(["F300", "60"]), true));
    assert_not_verifiable(&out, "class_components_mismatch");
    let mut le = classes(json!(["F400", "120"]), json!(["F300", "60"]), true);
    le["requirement"]["comparator"] = json!("le");
    assert_not_verifiable(&eval(le), "comparator_not_supported");
    let mut duplicate = classes(json!(["F400", "120"]), json!(["F300", "60"]), true);
    duplicate["requirement"]["scales"][0] = json!(["F200", "f 200"]);
    assert_not_verifiable(&eval(duplicate), "invalid_scale:1");
}

#[test]
fn classes_and_thresholds_are_not_mixed() {
    let mut with_threshold = classes(json!(["F400", "120"]), json!(["F300", "60"]), true);
    with_threshold["requirement"]["threshold"] = q("1", "1");
    assert_request_error(with_threshold);
    let mut duct_with_class = json!({
        "rule": "duct_air_velocity_max",
        "inputs": { "flow": q("2000", "m3/h"), "area": q("0,2", "m2") },
        "requirement": { "comparator": "le", "threshold": q("3", "m/s") }
    });
    duct_with_class["stated_class"] = json!(["F400"]);
    assert_request_error(duct_with_class);
    assert_request_error(json!({
        "rule": "ratio_min",
        "inputs": { "numerator": q("1", "m3/s"), "denominator": q("1", "pers") },
        "requirement": { "comparator": "ge" }
    }));
}

#[test]
fn every_new_rule_is_listed_once_with_version_one() {
    let rules = axiomrivet_engine::rules();
    for id in [
        "ratio_min",
        "ratio_max",
        "sum_balance",
        "supply_extract_overpressure",
        "supply_extract_underpressure",
        "fan_pressure_vs_network",
        "installed_power_vs_load",
        "stated_duct_velocity",
        "coil_power_consistency",
        "water_flow_consistency",
        "heat_recovery_efficiency",
        "classification_match",
    ] {
        assert_eq!(rules.iter().filter(|(r, _)| *r == id).count(), 1, "{id}");
        assert!(rules.contains(&(id, 1)), "{id}");
    }
    assert!(rules.contains(&("pipe_water_velocity_max", 3)));
}

// Properties: A and B recomputed independently, the state follows the exact order.

fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 256,
        rng_seed: RngSeed::Fixed(0x43_56_43_44),
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

fn holds(cmp: &str, a: &BigRational, b: &BigRational) -> bool {
    match cmp {
        "le" => a <= b,
        "lt" => a < b,
        "ge" => a >= b,
        _ => a > b,
    }
}

fn check(out: &Value, cmp: &str, a: &BigRational, b: &BigRational) -> Result<(), TestCaseError> {
    prop_assert_eq!(&rat(&out["value"]), a);
    prop_assert_eq!(&rat(&out["effective_bound"]), b);
    let want = if holds(cmp, a, b) {
        "satisfied"
    } else {
        "violated"
    };
    prop_assert_eq!(out["state"].as_str().unwrap(), want);
    Ok(())
}

proptest! {
    #![proptest_config(config())]

    #[test]
    fn supply_and_extract_sums_follow_the_exact_order(
        supply in prop::collection::vec(1u64..100_000, 1..8),
        extract in prop::collection::vec(1u64..100_000, 1..8),
        margin in 0u64..50,
        relative in any::<bool>(),
        cmp in prop::sample::select(vec!["le", "lt", "ge", "gt"]),
    ) {
        let mut inputs = serde_json::Map::new();
        for (i, v) in supply.iter().enumerate() {
            inputs.insert(format!("supply.{}", i + 1), q(&v.to_string(), "m3/h"));
        }
        for (i, v) in extract.iter().enumerate() {
            inputs.insert(format!("extract.{}", i + 1), q(&v.to_string(), "m3/h"));
        }
        let threshold = if relative { q(&margin.to_string(), "%") } else { q(&margin.to_string(), "m3/h") };
        let out = eval(req("supply_extract_overpressure", Value::Object(inputs), cmp, threshold));
        let s: u64 = supply.iter().sum();
        let e: u64 = extract.iter().sum();
        let a = r(s as i64, 3600);
        let b = if relative {
            r(e as i64, 3600) * r(100 + margin as i64, 100)
        } else {
            r((e + margin) as i64, 3600)
        };
        check(&out, cmp, &a, &b)?;
    }

    #[test]
    fn coil_power_consistency_follows_the_exact_order(
        flow in 1u64..50_000,
        t_in in 0u64..400,
        t_out in 0u64..400,
        stated in 0u64..2_000_000,
        percent in 0u64..20,
    ) {
        // Temperatures in tenths of a degree from -20.0 °C; flow in m3/h; stated power in W.
        let celsius = |t: u64| {
            let tenths = t as i64 - 200;
            let sign = if tenths < 0 { "-" } else { "" };
            format!("{sign}{},{}", tenths.abs() / 10, tenths.abs() % 10)
        };
        let inputs = json!({
            "flow": q(&flow.to_string(), "m3/h"), "density": q("1,2", "kg/m3"),
            "heat_capacity": q("1006", "J/kg/K"),
            "temperature_in": q(&celsius(t_in), "°C"), "temperature_out": q(&celsius(t_out), "°C"),
            "stated": q(&stated.to_string(), "W")
        });
        let out = eval(req("coil_power_consistency", inputs, "le", q(&percent.to_string(), "%")));
        let dt = r((t_in as i64 - t_out as i64).abs(), 10);
        let computed = r(12, 10) * r(1006, 1) * r(flow as i64, 3600) * dt;
        let s = r(stated as i64, 1);
        let a = if s > computed { &s - &computed } else { &computed - &s };
        let b = r(percent as i64, 100) * &computed;
        check(&out, "le", &a, &b)?;
    }

    #[test]
    fn heat_recovery_follows_the_exact_order(
        outdoor in 0u64..300,
        extract in 0u64..300,
        supply in 0u64..300,
        percent in 0u64..=100,
        cmp in prop::sample::select(vec!["le", "lt", "ge", "gt"]),
    ) {
        prop_assume!(outdoor != extract);
        // Whole degrees from -100 °C.
        let celsius = |t: u64| (t as i64 - 100).to_string();
        let inputs = json!({
            "temperature_outdoor": q(&celsius(outdoor), "°C"),
            "temperature_extract": q(&celsius(extract), "°C"),
            "temperature_supply": q(&celsius(supply), "°C")
        });
        let out = eval(req("heat_recovery_efficiency", inputs, cmp, q(&percent.to_string(), "%")));
        let (lo, hi) = (outdoor.min(extract), outdoor.max(extract));
        if supply < lo || supply > hi {
            prop_assert_eq!(out["state"].as_str().unwrap(), "not_verifiable");
            prop_assert_eq!(
                out["reason"].as_str().unwrap(),
                "temperature_outside_range:temperature_supply"
            );
            return Ok(());
        }
        let a = r((supply as i64 - outdoor as i64).abs(), (extract as i64 - outdoor as i64).abs());
        check(&out, cmp, &a, &r(percent as i64, 100))?;
    }

    #[test]
    fn classification_holds_exactly_when_every_component_reaches_its_rank(
        stated in prop::collection::vec(0usize..5, 1..4),
        required in prop::collection::vec(0usize..5, 1..4),
    ) {
        prop_assume!(stated.len() == required.len());
        let scale: Vec<String> = (0..5).map(|i| format!("C{i}")).collect();
        let label = |i: &usize| format!("C{i}");
        let request = json!({
            "rule": "classification_match",
            "stated_class": stated.iter().map(label).collect::<Vec<_>>(),
            "requirement": {
                "comparator": "ge",
                "required_class": required.iter().map(label).collect::<Vec<_>>(),
                "scales": vec![scale; stated.len()],
                "scales_validated": true
            }
        });
        let out = eval(request);
        let all = stated.iter().zip(&required).all(|(s, r)| s >= r);
        prop_assert_eq!(out["state"].as_str().unwrap(), if all { "satisfied" } else { "violated" });
    }
}

#[test]
fn state_names_are_the_stored_ones() {
    // The engine never produces a state the database does not store.
    for state in [State::Satisfied, State::Violated, State::NotVerifiable] {
        let name = serde_json::to_value(state).unwrap();
        assert!(["satisfied", "violated", "not_verifiable"].contains(&name.as_str().unwrap()));
    }
}
