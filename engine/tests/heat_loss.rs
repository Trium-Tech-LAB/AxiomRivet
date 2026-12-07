//! R29a: the heat loss of a room recomputed, (sum U A + sum psi L + Q c) x |t_in - t_out|,
//! against the stated loss. Every value is fabricated; every expectation is worked out by hand.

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

/// A room at 19 °C against -7 °C (26 K): an outside wall 0.25 x 30 = 7.5 W/K, a window
/// 1.4 x 4 = 5.6 W/K, a bridge 0.6 x 10 = 6 W/K, air 0.34 Wh/(m3.K) x 60 m3/h = 20.4 W/K; 39.5 W/K
/// x 26 K = 1027 W.
fn room(stated: &str) -> Value {
    json!({
        "temperature_inside": q("19", "°C"),
        "temperature_outside": q("-7", "°C"),
        "stated": q(stated, "W"),
        "wall.1.transmittance": q("0,25", "W/(m2.K)"),
        "wall.1.area": q("30", "m2"),
        "wall.2.transmittance": q("1,4", "W/(m²·K)"),
        "wall.2.area": q("4", "m2"),
        "bridge.1.transmittance": q("0,6", "W/(m.K)"),
        "bridge.1.length": q("10", "m"),
        "air_flow": q("60", "m3/h"),
        "air_heat_capacity": q("0,34", "Wh/(m3.K)"),
    })
}

fn req(inputs: Value, threshold: Value) -> Value {
    json!({
        "rule": "heat_loss_consistency",
        "inputs": inputs,
        "requirement": { "comparator": "le", "threshold": threshold }
    })
}

#[test]
fn a_room_consistent_and_one_not() {
    let out = eval(req(room("1050"), q("5", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(1027, 1));
    assert_eq!(rat(&out["value"]), r(23, 1));
    assert_eq!(rat(&out["effective_bound"]), r(1027 * 5, 100));
    let out = eval(req(room("1100"), q("5", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    let out = eval(req(room("1100"), q("80", "W")));
    assert_eq!(out["state"], "satisfied", "{out}");
}

#[test]
fn without_air_or_bridges() {
    let mut inputs = room("343,2");
    let o = inputs.as_object_mut().unwrap();
    for k in ["air_flow", "air_heat_capacity", "bridge.1.transmittance", "bridge.1.length"] {
        o.remove(k);
    }
    // 13.1 W/K x 26 K = 340.6 W.
    let out = eval(req(inputs, q("1", "%")));
    assert_eq!(rat(&out["computed"]), r(3406, 10));
    assert_eq!(out["state"], "satisfied", "{out}");
}

#[test]
fn refusals() {
    let mut half_air = room("1027");
    half_air.as_object_mut().unwrap().remove("air_flow");
    assert_eq!(eval(req(half_air, q("5", "%")))["reason"], "unexpected_input:air_heat_capacity");
    let mut no_wall = room("1027");
    let o = no_wall.as_object_mut().unwrap();
    o.remove("wall.1.transmittance");
    o.remove("wall.1.area");
    o.remove("wall.2.transmittance");
    o.remove("wall.2.area");
    assert_eq!(eval(req(no_wall, q("5", "%")))["reason"], "missing_input:wall.1");
    let mut same = room("1027");
    same["temperature_outside"] = q("19", "°C");
    assert_eq!(eval(req(same, q("5", "%")))["reason"], "zero_heat_loss");
    let mut swapped = room("1027");
    swapped["wall.1.transmittance"] = q("0,25", "W/(m.K)");
    assert_eq!(
        eval(req(swapped, q("5", "%")))["reason"],
        "dimension_mismatch:wall.1.transmittance"
    );
}
