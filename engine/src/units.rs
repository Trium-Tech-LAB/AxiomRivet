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
    /// A level in decibels, not weighted (R26): a band's level or weighting correction, an
    /// attenuation. Never compared with a level in dB(A) but through the acoustic rules, which
    /// take the sum's unit from the bound.
    Decibel,
    /// A number of occupants.
    Count,
    Volume,
    /// A dimensionless ratio: an efficiency, a share, a loss coefficient.
    Ratio,
    FlowPerPerson,
    FlowPerArea,
    AirChangeRate,
    PowerPerArea,
    Density,
    SpecificHeat,
    /// An absolute temperature, in kelvin; degrees Celsius are converted by adding 273.15.
    Temperature,
    PressurePerLength,
    /// Electric current (R49): a design current, a rating, a short-circuit current, a breaking
    /// capacity.
    Current,
    /// Electric voltage (R49).
    Voltage,
    /// Apparent power (R49), in volt-amperes; never converted to or from an active power.
    ApparentPower,
    /// Illuminance (R49), in lux.
    Illuminance,
    /// Resistivity of a conductor (R52), in ohm metres; usually written in ohm square
    /// millimetres per metre.
    Resistivity,
    /// Reactance per unit length of a cable (R52), in ohms per metre.
    ReactancePerLength,
    /// A resistance or a reactance (R53), in ohms.
    Resistance,
    /// Kinematic viscosity of a fluid (R25a), in square metres per second.
    KinematicViscosity,
    /// Thermal transmittance of a wall, U (R29a), in watts per square metre and kelvin.
    ThermalTransmittance,
    /// Linear thermal transmittance of a thermal bridge, psi (R29a), in watts per metre and
    /// kelvin.
    LinearTransmittance,
    /// Volumetric heat capacity of air (R29a), in joules per cubic metre and kelvin.
    VolumetricHeatCapacity,
    /// A number of devices, of ports or of addresses (R57), in units ("u"). Never a number of
    /// occupants (`Count`).
    Number,
    /// A duration (R57), in hours: a battery's standby or alarm duration.
    Duration,
    /// An electric charge (R57), in ampere-hours: a battery capacity.
    Charge,
    /// The K factor of a sprinkler head (R65), in litres per minute per square root of bar. Only
    /// `head_discharge` reads it; it converts to no other dimension.
    KFactor,
    /// A power per metre of pipe (R77): the loss per metre of an insulated pipe, in watts per
    /// metre. It converts to no other dimension (a power over a length is no derived quantity of
    /// the closed table of `quotient`).
    PowerPerLength,
    /// R107: a specific fan power, an electric power over an air flow, in watts per cubic metre per
    /// second; the quotient of a power by a volume flow (`quotient`).
    SpecificFanPower,
    /// R108: a specific enthalpy of moist air, in joules per kilogram.
    SpecificEnthalpy,
    /// R113: the factor k of a conductor in the adiabatic check k^2 S^2 >= I^2 t, in amperes times
    /// the square root of a second per square metre; usually written per square millimetre.
    AdiabaticFactor,
    /// R113: a let-through energy I^2 t, in square amperes times seconds.
    LetThroughEnergy,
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
            Dimension::Decibel => "dB",
            Dimension::KinematicViscosity => "m2/s",
            Dimension::ThermalTransmittance => "W/(m2.K)",
            Dimension::LinearTransmittance => "W/(m.K)",
            Dimension::VolumetricHeatCapacity => "J/(m3.K)",
            Dimension::Count => "pers",
            Dimension::Number => "u",
            Dimension::Duration => "h",
            Dimension::Charge => "Ah",
            Dimension::KFactor => "l/min/bar^0.5",
            Dimension::PowerPerLength => "W/m",
            Dimension::SpecificFanPower => "W/(m3/s)",
            Dimension::SpecificEnthalpy => "J/kg",
            Dimension::AdiabaticFactor => "A.s^0.5/m2",
            Dimension::LetThroughEnergy => "A2s",
            Dimension::Volume => "m3",
            Dimension::Ratio => "1",
            Dimension::FlowPerPerson => "m3/s/pers",
            Dimension::FlowPerArea => "m3/s/m2",
            Dimension::AirChangeRate => "1/s",
            Dimension::PowerPerArea => "W/m2",
            Dimension::Density => "kg/m3",
            Dimension::SpecificHeat => "J/(kg.K)",
            Dimension::Temperature => "K",
            Dimension::PressurePerLength => "Pa/m",
            Dimension::Current => "A",
            Dimension::Voltage => "V",
            Dimension::ApparentPower => "VA",
            Dimension::Illuminance => "lx",
            Dimension::Resistivity => "ohm.m",
            Dimension::ReactancePerLength => "ohm/m",
            Dimension::Resistance => "ohm",
        }
    }

    /// The dimension of a quotient a / b, from a closed table: the derived quantities of the HVAC
    /// dictionary (R23), or a dimensionless ratio of two quantities of one dimension. Anything
    /// else is refused.
    pub fn quotient(a: Dimension, b: Dimension) -> Option<Dimension> {
        use Dimension::*;
        match (a, b) {
            (VolumeFlow, Count) => Some(FlowPerPerson),
            (VolumeFlow, Area) => Some(FlowPerArea),
            (VolumeFlow, Volume) => Some(AirChangeRate),
            (Power, Area) => Some(PowerPerArea),
            (Pressure, Length) => Some(PressurePerLength),
            // R107: the specific fan power.
            (Power, VolumeFlow) => Some(SpecificFanPower),
            (a, b) if a == b && !matches!(a, Temperature | SoundLevel | Decibel) => Some(Ratio),
            _ => None,
        }
    }
}

/// A unit written with a capital M before a letter (MW, MVA, MA, MΩ): a mega prefix, which
/// folding would turn into milli, a factor of 10^9. Refused rather than misread (R49 to R53);
/// a capital M before a digit or a sign (M3/h, M/s) is the metre. Spaces between do not matter.
pub fn mega_prefix(unit: &str) -> bool {
    // Spaces are dropped first, as `fold` drops them: "M bar" is "Mbar".
    let mut chars = unit.chars().filter(|c| !c.is_whitespace());
    chars.next() == Some('M') && chars.next().is_some_and(char::is_alphabetic)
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
    if mega_prefix(unit) {
        return None;
    }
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
        "mbar" => (Pressure, 100, 1),
        // The decapascal of fan and smoke control notes, and the hectopascal. Folding loses case,
        // but no other prefix folds to these: a capital D or H before "Pa" is not a unit.
        "dapa" => (Pressure, 10, 1),
        "hpa" => (Pressure, 100, 1),
        "w" => (Power, 1, 1),
        "kw" => (Power, 1000, 1),
        "db(a)" => (SoundLevel, 1, 1),
        // R26: an unweighted level, a band's level or correction, an attenuation.
        "db" => (Decibel, 1, 1),
        "pers" => (Count, 1, 1),
        "m3" => (Volume, 1, 1),
        "l" => (Volume, 1, 1000),
        "%" => (Ratio, 1, 100),
        "1" | "-" => (Ratio, 1, 1),
        "m3/s/pers" | "m3/(s.pers)" => (FlowPerPerson, 1, 1),
        "m3/h/pers" | "m3/(h.pers)" => (FlowPerPerson, 1, 3600),
        "l/s/pers" | "l/(s.pers)" => (FlowPerPerson, 1, 1000),
        "m3/s/m2" | "m3/(s.m2)" => (FlowPerArea, 1, 1),
        "m3/h/m2" | "m3/(h.m2)" => (FlowPerArea, 1, 3600),
        "l/s/m2" | "l/(s.m2)" => (FlowPerArea, 1, 1000),
        "1/s" => (AirChangeRate, 1, 1),
        "1/h" | "vol/h" => (AirChangeRate, 1, 3600),
        "w/m2" => (PowerPerArea, 1, 1),
        "kg/m3" => (Density, 1, 1),
        "j/(kg.k)" | "j/(kg\u{00b7}k)" | "j/kg/k" => (SpecificHeat, 1, 1),
        "kj/(kg.k)" | "kj/(kg\u{00b7}k)" | "kj/kg/k" => (SpecificHeat, 1000, 1),
        "k" => (Temperature, 1, 1),
        // Affine: the reader adds 273.15 after this factor (see `CELSIUS_OFFSET`).
        "°c" | "degc" => (Temperature, 1, 1),
        "pa/m" => (PressurePerLength, 1, 1),
        // A linear loss of a water network, as a sprinkler or piping note writes it.
        "kpa/m" => (PressurePerLength, 1000, 1),
        "bar/m" => (PressurePerLength, 100_000, 1),
        "mbar/m" => (PressurePerLength, 100, 1),
        // R49. Folding loses case: "ma" is the milliampere (residual current devices), never a
        // megaampere; no megavolt-ampere or megawatt, whose folded spellings would read as milli.
        "a" => (Current, 1, 1),
        "ka" => (Current, 1000, 1),
        "ma" => (Current, 1, 1000),
        "v" => (Voltage, 1, 1),
        "kv" => (Voltage, 1000, 1),
        "va" => (ApparentPower, 1, 1),
        "kva" => (ApparentPower, 1000, 1),
        "lx" | "lux" => (Illuminance, 1, 1),
        // R52. The ohm folds to a lower-case omega from either of its code points (U+03A9,
        // U+2126). As for the ampere, "mω" is the milliohm, never a megohm.
        "ohm.mm2/m"
        | "ohm\u{00b7}mm2/m"
        | "\u{03c9}.mm2/m"
        | "\u{03c9}\u{00b7}mm2/m"
        | "\u{03c9}mm2/m" => (Resistivity, 1, 1_000_000),
        "ohm.m" | "ohm\u{00b7}m" | "\u{03c9}.m" | "\u{03c9}\u{00b7}m" => (Resistivity, 1, 1),
        "ohm/m" | "\u{03c9}/m" => (ReactancePerLength, 1, 1),
        "mohm/m" | "m\u{03c9}/m" => (ReactancePerLength, 1, 1000),
        "ohm/km" | "\u{03c9}/km" => (ReactancePerLength, 1, 1000),
        // R53: a resistance or a reactance of the fault loop.
        "ohm" | "\u{03c9}" => (Resistance, 1, 1),
        "mohm" | "m\u{03c9}" => (Resistance, 1, 1000),
        // R25a: kinematic viscosity; mm2/s is the centistokes.
        "m2/s" => (KinematicViscosity, 1, 1),
        "mm2/s" => (KinematicViscosity, 1, 1_000_000),
        // R29a: heat losses.
        "w/(m2.k)" | "w/(m2\u{00b7}k)" | "w/m2/k" => (ThermalTransmittance, 1, 1),
        "w/(m.k)" | "w/(m\u{00b7}k)" | "w/m/k" => (LinearTransmittance, 1, 1),
        "j/(m3.k)" | "j/(m3\u{00b7}k)" | "j/m3/k" => (VolumetricHeatCapacity, 1, 1),
        "kj/(m3.k)" | "kj/(m3\u{00b7}k)" | "kj/m3/k" => (VolumetricHeatCapacity, 1000, 1),
        "wh/(m3.k)" | "wh/(m3\u{00b7}k)" | "wh/m3/k" => (VolumetricHeatCapacity, 3600, 1),
        // R57: devices, durations, battery capacities. "mah" is the milliampere-hour: a mega
        // prefix (MAh) is refused above.
        "u" => (Number, 1, 1),
        "h" => (Duration, 1, 1),
        "min" => (Duration, 1, 60),
        "s" => (Duration, 1, 3600),
        // R113: a breaking time as a protective device's data states it.
        "ms" => (Duration, 1, 3_600_000),
        "ah" => (Charge, 1, 1),
        "mah" => (Charge, 1, 1000),
        // R64: sprinkler systems. A flow in litres per minute, a density in millimetres per
        // minute (one millimetre per minute is one litre per minute per square metre), a K factor
        // in litres per minute per square root of bar, written however the note writes it.
        "l/min" => (VolumeFlow, 1, 60_000),
        "mm/min" | "l/min/m2" | "l/(min.m2)" | "l/(min\u{00b7}m2)" => (FlowPerArea, 1, 60_000),
        "l/min/bar0.5"
        | "l/min/bar0,5"
        | "l/min/bar^0.5"
        | "l/min/bar^0,5"
        | "l/min/bar\u{00bd}"
        | "l/min/bar^\u{00bd}"
        | "l/min/\u{221a}bar"
        | "l/(min.bar0.5)"
        | "l/(min.bar^0.5)" => (KFactor, 1, 1),
        // R71, piping. A metre of water column is a pressure, exactly 9.80665 kilopascals
        // (980665 / 100 pascals): "mCE", "m CE" and "mWC" fold to these two. A capital M before the
        // letter is the refused mega prefix, never read as milli ("MCE" is not read). A slope is a
        // ratio, however it is written; the loss per metre of an insulated pipe has its own
        // dimension.
        "mce" | "mwc" => (Pressure, 980_665, 100),
        // A millimetre of water column, exactly 9.80665 pascals: "mmCE", "mm CE", "mmWC".
        "mmce" | "mmwc" => (Pressure, 980_665, 100_000),
        "mm/m" => (Ratio, 1, 1000),
        "cm/m" => (Ratio, 1, 100),
        "w/m" => (PowerPerLength, 1, 1),
        // R107: a specific fan power, as a note writes it (the unit is read whole: never as a
        // power followed by a flow).
        "w/(m3/s)" | "w.s/m3" | "ws/m3" => (SpecificFanPower, 1, 1),
        "kw/(m3/s)" => (SpecificFanPower, 1000, 1),
        "w/(m3/h)" => (SpecificFanPower, 3600, 1),
        "w/(l/s)" => (SpecificFanPower, 1000, 1),
        // R108: a specific enthalpy of moist air.
        "j/kg" => (SpecificEnthalpy, 1, 1),
        "kj/kg" => (SpecificEnthalpy, 1000, 1),
        // R113: the factor k of a conductor, per square millimetre (10^6 per square metre), and a
        // let-through energy. "a2s" folds "A2s" and "A²s"; "ka2s" is a square kiloampere second.
        "a.s^0.5/mm2" | "a.s0.5/mm2" | "a.s0,5/mm2" | "as^0.5/mm2" | "a\u{221a}s/mm2"
        | "a.\u{221a}s/mm2" | "a\u{00b7}s^0.5/mm2" => (AdiabaticFactor, 1_000_000, 1),
        "a.s^0.5/m2" | "as^0.5/m2" | "a\u{221a}s/m2" | "a.\u{221a}s/m2" => (AdiabaticFactor, 1, 1),
        "a2s" | "a2.s" => (LetThroughEnergy, 1, 1),
        "ka2s" | "ka2.s" => (LetThroughEnergy, 1_000_000, 1),
        _ => return None,
    })
}

/// Whether a unit is written in degrees Celsius: its value may be negative and 273.15 is added.
pub fn is_celsius(unit: &str) -> bool {
    matches!(fold(unit).as_str(), "°c" | "degc")
}

/// 273.15, added to a temperature in degrees Celsius.
pub const CELSIUS_OFFSET: (u64, u64) = (27315, 100);

/// The factor of a known unit, as an exact rational.
pub fn factor(num: u64, den: u64) -> BigRational {
    BigRational::new(BigInt::from(num), BigInt::from(den))
}
