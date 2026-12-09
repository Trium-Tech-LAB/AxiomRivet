//! R71 to R77, piping: the units (a metre of water column, a slope, a loss per metre), the power a
//! flow carries against its emitters, the pump's pressure against the network, water friction,
//! the volume of an expansion vessel, the simultaneity of domestic outlets, the flow of a gravity
//! pipe and the loss per metre of an insulated pipe. Every value is fabricated and invented (no
//! figure of a rule book); every expectation is worked out by hand or in floating point beforehand.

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

fn reason(out: &Value) -> &str {
    assert_eq!(out["state"], "not_verifiable", "{out}");
    out["reason"].as_str().expect("a reason")
}

// ---- R71: units -------------------------------------------------------------------------------

/// A metre of water column is 9.80665 kPa; a capital M before the letter is the refused mega prefix.
#[test]
fn metre_of_water_column() {
    for unit in ["mCE", "m CE", "mWC", "m WC", "mce"] {
        let out = eval(min(
            "water_supply_vs_demand",
            json!({ "supply_pressure": q("12", unit), "demand_pressure": q("100", "kPa") }),
            q("0", "Pa"),
        ));
        assert_eq!(out["state"], "satisfied", "{unit}: {out}");
        // 12 mCE = 117679.8 Pa.
        assert_eq!(rat(&out["value"]), r(1_176_798, 10), "{unit}");
        assert_eq!(out["value"]["unit"], "Pa");
    }
    for unit in ["MCE", "M CE", "MWC"] {
        let out = eval(min(
            "water_supply_vs_demand",
            json!({ "supply_pressure": q("12", unit), "demand_pressure": q("100", "kPa") }),
            q("0", "Pa"),
        ));
        assert_eq!(reason(&out), "unknown_unit:supply_pressure", "{unit}");
    }
}

/// The decapascal is 10 Pa, the hectopascal 100 Pa, a millimetre of water column 9.80665 Pa: the
/// pressures of fan, smoke control and balancing notes. A capital M first stays the mega prefix.
#[test]
fn decapascal_hectopascal_and_millimetre_of_water_column() {
    for (value, unit, pascals) in [
        ("30", "daPa", r(300, 1)),
        ("30", "dapa", r(300, 1)),
        ("2,5", "hPa", r(250, 1)),
        ("12", "mmCE", r(11_767_980, 100_000)),
        ("12", "mm CE", r(11_767_980, 100_000)),
        ("12", "mmWC", r(11_767_980, 100_000)),
    ] {
        let out = eval(min(
            "water_supply_vs_demand",
            json!({ "supply_pressure": q(value, unit), "demand_pressure": q("100", "Pa") }),
            q("0", "Pa"),
        ));
        assert_eq!(out["state"], "satisfied", "{unit}: {out}");
        assert_eq!(rat(&out["value"]), pascals, "{unit}");
        assert_eq!(out["value"]["unit"], "Pa");
    }
    // 1000 mmCE is one metre of water column.
    let out = eval(min(
        "water_supply_vs_demand",
        json!({ "supply_pressure": q("1000", "mmCE"), "demand_pressure": q("1", "mCE") }),
        q("0", "Pa"),
    ));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), rat(&out["effective_bound"]));
    for unit in ["MMCE", "Mm CE"] {
        let out = eval(min(
            "water_supply_vs_demand",
            json!({ "supply_pressure": q("12", unit), "demand_pressure": q("100", "Pa") }),
            q("0", "Pa"),
        ));
        assert_eq!(reason(&out), "unknown_unit:supply_pressure", "{unit}");
    }
}

/// A slope is a ratio, however written; a loss per metre of pipe has its own dimension.
#[test]
fn slope_and_power_per_length_units() {
    for (value, unit, ratio) in [
        ("12", "mm/m", r(12, 1000)),
        ("1,2", "cm/m", r(12, 1000)),
        ("1,2", "%", r(12, 1000)),
        ("12", "MM/M", r(0, 1)),
    ] {
        let out = eval(min(
            "ratio_min",
            json!({ "numerator": q(value, unit), "denominator": q("1", "1") }),
            q("0", "1"),
        ));
        if unit == "MM/M" {
            assert_eq!(reason(&out), "unknown_unit:numerator");
        } else {
            assert_eq!(rat(&out["value"]), ratio, "{value} {unit}: {out}");
        }
    }
    // A power per length is not a power.
    let out = eval(req(
        "threshold",
        "le",
        json!({ "value": q("17", "W/m") }),
        q("20", "W"),
    ));
    assert_eq!(reason(&out), "dimension_mismatch:value");
    let out = eval(req(
        "threshold",
        "le",
        json!({ "value": q("17", "W/m") }),
        q("20", "W/m"),
    ));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(out["value"]["unit"], "W/m");
}

// ---- R72: the power a flow carries ------------------------------------------------------------

/// 2.4 l/s of water (983 kg/m3, 4.18 kJ/(kg.K)) cooled by 17 K carries 167 644.752 W.
fn network(emitters: &[&str]) -> Value {
    let mut inputs = json!({
        "flow": q("2,4", "l/s"),
        "density": q("983", "kg/m3"),
        "heat_capacity": q("4,18", "kJ/(kg.K)"),
        "temperature_difference": q("17", "K"),
    });
    for (i, e) in emitters.iter().enumerate() {
        inputs[format!("emitter.{}", i + 1)] = q(e, "W");
    }
    inputs
}

#[test]
fn transported_power_against_the_emitters() {
    let rule = "transported_power_vs_emitters";
    let three = ["52000", "61000", "38500"];
    let out = eval(min(rule, network(&three), q("0", "W")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(20_955_594, 125));
    assert_eq!(rat(&out["effective_bound"]), r(151_500, 1));
    // An absolute reserve of 16 kW (167 500 W), then of 16.2 kW.
    assert_eq!(eval(min(rule, network(&three), q("16", "kW")))["state"], "satisfied");
    let out = eval(min(rule, network(&three), q("16,2", "kW")));
    assert_eq!(out["state"], "violated", "{out}");
    // A relative reserve of 10 %, then of 11 %.
    assert_eq!(eval(min(rule, network(&three), q("10", "%")))["state"], "satisfied");
    assert_eq!(eval(min(rule, network(&three), q("11", "%")))["state"], "violated");
    // The capacity itself: 100 000 + 67 644.752 W, for "ge" and not for "gt".
    let exact = ["100000", "67644,752"];
    assert_eq!(eval(min(rule, network(&exact), q("0", "W")))["state"], "satisfied");
    let out = eval(req(rule, "gt", network(&exact), q("0", "W")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn transported_power_takes_the_difference_in_celsius_as_kelvin() {
    let rule = "transported_power_vs_emitters";
    let mut inputs = network(&["167644,752"]);
    inputs["temperature_difference"] = q("17", "°C");
    let out = eval(min(rule, inputs, q("0", "W")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(20_955_594, 125));
}

#[test]
fn transported_power_refusals() {
    let rule = "transported_power_vs_emitters";
    let with = |name: &str, value: Value| {
        let mut inputs = network(&["50000"]);
        inputs[name] = value;
        eval(min(rule, inputs, q("0", "W")))
    };
    // A negative difference is never made positive, zero carries nothing.
    assert_eq!(reason(&with("temperature_difference", q("-17", "K"))), "invalid_value:temperature_difference");
    assert_eq!(reason(&with("temperature_difference", q("-17", "°C"))), "invalid_value:temperature_difference");
    assert_eq!(reason(&with("temperature_difference", q("0", "K"))), "non_positive_input:temperature_difference");
    // One form only: no supply and return temperatures.
    assert_eq!(reason(&with("temperature_supply", q("70", "°C"))), "unexpected_input:temperature_supply");
    assert_eq!(reason(&with("flow", q("0", "l/s"))), "non_positive_input:flow");
    assert_eq!(reason(&with("flow", q("2", "kW"))), "dimension_mismatch:flow");
    assert_eq!(reason(&with("emitter.1", q("5", "m"))), "dimension_mismatch:emitter.1");
    assert_eq!(reason(&with("heat_capacity", q("0", "kJ/(kg.K)"))), "non_positive_input:heat_capacity");
    // No emitter, a gap in the list, a relative reserve on nothing.
    let mut none = network(&[]);
    assert_eq!(reason(&eval(min(rule, none.clone(), q("0", "W")))), "missing_input:emitter.1");
    none["emitter.2"] = q("100", "W");
    assert_eq!(reason(&eval(min(rule, none, q("0", "W")))), "list_not_contiguous:emitter");
    let out = eval(min(rule, network(&["0"]), q("5", "%")));
    assert_eq!(reason(&out), "non_positive_input:emitter");
    // A minimum only.
    let out = eval(req(rule, "le", network(&["50000"]), q("0", "W")));
    assert_eq!(reason(&out), "comparator_not_supported");
}

// ---- R73: the pump's pressure and water friction ----------------------------------------------

/// A section of 180 m at 220 Pa/m (39 600 Pa), a fitting of zeta 2.5 at 1.2 m/s (1 796.4 Pa) and a
/// component of 25 kPa: 66 396.4 Pa.
fn pump(available: Value) -> Value {
    json!({
        "pump_available": available,
        "density": q("998", "kg/m3"),
        "section.1.loss_per_m": q("220", "Pa/m"),
        "section.1.length": q("180", "m"),
        "fitting.1.zeta": q("2,5", "1"),
        "fitting.1.velocity": q("1,2", "m/s"),
        "component.1": q("25", "kPa"),
    })
}

#[test]
fn pump_pressure_against_the_network() {
    let rule = "pump_pressure_vs_network";
    // 8 mCE is 78 453.2 Pa, 6 mCE is 58 839.9 Pa.
    let out = eval(min(rule, pump(q("8", "mCE")), q("0", "Pa")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(784_532, 10));
    assert_eq!(rat(&out["effective_bound"]), r(663_964, 10));
    assert_eq!(eval(min(rule, pump(q("6", "mCE")), q("0", "Pa")))["state"], "violated");
    // The same pressure in pascals or in metres of water column, with a reserve of 10 kPa.
    let in_pa = eval(min(rule, pump(q("78453,2", "Pa")), q("10", "kPa")));
    let in_mce = eval(min(rule, pump(q("8", "m CE")), q("10", "kPa")));
    assert_eq!(in_pa["state"], "satisfied");
    assert_eq!(in_pa["certificate"], in_mce["certificate"]);
    // A relative reserve of 20 %: 79 675.68 Pa against 78 453.2 Pa.
    assert_eq!(eval(min(rule, pump(q("8", "mCE")), q("20", "%")))["state"], "violated");
    assert_eq!(eval(min(rule, pump(q("8,2", "mCE")), q("20", "%")))["state"], "satisfied");
    // A pump pressure is a minimum only, and the fan's capacity name is not the pump's.
    assert_eq!(reason(&eval(req(rule, "le", pump(q("8", "mCE")), q("0", "Pa")))), "comparator_not_supported");
    let mut wrong = pump(q("8", "mCE"));
    wrong["fan_available"] = q("8", "mCE");
    assert_eq!(reason(&eval(min(rule, wrong, q("0", "Pa")))), "unexpected_input:fan_available");
    assert_eq!(
        reason(&eval(min(rule, pump(q("8", "MCE")), q("0", "Pa")))),
        "unknown_unit:pump_available"
    );
}

/// Water at 10 degrees (1.31 mm2/s, 999.7 kg/m3) at 1.15 m/s in a 53.1 mm copper tube: Re = 46 614,
/// f = 0.021320, J = 265.416 Pa/m (Colebrook solved in floating point beforehand).
fn water(stated: &str) -> Value {
    json!({
        "velocity": q("1,15", "m/s"),
        "diameter": q("53,1", "mm"),
        "roughness": q("0,0015", "mm"),
        "viscosity": q("1,31", "mm2/s"),
        "density": q("999,7", "kg/m3"),
        "stated": q(stated, "Pa/m"),
        "laminar_limit": q("2300", "1"),
    })
}

#[test]
fn water_friction_through_the_same_gate() {
    let rule = "friction_loss_consistency";
    let out = eval(req(rule, "le", water("265,5"), q("1", "Pa/m")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
    assert!(f(&lo) <= 265.4158 && 265.4158 <= f(&hi), "{out}");
    let out = eval(req(rule, "le", water("275"), q("1", "Pa/m")));
    assert_eq!(out["state"], "violated", "{out}");
    // A loss stated in mbar/m or kPa/m is the same loss: 265.5 Pa/m is 2.655 mbar/m.
    let mut inputs = water("2,655");
    inputs["stated"] = q("2,655", "mbar/m");
    let out = eval(req(rule, "le", inputs, q("1", "Pa/m")));
    assert_eq!(out["state"], "satisfied", "{out}");
}

// ---- R74: the expansion vessel ----------------------------------------------------------------

/// 850 l of water, expansion 0.0312, gauge pressures of 1.3 bar (initial) and 3.7 bar (final) with
/// an atmospheric pressure of 1.0133 bar: V = 0.85 x 0.0312 x (3.7 + 1.0133) / 2.4 = 52.081965 l.
fn vessel(volume: &str) -> Value {
    json!({
        "vessel_volume": q(volume, "l"),
        "water_volume": q("850", "l"),
        "expansion": q("0,0312", "1"),
        "initial_pressure": q("1,3", "bar"),
        "final_pressure": q("3,7", "bar"),
        "atmospheric_pressure": q("1,0133", "bar"),
    })
}

/// The same vessel with absolute pressures (2.3 and 4.7 bar), an atmospheric pressure of 0 stated
/// (the input is required, 0 meaning that the pressures are already absolute): 51.935 l.
fn absolute(volume: &str) -> Value {
    json!({
        "vessel_volume": q(volume, "l"),
        "water_volume": q("850", "l"),
        "expansion": q("0,0312", "1"),
        "initial_pressure": q("2,3", "bar"),
        "final_pressure": q("4,7", "bar"),
        "atmospheric_pressure": q("0", "bar"),
    })
}

#[test]
fn expansion_vessel_volume() {
    let rule = "expansion_vessel";
    let out = eval(min(rule, vessel("52,1"), q("0", "l")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(52_081_965, 1_000_000_000));
    let out = eval(min(rule, vessel("52,08"), q("0", "l")));
    assert_eq!(out["state"], "violated", "{out}");
    // Absolute pressures: exactly 51.935 l, "ge" holds and "gt" does not.
    let out = eval(min(rule, absolute("51,935"), q("0", "l")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(51_935, 1_000_000));
    let out = eval(req(rule, "gt", absolute("51,935"), q("0", "l")));
    assert_eq!(out["state"], "violated", "{out}");
    // A reserve of 5 l, or of 10 %.
    assert_eq!(eval(min(rule, absolute("56,9"), q("5", "l")))["state"], "violated");
    assert_eq!(eval(min(rule, absolute("56,94"), q("5", "l")))["state"], "satisfied");
    assert_eq!(eval(min(rule, absolute("57,12"), q("10", "%")))["state"], "violated");
    assert_eq!(eval(min(rule, absolute("57,13"), q("10", "%")))["state"], "satisfied");
    // Gauge or absolute, the same vessel once the atmospheric pressure is given.
    let mut gauge = absolute("51,935");
    gauge["initial_pressure"] = q("1,2867", "bar");
    gauge["final_pressure"] = q("3,6867", "bar");
    gauge["atmospheric_pressure"] = q("1,0133", "bar");
    let out = eval(min(rule, gauge, q("0", "l")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["effective_bound"]), r(51_935, 1_000_000));
}

#[test]
fn expansion_vessel_refusals() {
    let rule = "expansion_vessel";
    let with = |name: &str, value: Value| {
        let mut inputs = absolute("60");
        inputs[name] = value;
        eval(min(rule, inputs, q("0", "l")))
    };
    // The final pressure must exceed the initial one.
    assert_eq!(reason(&with("final_pressure", q("2,3", "bar"))), "non_positive_input:pressure_difference");
    assert_eq!(reason(&with("final_pressure", q("1,9", "bar"))), "non_positive_input:pressure_difference");
    assert_eq!(reason(&with("expansion", q("0", "1"))), "non_positive_input:expansion");
    assert_eq!(reason(&with("water_volume", q("0", "l"))), "non_positive_input:water_volume");
    assert_eq!(reason(&with("initial_pressure", q("0", "bar"))), "non_positive_input:initial_pressure");
    // An atmospheric pressure of zero is the explicit "absolute" and is allowed; a negative one,
    // a missing one and a wrong dimension are not.
    assert_eq!(with("atmospheric_pressure", q("0", "bar"))["state"], "satisfied");
    assert_eq!(reason(&with("atmospheric_pressure", q("-1", "bar"))), "invalid_value:atmospheric_pressure");
    assert_eq!(reason(&with("atmospheric_pressure", q("1", "l"))), "dimension_mismatch:atmospheric_pressure");
    assert_eq!(reason(&with("expansion", q("3", "bar"))), "dimension_mismatch:expansion");
    assert_eq!(reason(&with("vessel_volume", q("60", "m3/s"))), "dimension_mismatch:vessel_volume");
    assert_eq!(
        reason(&eval(req(rule, "le", absolute("60"), q("0", "l")))),
        "comparator_not_supported"
    );
    // The atmospheric pressure is required: a note that states gauge pressures and none is never
    // silently taken as absolute (850 l, gauge 1.3 and 3.7 bar, a vessel of 45 l).
    let mut gauge_only = vessel("45");
    gauge_only.as_object_mut().unwrap().remove("atmospheric_pressure");
    assert_eq!(reason(&eval(min(rule, gauge_only, q("0", "l")))), "missing_input:atmospheric_pressure");
    // A gauge initial pressure of zero is allowed once the atmospheric pressure is stated.
    let mut gauge = absolute("60");
    gauge["initial_pressure"] = q("0", "bar");
    gauge["atmospheric_pressure"] = q("1", "bar");
    assert_eq!(eval(min(rule, gauge, q("0", "l")))["state"], "satisfied");
    // An initial pressure of zero with an atmospheric pressure of zero is not positive.
    let mut zero = absolute("60");
    zero["initial_pressure"] = q("0", "bar");
    assert_eq!(reason(&eval(min(rule, zero, q("0", "l")))), "non_positive_input:initial_pressure");
}

// ---- R75: domestic water simultaneity ---------------------------------------------------------

/// Six outlets of 0.21, 0.21, 0.15, 0.1, 0.1 and 0.33 l/s (1.1 l/s) and a coefficient of 0.7:
/// 0.7 x 1.1 / sqrt(5) = 0.344354 l/s.
fn outlets(design: &str) -> Value {
    json!({
        "design_flow": q(design, "l/s"),
        "coefficient": q("0,7", "1"),
        "count": q("6", "u"),
        "outlet.1": q("0,21", "l/s"),
        "outlet.2": q("0,21", "l/s"),
        "outlet.3": q("0,15", "l/s"),
        "outlet.4": q("0,1", "l/s"),
        "outlet.5": q("0,1", "l/s"),
        "outlet.6": q("0,33", "l/s"),
    })
}

/// Five outlets of 0.3 l/s and a coefficient of 0.8: 0.8 x 1.5 / sqrt(4) = 0.6 l/s exactly.
fn exact(design: &str) -> Value {
    let mut inputs = json!({
        "design_flow": q(design, "l/s"),
        "coefficient": q("0,8", "1"),
        "count": q("5", "u"),
    });
    for i in 1..=5 {
        inputs[format!("outlet.{i}")] = q("0,3", "l/s");
    }
    inputs
}

#[test]
fn domestic_flow_decided_by_squaring() {
    let rule = "domestic_simultaneity";
    let out = eval(min(rule, outlets("0,35"), q("0", "l/s")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(eval(min(rule, outlets("0,34"), q("0", "l/s")))["state"], "violated");
    // The probable flow shown is rounded up to 12 decimals, in m3/s: 3.44354468535e-4 -> ...536e-4.
    let shown = rat(&out["computed"]);
    let scale = BigInt::from(10u64).pow(12);
    let truth = r(7 * 11, 10 * 10_000); // c x S in m3/s
    let n_less_one = r(5, 1);
    let square = &truth * &truth / &n_less_one; // Qp^2
    assert!(&shown * &shown >= square, "rounded up");
    let below = &shown - BigRational::new(BigInt::from(1), scale);
    assert!(&below * &below < square, "the least such value");
    assert_eq!(out["value"]["unit"], "m3/s");
    // The bound shown is the probable flow rounded up, plus the reserve.
    assert_eq!(rat(&out["effective_bound"]), shown);
    // An absolute reserve of 0.005 l/s still holds (0.345 >= 0.34435), 0.01 l/s does not.
    assert_eq!(eval(min(rule, outlets("0,35"), q("0,005", "l/s")))["state"], "satisfied");
    let out = eval(min(rule, outlets("0,35"), q("0,01", "l/s")));
    assert_eq!(out["state"], "violated", "{out}");
    // A relative reserve of 1 % holds (0.34653), 2 % does not (0.34314).
    assert_eq!(eval(min(rule, outlets("0,35"), q("1", "%")))["state"], "satisfied");
    assert_eq!(eval(min(rule, outlets("0,35"), q("2", "%")))["state"], "violated");
    // A reserve larger than the design flow itself: violated, whatever the outlets.
    let out = eval(min(rule, outlets("0,35"), q("1", "l/s")));
    assert_eq!(out["state"], "violated", "{out}");
}

#[test]
fn domestic_flow_boundary() {
    let rule = "domestic_simultaneity";
    let out = eval(min(rule, exact("0,6"), q("0", "l/s")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["computed"]), r(6, 10_000));
    assert_eq!(rat(&out["value"]), r(6, 10_000));
    let out = eval(req(rule, "gt", exact("0,6"), q("0", "l/s")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(eval(min(rule, exact("0,599999"), q("0", "l/s")))["state"], "violated");
    assert_eq!(eval(min(rule, exact("0,600001"), q("0", "l/s")))["state"], "satisfied");
    // A reserve of exactly the margin: 0.65 l/s less 0.05 l/s, "ge" and not "gt".
    assert_eq!(eval(min(rule, exact("0,65"), q("0,05", "l/s")))["state"], "satisfied");
    assert_eq!(eval(req(rule, "gt", exact("0,65"), q("0,05", "l/s")))["state"], "violated");
}

#[test]
fn domestic_flow_refusals() {
    let rule = "domestic_simultaneity";
    let with = |name: &str, value: Value| {
        let mut inputs = exact("0,7");
        inputs[name] = value;
        eval(min(rule, inputs, q("0", "l/s")))
    };
    // One outlet has no simultaneity, a count is a whole number of units, the list is the count.
    let mut one = json!({
        "design_flow": q("0,7", "l/s"), "coefficient": q("0,8", "1"),
        "count": q("1", "u"), "outlet.1": q("0,3", "l/s"),
    });
    assert_eq!(reason(&eval(min(rule, one.clone(), q("0", "l/s")))), "out_of_range:count");
    one["count"] = q("0", "u");
    assert_eq!(reason(&eval(min(rule, one, q("0", "l/s")))), "out_of_range:count");
    assert_eq!(reason(&with("count", q("2,5", "u"))), "not_a_whole_number:count");
    assert_eq!(reason(&with("count", q("6", "u"))), "count_mismatch:count");
    assert_eq!(reason(&with("count", q("5", "1"))), "dimension_mismatch:count");
    assert_eq!(reason(&with("coefficient", q("0", "1"))), "non_positive_input:coefficient");
    assert_eq!(reason(&with("coefficient", q("0,8", "l/s"))), "dimension_mismatch:coefficient");
    assert_eq!(reason(&with("outlet.2", q("0", "l/s"))), "non_positive_input:outlet.2");
    assert_eq!(reason(&with("outlet.2", q("0,3", "m"))), "dimension_mismatch:outlet.2");
    assert_eq!(reason(&with("design_flow", q("0,7", "m"))), "dimension_mismatch:design_flow");
    let mut no_outlet = exact("0,7");
    for i in 1..=5 {
        no_outlet.as_object_mut().unwrap().remove(&format!("outlet.{i}"));
    }
    assert_eq!(reason(&eval(min(rule, no_outlet, q("0", "l/s")))), "missing_input:outlet.1");
    // A minimum only.
    assert_eq!(
        reason(&eval(req(rule, "le", exact("0,7"), q("0", "l/s")))),
        "comparator_not_supported"
    );
}

/// R106: 150 outlets in two groups, 100 of 0.1 l/s and 50 of 0.2 l/s, with a coefficient of 0.7:
/// 0.7 x 20 / sqrt(149) = 1.146930 l/s. One list could not hold them (100 items at most).
fn groups(design: &str, count: &str) -> Value {
    json!({
        "design_flow": q(design, "l/s"),
        "coefficient": q("0,7", "1"),
        "count": q(count, "u"),
        "group.1.flow": q("0,1", "l/s"),
        "group.1.outlets": q("100", "u"),
        "group.2.flow": q("0,2", "l/s"),
        "group.2.outlets": q("50", "u"),
    })
}

#[test]
fn domestic_flow_of_groups_beyond_a_hundred_outlets() {
    let rule = "domestic_simultaneity";
    let out = eval(min(rule, groups("1,15", "150"), q("0", "l/s")));
    assert_eq!(out["state"], "satisfied", "{out}");
    let shown = f(&rat(&out["computed"]));
    assert!((shown - 0.7 * 0.02 / 149f64.sqrt()).abs() < 1e-12, "{out}");
    assert_eq!(
        eval(min(rule, groups("1,14", "150"), q("0", "l/s")))["state"],
        "violated"
    );
    // The count is every outlet of every group, and of the single outlets beside them.
    assert_eq!(
        reason(&eval(min(rule, groups("1,15", "2"), q("0", "l/s")))),
        "count_mismatch:count"
    );
    let mut mixed = groups("1,16", "151");
    mixed["outlet.1"] = q("0,15", "l/s");
    let out = eval(min(rule, mixed, q("0", "l/s")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert!(
        (f(&rat(&out["computed"])) - 0.7 * 0.02015 / 150f64.sqrt()).abs() < 1e-12,
        "{out}"
    );
    // A group's number is a positive whole number, its flow positive.
    let mut bad = groups("1,15", "150");
    bad["group.2.outlets"] = q("2,5", "u");
    assert_eq!(
        reason(&eval(min(rule, bad, q("0", "l/s")))),
        "not_a_whole_number:group.2.outlets"
    );
    let mut bad = groups("1,15", "100");
    bad["group.2.outlets"] = q("0", "u");
    assert_eq!(
        reason(&eval(min(rule, bad, q("0", "l/s")))),
        "non_positive_input:group.2.outlets"
    );
    let mut bad = groups("1,15", "150");
    bad["group.1.flow"] = q("0", "l/s");
    assert_eq!(
        reason(&eval(min(rule, bad, q("0", "l/s")))),
        "non_positive_input:group.1.flow"
    );
    let mut bad = groups("1,15", "150");
    bad.as_object_mut().unwrap().remove("group.2.outlets");
    assert_eq!(
        reason(&eval(min(rule, bad, q("0", "l/s")))),
        "missing_input:group.2.outlets"
    );
}

// ---- R76: gravity flow ------------------------------------------------------------------------

/// K = 71, a wetted area of 0.0314 m2, a hydraulic radius of 0.0393 m and a slope of 12 mm/m:
/// 71 x 0.0314 x 0.0393^(2/3) x 0.012^(1/2) = 0.0282297470515 m3/s.
fn gravity(flow: &str) -> Value {
    json!({
        "flow": q(flow, "l/s"),
        "strickler": q("71", "1"),
        "wetted_area": q("0,0314", "m2"),
        "hydraulic_radius": q("0,0393", "m"),
        "slope": q("12", "mm/m"),
    })
}

/// K = 50, 0.1 m2, Rh = 0.008 m (Rh^(2/3) = 0.04) and a slope of 0.25 % (sqrt = 0.05): 0.01 m3/s.
fn gravity_exact(flow: &str) -> Value {
    json!({
        "flow": q(flow, "l/s"),
        "strickler": q("50", "1"),
        "wetted_area": q("0,1", "m2"),
        "hydraulic_radius": q("0,008", "m"),
        "slope": q("0,25", "%"),
    })
}

#[test]
fn gravity_capacity_by_sixth_powers() {
    let rule = "gravity_flow";
    let out = eval(min(rule, gravity("28"), q("0", "l/s")));
    assert_eq!(out["state"], "satisfied", "{out}");
    // The capacity shown is rounded down to 12 decimals: 0.028229747051 m3/s.
    assert_eq!(rat(&out["value"]), r(28_229_747_051, 1_000_000_000_000));
    assert_eq!(rat(&out["computed"]), rat(&out["value"]));
    assert_eq!(rat(&out["effective_bound"]), r(28, 1000));
    assert_eq!(eval(min(rule, gravity("28,3"), q("0", "l/s")))["state"], "violated");
    // A reserve of 0.2 l/s: 28.2 holds (28.2297), 28.3 does not; a relative reserve of 12 % on 25 l/s.
    assert_eq!(eval(min(rule, gravity("28"), q("0,2", "l/s")))["state"], "satisfied");
    assert_eq!(eval(min(rule, gravity("28"), q("0,3", "l/s")))["state"], "violated");
    assert_eq!(eval(min(rule, gravity("25"), q("12", "%")))["state"], "satisfied");
    assert_eq!(eval(min(rule, gravity("25"), q("13", "%")))["state"], "violated");
    // The slope however it is written.
    for slope in [q("1,2", "cm/m"), q("1,2", "%"), q("12", "mm/m")] {
        let mut inputs = gravity("28");
        inputs["slope"] = slope;
        let out = eval(min(rule, inputs, q("0", "l/s")));
        assert_eq!(rat(&out["value"]), r(28_229_747_051, 1_000_000_000_000), "{out}");
    }
    // Not a bare number: "1,2" would be a percentage as often as a ratio.
    for bare in [q("0,012", "1"), q("0,012", "-")] {
        let mut inputs = gravity("28");
        inputs["slope"] = bare;
        let out = eval(min(rule, inputs, q("0", "l/s")));
        assert_eq!(reason(&out), "unit_required:slope");
    }
}

#[test]
fn gravity_capacity_boundary() {
    let rule = "gravity_flow";
    let out = eval(min(rule, gravity_exact("10"), q("0", "l/s")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(rat(&out["value"]), r(1, 100));
    let out = eval(req(rule, "gt", gravity_exact("10"), q("0", "l/s")));
    assert_eq!(out["state"], "violated", "{out}");
    assert_eq!(eval(min(rule, gravity_exact("10,000001"), q("0", "l/s")))["state"], "violated");
    assert_eq!(eval(min(rule, gravity_exact("9,999999"), q("0", "l/s")))["state"], "satisfied");
}

#[test]
fn gravity_refusals() {
    let rule = "gravity_flow";
    let with = |name: &str, value: Value| {
        let mut inputs = gravity("28");
        inputs[name] = value;
        eval(min(rule, inputs, q("0", "l/s")))
    };
    assert_eq!(reason(&with("slope", q("0", "mm/m"))), "non_positive_input:slope");
    assert_eq!(reason(&with("strickler", q("0", "1"))), "non_positive_input:strickler");
    assert_eq!(reason(&with("wetted_area", q("0", "m2"))), "non_positive_input:wetted_area");
    assert_eq!(reason(&with("hydraulic_radius", q("0", "m"))), "non_positive_input:hydraulic_radius");
    assert_eq!(reason(&with("flow", q("0", "l/s"))), "non_positive_input:flow");
    assert_eq!(reason(&with("slope", q("12", "m"))), "dimension_mismatch:slope");
    assert_eq!(reason(&with("hydraulic_radius", q("0,04", "m2"))), "dimension_mismatch:hydraulic_radius");
    assert_eq!(reason(&with("slope", q("12", "MM/M"))), "unknown_unit:slope");
    assert_eq!(
        reason(&eval(req(rule, "le", gravity("28"), q("0", "l/s")))),
        "comparator_not_supported"
    );
}

// ---- R77: insulation --------------------------------------------------------------------------

/// A conductivity of 0.037 W/(m.K), 48 K between the fluid and the ambient, a 60.3 mm pipe insulated
/// to 114 mm: q = 2 pi x 0.037 x 48 / ln(114 / 60.3) = 17.52163 W/m (ln = 0.636866).
fn insulated(stated: &str) -> Value {
    json!({
        "conductivity": q("0,037", "W/(m.K)"),
        "temperature_difference": q("48", "K"),
        "outer_diameter": q("114", "mm"),
        "inner_diameter": q("60,3", "mm"),
        "stated": q(stated, "W/m"),
    })
}

fn heat(inputs: Value, threshold: Value) -> Value {
    req("insulation_heat_loss_consistency", "le", inputs, threshold)
}

/// The bracket of ln(De / Di) is checked here with integers, independently of the engine: with
/// e_lo and e_hi written again, e_hi^p <= r^q and r^q <= e_lo^p'.
fn bracket_holds(out: &Value, outer: u64, inner: u64) -> bool {
    let w = out["witnesses"].as_array().expect("witnesses");
    let (lo, hi) = (pair(&w[0]), pair(&w[1]));
    // The pairs are reduced fractions: each carries its own denominator.
    let num = |x: &BigRational| x.numer().to_string().parse::<u32>().unwrap();
    let den = |x: &BigRational| x.denom().to_string().parse::<u32>().unwrap();
    let (p, q, p2, q2) = (num(&lo), den(&lo), num(&hi), den(&hi));
    if lo >= hi || q > 10_000 || q2 > 10_000 {
        return false;
    }
    let big = |x: u64| BigInt::from(x);
    let ten15 = big(10).pow(15);
    let below = big(2_718_281_828_459_046).pow(p) * big(inner).pow(q)
        <= big(outer).pow(q) * ten15.pow(p);
    let above = big(outer).pow(q2) * ten15.pow(p2)
        <= big(2_718_281_828_459_045).pow(p2) * big(inner).pow(q2);
    below && above
}

#[test]
fn insulation_loss_against_the_stated_one() {
    // The stated loss is 0.0216 W/m off; the bracket at 1/1000 is enough for 0.1 W/m.
    let out = eval(heat(insulated("17,5"), q("0,1", "W/m")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert!(bracket_holds(&out, 1140, 603), "{out}");
    let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
    assert!(f(&lo) <= 17.521631 && 17.521631 <= f(&hi), "{out}");
    assert_eq!(out["interval"][0]["unit"], "W/m");
    let w = out["witnesses"].as_array().unwrap();
    assert!(f(&(pair(&w[1]) - pair(&w[0]))) > 5e-4, "first bracket: {out}");
    // Relative: 0.12 % off.
    let out = eval(heat(insulated("17,5"), q("1", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert_eq!(out["unit"].as_str().unwrap_or("1"), "1");
    let out = eval(heat(insulated("17,5"), q("0,1", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    // A loss far off.
    let out = eval(heat(insulated("22"), q("1", "W/m")));
    assert_eq!(out["state"], "violated", "{out}");
    assert!(bracket_holds(&out, 1140, 603), "{out}");
}

#[test]
fn insulation_refines_the_bracket_then_gives_up() {
    // 17.53 W/m lies in the first bracket of the loss ([17.517, 17.546]): it cannot decide a
    // threshold of 0.005 W/m (the true deviation is 0.0084), the second bracket (1/10000) does.
    let out = eval(heat(insulated("17,53"), q("0,005", "W/m")));
    assert_eq!(out["state"], "violated", "{out}");
    assert!(bracket_holds(&out, 1140, 603), "{out}");
    let w = out["witnesses"].as_array().unwrap();
    assert!(f(&(pair(&w[1]) - pair(&w[0]))) < 2e-4, "second bracket: {out}");
    // 0.0084 W/m is just above the deviation of 0.00837 W/m, within the second bracket: too close.
    let out = eval(heat(insulated("17,53"), q("0,0084", "W/m")));
    assert_eq!(reason(&out), "too_close_to_decide");
    // A ratio of diameters too close to one has no logarithm to bracket.
    let mut inputs = insulated("17,5");
    inputs["outer_diameter"] = q("60,301", "mm");
    assert_eq!(reason(&eval(heat(inputs, q("0,1", "W/m")))), "too_close_to_decide");
}

/// R106, the case of the audit: a DN 50 pipe (60.3 mm) under 30 mm of insulation of 0.035
/// W/(m.K), 50 K: 15.92047 W/m without the surface resistance, 14.55770 W/m with h = 9 W/(m2.K)
/// (pi x 50 / (ln(120.3 / 60.3) / 0.07 + 1 / (9 x 0.1203))).
fn audit_pipe(stated: &str, h: Option<&str>) -> Value {
    let mut inputs = json!({
        "conductivity": q("0,035", "W/(m.K)"),
        "temperature_difference": q("50", "K"),
        "outer_diameter": q("120,3", "mm"),
        "inner_diameter": q("60,3", "mm"),
        "stated": q(stated, "W/m"),
    });
    if let Some(h) = h {
        inputs["surface_coefficient"] = q(h, "W/(m2.K)");
    }
    inputs
}

#[test]
fn insulation_with_its_surface_resistance() {
    // The note's loss, computed with the surface resistance, within 5 %: satisfied with h,
    // violated without it (the model of version 1 expects 15.92 W/m).
    let out = eval(heat(audit_pipe("14,56", Some("9")), q("5", "%")));
    assert_eq!(out["state"], "satisfied", "{out}");
    assert!(bracket_holds(&out, 1203, 603), "{out}");
    let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
    assert!(f(&lo) <= 14.557703 && 14.557703 <= f(&hi), "{out}");
    let out = eval(heat(audit_pipe("14,56", None), q("5", "%")));
    assert_eq!(out["state"], "violated", "{out}");
    let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
    assert!(f(&lo) <= 15.920467 && 15.920467 <= f(&hi), "{out}");
    // Tight: 0.01 W/m around 14.5577.
    assert_eq!(
        eval(heat(audit_pipe("14,56", Some("9")), q("0,01", "W/m")))["state"],
        "satisfied"
    );
    assert_eq!(
        eval(heat(audit_pipe("14,6", Some("9")), q("0,01", "W/m")))["state"],
        "violated"
    );
    // A coefficient of zero or of another dimension is refused.
    assert_eq!(
        reason(&eval(heat(audit_pipe("14,56", Some("0")), q("5", "%")))),
        "non_positive_input:surface_coefficient"
    );
    let mut inputs = audit_pipe("14,56", None);
    inputs["surface_coefficient"] = q("9", "W/(m.K)");
    assert_eq!(
        reason(&eval(heat(inputs, q("5", "%")))),
        "dimension_mismatch:surface_coefficient"
    );
}

#[test]
fn insulation_refusals() {
    let with = |name: &str, value: Value| {
        let mut inputs = insulated("17,5");
        inputs[name] = value;
        eval(heat(inputs, q("0,1", "W/m")))
    };
    assert_eq!(reason(&with("outer_diameter", q("60,3", "mm"))), "outer_diameter_not_above_inner");
    assert_eq!(reason(&with("outer_diameter", q("50", "mm"))), "outer_diameter_not_above_inner");
    assert_eq!(reason(&with("inner_diameter", q("0", "mm"))), "non_positive_input:inner_diameter");
    assert_eq!(reason(&with("conductivity", q("0", "W/(m.K)"))), "non_positive_input:conductivity");
    assert_eq!(reason(&with("temperature_difference", q("-48", "K"))), "invalid_value:temperature_difference");
    assert_eq!(reason(&with("temperature_difference", q("0", "K"))), "non_positive_input:temperature_difference");
    assert_eq!(reason(&with("stated", q("17,5", "W"))), "dimension_mismatch:stated");
    assert_eq!(reason(&with("conductivity", q("0,037", "W/m"))), "dimension_mismatch:conductivity");
    // A minimum is no deviation.
    let out = eval(req(
        "insulation_heat_loss_consistency",
        "ge",
        insulated("17,5"),
        q("0,1", "W/m"),
    ));
    assert_eq!(reason(&out), "comparator_not_supported");
    // A threshold of another dimension.
    let out = eval(heat(insulated("17,5"), q("0,1", "W")));
    assert_eq!(reason(&out), "dimension_mismatch:threshold");
}

proptest! {
    /// The power carried and the emitters, against exact integer arithmetic: whole watts here.
    #[test]
    fn transported_power_matches_integers(
        flow in 1u64..500,      // tenths of litres per second
        dt in 1u64..60,
        emitters in proptest::collection::vec(1u64..40_000, 1..6),
    ) {
        let mut inputs = json!({
            "flow": q(&format!("{}", flow as f64 / 10.0), "l/s"),
            "density": q("1000", "kg/m3"),
            "heat_capacity": q("4000", "J/(kg.K)"),
            "temperature_difference": q(&dt.to_string(), "K"),
        });
        for (i, e) in emitters.iter().enumerate() {
            inputs[format!("emitter.{}", i + 1)] = q(&e.to_string(), "W");
        }
        // 1000 x 4000 x (flow / 10 / 1000) x dt = 400 flow dt watts.
        let capacity = 400 * flow * dt;
        let sum: u64 = emitters.iter().sum();
        let out = eval(min("transported_power_vs_emitters", inputs, q("0", "W")));
        prop_assert_eq!(out["state"] == "satisfied", capacity >= sum, "{}", out);
        prop_assert_eq!(rat(&out["value"]), r(capacity as i64, 1));
    }

    /// The probable flow against floating point, away from the boundary.
    #[test]
    fn domestic_flow_matches_floating_point(
        c in 1u64..10,
        flows in proptest::collection::vec(1u64..40, 2..9),
        design in 1u64..300,
    ) {
        let n = flows.len();
        let s: f64 = flows.iter().map(|x| *x as f64 / 100.0).sum();
        let qp = c as f64 / 10.0 * s / ((n - 1) as f64).sqrt();
        let a = design as f64 / 100.0;
        prop_assume!((a - qp).abs() > 1e-6);
        let mut inputs = json!({
            "design_flow": q(&format!("{a}"), "l/s"),
            "coefficient": q(&format!("{}", c as f64 / 10.0), "1"),
            "count": q(&n.to_string(), "u"),
        });
        for (i, x) in flows.iter().enumerate() {
            inputs[format!("outlet.{}", i + 1)] = q(&format!("{}", *x as f64 / 100.0), "l/s");
        }
        let out = eval(min("domestic_simultaneity", inputs, q("0", "l/s")));
        prop_assert_eq!(out["state"] == "satisfied", a >= qp, "{}", out);
        // Rounded up: never below the true flow, within 1e-12 m3/s of it.
        let shown = f(&rat(&out["computed"]));
        prop_assert!(shown >= qp / 1000.0 * (1.0 - 1e-12) && shown <= qp / 1000.0 + 2e-12, "{}", out);
    }

    /// The gravity capacity against floating point, away from the boundary.
    #[test]
    fn gravity_matches_floating_point(
        k in 30u64..110,
        area in 1u64..500,      // cm2
        radius in 5u64..200,    // mm
        slope in 1u64..60,      // mm/m
        flow in 1u64..400,      // l/s / 10
    ) {
        let cap = k as f64 * (area as f64 / 1e4) * (radius as f64 / 1e3).powf(2.0 / 3.0)
            * (slope as f64 / 1e3).sqrt();
        let demand = flow as f64 / 10_000.0;
        prop_assume!((cap - demand).abs() > 1e-9);
        let inputs = json!({
            "flow": q(&format!("{}", flow as f64 / 10.0), "l/s"),
            "strickler": q(&k.to_string(), "1"),
            "wetted_area": q(&area.to_string(), "cm2"),
            "hydraulic_radius": q(&radius.to_string(), "mm"),
            "slope": q(&slope.to_string(), "mm/m"),
        });
        let out = eval(min("gravity_flow", inputs, q("0", "l/s")));
        prop_assert_eq!(out["state"] == "satisfied", cap >= demand, "{}", out);
        // Rounded down.
        let shown = f(&rat(&out["value"]));
        prop_assert!(shown <= cap * (1.0 + 1e-12) && shown >= cap - 2e-12, "{}", out);
    }

    /// The insulation bracket contains the floating point value and passes the integer checks.
    #[test]
    fn insulation_bracket_contains_the_value(
        lambda in 20u64..90,    // thousandths of W/(m.K)
        dt in 5u64..120,
        inner in 20u64..400,    // mm
        thickness in 10u64..120,
        spread in 1u32..40,
    ) {
        let outer = inner + 2 * thickness;
        let q_true = 2.0 * std::f64::consts::PI * (lambda as f64 / 1000.0) * dt as f64
            / (outer as f64 / inner as f64).ln();
        let stated = format!("{:.6}", q_true * (1.0 + f64::from(spread) / 100.0));
        let inputs = json!({
            "conductivity": q(&format!("{}", lambda as f64 / 1000.0), "W/(m.K)"),
            "temperature_difference": q(&dt.to_string(), "K"),
            "outer_diameter": q(&outer.to_string(), "mm"),
            "inner_diameter": q(&inner.to_string(), "mm"),
            "stated": q(&stated, "W/m"),
        });
        let out = eval(heat(inputs, q("50", "%")));
        prop_assert!(out["state"] == "satisfied" || out["state"] == "violated", "{}", out);
        prop_assert!(bracket_holds(&out, outer, inner), "{}", out);
        let (lo, hi) = (rat(&out["interval"][0]), rat(&out["interval"][1]));
        prop_assert!(f(&lo) <= q_true * (1.0 + 1e-12) && q_true * (1.0 - 1e-12) <= f(&hi), "{}", out);
        prop_assert_eq!(out["state"] == "satisfied", f64::from(spread) <= 50.0);
    }
}
