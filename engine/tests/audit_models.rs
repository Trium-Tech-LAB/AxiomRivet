//! R107 to R114, the calculation models after the 1.7 audit: the specific fan power, a coil by
//! enthalpy, the voltage drop cumulated from the origin, a valve's drop from its Kv, the sprinkler
//! demand from its heads, the bands of an NR curve, the thermal withstand of a conductor and its
//! section against a table. Every value is fabricated and every table invented (no figure of a
//! standard); every expectation is worked out by hand beforehand.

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

fn req(rule: &str, comparator: &str, inputs: Value, threshold: Value) -> Value {
    json!({
        "rule": rule,
        "inputs": inputs,
        "requirement": { "comparator": comparator, "threshold": threshold }
    })
}

fn state(out: &Value) -> &str {
    out["state"].as_str().expect("a state")
}

fn reason(out: &Value) -> &str {
    assert_eq!(out["state"], "not_verifiable", "{out}");
    out["reason"].as_str().expect("a reason")
}

fn with(mut inputs: Value, key: &str, value: Value) -> Value {
    inputs.as_object_mut().unwrap().insert(key.into(), value);
    inputs
}

fn without(mut inputs: Value, key: &str) -> Value {
    inputs.as_object_mut().unwrap().remove(key);
    inputs
}

// R107: 1.5 kW over 2000 m3/h = 1500 / (2000 / 3600) = 2700 W/(m3/s).
#[test]
fn specific_fan_power_is_a_quotient() {
    let inputs = json!({ "numerator": q("1,5", "kW"), "denominator": q("2000", "m3/h") });
    let out = eval(req("ratio_max", "le", inputs.clone(), q("3000", "W/(m3/s)")));
    assert_eq!(state(&out), "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(2700, 1));
    let out = eval(req("ratio_max", "le", inputs.clone(), q("2,5", "kW/(m3/s)")));
    assert_eq!(state(&out), "violated", "{out}");
    // 2700 W/(m3/s) is 0.75 W/(m3/h) and 2.7 W/(l/s).
    let out = eval(req("ratio_max", "le", inputs.clone(), q("0,75", "W/(m3/h)")));
    assert_eq!(state(&out), "satisfied", "{out}");
    let out = eval(req("ratio_max", "lt", inputs.clone(), q("2,7", "W/(l/s)")));
    assert_eq!(state(&out), "violated", "{out}");
    // A bound in watts alone is no specific power.
    let out = eval(req("ratio_max", "le", inputs, q("3000", "W")));
    assert_eq!(reason(&out), "dimension_mismatch:threshold");
}

// R108: 3600 m3/h (1 m3/s) x 1.2 kg/m3 x (50 - 30) kJ/kg = 24 kW.
fn coil(stated: &str) -> Value {
    json!({
        "flow": q("3600", "m3/h"),
        "density": q("1,2", "kg/m3"),
        "enthalpy_in": q("50", "kJ/kg"),
        "enthalpy_out": q("30", "kJ/kg"),
        "stated": q(stated, "kW"),
    })
}

#[test]
fn coil_by_enthalpy() {
    let out = eval(req("coil_enthalpy_consistency", "le", coil("25"), q("5", "%")));
    assert_eq!(state(&out), "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(24_000, 1));
    assert_eq!(rat(&out["value"]), r(1000, 1));
    let out = eval(req("coil_enthalpy_consistency", "le", coil("25"), q("2", "%")));
    assert_eq!(state(&out), "violated", "{out}");
    // A heating coil: the air leaves warmer, the power is the same in absolute value.
    let heating = with(with(coil("24"), "enthalpy_in", q("30", "kJ/kg")), "enthalpy_out", q("50", "kJ/kg"));
    let out = eval(req("coil_enthalpy_consistency", "le", heating, q("0", "W")));
    assert_eq!(state(&out), "satisfied", "{out}");
    // An enthalpy written as a temperature is refused.
    let out = eval(req(
        "coil_enthalpy_consistency",
        "le",
        with(coil("24"), "enthalpy_in", q("50", "°C")),
        q("5", "%"),
    ));
    assert_eq!(reason(&out), "dimension_mismatch:enthalpy_in");
}

// R109: the drops of the sections from the origin, summed against the bound.
#[test]
fn cumulated_drop_in_percent_and_in_volts() {
    let percent = json!({
        "section.1": q("1,2", "%"),
        "section.2": q("1,5", "%"),
        "section.3": q("0,8", "%"),
    });
    let out = eval(req("cumulated_voltage_drop", "le", percent.clone(), q("4", "%")));
    assert_eq!(state(&out), "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(35, 1000));
    let out = eval(req("cumulated_voltage_drop", "le", percent.clone(), q("3", "%")));
    assert_eq!(state(&out), "violated", "{out}");

    let volts = json!({ "section.1": q("2,3", "V"), "section.2": q("4,6", "V") });
    let out = eval(req("cumulated_voltage_drop", "le", volts.clone(), q("6,9", "V")));
    assert_eq!(state(&out), "satisfied", "{out}");
    let out = eval(req("cumulated_voltage_drop", "lt", volts.clone(), q("6,9", "V")));
    assert_eq!(state(&out), "violated", "{out}");
    // A percentage of nothing: a bound in percent over drops in volts is refused.
    let out = eval(req("cumulated_voltage_drop", "le", volts.clone(), q("3", "%")));
    assert_eq!(reason(&out), "dimension_mismatch:threshold");
    // Volts and percents are not added.
    let mixed = with(volts.clone(), "section.3", q("1", "%"));
    let out = eval(req("cumulated_voltage_drop", "le", mixed, q("10", "V")));
    assert_eq!(state(&out), "not_verifiable", "{out}");
    let negative = with(volts, "section.2", q("-1", "V"));
    let out = eval(req("cumulated_voltage_drop", "le", negative, q("10", "V")));
    assert_eq!(reason(&out), "invalid_value:section.2");
    let out = eval(req("cumulated_voltage_drop", "le", json!({}), q("10", "V")));
    assert_eq!(state(&out), "not_verifiable", "{out}");
}

// R110: 2.5 m3/h through Kv 5 m3/h: (0.5)^2 bar = 25 kPa.
fn valve(stated: Value) -> Value {
    json!({ "flow": q("2,5", "m3/h"), "kv": q("5", "m3/h"), "stated": stated })
}

#[test]
fn valve_drop_from_its_kv() {
    let out = eval(req("valve_pressure_drop_consistency", "le", valve(q("0,25", "bar")), q("1", "kPa")));
    assert_eq!(state(&out), "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(25_000, 1));
    assert_eq!(rat(&out["value"]), r(0, 1));
    let out = eval(req("valve_pressure_drop_consistency", "le", valve(q("30", "kPa")), q("10", "%")));
    assert_eq!(state(&out), "violated", "{out}");
    let out = eval(req("valve_pressure_drop_consistency", "le", valve(q("26", "kPa")), q("10", "%")));
    assert_eq!(state(&out), "satisfied", "{out}");
    let zero = with(valve(q("25", "kPa")), "kv", q("0", "m3/h"));
    let out = eval(req("valve_pressure_drop_consistency", "le", zero, q("10", "%")));
    assert_eq!(reason(&out), "non_positive_input:kv");
}

// R111: 12 heads at 80 l/min (960 l/min) plus a hose allowance of 200 l/min = 1160 l/min.
fn heads(design: &str) -> Value {
    json!({
        "design_flow": q(design, "l/min"),
        "head_group.1.flow": q("80", "l/min"),
        "head_group.1.heads": q("12", "u"),
        "allowance.1": q("200", "l/min"),
    })
}

#[test]
fn sprinkler_demand_from_its_heads() {
    let out = eval(req("sprinkler_heads_flow", "ge", heads("1200"), q("0", "l/min")));
    assert_eq!(state(&out), "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(1160, 60_000));
    // 5 % over 1160 l/min is 1218 l/min.
    let out = eval(req("sprinkler_heads_flow", "ge", heads("1200"), q("5", "%")));
    assert_eq!(state(&out), "violated", "{out}");
    // Two groups: 12 x 80 + 4 x 100 = 1360 l/min, plus 200.
    let two = with(with(heads("1500"), "head_group.2.flow", q("100", "l/min")), "head_group.2.heads", q("4", "u"));
    let out = eval(req("sprinkler_heads_flow", "ge", two, q("0", "l/min")));
    assert_eq!(state(&out), "violated", "{out}");
    // No allowance is a demand of heads alone.
    let out = eval(req("sprinkler_heads_flow", "ge", without(heads("960"), "allowance.1"), q("0", "l/min")));
    assert_eq!(state(&out), "satisfied", "{out}");
    let half = with(heads("1200"), "head_group.1.heads", q("12,5", "u"));
    let out = eval(req("sprinkler_heads_flow", "ge", half, q("0", "l/min")));
    assert_eq!(state(&out), "not_verifiable", "{out}");
    let none = without(without(heads("1200"), "head_group.1.flow"), "head_group.1.heads");
    let out = eval(req("sprinkler_heads_flow", "ge", none, q("0", "l/min")));
    assert_eq!(state(&out), "not_verifiable", "{out}");
}

// R112: the levels of three bands against an invented curve; the second band is 1 dB over, the
// third 0.5 dB over.
fn bands() -> Value {
    json!({
        "band.1.level": q("45", "dB"),
        "band.1.limit": q("47", "dB"),
        "band.2.level": q("40", "dB"),
        "band.2.limit": q("39", "dB"),
        "band.3.level": q("35", "dB"),
        "band.3.limit": q("34,5", "dB"),
    })
}

#[test]
fn nr_curve_band_by_band() {
    let out = eval(req("nr_band_limit", "le", bands(), q("0", "dB")));
    assert_eq!(state(&out), "violated", "{out}");
    assert_eq!(rat(&out["value"]), r(1, 1));
    let out = eval(req("nr_band_limit", "le", bands(), q("1", "dB")));
    assert_eq!(state(&out), "satisfied", "{out}");
    let quiet = with(with(bands(), "band.2.level", q("39", "dB")), "band.3.level", q("30", "dB"));
    let out = eval(req("nr_band_limit", "le", quiet, q("0", "dB")));
    assert_eq!(state(&out), "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(0, 1));
    // A weighted margin is no margin over a curve; a strict comparison is refused.
    let out = eval(req("nr_band_limit", "le", bands(), q("1", "dB(A)")));
    assert_eq!(reason(&out), "dimension_mismatch:threshold");
    let weighted = with(bands(), "band.2.level", q("40", "dB(A)"));
    let out = eval(req("nr_band_limit", "le", weighted, q("1", "dB")));
    assert_eq!(reason(&out), "dimension_mismatch:band.2.level");
    let out = eval(req("nr_band_limit", "lt", bands(), q("1", "dB")));
    assert_eq!(state(&out), "not_verifiable", "{out}");
    let out = eval(req("nr_band_limit", "le", without(bands(), "band.2.limit"), q("1", "dB")));
    assert_eq!(state(&out), "not_verifiable", "{out}");
}

// R113: an invented k = 101 A.s^0.5/mm2 (FAB-STD) on 2.5 mm2: (k S)^2 = 252.5^2 = 63756.25 A2s; 1000 A for
// 0.04 s is 40 000 A2s.
fn conductor() -> Value {
    json!({
        "adiabatic_factor": q("101", "A.s^0.5/mm2"),
        "cross_section": q("2,5", "mm2"),
        "fault_current": q("1000", "A"),
        "breaking_time": q("0,04", "s"),
    })
}

#[test]
fn thermal_withstand_of_a_conductor() {
    let out = eval(req("conductor_thermal_withstand", "ge", conductor(), q("0", "%")));
    assert_eq!(state(&out), "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(255_025, 4));
    assert_eq!(rat(&out["effective_bound"]), r(40_000, 1));
    // A margin of 50 % (60 000 A2s) holds, 60 % (64 000 A2s) does not.
    let out = eval(req("conductor_thermal_withstand", "ge", conductor(), q("50", "%")));
    assert_eq!(state(&out), "satisfied", "{out}");
    let out = eval(req("conductor_thermal_withstand", "ge", conductor(), q("60", "%")));
    assert_eq!(state(&out), "violated", "{out}");
    let out = eval(req("conductor_thermal_withstand", "ge", conductor(), q("0,02", "kA2s")));
    assert_eq!(state(&out), "satisfied", "{out}");
    // The let-through energy the device's data states, instead of I^2 t.
    let energy = with(without(without(conductor(), "fault_current"), "breaking_time"), "let_through_energy", q("0,09", "kA²s"));
    let out = eval(req("conductor_thermal_withstand", "ge", energy.clone(), q("0", "%")));
    assert_eq!(state(&out), "violated", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(90_000, 1));
    // Never both, never a part.
    let both = with(conductor(), "let_through_energy", q("30", "kA2s"));
    let out = eval(req("conductor_thermal_withstand", "ge", both, q("0", "%")));
    assert_eq!(reason(&out), "unexpected_input:fault_current");
    // The energy with a breaking time but no current names the input given.
    let timed = with(energy.clone(), "breaking_time", q("40", "ms"));
    let out = eval(req("conductor_thermal_withstand", "ge", timed, q("0", "%")));
    assert_eq!(reason(&out), "unexpected_input:breaking_time");
    let out = eval(req("conductor_thermal_withstand", "ge", without(conductor(), "breaking_time"), q("0", "%")));
    assert_eq!(reason(&out), "missing_input:breaking_time");
    let neither = without(without(conductor(), "fault_current"), "breaking_time");
    let out = eval(req("conductor_thermal_withstand", "ge", neither, q("0", "%")));
    assert_eq!(reason(&out), "missing_input:let_through_energy");
    // A breaking time in milliseconds: 40 ms is 0.04 s.
    let ms = with(conductor(), "breaking_time", q("40", "ms"));
    let out = eval(req("conductor_thermal_withstand", "ge", ms, q("0", "%")));
    assert_eq!(rat(&out["effective_bound"]), r(40_000, 1), "{out}");
    // k per square metre: 101e6 A.s^0.5/m2 is the same factor.
    let si = with(conductor(), "adiabatic_factor", q("101000000", "A.s^0.5/m2"));
    let out = eval(req("conductor_thermal_withstand", "ge", si, q("0", "%")));
    assert_eq!(rat(&out["value"]), r(255_025, 4), "{out}");
}

// R114: a neutral or protective conductor against the minimum of an invented table.
#[test]
fn section_against_the_table() {
    let inputs = |s: &str| json!({ "cross_section": q(s, "mm2"), "minimum_section": q("16", "mm²") });
    let out = eval(req("conductor_section_vs_table", "ge", inputs("16"), q("0", "mm2")));
    assert_eq!(state(&out), "satisfied", "{out}");
    let out = eval(req("conductor_section_vs_table", "gt", inputs("16"), q("0", "mm2")));
    assert_eq!(state(&out), "violated", "{out}");
    let out = eval(req("conductor_section_vs_table", "ge", inputs("10"), q("0", "mm2")));
    assert_eq!(state(&out), "violated", "{out}");
    let out = eval(req("conductor_section_vs_table", "le", inputs("10"), q("0", "mm2")));
    assert_eq!(state(&out), "not_verifiable", "{out}");
}
