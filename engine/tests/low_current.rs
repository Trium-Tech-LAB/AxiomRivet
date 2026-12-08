//! R58 to R60, low-current systems: a PoE switch or power supply budget, a battery capacity and a
//! loop's device capacity, each against what it feeds with the validated margin. Every value is
//! fabricated; every expectation is worked out by hand.

use axiomrivet_engine::{evaluate, Request};
use num_bigint::BigInt;
use num_rational::BigRational;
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

fn r(n: i64, d: i64) -> BigRational {
    BigRational::new(BigInt::from(n), BigInt::from(d))
}

fn req(rule: &str, inputs: Value, threshold: Value) -> Value {
    json!({
        "rule": rule,
        "inputs": inputs,
        "requirement": { "comparator": "ge", "threshold": threshold }
    })
}

/// A switch of 370 W feeding 12 cameras at 15.4 W, 4 access points at 25.5 W and one display at
/// 30 W: 184.8 + 102 + 30 = 316.8 W.
fn switch(budget: &str) -> Value {
    json!({
        "budget": q(budget, "W"),
        "device.1.consumption": q("15,4", "W"),
        "device.1.count": q("12", "u"),
        "device.2.consumption": q("25,5", "W"),
        "device.2.count": q("4", "u"),
        "device.3.consumption": q("30", "W"),
    })
}

#[test]
fn power_budget_with_a_reserve() {
    // 316.8 x 1.15 = 364.32 W.
    let out = eval(req("power_budget", switch("370"), q("15", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(370, 1));
    assert_eq!(rat(&out["effective_bound"]), r(36432, 100));
    let out = eval(req("power_budget", switch("360"), q("15", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    // An absolute reserve of 50 W: 366.8 W.
    let out = eval(req("power_budget", switch("370"), q("50", "W")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = eval(req("power_budget", switch("366"), q("50", "W")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn power_budget_in_amperes() {
    // A 24 V supply of 5 A: 40 detectors at 0.05 A and 2 sounders at 0.9 A, 3.8 A.
    let inputs = json!({
        "budget": q("5", "A"),
        "device.1.consumption": q("50", "mA"),
        "device.1.count": q("40", "u"),
        "device.2.consumption": q("0,9", "A"),
        "device.2.count": q("2", "u"),
    });
    let out = eval(req("power_budget", inputs.clone(), q("25", "%")));
    // 3.8 x 1.25 = 4.75 A.
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(475, 100));
    let out = eval(req("power_budget", inputs, q("35", "%")));
    // 3.8 x 1.35 = 5.13 A.
    assert_eq!(out["state"], "violated", "{out}");
}

/// A fire alarm panel's battery: 0.35 A for 72 h on standby, 1.8 A for 30 min in alarm: 25.2 +
/// 0.9 = 26.1 Ah.
fn battery(capacity: &str) -> Value {
    json!({
        "capacity": q(capacity, "Ah"),
        "load.1.current": q("350", "mA"),
        "load.1.duration": q("72", "h"),
        "load.2.current": q("1,8", "A"),
        "load.2.duration": q("30", "min"),
    })
}

#[test]
fn battery_against_its_loads() {
    // A coefficient of 1.25 is a margin of 25 %: 32.625 Ah.
    let out = eval(req("battery_autonomy", battery("38"), q("25", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(32625, 1000));
    assert_eq!(out["value"]["unit"], "Ah");
    let out = eval(req("battery_autonomy", battery("26"), q("25", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    // No margin: 26.1 Ah against 26.1 Ah holds for "ge".
    let out = eval(req("battery_autonomy", battery("26,1"), q("0", "Ah")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // Seconds: 1.8 A for 1800 s is the same 0.9 Ah.
    let mut seconds = battery("26,1");
    seconds["load.2.duration"] = q("1800", "s");
    let out = eval(req("battery_autonomy", seconds, q("0", "Ah")));
    assert_eq!(out["state"], "satisfied", "{out}");
}

#[test]
fn loop_against_its_panel() {
    // 3 lines of 38, 42 and 45 devices: 125; a panel of 128 addresses with 10 % reserve: 137.5.
    let inputs = |capacity: &str| {
        json!({
            "capacity": q(capacity, "u"),
            "device.1": q("38", "u"),
            "device.2": q("42", "u"),
            "device.3": q("45", "u"),
        })
    };
    let out = eval(req("loop_capacity", inputs("128"), q("0", "u")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = eval(req("loop_capacity", inputs("128"), q("10", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(1375, 10));
    let out = eval(req("loop_capacity", inputs("250"), q("10", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
}

#[test]
fn refusals() {
    let reason = |rule: &str, inputs: Value, threshold: Value| {
        eval(req(rule, inputs, threshold))["reason"].clone()
    };
    let mut half = switch("370");
    half["device.1.count"] = q("2,5", "u");
    assert_eq!(reason("power_budget", half, q("15", "%")), "not_a_whole_number:device.1.count");
    let mut mixed = switch("370");
    mixed["device.3.consumption"] = q("1", "A");
    assert_eq!(
        reason("power_budget", mixed, q("15", "%")),
        "dimension_mismatch:device.3.consumption"
    );
    let mut persons = switch("370");
    persons["device.1.count"] = q("12", "pers");
    assert_eq!(
        reason("power_budget", persons, q("15", "%")),
        "dimension_mismatch:device.1.count"
    );
    let volts = json!({ "budget": q("24", "V"), "device.1.consumption": q("1", "V") });
    assert_eq!(reason("power_budget", volts, q("15", "%")), "dimension_not_supported:budget");
    let mut bad_duration = battery("38");
    bad_duration["load.1.duration"] = q("72", "m");
    assert_eq!(
        reason("battery_autonomy", bad_duration, q("25", "%")),
        "dimension_mismatch:load.1.duration"
    );
    let mut mega = battery("38");
    mega["capacity"] = q("1", "MAh");
    assert_eq!(reason("battery_autonomy", mega, q("25", "%")), "unknown_unit:capacity");
    let max = json!({
        "rule": "battery_autonomy",
        "inputs": battery("38"),
        "requirement": { "comparator": "le", "threshold": q("25", "%") }
    });
    assert_eq!(eval(max)["reason"], "comparator_not_supported");
    let wrong = json!({ "capacity": q("128", "u"), "device.1": q("12,5", "u") });
    assert_eq!(reason("loop_capacity", wrong, q("0", "u")), "not_a_whole_number:device.1");
}
