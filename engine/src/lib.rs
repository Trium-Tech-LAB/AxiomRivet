//! Deterministic rule engine. Exact rational arithmetic: no floating point takes part in any
//! comparison. Rules are compiled in; they are never loaded from a document or a model.

pub mod units;

use num_bigint::BigInt;
use num_integer::Integer;
use num_rational::BigRational;
use num_traits::Signed;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use units::Dimension;

/// Digits allowed on each side of the decimal separator of a value as written.
pub const MAX_DIGITS: usize = 12;

/// Rational bounds of pi used by `pipe_water_velocity_max`: 333/106 < pi < 355/113.
pub const PI_LOW: (u64, u64) = (333, 106);
pub const PI_HIGH: (u64, u64) = (355, 113);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Quantity {
    pub value: String,
    pub unit: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Comparator {
    Le,
    Lt,
    Ge,
    Gt,
}

impl Comparator {
    pub fn holds(self, lhs: &BigInt, rhs: &BigInt) -> bool {
        match self {
            Comparator::Le => lhs <= rhs,
            Comparator::Lt => lhs < rhs,
            Comparator::Ge => lhs >= rhs,
            Comparator::Gt => lhs > rhs,
        }
    }
    fn is_max(self) -> bool {
        matches!(self, Comparator::Le | Comparator::Lt)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Requirement {
    pub comparator: Comparator,
    pub threshold: Quantity,
    /// Non-negative, of the threshold's dimension, entered by the person who validated the
    /// requirement. Absent means zero.
    #[serde(default)]
    pub tolerance: Option<Quantity>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub rule: String,
    /// An input given as null counts as missing.
    #[serde(default)]
    pub inputs: BTreeMap<String, Option<Quantity>>,
    pub requirement: Requirement,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Satisfied,
    Violated,
    NotVerifiable,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Value {
    pub num: String,
    pub den: String,
    /// Rounded half up to three decimals, for display only.
    pub decimal: String,
    pub unit: &'static str,
}

/// The cross-multiplied inequality: with value a/b and bound c/d both reduced, lhs = a*d and
/// rhs = c*b; the requirement holds exactly when `lhs comparator rhs`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Certificate {
    pub comparator: Comparator,
    pub lhs: String,
    pub rhs: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PiBound {
    pub low: String,
    pub high: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Outcome {
    pub rule: String,
    pub rule_version: u32,
    pub state: State,
    pub reason: Option<String>,
    pub value: Option<Value>,
    /// The threshold, in SI.
    pub bound: Option<Value>,
    /// The tolerance, in SI, and the bound it gives: threshold + tolerance for a maximum,
    /// threshold - tolerance floored at zero for a minimum. The certificate is on this bound.
    pub tolerance: Option<Value>,
    pub effective_bound: Option<Value>,
    /// For a rule that brackets its value (pi), the lower and upper values.
    pub interval: Option<[Value; 2]>,
    pub pi_bound: Option<PiBound>,
    pub certificate: Option<Certificate>,
}

struct InputDef {
    name: &'static str,
    /// None: the dimension of the requirement's threshold.
    dimension: Option<Dimension>,
    positive: bool,
}

struct RuleDef {
    id: &'static str,
    version: u32,
    inputs: &'static [InputDef],
    /// None: any dimension, the input follows it.
    bound: Option<Dimension>,
    max_only: bool,
}

const RULES: &[RuleDef] = &[
    RuleDef {
        id: "duct_air_velocity_max",
        version: 2,
        inputs: &[
            InputDef {
                name: "flow",
                dimension: Some(Dimension::VolumeFlow),
                positive: false,
            },
            InputDef {
                name: "area",
                dimension: Some(Dimension::Area),
                positive: true,
            },
        ],
        bound: Some(Dimension::Velocity),
        // Despite its name, also a minimum velocity (step 31): v = Q / S is exact either way.
        max_only: false,
    },
    RuleDef {
        id: "pipe_water_velocity_max",
        version: 2,
        inputs: &[
            InputDef {
                name: "flow",
                dimension: Some(Dimension::VolumeFlow),
                positive: false,
            },
            InputDef {
                name: "diameter",
                dimension: Some(Dimension::Length),
                positive: true,
            },
        ],
        bound: Some(Dimension::Velocity),
        // Its bracketing of pi decides `holds` on the upper velocity, which a minimum would invert.
        max_only: true,
    },
    RuleDef {
        id: "threshold",
        version: 2,
        inputs: &[InputDef {
            name: "value",
            dimension: None,
            positive: false,
        }],
        bound: None,
        max_only: false,
    },
];

/// Identifiers and versions of the compiled-in rules.
pub fn rules() -> Vec<(&'static str, u32)> {
    RULES.iter().map(|r| (r.id, r.version)).collect()
}

/// Separators that may group the integer digits by three: space, no-break space, narrow no-break
/// space.
pub const GROUP_SEPARATORS: [char; 3] = [' ', '\u{00a0}', '\u{202f}'];

/// The integer digits without their grouping, if they are ungrouped or grouped by three.
fn ungroup(int: &str) -> Option<String> {
    let groups: Vec<&str> = int.split(GROUP_SEPARATORS).collect();
    let (first, rest) = groups.split_first()?;
    if rest.is_empty() {
        return Some(int.to_string());
    }
    if first.is_empty() || first.len() > 3 || rest.iter().any(|g| g.len() != 3) {
        return None;
    }
    Some(groups.concat())
}

/// Parses a non-negative decimal as written ("2000", "2 000", "0,20", "1.5") into an exact
/// rational. The digit limits count digits, not separators.
pub fn parse_decimal(text: &str) -> Option<BigRational> {
    let text = text.trim();
    let (int, frac) = match text.find([',', '.']) {
        Some(i) => (&text[..i], &text[i + 1..]),
        None => (text, ""),
    };
    let int = &ungroup(int)?;
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if int.is_empty()
        || int.len() > MAX_DIGITS
        || frac.len() > MAX_DIGITS
        || !digits(int)
        || !digits(frac)
    {
        return None;
    }
    if text.contains([',', '.']) && frac.is_empty() {
        return None;
    }
    let num: BigInt = format!("{int}{frac}").parse().ok()?;
    let den = BigInt::from(10u32).pow(frac.len() as u32);
    Some(BigRational::new(num, den))
}

fn rational(pair: (u64, u64)) -> BigRational {
    units::factor(pair.0, pair.1)
}

/// Rounded half up to three decimals; values are never negative here.
pub fn decimal(value: &BigRational) -> String {
    let scaled = value * BigRational::from_integer(BigInt::from(1000));
    let (q, r) = scaled.numer().div_rem(scaled.denom());
    let rounded = if r * 2 >= *scaled.denom() { q + 1 } else { q };
    let (int, frac) = rounded.div_rem(&BigInt::from(1000));
    format!("{int}.{:03}", frac.abs())
}

fn value_out(value: &BigRational, unit: &'static str) -> Value {
    Value {
        num: value.numer().to_string(),
        den: value.denom().to_string(),
        decimal: decimal(value),
        unit,
    }
}

pub fn certificate(
    value: &BigRational,
    bound: &BigRational,
    comparator: Comparator,
) -> (Certificate, bool) {
    let lhs = value.numer() * bound.denom();
    let rhs = bound.numer() * value.denom();
    let holds = comparator.holds(&lhs, &rhs);
    (
        Certificate {
            comparator,
            lhs: lhs.to_string(),
            rhs: rhs.to_string(),
        },
        holds,
    )
}

/// The bound a value is compared with: threshold + tolerance for a maximum, threshold - tolerance
/// floored at zero for a minimum.
pub fn effective_bound(
    threshold: &BigRational,
    tolerance: &BigRational,
    comparator: Comparator,
) -> BigRational {
    if comparator.is_max() {
        threshold + tolerance
    } else if tolerance >= threshold {
        BigRational::from_integer(BigInt::from(0))
    } else {
        threshold - tolerance
    }
}

/// A quantity read against its expected dimension, in SI.
fn read(q: &Quantity, expected: Dimension, what: &str) -> Result<BigRational, String> {
    let (dimension, n, d) = units::lookup(&q.unit).ok_or_else(|| format!("unknown_unit:{what}"))?;
    if dimension != expected {
        return Err(format!("dimension_mismatch:{what}"));
    }
    let value = parse_decimal(&q.value).ok_or_else(|| format!("invalid_value:{what}"))?;
    Ok(value * units::factor(n, d))
}

fn not_verifiable(rule: &RuleDef, reason: String) -> Outcome {
    Outcome {
        rule: rule.id.to_string(),
        rule_version: rule.version,
        state: State::NotVerifiable,
        reason: Some(reason),
        value: None,
        bound: None,
        tolerance: None,
        effective_bound: None,
        interval: None,
        pi_bound: None,
        certificate: None,
    }
}

/// Evaluates one request. An unknown rule is an error of the request; everything about the
/// inputs (missing, unknown unit, mixed dimensions) is a `not_verifiable` result with its reason.
pub fn evaluate(request: &Request) -> Result<Outcome, String> {
    let rule = RULES
        .iter()
        .find(|r| r.id == request.rule)
        .ok_or_else(|| format!("unknown rule {}", request.rule))?;
    Ok(evaluate_rule(rule, request).unwrap_or_else(|reason| not_verifiable(rule, reason)))
}

fn evaluate_rule(rule: &RuleDef, request: &Request) -> Result<Outcome, String> {
    let comparator = request.requirement.comparator;
    if rule.max_only && !comparator.is_max() {
        return Err("comparator_not_supported".into());
    }
    if let Some(name) = request
        .inputs
        .keys()
        .find(|k| !rule.inputs.iter().any(|i| i.name == k.as_str()))
    {
        return Err(format!("unexpected_input:{name}"));
    }
    let threshold = &request.requirement.threshold;
    let (bound_dimension, ..) = units::lookup(&threshold.unit).ok_or("unknown_unit:threshold")?;
    if rule.bound.is_some_and(|d| d != bound_dimension) {
        return Err("dimension_mismatch:threshold".into());
    }
    let mut values = BTreeMap::new();
    for input in rule.inputs {
        let q = request
            .inputs
            .get(input.name)
            .and_then(Option::as_ref)
            .ok_or_else(|| format!("missing_input:{}", input.name))?;
        let value = read(q, input.dimension.unwrap_or(bound_dimension), input.name)?;
        if input.positive && !value.is_positive() {
            return Err(format!("non_positive_input:{}", input.name));
        }
        values.insert(input.name, value);
    }
    let bound = read(threshold, bound_dimension, "threshold")?;
    let tolerance = match &request.requirement.tolerance {
        Some(q) => read(q, bound_dimension, "tolerance")?,
        None => BigRational::from_integer(BigInt::from(0)),
    };
    let effective = effective_bound(&bound, &tolerance, comparator);
    let unit = bound_dimension.si_unit();
    let outcome = |value: &BigRational, interval: Option<[Value; 2]>, pi_bound: Option<PiBound>| {
        let (certificate, holds) = certificate(value, &effective, comparator);
        Outcome {
            rule: rule.id.to_string(),
            rule_version: rule.version,
            state: if holds {
                State::Satisfied
            } else {
                State::Violated
            },
            reason: None,
            value: Some(value_out(value, unit)),
            bound: Some(value_out(&bound, unit)),
            tolerance: Some(value_out(&tolerance, unit)),
            effective_bound: Some(value_out(&effective, unit)),
            interval,
            pi_bound,
            certificate: Some(certificate),
        }
    };
    match rule.id {
        "duct_air_velocity_max" => Ok(outcome(&(&values["flow"] / &values["area"]), None, None)),
        "pipe_water_velocity_max" => {
            let four_q = &values["flow"] * BigRational::from_integer(BigInt::from(4));
            let d2 = &values["diameter"] * &values["diameter"];
            let high = &four_q / (rational(PI_LOW) * &d2);
            let low = &four_q / (rational(PI_HIGH) * &d2);
            let interval = Some([value_out(&low, unit), value_out(&high, unit)]);
            let pi = Some(PiBound {
                low: format!("{}/{}", PI_LOW.0, PI_LOW.1),
                high: format!("{}/{}", PI_HIGH.0, PI_HIGH.1),
            });
            // The value is certain to hold if its upper bound holds, certain to fail if its lower
            // bound fails; in between, pi is not known well enough to decide.
            if certificate(&high, &effective, comparator).1 {
                Ok(outcome(&high, interval, pi))
            } else if !certificate(&low, &effective, comparator).1 {
                Ok(outcome(&low, interval, pi))
            } else {
                let mut o = not_verifiable(rule, "pi_bound_inconclusive".into());
                o.interval = interval;
                o.pi_bound = pi;
                o.bound = Some(value_out(&bound, unit));
                o.tolerance = Some(value_out(&tolerance, unit));
                o.effective_bound = Some(value_out(&effective, unit));
                Ok(o)
            }
        }
        "threshold" => Ok(outcome(&values["value"], None, None)),
        _ => unreachable!("every compiled-in rule has a method"),
    }
}

/// Request JSON in, result JSON out.
pub fn run_json(input: &str) -> Result<String, String> {
    let request: Request =
        serde_json::from_str(input).map_err(|e| format!("invalid request: {e}"))?;
    let outcome = evaluate(&request)?;
    serde_json::to_string(&outcome).map_err(|e| e.to_string())
}

pub fn error_json(message: &str) -> String {
    serde_json::json!({ "error": message }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn duct(area: &str) -> Request {
        serde_json::from_value(serde_json::json!({
            "rule": "duct_air_velocity_max",
            "inputs": { "flow": { "value": "2000", "unit": "m3/h" }, "area": { "value": area, "unit": "m2" } },
            "requirement": { "comparator": "le", "threshold": { "value": "3", "unit": "m/s" } }
        }))
        .unwrap()
    }

    #[test]
    fn report_example_is_satisfied_at_25_over_9() {
        let o = evaluate(&duct("0,20")).unwrap();
        assert_eq!(o.state, State::Satisfied);
        let v = o.value.unwrap();
        assert_eq!(
            (v.num.as_str(), v.den.as_str(), v.decimal.as_str()),
            ("25", "9", "2.778")
        );
        assert_eq!(
            o.certificate.unwrap(),
            Certificate {
                comparator: Comparator::Le,
                lhs: "25".into(),
                rhs: "27".into()
            }
        );
    }

    #[test]
    fn grouped_digits_count_digits_not_separators() {
        let twelve = parse_decimal("123 456 789 012").unwrap();
        assert_eq!(twelve, parse_decimal("123456789012").unwrap());
        assert_eq!(
            parse_decimal("12 500,5").unwrap(),
            BigRational::new(125005.into(), 10.into())
        );
        assert!(parse_decimal("1 234 567 890 123").is_none());
        assert!(parse_decimal("1234 567").is_none());
        assert!(parse_decimal("1 234,567 8").is_none());
    }

    #[test]
    fn smaller_section_is_violated() {
        let o = evaluate(&duct("0.18")).unwrap();
        assert_eq!(o.state, State::Violated);
        assert_eq!(o.value.unwrap().num, "250");
    }
}
