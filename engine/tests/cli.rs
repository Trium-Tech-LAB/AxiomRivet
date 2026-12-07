//! Black-box tests of the engine binary: one JSON request on stdin, one JSON result on stdout.

use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Stdio};

const MAX_REQUEST_BYTES: usize = 64 * 1024;

/// Runs the binary on raw stdin bytes; returns (exit code, raw stdout).
fn run_raw(input: &[u8]) -> (i32, String) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_axiomrivet-engine"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn the engine");
    let mut stdin = child.stdin.take().expect("stdin");
    let bytes = input.to_vec();
    // The engine stops reading after 64 KiB + 1: the writer may meet a closed pipe, which is fine.
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(&bytes);
    });
    let output = child.wait_with_output().expect("wait for the engine");
    writer.join().expect("writer thread");
    (
        output.status.code().expect("exit code"),
        String::from_utf8(output.stdout).expect("stdout is UTF-8"),
    )
}

/// Runs a request that must succeed (exit 0) and returns the parsed result.
fn run(request: &Value) -> Value {
    let (code, stdout) = run_raw(request.to_string().as_bytes());
    assert_eq!(code, 0, "unexpected exit code, stdout: {stdout}");
    serde_json::from_str(&stdout).expect("stdout is one JSON object")
}

fn q(value: &str, unit: &str) -> Value {
    json!({ "value": value, "unit": unit })
}

fn duct(flow: Value, area: Value, comparator: &str, threshold: Value) -> Value {
    json!({
        "rule": "duct_air_velocity_max",
        "inputs": { "flow": flow, "area": area },
        "requirement": { "comparator": comparator, "threshold": threshold }
    })
}

fn duct_with_area(area: Value) -> Value {
    duct(q("2000", "m3/h"), area, "le", q("3", "m/s"))
}

fn pipe(flow: Value, diameter: Value, threshold: Value) -> Value {
    json!({
        "rule": "pipe_water_velocity_max",
        "inputs": { "flow": flow, "diameter": diameter },
        "requirement": { "comparator": "le", "threshold": threshold }
    })
}

fn assert_not_verifiable(result: &Value, reason: &str) {
    assert_eq!(result["state"], "not_verifiable", "{result}");
    assert_eq!(result["reason"], reason, "{result}");
    assert!(result["certificate"].is_null(), "{result}");
    assert!(result["value"].is_null(), "{result}");
}

fn assert_error(input: &[u8]) {
    let (code, stdout) = run_raw(input);
    assert_eq!(code, 2, "stdout: {stdout}");
    let object: Value = serde_json::from_str(&stdout).expect("error output is JSON");
    assert!(object["error"].is_string(), "no error key in {object}");
}

// (a) and (b): the Done-when cases.

#[test]
fn duct_velocity_below_the_limit_is_satisfied_with_its_certificate() {
    let result = run(&duct_with_area(q("0,20", "m2")));
    assert_eq!(result["state"], "satisfied");
    assert_eq!(result["reason"], Value::Null);
    assert_eq!(result["rule"], "duct_air_velocity_max");
    assert_eq!(result["rule_version"], 2);
    assert_eq!(result["value"]["num"], "25");
    assert_eq!(result["value"]["den"], "9");
    assert_eq!(result["value"]["decimal"], "2.778");
    assert_eq!(result["value"]["unit"], "m/s");
    assert_eq!(result["bound"]["num"], "3");
    assert_eq!(result["bound"]["den"], "1");
    assert_eq!(result["certificate"]["comparator"], "le");
    assert_eq!(result["certificate"]["lhs"], "25");
    assert_eq!(result["certificate"]["rhs"], "27");
}

#[test]
fn duct_velocity_above_the_limit_is_violated() {
    let result = run(&duct_with_area(q("0.18", "m2")));
    assert_eq!(result["state"], "violated");
    // (2000/3600) / (18/100) = (5/9) * (50/9) = 250/81 = 3.086 m/s, against 3: 250 * 1 > 3 * 81.
    assert_eq!(result["value"]["num"], "250");
    assert_eq!(result["value"]["den"], "81");
    assert_eq!(result["certificate"]["lhs"], "250");
    assert_eq!(result["certificate"]["rhs"], "243");
}

// (c) dimensions and units.

#[test]
fn area_given_as_a_velocity_is_a_dimension_mismatch() {
    let result = run(&duct_with_area(q("0.20", "m/s")));
    assert_not_verifiable(&result, "dimension_mismatch:area");
}

#[test]
fn threshold_given_as_a_pressure_is_a_dimension_mismatch() {
    let result = run(&duct(
        q("2000", "m3/h"),
        q("0.20", "m2"),
        "le",
        q("3", "Pa"),
    ));
    assert_not_verifiable(&result, "dimension_mismatch:threshold");
}

#[test]
fn unknown_unit_on_an_input_is_refused_not_guessed() {
    let result = run(&duct(
        q("2000", "furlong"),
        q("0.20", "m2"),
        "le",
        q("3", "m/s"),
    ));
    assert_not_verifiable(&result, "unknown_unit:flow");
}

#[test]
fn unknown_unit_on_the_threshold_is_refused() {
    let result = run(&duct(
        q("2000", "m3/h"),
        q("0.20", "m2"),
        "le",
        q("3", "furlong"),
    ));
    assert_not_verifiable(&result, "unknown_unit:threshold");
}

#[test]
fn unreadable_value_is_refused() {
    let result = run(&duct(
        q("abc", "m3/h"),
        q("0.20", "m2"),
        "le",
        q("3", "m/s"),
    ));
    assert_not_verifiable(&result, "invalid_value:flow");
}

#[test]
fn units_are_folded_before_lookup() {
    // Case, spaces and superscripts are folded: "M\u{00b3}/H" is m3/h and "M\u{00b2}" is m2.
    let result = run(&duct(
        q("2000", "M\u{00b3}/H"),
        q("0,20", " M\u{00b2} "),
        "le",
        q("3", "m/s"),
    ));
    assert_eq!(result["state"], "satisfied");
    assert_eq!(result["value"]["num"], "25");
}

// (d) missing inputs.

#[test]
fn absent_input_is_not_verifiable() {
    let request = json!({
        "rule": "duct_air_velocity_max",
        "inputs": { "flow": q("2000", "m3/h") },
        "requirement": { "comparator": "le", "threshold": q("3", "m/s") }
    });
    assert_not_verifiable(&run(&request), "missing_input:area");
}

#[test]
fn null_input_counts_as_missing() {
    let request = duct(q("2000", "m3/h"), Value::Null, "le", q("3", "m/s"));
    assert_not_verifiable(&run(&request), "missing_input:area");
}

#[test]
fn inputs_object_may_be_omitted() {
    let request = json!({
        "rule": "threshold",
        "requirement": { "comparator": "le", "threshold": q("3", "m/s") }
    });
    assert_not_verifiable(&run(&request), "missing_input:value");
}

// (e) comparator, (f) unexpected input, (g) non-positive area.

#[test]
fn minimum_pipe_velocity_fails_on_the_upper_velocity() {
    // 10 l/s in 10 cm: 4Q/(pi d^2) lies in ]452/355, 424/333[, about 1.273 m/s, under 2 m/s.
    let mut request = pipe(q("10", "l/s"), q("10", "cm"), q("2", "m/s"));
    request["requirement"]["comparator"] = json!("ge");
    let result = run(&request);
    assert_eq!(result["state"], "violated");
    assert_eq!(result["rule_version"], 3);
    assert_eq!(result["value"]["num"], "424");
    assert_eq!(result["value"]["den"], "333");
}

#[test]
fn minimum_pipe_velocity_holds_on_the_lower_velocity() {
    let mut request = pipe(q("10", "l/s"), q("10", "cm"), q("1", "m/s"));
    request["requirement"]["comparator"] = json!("ge");
    let result = run(&request);
    assert_eq!(result["state"], "satisfied");
    assert_eq!(result["value"]["num"], "452");
    assert_eq!(result["value"]["den"], "355");
}

#[test]
fn unexpected_input_name_is_refused() {
    let request = json!({
        "rule": "duct_air_velocity_max",
        "inputs": { "flow": q("2000", "m3/h"), "area": q("0.20", "m2"), "x": q("1", "m") },
        "requirement": { "comparator": "le", "threshold": q("3", "m/s") }
    });
    assert_not_verifiable(&run(&request), "unexpected_input:x");
}

#[test]
fn zero_area_is_not_verifiable_not_a_division_by_zero() {
    let result = run(&duct_with_area(q("0", "m2")));
    assert_not_verifiable(&result, "non_positive_input:area");
}

#[test]
fn zero_pipe_diameter_is_not_verifiable() {
    let result = run(&pipe(q("10", "l/s"), q("0,0", "m"), q("2", "m/s")));
    assert_not_verifiable(&result, "non_positive_input:diameter");
}

// (h) requests the engine refuses outright: exit code 2 and a JSON object with an error key.

#[test]
fn malformed_json_is_an_error() {
    assert_error(b"{ not json");
}

#[test]
fn empty_input_is_an_error() {
    assert_error(b"");
}

#[test]
fn unknown_rule_is_an_error() {
    let request = json!({
        "rule": "no_such_rule",
        "inputs": {},
        "requirement": { "comparator": "le", "threshold": q("3", "m/s") }
    });
    assert_error(request.to_string().as_bytes());
}

#[test]
fn unknown_top_level_field_is_an_error() {
    let mut request = duct_with_area(q("0.20", "m2"));
    request["extra"] = json!(1);
    assert_error(request.to_string().as_bytes());
}

#[test]
fn unknown_field_in_a_quantity_is_an_error() {
    let request = duct_with_area(json!({ "value": "0.20", "unit": "m2", "note": "x" }));
    assert_error(request.to_string().as_bytes());
}

#[test]
fn unknown_comparator_is_an_error() {
    let request = duct(q("2000", "m3/h"), q("0.20", "m2"), "eq", q("3", "m/s"));
    assert_error(request.to_string().as_bytes());
}

#[test]
fn non_utf8_input_is_an_error() {
    assert_error(&[0xff, 0xfe, 0xfd]);
}

#[test]
fn request_over_64_kib_is_refused_even_when_valid() {
    let mut text = duct_with_area(q("0.20", "m2")).to_string();
    text.push_str(&" ".repeat(MAX_REQUEST_BYTES + 1 - text.len()));
    assert_eq!(text.len(), MAX_REQUEST_BYTES + 1);
    let (code, stdout) = run_raw(text.as_bytes());
    assert_eq!(code, 2);
    let object: Value = serde_json::from_str(&stdout).expect("JSON");
    assert_eq!(object["error"], "request too large");
}

#[test]
fn request_of_exactly_64_kib_is_accepted() {
    let mut text = duct_with_area(q("0.20", "m2")).to_string();
    text.push_str(&" ".repeat(MAX_REQUEST_BYTES - text.len()));
    assert_eq!(text.len(), MAX_REQUEST_BYTES);
    let (code, stdout) = run_raw(text.as_bytes());
    assert_eq!(code, 0, "stdout: {stdout}");
    let result: Value = serde_json::from_str(&stdout).expect("JSON");
    assert_eq!(result["state"], "satisfied");
}

// (i) pipe rule: v = 4Q / (pi d^2) with 333/106 < pi < 355/113.
//
// All three cases use d = 10 cm (d^2 = 1/100 m2) against 2 m/s.

#[test]
fn pipe_clearly_below_the_limit_is_satisfied_on_the_upper_value() {
    // Q = 10 l/s = 1/100 m3/s. Upper value (pi = 333/106): 4Q/(pi d^2) = 4 * 106/333 = 424/333
    // = 1.273 m/s; lower value (pi = 355/113): 452/355. Both are below 2: satisfied.
    let result = run(&pipe(q("10", "l/s"), q("10", "cm"), q("2", "m/s")));
    assert_eq!(result["state"], "satisfied", "{result}");
    assert_eq!(result["value"]["num"], "424");
    assert_eq!(result["value"]["den"], "333");
    assert_eq!(result["interval"][0]["num"], "452");
    assert_eq!(result["interval"][0]["den"], "355");
    assert_eq!(result["interval"][1]["num"], "424");
    assert_eq!(result["interval"][1]["den"], "333");
    assert_eq!(result["pi_bound"]["low"], "333/106");
    assert_eq!(result["pi_bound"]["high"], "355/113");
    // 424/333 against 2/1: lhs = 424 * 1, rhs = 2 * 333.
    assert_eq!(result["certificate"]["lhs"], "424");
    assert_eq!(result["certificate"]["rhs"], "666");
}

#[test]
fn pipe_clearly_above_the_limit_is_violated_on_the_lower_value() {
    // Q = 20 l/s: upper value 848/333 = 2.546, lower value 904/355 = 2.546. Even the lower one
    // is above 2: violated, decided on the lower value.
    let result = run(&pipe(q("20", "l/s"), q("10", "cm"), q("2", "m/s")));
    assert_eq!(result["state"], "violated", "{result}");
    assert_eq!(result["value"]["num"], "904");
    assert_eq!(result["value"]["den"], "355");
    assert_eq!(result["certificate"]["lhs"], "904");
    assert_eq!(result["certificate"]["rhs"], "710");
}

#[test]
fn pipe_inside_the_pi_interval_is_inconclusive() {
    // v = 2 m/s with d = 0.1 m needs Q = 2 * pi * d^2 / 4 = pi / 200 m3/s. With pi bracketed by
    // 333/106 and 355/113, the flows for which the verdict depends on pi lie strictly between
    // 333/21200 = 0.01570755... m3/s and 355/22600 = 0.01570796... m3/s, that is between
    // 15.70755 and 15.70796 l/s. Q = 15.7078 l/s is inside: upper value above 2 m/s and lower
    // value below it, so neither "satisfied" nor "violated" can be certified.
    let result = run(&pipe(q("15.7078", "l/s"), q("10", "cm"), q("2", "m/s")));
    assert_eq!(result["state"], "not_verifiable", "{result}");
    assert_eq!(result["reason"], "pi_bound_inconclusive");
    assert!(result["value"].is_null());
    assert!(result["certificate"].is_null());
    assert_eq!(result["bound"]["num"], "2");
    assert_eq!(result["pi_bound"]["low"], "333/106");
    assert_eq!(result["pi_bound"]["high"], "355/113");
    // Independent check of the straddle: the interval is [low, high] around the threshold 2.
    let ratio = |v: &Value| {
        v["num"].as_str().unwrap().parse::<f64>().unwrap()
            / v["den"].as_str().unwrap().parse::<f64>().unwrap()
    };
    let (low, high) = (ratio(&result["interval"][0]), ratio(&result["interval"][1]));
    assert!(
        low < 2.0 && 2.0 < high,
        "interval {low}..{high} must straddle 2"
    );
}

#[test]
fn pipe_just_outside_the_pi_interval_is_decided() {
    // Just below 15.70755 l/s the upper value is at most 2 m/s: satisfied. Just above 15.70796 the
    // lower value is above 2 m/s: violated.
    let below = run(&pipe(q("15.7075", "l/s"), q("10", "cm"), q("2", "m/s")));
    assert_eq!(below["state"], "satisfied", "{below}");
    let above = run(&pipe(q("15.7080", "l/s"), q("10", "cm"), q("2", "m/s")));
    assert_eq!(above["state"], "violated", "{above}");
}

// Comparators on the threshold rule.

#[test]
fn threshold_rule_accepts_every_comparator_in_its_own_dimension() {
    for (comparator, expected) in [("le", "satisfied"), ("ge", "violated"), ("lt", "satisfied")] {
        let request = json!({
            "rule": "threshold",
            "inputs": { "value": q("100", "kPa") },
            "requirement": { "comparator": comparator, "threshold": q("2", "bar") }
        });
        let result = run(&request);
        assert_eq!(result["state"], expected, "{comparator}: {result}");
        assert_eq!(result["value"]["unit"], "Pa");
    }
}

// (j) determinism.

#[test]
fn same_request_gives_byte_identical_output() {
    let requests = [
        duct_with_area(q("0,20", "m2")),
        duct_with_area(q("0.20", "m/s")),
        pipe(q("15.7078", "l/s"), q("10", "cm"), q("2", "m/s")),
    ];
    for request in requests {
        let text = request.to_string();
        let first = run_raw(text.as_bytes());
        let second = run_raw(text.as_bytes());
        assert_eq!(first, second);
        assert!(!first.1.is_empty());
    }
}

// Step 31: tolerance, minimum air velocity, sound level, digit grouping.

fn with_tolerance(mut request: Value, tolerance: Value) -> Value {
    request["requirement"]["tolerance"] = tolerance;
    request
}

#[test]
fn tolerance_admits_a_velocity_just_above_the_maximum() {
    // 2 160.2 m3/h in 0.20 m2 is 3.0003 m/s: above 3 m/s, within 3 + 0.01 m/s.
    let request = duct(q("2 160,2", "m3/h"), q("0,20", "m2"), "le", q("3", "m/s"));
    let result = run(&with_tolerance(request.clone(), q("0,01", "m/s")));
    assert_eq!(result["state"], "satisfied", "{result}");
    assert_eq!(result["bound"]["num"], "3");
    assert_eq!(result["tolerance"]["num"], "1");
    assert_eq!(result["tolerance"]["den"], "100");
    assert_eq!(result["effective_bound"]["num"], "301");
    assert_eq!(result["effective_bound"]["den"], "100");
    // 21602/7200 = 10801/3600 against 301/100: lhs = 10801 * 100, rhs = 301 * 3600.
    assert_eq!(result["value"]["num"], "10801");
    assert_eq!(result["value"]["den"], "3600");
    assert_eq!(result["certificate"]["lhs"], "1080100");
    assert_eq!(result["certificate"]["rhs"], "1083600");
    for zero in [Value::Null, q("0", "m/s")] {
        let result = run(&with_tolerance(request.clone(), zero));
        assert_eq!(result["state"], "violated", "{result}");
        assert_eq!(result["tolerance"]["num"], "0");
        assert_eq!(result["effective_bound"]["num"], "3");
    }
}

#[test]
fn zero_tolerance_gives_the_result_of_version_1() {
    // The worked example under version 1: satisfied, 25/9 against 3, certificate 25 <= 27.
    let result = run(&with_tolerance(
        duct_with_area(q("0,20", "m2")),
        q("0", "m/s"),
    ));
    assert_eq!(result["state"], "satisfied");
    assert_eq!(result["certificate"]["lhs"], "25");
    assert_eq!(result["certificate"]["rhs"], "27");
}

#[test]
fn tolerance_lowers_a_minimum_and_stops_at_zero() {
    // 2 000 m3/h in 0.20 m2 is 25/9 = 2.778 m/s.
    let request = duct(q("2000", "m3/h"), q("0,20", "m2"), "ge", q("2,8", "m/s"));
    let without = run(&request);
    assert_eq!(without["state"], "violated", "{without}");
    let within = run(&with_tolerance(request.clone(), q("0,05", "m/s")));
    assert_eq!(within["state"], "satisfied", "{within}");
    assert_eq!(within["effective_bound"]["num"], "11");
    assert_eq!(within["effective_bound"]["den"], "4");
    let floored = run(&with_tolerance(request, q("5", "m/s")));
    assert_eq!(floored["state"], "satisfied");
    assert_eq!(floored["effective_bound"]["num"], "0");
    assert_eq!(floored["effective_bound"]["den"], "1");
}

#[test]
fn tolerance_in_another_unit_of_the_dimension_is_converted() {
    let request = json!({
        "rule": "threshold",
        "inputs": { "value": q("1,05", "bar") },
        "requirement": { "comparator": "le", "threshold": q("100", "kPa"), "tolerance": q("5", "kPa") }
    });
    let result = run(&request);
    assert_eq!(result["state"], "satisfied", "{result}");
    assert_eq!(result["effective_bound"]["num"], "105000");
}

#[test]
fn tolerance_of_another_dimension_is_not_verifiable() {
    let request = duct(q("2000", "m3/h"), q("0,20", "m2"), "le", q("3", "m/s"));
    assert_not_verifiable(
        &run(&with_tolerance(request.clone(), q("1", "Pa"))),
        "dimension_mismatch:tolerance",
    );
    assert_not_verifiable(
        &run(&with_tolerance(request, q("-1", "m/s"))),
        "invalid_value:tolerance",
    );
}

#[test]
fn minimum_air_velocity_is_satisfied() {
    // 2 000 m3/h in 0.20 m2 against at least 1 m/s.
    let result = run(&duct(
        q("2000", "m3/h"),
        q("0.20", "m2"),
        "ge",
        q("1", "m/s"),
    ));
    assert_eq!(result["state"], "satisfied", "{result}");
    assert_eq!(result["certificate"]["comparator"], "ge");
    assert_eq!(result["certificate"]["lhs"], "25");
    assert_eq!(result["certificate"]["rhs"], "9");
    let gt = run(&duct(
        q("2000", "m3/h"),
        q("0.20", "m2"),
        "gt",
        q("3", "m/s"),
    ));
    assert_eq!(gt["state"], "violated", "{gt}");
}

fn sound(value: Value, threshold: Value) -> Value {
    json!({
        "rule": "threshold",
        "inputs": { "value": value },
        "requirement": { "comparator": "le", "threshold": threshold }
    })
}

#[test]
fn sound_level_against_a_maximum_is_satisfied() {
    let result = run(&sound(q("30", "dB(A)"), q("35", "dB(A)")));
    assert_eq!(result["state"], "satisfied", "{result}");
    assert_eq!(result["value"]["unit"], "dB(A)");
    let louder = run(&sound(q("36", "dB(A)"), q("35", "dB(A)")));
    assert_eq!(louder["state"], "violated");
}

#[test]
fn sound_level_is_never_converted() {
    // A level in dB (unweighted, R26) is never compared with one in dB(A), either way.
    assert_not_verifiable(
        &run(&sound(q("30", "dB(A)"), q("35", "dB"))),
        "dimension_mismatch:value",
    );
    assert_not_verifiable(
        &run(&sound(q("30", "dB"), q("35", "dB(A)"))),
        "dimension_mismatch:value",
    );
    assert_not_verifiable(
        &run(&sound(q("30", "dB(A)"), q("35", "Pa"))),
        "dimension_mismatch:value",
    );
    assert_not_verifiable(
        &run(&sound(q("30", "Pa"), q("35", "dB(A)"))),
        "dimension_mismatch:value",
    );
    // Usable by the threshold rule only: the duct rule wants a velocity.
    assert_not_verifiable(
        &run(&duct(
            q("2000", "m3/h"),
            q("0.20", "m2"),
            "le",
            q("35", "dB(A)"),
        )),
        "dimension_mismatch:threshold",
    );
}

#[test]
fn digits_grouped_by_three_are_read() {
    for grouped in ["2 000", "2\u{00a0}000", "2\u{202f}000"] {
        let request = json!({
            "rule": "threshold",
            "inputs": { "value": q(grouped, "m3/h") },
            "requirement": { "comparator": "le", "threshold": q("3 000", "m3/h") }
        });
        let result = run(&request);
        assert_eq!(result["state"], "satisfied", "{grouped}: {result}");
        // 2000 m3/h = 5/9 m3/s.
        assert_eq!(result["value"]["num"], "5");
        assert_eq!(result["value"]["den"], "9");
    }
}

#[test]
fn any_other_grouping_is_an_invalid_value() {
    for bad in [
        "2 00",
        "20 00",
        "2000 000",
        " 2 000 0",
        "2  000",
        "2_000",
        "2 000 0,5",
        "1 234,567 8",
    ] {
        let request = json!({
            "rule": "threshold",
            "inputs": { "value": q(bad, "m3/h") },
            "requirement": { "comparator": "le", "threshold": q("3000", "m3/h") }
        });
        assert_not_verifiable(&run(&request), "invalid_value:value");
    }
}
