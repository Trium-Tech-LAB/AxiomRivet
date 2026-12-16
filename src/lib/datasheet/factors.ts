// Pure: read by the server and by screens that convert a stored value for display.

// Factors to the base unit of each dimension, as fractions, so that a bound is compared exactly.
export const FACTORS: Record<string, [bigint, bigint]> = {
  m: [1n, 1n],
  cm: [1n, 100n],
  mm: [1n, 1000n],
  m2: [1n, 1n],
  cm2: [1n, 10_000n],
  mm2: [1n, 1_000_000n],
  "m3/h": [1n, 1n],
  "m3/s": [3600n, 1n],
  "l/s": [18n, 5n],
  "l/h": [1n, 1000n],
  "m/s": [1n, 1n],
  pa: [1n, 1n],
  kpa: [1000n, 1n],
  bar: [100_000n, 1n],
  w: [1n, 1n],
  kw: [1000n, 1n],
  "db(a)": [1n, 1n],
  // R55: the electrical units of R49.
  a: [1n, 1n],
  ka: [1000n, 1n],
  ma: [1n, 1000n],
  v: [1n, 1n],
  kv: [1000n, 1n],
  va: [1n, 1n],
  kva: [1000n, 1n],
  lx: [1n, 1n],
  lux: [1n, 1n],
  // R62: the low-current units of R57, in ampere-hours and in hours.
  ah: [1n, 1n],
  mah: [1n, 1000n],
  h: [1n, 1n],
  min: [1n, 60n],
  // R69: the sprinkler units of R64. A flow in litres per minute is 0.06 m3/h; the densities are
  // in litres per minute per square metre (a millimetre per minute is one of them), the K factors
  // each in their own unit, the pressure in pascals (a millibar is 100 Pa) and the linear losses
  // in pascals per metre.
  "l/min": [3n, 50n],
  "mm/min": [1n, 1n],
  "l/min/m2": [1n, 1n],
  "l/min/bar0.5": [1n, 1n],
  "l/min/bar^0.5": [1n, 1n],
  mbar: [100n, 1n],
  "pa/m": [1n, 1n],
  "kpa/m": [1000n, 1n],
  "bar/m": [100_000n, 1n],
  "mbar/m": [100n, 1n],
  // R78: the piping units. A metre of water column is exactly 9.80665 kPa, 980665 / 100 pascals; the
  // litre is its own base (a volume compares with a volume only); a loss per metre of pipe is
  // in watts per metre, a dimension of its own.
  mce: [980_665n, 100n],
  l: [1n, 1n],
  "w/m": [1n, 1n],
};
