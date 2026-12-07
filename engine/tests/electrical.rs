//! The electrical power rules of R50 onwards: one worked example satisfied and one violated per
//! rule, the refusals. Every value is fabricated; every expectation is worked out by hand in the
//! comments and restated with `num-rational`, never read from the engine.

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

/// Two consumers in kW, a transformer in kVA, a power factor of 0,8.
fn board(transformer: &str) -> Value {
    json!({
        "source.1": q(transformer, "kVA"),
        "consumer.1.power": q("200", "kW"),
        "consumer.1.utilisation": q("0,8", "1"),
        "consumer.1.simultaneity": q("0,9", "1"),
        "consumer.2.power": q("150", "kW"),
        "consumer.2.utilisation": q("1", "1"),
        "consumer.2.simultaneity": q("0,6", "1"),
        "power_factor": q("0,8", "1"),
    })
}

// R50: power balance.

#[test]
fn power_balance_demand_in_kw_against_a_transformer_in_kva() {
    // Demand: 200 x 0,8 x 0,9 + 150 x 1 x 0,6 = 144 + 90 = 234 kW; / 0,8 = 292,5 kVA.
    // 400 kVA >= 292,5 kVA x (1 + 20 %) = 351 kVA: satisfied.
    let out = eval(req("power_balance", board("400"), "ge", q("20", "%")));
    assert_decided(&out, "satisfied", r(400_000, 1), r(351_000, 1));
    // 315 kVA < 351 kVA: violated.
    let out = eval(req("power_balance", board("315"), "ge", q("20", "%")));
    assert_decided(&out, "violated", r(315_000, 1), r(351_000, 1));
    // An absolute margin in kVA: 315 >= 292,5 + 20 = 312,5: satisfied.
    let out = eval(req("power_balance", board("315"), "ge", q("20", "kVA")));
    assert_decided(&out, "satisfied", r(315_000, 1), r(312_500, 1));
}

#[test]
fn power_balance_in_one_dimension_takes_no_power_factor() {
    // Two sources of 100 kW against 120 kW x 1 x 0,75 = 90 kW, no margin: 200 >= 90.
    let inputs = json!({
        "source.1": q("100", "kW"),
        "source.2": q("100", "kW"),
        "consumer.1.power": q("120", "kW"),
        "consumer.1.utilisation": q("1", "1"),
        "consumer.1.simultaneity": q("75", "%"),
    });
    let out = eval(req("power_balance", inputs.clone(), "ge", q("0", "kW")));
    assert_decided(&out, "satisfied", r(200_000, 1), r(90_000, 1));
    let mut with_factor = inputs;
    with_factor["power_factor"] = q("0,8", "1");
    let out = eval(req("power_balance", with_factor, "ge", q("0", "kW")));
    assert_not_verifiable(&out, "unexpected_input:power_factor");
}

#[test]
fn power_balance_refuses_what_it_cannot_state() {
    // kW consumers against kVA sources need the stated power factor.
    let mut missing = board("400");
    missing.as_object_mut().unwrap().remove("power_factor");
    let out = eval(req("power_balance", missing, "ge", q("0", "kVA")));
    assert_not_verifiable(&out, "missing_input:power_factor");
    // A power factor above one is no power factor.
    let mut above = board("400");
    above["power_factor"] = q("1,2", "1");
    let out = eval(req("power_balance", above, "ge", q("0", "kVA")));
    assert_not_verifiable(&out, "out_of_range:power_factor");
    // kVA consumers against kW sources: no factor turns an apparent power into an active one.
    let inverted = json!({
        "source.1": q("400", "kW"),
        "consumer.1.power": q("100", "kVA"),
        "consumer.1.utilisation": q("1", "1"),
        "consumer.1.simultaneity": q("1", "1"),
    });
    let out = eval(req("power_balance", inverted, "ge", q("0", "kW")));
    assert_not_verifiable(&out, "dimension_mismatch:source.1");
    // Consumers in two dimensions.
    let mixed = json!({
        "source.1": q("400", "kVA"),
        "consumer.1.power": q("100", "kVA"),
        "consumer.1.utilisation": q("1", "1"),
        "consumer.1.simultaneity": q("1", "1"),
        "consumer.2.power": q("100", "kW"),
        "consumer.2.utilisation": q("1", "1"),
        "consumer.2.simultaneity": q("1", "1"),
    });
    let out = eval(req("power_balance", mixed, "ge", q("0", "kVA")));
    assert_not_verifiable(&out, "dimension_mismatch:consumer.2.power");
    // A source that is no power.
    let flow = json!({
        "source.1": q("400", "m3/h"),
        "consumer.1.power": q("100", "kW"),
        "consumer.1.utilisation": q("1", "1"),
        "consumer.1.simultaneity": q("1", "1"),
    });
    let out = eval(req("power_balance", flow, "ge", q("0", "kW")));
    assert_not_verifiable(&out, "dimension_not_supported:source.1");
    // No consumer at all, and a factor that is not a ratio.
    let none = json!({ "source.1": q("400", "kVA") });
    let out = eval(req("power_balance", none, "ge", q("0", "kVA")));
    assert_not_verifiable(&out, "missing_input:consumer.1");
    let mut kw_factor = board("400");
    kw_factor["consumer.1.utilisation"] = q("0,8", "kW");
    let out = eval(req("power_balance", kw_factor, "ge", q("0", "kVA")));
    assert_eq!(out["state"], "not_verifiable", "{out}");
    // A relative margin on a zero demand says nothing.
    let mut zero = board("400");
    zero["consumer.1.simultaneity"] = q("0", "1");
    zero["consumer.2.simultaneity"] = q("0", "1");
    let out = eval(req("power_balance", zero, "ge", q("20", "%")));
    assert_not_verifiable(&out, "non_positive_input:consumer");
}
