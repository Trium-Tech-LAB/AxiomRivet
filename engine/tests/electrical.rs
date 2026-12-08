//! The electrical power rules of R50 onwards: one worked example satisfied and one violated per
//! rule, the refusals. Every value is fabricated; every expectation is worked out by hand in the
//! comments and restated with `num-rational`, never read from the engine.

use axiomrivet_engine::{evaluate, Request};
use num_bigint::BigInt;
use num_rational::BigRational;
use num_traits::Zero;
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

// R51: cable sizing chain. The tabulated current and the correction factors are invented values
// standing for the deployer's imported tables; none is taken from a standard.

/// A circuit: design current 52 A, a 63 A breaker, an invented tabulated current with two
/// invented correction factors.
fn circuit(tabulated: &str) -> Value {
    json!({
        "design_current": q("52", "A"),
        "device_rating": q("63", "A"),
        "tabulated_current": q(tabulated, "A"),
        "correction.1": q("0,91", "1"),
        "correction.2": q("0,8", "1"),
    })
}

fn only(inputs: &Value, names: &[&str]) -> Value {
    let mut out = serde_json::Map::new();
    for name in names {
        out.insert((*name).into(), inputs[*name].clone());
    }
    Value::Object(out)
}

#[test]
fn device_rating_covers_the_design_current() {
    // 63 A >= 52 A: satisfied; with a 20 % reserve, 52 x 1,2 = 62,4 A <= 63 A: satisfied.
    let inputs = only(&circuit("100"), &["design_current", "device_rating"]);
    let rule = "device_rating_vs_design_current";
    let out = eval(req(rule, inputs.clone(), "ge", q("0", "A")));
    assert_decided(&out, "satisfied", r(63, 1), r(52, 1));
    let out = eval(req(rule, inputs.clone(), "ge", q("20", "%")));
    assert_decided(&out, "satisfied", r(63, 1), r(312, 5));
    // A 25 % reserve: 65 A > 63 A: violated.
    let out = eval(req(rule, inputs.clone(), "ge", q("25", "%")));
    assert_decided(&out, "violated", r(63, 1), r(65, 1));
    // A 50 A breaker on 52 A: violated.
    let mut small = inputs;
    small["device_rating"] = q("50", "A");
    let out = eval(req(rule, small, "ge", q("0", "A")));
    assert_decided(&out, "violated", r(50, 1), r(52, 1));
}

#[test]
fn permissible_current_covers_the_device() {
    let rule = "permissible_current_vs_device";
    let names = [
        "tabulated_current",
        "correction.1",
        "correction.2",
        "device_rating",
    ];
    // Iz = 100 x 0,91 x 0,8 = 72,8 A >= 63 A: satisfied.
    let out = eval(req(rule, only(&circuit("100"), &names), "ge", q("0", "A")));
    assert_decided(&out, "satisfied", r(364, 5), r(63, 1));
    // Iz = 80 x 0,91 x 0,8 = 58,24 A < 63 A: violated.
    let out = eval(req(rule, only(&circuit("80"), &names), "ge", q("0", "A")));
    assert_decided(&out, "violated", r(1456, 25), r(63, 1));
    // A device factor set by the governing text: 1,1 x 63 = 69,3 A <= 72,8 A: satisfied;
    // 1,2 x 63 = 75,6 A > 72,8 A: violated.
    let mut factor = only(&circuit("100"), &names);
    factor["device_factor"] = q("1,1", "1");
    let out = eval(req(rule, factor.clone(), "ge", q("0", "A")));
    assert_decided(&out, "satisfied", r(364, 5), r(693, 10));
    factor["device_factor"] = q("1,2", "1");
    let out = eval(req(rule, factor, "ge", q("0", "A")));
    assert_decided(&out, "violated", r(364, 5), r(378, 5));
    // No correction factor: the tabulated current itself, 100 A >= 63 A x 1,1 = 69,3 A.
    let bare = json!({ "tabulated_current": q("100", "A"), "device_rating": q("63", "A") });
    let out = eval(req(rule, bare, "ge", q("10", "%")));
    assert_decided(&out, "satisfied", r(100, 1), r(693, 10));
    // In kA and mA, converted exactly: 0,1 kA x 0,5 = 50 A against 50 000 mA.
    let scaled = json!({
        "tabulated_current": q("0,1", "kA"),
        "correction.1": q("50", "%"),
        "device_rating": q("50000", "mA"),
    });
    let out = eval(req(rule, scaled, "ge", q("0", "A")));
    assert_decided(&out, "satisfied", r(50, 1), r(50, 1));
}

#[test]
fn cable_chain_refuses_what_it_cannot_state() {
    let rule = "permissible_current_vs_device";
    let names = [
        "tabulated_current",
        "correction.1",
        "correction.2",
        "device_rating",
    ];
    // A correction factor that is not a ratio, a gap in the corrections, a zero device factor,
    // a device rating in kW, a missing tabulated current.
    let mut amps = only(&circuit("100"), &names);
    amps["correction.2"] = q("0,8", "A");
    assert_eq!(
        eval(req(rule, amps, "ge", q("0", "A")))["state"],
        "not_verifiable"
    );
    let mut gap = only(&circuit("100"), &names);
    gap.as_object_mut().unwrap().remove("correction.1");
    let out = eval(req(rule, gap, "ge", q("0", "A")));
    assert_not_verifiable(&out, "list_not_contiguous:correction");
    let mut zero = only(&circuit("100"), &names);
    zero["device_factor"] = q("0", "1");
    let out = eval(req(rule, zero, "ge", q("0", "A")));
    assert_not_verifiable(&out, "non_positive_input:device_factor");
    let mut power = only(&circuit("100"), &names);
    power["device_rating"] = q("63", "kW");
    assert_eq!(
        eval(req(rule, power, "ge", q("0", "A")))["state"],
        "not_verifiable"
    );
    let mut missing = only(&circuit("100"), &names);
    missing.as_object_mut().unwrap().remove("tabulated_current");
    let out = eval(req(rule, missing, "ge", q("0", "A")));
    assert_not_verifiable(&out, "missing_input:tabulated_current");
    // A threshold in volts says nothing of a current.
    let out = eval(req(rule, only(&circuit("100"), &names), "ge", q("0", "V")));
    assert_eq!(out["state"], "not_verifiable", "{out}");
    // A relative reserve on a zero design current is refused; an unknown input too.
    let rule = "device_rating_vs_design_current";
    let nothing = json!({ "device_rating": q("63", "A"), "design_current": q("0", "A") });
    let out = eval(req(rule, nothing, "ge", q("20", "%")));
    assert_not_verifiable(&out, "non_positive_input:design_current");
    let extra = json!({
        "device_rating": q("63", "A"),
        "design_current": q("52", "A"),
        "correction.1": q("1", "1"),
    });
    assert_eq!(
        eval(req(rule, extra, "ge", q("0", "A")))["state"],
        "not_verifiable"
    );
}

#[test]
fn a_cover_is_a_minimum() {
    // le or lt on a rule that says one current covers another would read a reserve as a
    // ceiling (63 A <= 52 A x 1,2): refused, like the breaking capacity against impedances.
    let covers = [
        (
            "device_rating_vs_design_current",
            json!({ "device_rating": q("63", "A"), "design_current": q("52", "A") }),
        ),
        (
            "permissible_current_vs_device",
            json!({ "tabulated_current": q("100", "A"), "device_rating": q("63", "A") }),
        ),
        (
            "breaking_capacity_vs_short_circuit",
            json!({ "breaking_capacity": q("15", "kA"), "short_circuit_current": q("12", "kA") }),
        ),
    ];
    for (rule, inputs) in covers {
        for cmp in ["le", "lt"] {
            let out = eval(req(rule, inputs.clone(), cmp, q("20", "%")));
            assert_not_verifiable(&out, "comparator_not_supported");
        }
        assert_ne!(
            eval(req(rule, inputs, "gt", q("0", "A")))["state"],
            "not_verifiable"
        );
    }
}

#[test]
fn a_mega_prefix_is_refused_not_folded_to_milli() {
    // MVA folded to lower case would read as mVA, a factor of 10^9 off: refused.
    let mut mega = board("1000");
    mega["source.1"] = q("1", "MVA");
    assert_eq!(
        eval(req("power_balance", mega, "ge", q("0", "kVA")))["state"],
        "not_verifiable"
    );
    let rule = "breaking_capacity_vs_short_circuit";
    let ma = json!({ "breaking_capacity": q("15", "MA"), "short_circuit_current": q("12", "kA") });
    assert_eq!(
        eval(req(rule, ma, "ge", q("0", "A")))["state"],
        "not_verifiable"
    );
    // A capital M before a digit or a sign is still the metre (M3/h, M/s).
    use axiomrivet_engine::units::mega_prefix;
    assert!(mega_prefix("MVA") && mega_prefix("M\u{03a9}") && mega_prefix("Mohm"));
    assert!(!mega_prefix("M3/h") && !mega_prefix("M/s") && !mega_prefix("M") && !mega_prefix("mA"));
}

// R52: voltage drop, version 2. Resistivity and reactance are invented values standing for what a
// note or the deployer's tables state.

/// A three-phase circuit: 100 A over 50 m of 25 mm2, resistivity 0,0225 ohm.mm2/m, reactance
/// 0,08 mohm/m, cos 0,8 (so sin 0,6 exactly), on a 230/400 V network, the drop taken between a
/// phase and the neutral (230 V).
fn feeder() -> Value {
    json!({
        "phase_factor": q("1", "1"),
        "current": q("100", "A"),
        "length": q("50", "m"),
        "cross_section": q("25", "mm2"),
        "resistivity": q("0,0225", "ohm.mm2/m"),
        "reactance": q("0,08", "mohm/m"),
        "power_factor": q("0,8", "1"),
        "phase_to_neutral_voltage": q("230", "V"),
    })
}

/// The same circuit with the voltage between phases (400 V) as its reference.
fn feeder_between_phases() -> Value {
    let mut inputs = feeder();
    inputs.as_object_mut().unwrap().remove("phase_to_neutral_voltage");
    inputs["line_voltage"] = q("400", "V");
    inputs
}

/// The square root of three between its twelve-digit neighbours.
fn root3_bracket() -> (BigRational, BigRational) {
    (
        r(1_732_050_807_568, 1_000_000_000_000),
        r(1_732_050_807_569, 1_000_000_000_000),
    )
}

#[test]
fn voltage_drop_as_a_share_and_in_volts() {
    // dU = 1 x 100 x 50 x (0,0225 x 0,8 / 25 + 0,00008 x 0,6) = 5000 x (0,00072 + 0,000048)
    //    = 5000 x 0,000768 = 3,84 V between phase and neutral; over 230 V: 1,6696 %.
    let out = eval(req("voltage_drop", feeder(), "le", q("1,7", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(384, 23_000));
    assert_eq!(out["rule_version"], 2);
    let out = eval(req("voltage_drop", feeder(), "le", q("1,6", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["value"]), r(384, 23_000));
    // In volts the reference voltage only says between which conductors: 3,84 V <= 4 V.
    let out = eval(req("voltage_drop", feeder(), "le", q("4", "V")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(384, 100));
    assert_eq!(rat(&out["effective_bound"]), r(4, 1));
}

#[test]
fn a_three_phase_drop_between_phases_takes_the_root_of_three() {
    // The drop between phases is sqrt(3) x 3,84 = 6,6511 V, 1,6628 % of 400 V: the same share as
    // between phase and neutral over 400 / sqrt(3) = 230,94 V. Version 1 divided 3,84 V by 400 V
    // and showed 0,96 %.
    let (low, high) = root3_bracket();
    let out = eval(req("voltage_drop", feeder_between_phases(), "le", q("1,67", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // sin = 0,6 exactly, so the value shown is 3,84 V times the root of three rounded up.
    assert_eq!(rat(&out["value"]), r(384, 100) * &high / r(400, 1));
    assert!(rat(&out["value"]) > r(384, 100) * &low / r(400, 1));
    // A = 3 P^2 = 38,88; B = 3 Q^2 sin^2 = 0,1728; D = 6,68 V; E = D^2 - A - B = 5,5696;
    // 4 A B = 26,873856 <= E^2 = 31,02044416.
    let cert = &out["certificate"];
    let lhs: BigInt = cert["lhs"].as_str().unwrap().parse().unwrap();
    let rhs: BigInt = cert["rhs"].as_str().unwrap().parse().unwrap();
    let a = r(26_873_856, 1_000_000);
    let b = r(3_102_044_416, 100_000_000);
    assert_eq!(lhs, a.numer() * b.denom());
    assert_eq!(rhs, b.numer() * a.denom());
    // D = 6,64 V: E = 44,0896 - 39,0528 = 5,0368, E^2 = 25,36935... < 26,873856.
    let out = eval(req("voltage_drop", feeder_between_phases(), "le", q("1,66", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    // What version 1 called satisfied.
    let out = eval(req("voltage_drop", feeder_between_phases(), "le", q("1", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    // D^2 < A + B: 1 against 0, whatever the rest. D = 1,5 % x 400 = 6 V, D^2 = 36 < 39,0528.
    let out = eval(req("voltage_drop", feeder_between_phases(), "le", q("1,5", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(out["certificate"]["lhs"], "1");
    assert_eq!(out["certificate"]["rhs"], "0");
    // In volts: 6,6511 V between phases.
    let out = eval(req("voltage_drop", feeder_between_phases(), "le", q("6,66", "V")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(384, 100) * &high);
    let out = eval(req("voltage_drop", feeder_between_phases(), "le", q("6,65", "V")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn a_single_phase_drop_takes_no_root_of_three() {
    // b = 2: 7,68 V between the two conductors of the circuit, whichever they are.
    let mut inputs = feeder();
    inputs["phase_factor"] = q("2", "1");
    let out = eval(req("voltage_drop", inputs, "le", q("3,4", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(768, 23_000));
    // A circuit between two phases: 7,68 V over 400 V is 1,92 % exactly.
    let mut inputs = feeder_between_phases();
    inputs["phase_factor"] = q("2", "1");
    let out = eval(req("voltage_drop", inputs.clone(), "le", q("1,92", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(192, 10_000));
    let out = eval(req("voltage_drop", inputs, "lt", q("1,92", "%")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn a_stated_sine_is_not_an_input() {
    // A sine untied to the cosine (0,1 with cos 0,8) would show a smaller drop: it is refused,
    // never read.
    let mut stated = feeder();
    stated["sine"] = q("0,1", "1");
    let out = eval(req("voltage_drop", stated, "le", q("1,7", "%")));
    assert_not_verifiable(&out, "unexpected_input:sine");
}

#[test]
fn voltage_drop_with_the_sine_derived_by_squaring() {
    // cos 0,8: sin = 0,6 exactly. P = 3,6 V, Q = 0,4 V; D = 2 % x 230 = 4,6 V.
    // P <= D and Q^2 (1 - cos^2) = 0,16 x 0,36 = 0,0576 <= (4,6 - 3,6)^2 = 1: satisfied.
    let out = eval(req("voltage_drop", feeder(), "le", q("2", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(384, 23_000));
    assert_eq!(rat(&out["effective_bound"]), r(2, 100));
    let cert = &out["certificate"];
    // 0,0576 = 36/625 against 1: 36 against 625.
    assert_eq!(
        (cert["lhs"].as_str(), cert["rhs"].as_str()),
        (Some("36"), Some("625"))
    );
    // In volts, D = 3,84 V: (3,84 - 3,6)^2 = 0,0576 = Q^2 sin^2: le holds at equality, lt not.
    let out = eval(req("voltage_drop", feeder(), "le", q("3,84", "V")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = eval(req("voltage_drop", feeder(), "lt", q("3,84", "V")));
    assert_eq!(out["state"], "violated", "{out}");
    // D = 3,2 V < P: violated whatever the sine, certificate 1 against 0.
    let out = eval(req("voltage_drop", feeder(), "le", q("3,2", "V")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(out["certificate"]["lhs"], "1");
    assert_eq!(out["certificate"]["rhs"], "0");
    // An irrational sine: cos 0,85, sin = sqrt(0,2775) = 0,52678...; shown rounded up.
    let mut irrational = feeder();
    irrational["power_factor"] = q("0,85", "1");
    // dU = 3,825 + 0,4 x 0,52678 = 4,0357 V, 1,7547 % of 230 V: violated at 1,75 %, satisfied at
    // 1,76 %.
    let out = eval(req("voltage_drop", irrational.clone(), "le", q("1,75", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    let out = eval(req("voltage_drop", irrational, "le", q("1,76", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let shown = rat(&out["value"]);
    // P = 5000 x 0,0225 x 0,85 / 25 = 3,825; Q = 0,4; dU in [3,825 + 0,4 x 0,526782, + 1e-12].
    let low = (r(3825, 1000) + r(4, 10) * r(526_782, 1_000_000)) / r(230, 1);
    let high = (r(3825, 1000) + r(4, 10) * r(526_783, 1_000_000)) / r(230, 1);
    assert!(shown > low && shown < high, "{shown}");
}

#[test]
fn the_derived_sine_is_the_least_upper_twelve_digit_bound() {
    use axiomrivet_engine::kinds::{root3_upper, sine_upper};
    for (cos, sine) in [(r(4, 5), r(3, 5)), (r(1, 1), r(0, 1))] {
        assert_eq!(sine_upper(&cos), sine);
    }
    let cos = r(85, 100);
    let s = sine_upper(&cos);
    let ulp = r(1, 1_000_000_000_000);
    let target = r(1, 1) - &cos * &cos;
    assert!(&s * &s >= target);
    assert!((&s - &ulp) * (&s - &ulp) < target);
    // The root of three shown: the least twelve-digit number whose square reaches three.
    let (low, high) = root3_bracket();
    assert_eq!(root3_upper(), high);
    assert!(&high * &high >= r(3, 1) && &low * &low < r(3, 1));
}

#[test]
fn voltage_drop_refuses_what_it_cannot_state() {
    let rule = "voltage_drop";
    // The reference voltage is required against a share and against volts, under one name only.
    let mut no_voltage = feeder();
    no_voltage.as_object_mut().unwrap().remove("phase_to_neutral_voltage");
    for threshold in [q("1", "%"), q("4", "V")] {
        let out = eval(req(rule, no_voltage.clone(), "le", threshold));
        assert_not_verifiable(&out, "missing_input:phase_to_neutral_voltage_or_line_voltage");
    }
    let mut both = feeder();
    both["line_voltage"] = q("400", "V");
    let out = eval(req(rule, both, "le", q("2", "%")));
    assert_not_verifiable(&out, "conflicting_inputs:phase_to_neutral_voltage,line_voltage");
    // The voltage of version 1, whose nature nobody stated, is no longer read.
    let mut unnamed = no_voltage.clone();
    unnamed["voltage"] = q("400", "V");
    let out = eval(req(rule, unnamed, "le", q("1", "%")));
    assert_not_verifiable(&out, "unexpected_input:voltage");
    // The phase factor is 1 or 2, nothing else: the root of three is the engine's to apply.
    for factor in ["1,5", "1,732", "3", "0,5"] {
        let mut free = feeder();
        free["phase_factor"] = q(factor, "1");
        let out = eval(req(rule, free, "le", q("2", "%")));
        assert_not_verifiable(&out, "out_of_range:phase_factor");
    }
    let mut percent = feeder();
    percent["phase_factor"] = q("100", "%");
    let out = eval(req(rule, percent, "le", q("2", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let mut cos = feeder();
    cos["power_factor"] = q("1,1", "1");
    let out = eval(req(rule, cos, "le", q("1", "%")));
    assert_not_verifiable(&out, "out_of_range:power_factor");
    let mut zero = feeder();
    zero["cross_section"] = q("0", "mm2");
    let out = eval(req(rule, zero, "le", q("1", "%")));
    assert_not_verifiable(&out, "non_positive_input:cross_section");
    let mut wrong = feeder();
    wrong["reactance"] = q("0,08", "ohm.mm2/m");
    assert_eq!(
        eval(req(rule, wrong, "le", q("1", "%")))["state"],
        "not_verifiable"
    );
    // A voltage drop is a maximum.
    let out = eval(req(rule, feeder(), "ge", q("1", "%")));
    assert_not_verifiable(&out, "comparator_not_supported");
    // Units of the dictionary: the ohm written with either code point, and in ohm per km.
    let mut omega = feeder();
    omega["resistivity"] = q("0,0225", "\u{2126}\u{00b7}mm\u{00b2}/m");
    omega["reactance"] = q("0,08", "\u{03a9}/km");
    let out = eval(req(rule, omega, "le", q("2", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(384, 23_000));
}

#[test]
fn squaring_decides_as_the_exact_sine_does() {
    // Pythagorean angles have a rational sine: the decision by squaring must equal the exact
    // comparison of dU = P + Q sin with the bound, for every threshold from 0,50 % to 2,50 % and
    // both comparators. P = 5000 x 0,0225 cos / 25 = 4,5 cos, Q = 5000 x 0,00008 = 0,4.
    let angles = [
        ("0,6", r(6, 10), r(8, 10)),
        ("0,8", r(8, 10), r(6, 10)),
        ("0,28", r(28, 100), r(96, 100)),
        ("0,96", r(96, 100), r(28, 100)),
    ];
    let (root_low, root_high) = root3_bracket();
    for (written, cos, sin) in angles {
        let phase_drop = r(45, 10) * &cos + r(4, 10) * &sin;
        let drop = &phase_drop / r(230, 1);
        for hundredths in 50..=250 {
            let t = format!("{},{:02}", hundredths / 100, hundredths % 100);
            let bound = r(hundredths, 10_000);
            for (cmp, holds) in [("le", drop <= bound), ("lt", drop < bound)] {
                let mut inputs = feeder();
                inputs["power_factor"] = q(written, "1");
                let out = eval(req("voltage_drop", inputs, cmp, q(&t, "%")));
                let expected = if holds { "satisfied" } else { "violated" };
                assert_eq!(out["state"], expected, "cos {written}, {cmp} {t} %");
                assert_eq!(rat(&out["value"]), drop, "cos {written}");
            }
            // Between phases the drop is irrational: it lies strictly between the two ends of
            // the bracket of the root of three, and no two-decimal bound falls between them.
            let low = &phase_drop * &root_low / r(400, 1);
            let high = &phase_drop * &root_high / r(400, 1);
            assert!(bound <= low || bound >= high, "cos {written}, {t} %");
            for cmp in ["le", "lt"] {
                let mut inputs = feeder_between_phases();
                inputs["power_factor"] = q(written, "1");
                let out = eval(req("voltage_drop", inputs, cmp, q(&t, "%")));
                let expected = if bound >= high { "satisfied" } else { "violated" };
                assert_eq!(out["state"], expected, "between phases, cos {written}, {cmp} {t} %");
                assert_eq!(rat(&out["value"]), high, "cos {written}");
            }
        }
    }
}

// R53: breaking capacity against the short-circuit current. Impedances and factors are invented.

/// A board: breaking capacity in kA, 230 V, one invented factor of 1,05, R = 12 mohm and
/// X = 16 mohm, so Z = 20 mohm and Ik = 1,05 x 230 / 0,020 = 12 075 A.
fn board_fault(capacity: &str) -> Value {
    json!({
        "breaking_capacity": q(capacity, "kA"),
        "voltage": q("230", "V"),
        "factor.1": q("1,05", "1"),
        "loop_resistance": q("12", "mohm"),
        "loop_reactance": q("16", "m\u{03a9}"),
    })
}

#[test]
fn breaking_capacity_covers_the_stated_short_circuit_current() {
    let rule = "breaking_capacity_vs_short_circuit";
    let inputs =
        json!({ "breaking_capacity": q("15", "kA"), "short_circuit_current": q("12", "kA") });
    let out = eval(req(rule, inputs.clone(), "ge", q("0", "kA")));
    assert_decided(&out, "satisfied", r(15_000, 1), r(12_000, 1));
    // A 30 % margin: 15,6 kA > 15 kA.
    let out = eval(req(rule, inputs, "ge", q("30", "%")));
    assert_decided(&out, "violated", r(15_000, 1), r(15_600, 1));
}

#[test]
fn breaking_capacity_against_the_current_recomputed_from_impedances() {
    let rule = "breaking_capacity_vs_impedance";
    // 15 kA >= 12 075 A: satisfied. E^2 Z^2 = 15000^2 x 0,0004 = 90 000 >= (241,5)^2 = 58 322,25.
    let out = eval(req(rule, board_fault("15"), "ge", q("0", "A")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(15_000, 1));
    assert_eq!(rat(&out["effective_bound"]), r(12_075, 1));
    assert_eq!(rat(&out["computed"]), r(12_075, 1));
    // 10 kA < 12 075 A: violated.
    let out = eval(req(rule, board_fault("10"), "ge", q("0", "A")));
    assert_eq!(out["state"], "violated", "{out}");
    // A 25 % margin: 12 075 x 1,25 = 15 093,75 A > 15 kA: violated; a 2 kA margin: 13 000 >= 12 075.
    let out = eval(req(rule, board_fault("15"), "ge", q("25", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(1_509_375, 100));
    let out = eval(req(rule, board_fault("15"), "ge", q("2", "kA")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // A margin larger than the capacity: violated whatever the impedance, 0 against 1.
    let out = eval(req(rule, board_fault("1"), "ge", q("2", "kA")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(
        (
            out["certificate"]["lhs"].as_str(),
            out["certificate"]["rhs"].as_str()
        ),
        (Some("0"), Some("1"))
    );
    // At equality, ge holds and gt does not: 12,075 kA against 12 075 A.
    let out = eval(req(rule, board_fault("12,075"), "ge", q("0", "A")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let out = eval(req(rule, board_fault("12,075"), "gt", q("0", "A")));
    assert_eq!(out["state"], "violated", "{out}");
    // An irrational impedance: R = X = 10 mohm, Z = 14,142... mohm, Ik = 17 076,6... A.
    let mut irrational = board_fault("20");
    irrational["loop_resistance"] = q("10", "mohm");
    irrational["loop_reactance"] = q("10", "mohm");
    let out = eval(req(rule, irrational.clone(), "ge", q("0", "A")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let shown = rat(&out["effective_bound"]);
    assert!(shown > r(17_076, 1) && shown < r(17_077, 1), "{shown}");
    irrational["breaking_capacity"] = q("17", "kA");
    let out = eval(req(rule, irrational, "ge", q("0", "A")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn breaking_capacity_refuses_what_it_cannot_state() {
    let rule = "breaking_capacity_vs_impedance";
    let mut zero = board_fault("15");
    zero["loop_resistance"] = q("0", "mohm");
    zero["loop_reactance"] = q("0", "mohm");
    let out = eval(req(rule, zero, "ge", q("0", "A")));
    assert_not_verifiable(&out, "non_positive_input:loop_resistance");
    let mut factor = board_fault("15");
    factor["factor.1"] = q("0", "1");
    let out = eval(req(rule, factor, "ge", q("0", "A")));
    assert_not_verifiable(&out, "non_positive_input:factor.1");
    let mut length = board_fault("15");
    length["loop_reactance"] = q("16", "mohm/m");
    assert_eq!(
        eval(req(rule, length, "ge", q("0", "A")))["state"],
        "not_verifiable"
    );
    // A breaking capacity is a minimum.
    let out = eval(req(rule, board_fault("15"), "le", q("0", "A")));
    assert_not_verifiable(&out, "comparator_not_supported");
}

#[test]
fn the_root_rounded_up_is_the_least_twelve_digit_upper_bound() {
    use axiomrivet_engine::kinds::root_upper;
    // 2/3 = 0,666...: rounded up to 666 666 666 667 / 10^12.
    assert_eq!(root_upper(&r(4, 9)), r(666_666_666_667, 1_000_000_000_000));
    for x in [r(2, 1), r(58_322, 1), r(1, 3), r(0, 1)] {
        let s = root_upper(&x);
        assert!(&s * &s >= x);
        let ulp = r(1, 1_000_000_000_000);
        assert!(s.is_zero() || (&s - &ulp) * (&s - &ulp) < x, "{x}");
    }
}
