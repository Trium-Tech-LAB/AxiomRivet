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

/// R106: the outside wall of `room` gives onto an unheated space at 5 °C (7.5 W/K x 14 K = 105 W
/// in place of 195 W), and a third wall 0.5 x 10 = 5 W/K onto a neighbour at 22 °C, warmer than
/// the room (-15 W): 1027 - 90 - 15 = 922 W. Without the far-side temperatures, every wall faces
/// -7 °C: 44.5 W/K x 26 K = 1157 W.
fn room_with_neighbours(stated: &str, far_sides: bool) -> Value {
    let mut inputs = room(stated);
    inputs["wall.3.transmittance"] = q("0,5", "W/(m2.K)");
    inputs["wall.3.area"] = q("10", "m2");
    if far_sides {
        inputs["wall.1.temperature_beyond"] = q("5", "°C");
        inputs["wall.3.temperature_beyond"] = q("22", "°C");
    }
    inputs
}

#[test]
fn a_temperature_beyond_each_wall() {
    let out = eval(req(room_with_neighbours("930", true), q("1", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(922, 1));
    let out = eval(req(room_with_neighbours("930", false), q("1", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["computed"]), r(1157, 1));
    // A bridge takes a far-side temperature too: 6 W/K x (19 - 5) = 84 W in place of 156 W.
    let mut inputs = room("955");
    inputs["bridge.1.temperature_beyond"] = q("5", "°C");
    let out = eval(req(inputs, q("0", "W")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(955, 1));
    // A far-side temperature is a temperature.
    let mut inputs = room("1027");
    inputs["wall.1.temperature_beyond"] = q("5", "K/m");
    let out = eval(req(inputs, q("1", "%")));
    assert_eq!(out["state"], "not_verifiable", "{out}");
}

#[test]
fn a_room_colder_than_outside_keeps_the_loss_of_version_one() {
    // 26 °C inside against 30 °C outside, the same walls: |39.5 x (-4)| = 158 W, as version 1.
    let mut inputs = room("158");
    inputs["temperature_inside"] = q("26", "°C");
    inputs["temperature_outside"] = q("30", "°C");
    let out = eval(req(inputs, q("0", "W")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(158, 1));
}

/// Expert review of lot 6: an interior room at 18 °C, 17 °C outside, one wall of 10 W/K to the
/// outside and one of 10 W/K to a neighbour at 22 °C: +10 - 40 = -30 W, a net gain. No stated
/// loss is compared with it, neither 30 W nor 0 W.
#[test]
fn a_net_gain_is_no_loss() {
    let inputs = |stated: &str| {
        json!({
            "temperature_inside": q("18", "°C"),
            "temperature_outside": q("17", "°C"),
            "stated": q(stated, "W"),
            "wall.1.transmittance": q("1", "W/(m2.K)"),
            "wall.1.area": q("10", "m2"),
            "wall.2.transmittance": q("1", "W/(m2.K)"),
            "wall.2.area": q("10", "m2"),
            "wall.2.temperature_beyond": q("22", "°C"),
        })
    };
    for stated in ["30", "0"] {
        let out = eval(req(inputs(stated), q("0", "W")));
        assert_eq!(out["state"], "not_verifiable", "{out}");
        assert_eq!(out["reason"], "net_heat_gain", "{out}");
    }
}
