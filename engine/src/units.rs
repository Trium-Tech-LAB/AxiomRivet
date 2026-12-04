//! Units and dimensions. Every conversion is an exact rational factor to the SI unit of the
//! dimension; a unit not listed here is refused, never guessed.

use num_bigint::BigInt;
use num_rational::BigRational;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Dimension {
    Length,
    Area,
    VolumeFlow,
    Velocity,
    Pressure,
    Power,
    /// A-weighted sound level: one unit, no conversion to or from any other unit.
    SoundLevel,
}

impl Dimension {
    /// SI unit in which results of this dimension are expressed.
    pub fn si_unit(self) -> &'static str {
        match self {
            Dimension::Length => "m",
            Dimension::Area => "m2",
            Dimension::VolumeFlow => "m3/s",
            Dimension::Velocity => "m/s",
            Dimension::Pressure => "Pa",
            Dimension::Power => "W",
            Dimension::SoundLevel => "dB(A)",
        }
    }
}

/// Folds a unit as written: lower case, no spaces, superscript two and three as digits.
pub fn fold(unit: &str) -> String {
    unit.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '\u{00b2}' => '2',
            '\u{00b3}' => '3',
            c => c,
        })
        .flat_map(char::to_lowercase)
        .collect()
}

/// (dimension, numerator, denominator) of the factor to SI, or None for an unknown unit.
pub fn lookup(unit: &str) -> Option<(Dimension, u64, u64)> {
    use Dimension::*;
    Some(match fold(unit).as_str() {
        "m" => (Length, 1, 1),
        "cm" => (Length, 1, 100),
        "mm" => (Length, 1, 1000),
        "m2" => (Area, 1, 1),
        "cm2" => (Area, 1, 10_000),
        "mm2" => (Area, 1, 1_000_000),
        "m3/s" => (VolumeFlow, 1, 1),
        "m3/h" => (VolumeFlow, 1, 3600),
        "l/s" => (VolumeFlow, 1, 1000),
        "l/h" => (VolumeFlow, 1, 3_600_000),
        "m/s" => (Velocity, 1, 1),
        "pa" => (Pressure, 1, 1),
        "kpa" => (Pressure, 1000, 1),
        "bar" => (Pressure, 100_000, 1),
        "w" => (Power, 1, 1),
        "kw" => (Power, 1000, 1),
        "db(a)" => (SoundLevel, 1, 1),
        _ => return None,
    })
}

/// The factor of a known unit, as an exact rational.
pub fn factor(num: u64, den: u64) -> BigRational {
    BigRational::new(BigInt::from(num), BigInt::from(den))
}
