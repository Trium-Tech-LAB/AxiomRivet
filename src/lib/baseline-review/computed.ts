// R82 and R143: a possible gap's recomputed value, stored as the engine gave it in its own unit,
// shown in the unit of the threshold it is read against. Pure: read by the screens.
import { FACTORS } from "../datasheet/factors";
import { datasheetUnitKind, foldUnit, megaPrefix } from "../requirements/values";

/**
 * The engine's recomputed value, as stored with its own unit, in the unit the threshold is written
 * in, so that the two read against each other (the engine computes in its own units: a flow in m3/s
 * against a threshold in m3/h). Rounded to three decimals, marked "≈" when rounded; null when the
 * units do not convert or the value is neither a fraction "num/den" nor a plain decimal.
 */
export function inThresholdUnit(
  computed: string,
  computedUnit: string,
  unit: string,
): string | null {
  if (megaPrefix(computedUnit) || megaPrefix(unit)) return null;
  const from = FACTORS[foldUnit(computedUnit)];
  const to = FACTORS[foldUnit(unit)];
  const kind = datasheetUnitKind(unit);
  if (!from || !to || kind === null || datasheetUnitKind(computedUnit) !== kind) return null;
  // The exact fraction the engine gave ("num/den"), else its decimal.
  const fraction = /^([-+]?)(\d{1,80})\/(\d{1,80})$/.exec(computed.trim());
  const m = fraction ?? /^([-+]?)(\d{1,40})(?:\.(\d{1,60}))?$/.exec(computed.trim());
  if (!m) return null;
  const decimals = fraction ? "" : (m[3] ?? "");
  const divisor = fraction ? BigInt(m[3] ?? "0") : 10n ** BigInt(decimals.length);
  if (divisor === 0n) return null;
  // value * from / to, as one fraction, then rounded half away from zero to three decimals.
  const num = BigInt((m[2] ?? "0") + decimals) * from[0] * to[1];
  const den = divisor * from[1] * to[0];
  const scaled = num * 1000n;
  const rounded = (scaled * 2n + den) / (den * 2n);
  const exact = scaled % den === 0n;
  const shown = (rounded % 1000n).toString().padStart(3, "0").replace(/0+$/, "");
  const sign = m[1] === "-" && rounded !== 0n ? "-" : "";
  const text = `${sign}${rounded / 1000n}${shown ? `.${shown}` : ""}`;
  return exact ? text : `≈ ${text}`;
}

/** The recomputed value of a possible gap as shown: in the threshold's unit when it converts. */
export function shownComputed(
  computed: string | null | undefined,
  computedUnit: string | null | undefined,
  unit: string,
  computedExact?: string | null,
): string {
  if (!computed) return "";
  if (!computedUnit) return computed;
  const converted = inThresholdUnit(computedExact || computed, computedUnit, unit);
  return converted !== null ? `${converted} ${unit}` : `${computed} ${computedUnit}`;
}
