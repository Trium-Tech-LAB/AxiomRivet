import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { GROUP_SEPARATORS, THRESHOLD_PATTERN } from "../requirements/values";
import type { EngineOutcome, EngineRequest } from "./engine.server";
import { FIXED_INPUTS } from "./rules";
import {
  isSystemPath,
  runSandboxed,
  SANDBOX,
  type Sandbox,
  sandboxProblem,
} from "./sandbox.server";

// Step 22: an independent second computation by Lean 4 of what the engine certifies. No Lean
// text comes from a model or a document: the templates and the rules are files of this
// repository, pinned by digest; the checker writes only digits and constructor names chosen
// from the lists below into the generated module.

export type LeanStatus = "proved" | "refuted" | "rejected" | "proof_unavailable";

export const LEAN_METHODS = [
  "duct",
  "pipeUpper",
  "pipeLower",
  "threshold",
  "ratio",
  "sumBalance",
  "covers",
  "statedDuct",
  "coilPower",
  "waterFlow",
  "heatRecovery",
  "classMatch",
  "powerBalance",
  "deviceRating",
  "permissibleCurrent",
  "voltageDropDerived",
  "voltageDropLine",
  "shortCircuit",
  "levelSumUpper",
  "levelSumLower",
  "chain",
  "frictionLaminar",
  "frictionUpper",
  "frictionLower",
  "heatLoss",
  "headDischarge",
  "hazenUpper",
  "hazenLower",
  "transportedPower",
  "expansionVessel",
  "simultaneity",
  "gravityFlow",
  "insulationUpper",
  "insulationLower",
  "coilEnthalpy",
  "valveDrop",
  "dropSum",
  "bandExcess",
  "thermal",
] as const;
export type LeanMethod = (typeof LEAN_METHODS)[number];

type Written = { value: string; unit: string };

/**
 * A term of a sum, as `Check.Term`: a quantity, a loss per metre times a length, a fitting, or a
 * power times its utilisation and simultaneity factors (R50).
 */
export type LeanTerm =
  | { kind: "q"; x: Written }
  | { kind: "linear"; r: Written; l: Written }
  | { kind: "fitting"; zeta: Written; v: Written }
  | { kind: "weighted"; p: Written; u: Written; s: Written }
  | { kind: "band"; l: Written; c: Written }
  /** R106: a conductance (U A or psi L) and the temperature on its far side. */
  | { kind: "linearAt"; r: Written; l: Written; t: Written };

export type LeanInput = {
  method: LeanMethod;
  /** What the engine claims, and the only template run: `holds` (satisfied) or `fails`. */
  expected: "holds" | "fails";
  /**
   * Flow, or the value of the threshold rule, as written; the numerator of `ratio`, the total of
   * `sumBalance`, the density of `covers` when it has fittings. Absent: a zero placeholder.
   */
  a: Written | null;
  /** Area or diameter as written; the denominator of `ratio`. Absent: a zero placeholder. */
  b: Written | null;
  /** The threshold as written; absent for `classMatch`. */
  bound: Written | null;
  /** Fixed inputs of the methods after `threshold`, in the order of `Check.Problem.sides`. */
  ins?: Written[];
  /** `classMatch`: stated and required rank of each component, computed here from the scales. */
  ranks?: [number, number][];
  /** `covers`: side A; `sumBalance`: the parts. */
  xs?: LeanTerm[];
  /** `covers`: side B. */
  ys?: LeanTerm[];
  /** The tolerance as written; absent means zero. Lean derives the effective bound from it. */
  tolerance?: { value: string; unit: string };
  comparator: "le" | "lt" | "ge" | "gt";
  certificate: { lhs: string; rhs: string };
  /** The value and effective bound the engine displays, which must give the certificate. */
  shown?: { value: { num: string; den: string }; bound: { num: string; den: string } };
  /** R25b: the brackets of powers of ten the engine found, in the order Lean checks them. */
  wit?: { num: string; den: string }[];
};

export type LeanResult = {
  status: LeanStatus;
  reason: string | null;
  toolchain: string | null;
  /** Rules, template and generated module as run: the stored, replayable statement. */
  statement: string | null;
  data: string | null;
  output: string;
  digests: Record<string, string>;
  /** The axioms Lean printed for each theorem of the template that succeeded. */
  axioms: Record<string, string[]> | null;
  durationMs: number;
};

/** Axioms a proof may rest on; anything else (sorryAx, ofReduceBool, a new axiom) is refused. */
export const ALLOWED_AXIOMS = ["propext", "Classical.choice", "Quot.sound"] as const;

/**
 * The toolchain and the sources Lean runs, pinned here in code rather than beside the files:
 * changing a rule or a template means changing these digests in a reviewed commit (a unit test
 * compares them with lean/).
 */
export const PINNED_TOOLCHAIN = "leanprover/lean4:v4.36.0";
export const PINNED_SOURCES: Record<string, string> = {
  "Check/Rules.lean": "e40c834bbbb253a8c472c438113f1b0798b1118be15cf8ca42d09f40fd11b8da",
  "templates/Holds.lean": "2a2e0f1a658345ec1a932a5916f5a9bdc53a2d9dc0cef2ce4766825d31c4b5b7",
  "templates/Refutes.lean": "3282505ddf713bde570b3545f11988fd276c8aefaeacddc5321eab2119080e06",
};

/** Tokens that must not appear in any file Lean runs. */
const FORBIDDEN =
  /(?<![\w#])(sorry|admit|axiom|native_decide|implemented_by|extern|unsafe|opaque|macro|syntax|elab|run_cmd|#eval|#exit)(?!\w)/;

export const LEAN_TIMEOUT_MS = 60_000;
export const LEAN_MEMORY_MB = 2048;
const MAX_OUTPUT_BYTES = 256 * 1024;
/**
 * Digits accepted for an integer of the certificate; larger ones are not formalized. A gravity
 * flow compares sixth powers: values written with four decimals already take 82 digits, with
 * twelve decimals about 300, and Lean compares integers of that size in no measurable time.
 */
export const MAX_CERTIFICATE_DIGITS = 1000;

/** Unit as written (folded) to the constructor of `Check.U`. */
const UNIT_CONSTRUCTORS: Record<string, string> = {
  m: "m",
  cm: "cm",
  mm: "mm",
  m2: "m2",
  cm2: "cm2",
  mm2: "mm2",
  "m3/s": "m3_s",
  "m3/h": "m3_h",
  "l/s": "l_s",
  "l/h": "l_h",
  "m/s": "m_s",
  pa: "pa",
  kpa: "kpa",
  bar: "bar",
  w: "w",
  kw: "kw",
  "db(a)": "dBA",
  // R26: an unweighted level, a band's level or correction, an attenuation.
  db: "dB",
  pers: "pers",
  m3: "m3",
  l: "l",
  "%": "pct",
  "1": "one",
  "-": "one",
  "m3/s/pers": "m3_s_pers",
  "m3/(s.pers)": "m3_s_pers",
  "m3/h/pers": "m3_h_pers",
  "m3/(h.pers)": "m3_h_pers",
  "l/s/pers": "l_s_pers",
  "l/(s.pers)": "l_s_pers",
  "m3/s/m2": "m3_s_m2",
  "m3/(s.m2)": "m3_s_m2",
  "m3/h/m2": "m3_h_m2",
  "m3/(h.m2)": "m3_h_m2",
  "l/s/m2": "l_s_m2",
  "l/(s.m2)": "l_s_m2",
  "1/s": "per_s",
  "1/h": "per_h",
  "vol/h": "per_h",
  "w/m2": "w_m2",
  "kg/m3": "kg_m3",
  "j/(kg.k)": "j_kgK",
  "j/(kg\u00b7k)": "j_kgK",
  "j/kg/k": "j_kgK",
  "kj/(kg.k)": "kj_kgK",
  "kj/(kg\u00b7k)": "kj_kgK",
  "kj/kg/k": "kj_kgK",
  k: "kelvin",
  "°c": "degC",
  degc: "degC",
  "pa/m": "pa_m",
  "kpa/m": "kpa_m",
  "bar/m": "bar_m",
  "mbar/m": "mbar_m",
  mbar: "mbar",
  // R49, electrical power.
  a: "amp",
  ka: "kamp",
  ma: "mamp",
  v: "volt",
  kv: "kvolt",
  va: "va",
  kva: "kva",
  lx: "lux",
  lux: "lux",
  // R52: the ohm folds to a lower-case omega from either of its code points.
  "ohm.mm2/m": "ohm_mm2_m",
  "ohm\u00b7mm2/m": "ohm_mm2_m",
  "\u03c9.mm2/m": "ohm_mm2_m",
  "\u03c9\u00b7mm2/m": "ohm_mm2_m",
  "\u03c9mm2/m": "ohm_mm2_m",
  "ohm.m": "ohm_m",
  "ohm\u00b7m": "ohm_m",
  "\u03c9.m": "ohm_m",
  "\u03c9\u00b7m": "ohm_m",
  "ohm/m": "ohm_m_len",
  "\u03c9/m": "ohm_m_len",
  "mohm/m": "mohm_m_len",
  "m\u03c9/m": "mohm_m_len",
  "ohm/km": "ohm_km_len",
  "\u03c9/km": "ohm_km_len",
  // R53: a resistance or a reactance of the fault loop.
  ohm: "ohm",
  "\u03c9": "ohm",
  mohm: "mohm",
  "m\u03c9": "mohm",
  // R25a: kinematic viscosity.
  "m2/s": "m2_s",
  "mm2/s": "mm2_s",
  // R29a: heat losses.
  "w/(m2.k)": "w_m2K",
  "w/(m2\u00b7k)": "w_m2K",
  "w/m2/k": "w_m2K",
  "w/(m.k)": "w_mK",
  "w/(m\u00b7k)": "w_mK",
  "w/m/k": "w_mK",
  "j/(m3.k)": "j_m3K",
  "j/(m3\u00b7k)": "j_m3K",
  "j/m3/k": "j_m3K",
  "kj/(m3.k)": "kj_m3K",
  "kj/(m3\u00b7k)": "kj_m3K",
  "kj/m3/k": "kj_m3K",
  "wh/(m3.k)": "wh_m3K",
  "wh/(m3\u00b7k)": "wh_m3K",
  "wh/m3/k": "wh_m3K",
  // R57: devices, durations, battery capacities.
  u: "unit",
  h: "hour",
  min: "minute",
  s: "sec",
  // R113: a breaking time in milliseconds.
  ms: "msec",
  ah: "ah",
  mah: "mah",
  // R64: litres per minute, a density in mm/min or l/min/m2, the K factor of a head. The folded
  // form is NFKC: one half is written "1\u20442" (a fraction slash) once folded.
  "l/min": "lmin",
  "mm/min": "mm_min",
  "l/min/m2": "l_min_m2",
  "l/(min.m2)": "l_min_m2",
  "l/(min\u00b7m2)": "l_min_m2",
  "l/min/bar0.5": "k_lmin_bar",
  "l/min/bar0,5": "k_lmin_bar",
  "l/min/bar^0.5": "k_lmin_bar",
  "l/min/bar^0,5": "k_lmin_bar",
  "l/min/bar1\u20442": "k_lmin_bar",
  "l/min/bar^1\u20442": "k_lmin_bar",
  "l/min/\u221abar": "k_lmin_bar",
  "l/(min.bar0.5)": "k_lmin_bar",
  "l/(min.bar^0.5)": "k_lmin_bar",
  // R71: a metre of water column (exactly 980665/100 Pa), a slope per metre, a loss per metre.
  mce: "mce",
  mwc: "mce",
  // The decapascal, the hectopascal and a millimetre of water column (exactly 980665/100000 Pa).
  dapa: "dapa",
  hpa: "hpa",
  mmce: "mmce",
  mmwc: "mmce",
  "mm/m": "mm_m",
  "cm/m": "cm_m",
  "w/m": "w_m",
  // R107: a specific fan power.
  "w/(m3/s)": "w_m3s",
  "w.s/m3": "w_m3s",
  "ws/m3": "w_m3s",
  "kw/(m3/s)": "kw_m3s",
  "w/(m3/h)": "w_m3h",
  "w/(l/s)": "w_ls",
  // R108: a specific enthalpy.
  "j/kg": "j_kg",
  "kj/kg": "kj_kg",
  // R113: the factor k of a conductor and a let-through energy.
  "a.s^0.5/mm2": "k_mm2",
  "a.s0.5/mm2": "k_mm2",
  "a.s0,5/mm2": "k_mm2",
  "as^0.5/mm2": "k_mm2",
  "a\u221as/mm2": "k_mm2",
  "a.\u221as/mm2": "k_mm2",
  "a\u00b7s^0.5/mm2": "k_mm2",
  "a.s^0.5/m2": "k_m2",
  "as^0.5/m2": "k_m2",
  "a\u221as/m2": "k_m2",
  "a.\u221as/m2": "k_m2",
  a2s: "a2s",
  "a2.s": "a2s",
  ka2s: "ka2s",
  "ka2.s": "ka2s",
};

/** A minus sign before a temperature in degrees Celsius or a correction in decibels. */
const MINUS = /^[-\u2212]/;

const fold = (unit: string) => unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

/** Digits after the point of the sine derived from a power factor (the engine's SINE_DIGITS). */
const SINE_DIGITS = 12;

/**
 * R52: the sine of the angle whose cosine is written in `cos`, rounded up to 12 digits, as the
 * engine shows a voltage drop decided by squaring: the least n / 10^12 whose square reaches
 * 1 - cos^2. Null when the cosine is not a plain ratio between 0 and 1.
 */
export function sineUpper(cos: Written): Written | null {
  const unit = fold(cos.unit);
  const percent = unit === "%";
  if (!percent && unit !== "1" && unit !== "-") return null;
  const value = cos.value.trim();
  if (!THRESHOLD_PATTERN.test(value)) return null;
  const [int = "", frac = ""] = value.replace(GROUP_SEPARATORS, "").split(/[.,]/);
  const cn = BigInt(`${int}${frac}`);
  const cd = 10n ** BigInt(frac.length) * (percent ? 100n : 1n);
  if (cn <= 0n || cn > cd) return null;
  const target = (cd * cd - cn * cn) * 10n ** BigInt(2 * SINE_DIGITS);
  const squared = cd * cd;
  // Integer square root of target / cd^2 by Newton's method, then up to the least n.
  const quotient = target / squared;
  let n = quotient;
  if (n > 1n) {
    let next = (n + quotient / n) / 2n;
    while (next < n) {
      n = next;
      next = (n + quotient / n) / 2n;
    }
  }
  while (n > 0n && (n - 1n) * (n - 1n) * squared >= target) n -= 1n;
  while (n * n * squared < target) n += 1n;
  const digits = n.toString().padStart(SINE_DIGITS + 1, "0");
  return {
    value: `${digits.slice(0, -SINE_DIGITS)},${digits.slice(-SINE_DIGITS)}`,
    unit: "1",
  };
}

/**
 * A fraction num/den whose denominator divides 10^places, written with that many digits after the
 * point (12 for a current rounded up, R53; 2 for a level shown, R26).
 */
function fixedDigits(x: { num: string; den: string }, places = SINE_DIGITS): string | null {
  try {
    const scale = 10n ** BigInt(places);
    const den = BigInt(x.den);
    if (den <= 0n || scale % den !== 0n) return null;
    const n = BigInt(x.num) * (scale / den);
    if (n < 0n) return null;
    const digits = n.toString().padStart(places + 1, "0");
    return `${digits.slice(0, -places)},${digits.slice(-places)}`;
  } catch {
    return null;
  }
}

export const leanDirectory = () => resolve(process.env.LEAN_DIR ?? "lean");

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Finds an executable on PATH, as the shell would. */
function which(name: string, path = process.env.PATH ?? ""): string | null {
  for (const dir of path.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

/**
 * A value as written to `{ num, scale }`, or null when it is not a plain decimal. Only a
 * temperature in degrees Celsius may be negative: it becomes the constructor `degCNeg`.
 */
/** The Lean units of a sound level or a decibel correction. */
const LEVEL_UNITS: ReadonlySet<string> = new Set(["dB", "dBA", "dBNeg"]);

function qty(q: Written): string | null {
  let value = q.value.trim();
  // A capital M before a letter is a mega prefix the engine refuses (`mega_prefix`).
  if (/^\s*M\p{L}/u.test(q.unit)) return null;
  const folded = fold(q.unit);
  let unit = Object.hasOwn(UNIT_CONSTRUCTORS, folded) ? UNIT_CONSTRUCTORS[folded] : undefined;
  if (unit === "degC" && MINUS.test(value)) {
    value = value.replace(MINUS, "");
    unit = "degCNeg";
  } else if (unit === "dB" && MINUS.test(value)) {
    // Valid in Lean only as the correction of a band (`Term.band`).
    value = value.replace(MINUS, "");
    unit = "dBNeg";
  }
  if (!THRESHOLD_PATTERN.test(value) || !unit) return null;
  const [int = "", written = ""] = value.replace(GROUP_SEPARATORS, "").split(/[.,]/);
  // A level is checked in Lean to the hundredth of a decibel, as the engine reads it: zeros a
  // note writes past the second decimal (60.000 dB) carry no precision and are dropped, so the
  // scale Lean sees is the precision of the value, not of its spelling.
  const frac = LEVEL_UNITS.has(unit) ? written.replace(/(?<=^\d{2}\d*?)0+$/, "") : written;
  const digits = `${int}${frac}`.replace(/^0+(?=\d)/, "");
  return `{ num := ${digits}, scale := ${frac.length}, unit := .${unit} }`;
}

const ZERO = "{ num := 0, scale := 0, unit := .m }";
const RANK_LIMIT = 1000;

const TERM_KINDS = ["q", "linear", "fitting", "weighted", "band", "linearAt"] as const;

function term(t: LeanTerm): string | null {
  if (!(TERM_KINDS as readonly string[]).includes(t.kind)) return null;
  const parts =
    t.kind === "q"
      ? [t.x]
      : t.kind === "linear"
        ? [t.r, t.l]
        : t.kind === "fitting"
          ? [t.zeta, t.v]
          : t.kind === "band"
            ? [t.l, t.c]
            : t.kind === "linearAt"
              ? [t.r, t.l, t.t]
              : [t.p, t.u, t.s];
  const written = parts.map(qty);
  if (written.some((w) => w === null)) return null;
  return `.${t.kind} ${written.map((w) => `(${w})`).join(" ")}`;
}

/** The generated module: digits and constructor names only, or null if the input is unsupported. */
export function generateData(input: LeanInput): string | null {
  if (!(LEAN_METHODS as readonly string[]).includes(input.method)) return null;
  if (!["le", "lt", "ge", "gt"].includes(input.comparator)) return null;
  const integer = new RegExp(`^[0-9]{1,${MAX_CERTIFICATE_DIGITS}}$`);
  if (!integer.test(input.certificate.lhs) || !integer.test(input.certificate.rhs)) return null;
  const a = input.a ? qty(input.a) : ZERO;
  const b = input.b ? qty(input.b) : ZERO;
  const boundWritten = input.bound ?? { value: "0", unit: "" };
  const bound = input.bound ? qty(input.bound) : "{ num := 0, scale := 0, unit := .rank }";
  const tol = input.bound
    ? qty(input.tolerance ?? { value: "0", unit: boundWritten.unit })
    : "{ num := 0, scale := 0, unit := .rank }";
  if (!a || !b || !bound || !tol) return null;
  const fields = [
    `method := .${input.method}, a := ${a}, b := ${b}, bound := ${bound}, tol := ${tol}`,
    `cmp := .${input.comparator}, lhs := ${input.certificate.lhs}, rhs := ${input.certificate.rhs}`,
  ];
  const ins: string[] = [];
  for (const q of input.ins ?? []) {
    const w = qty(q);
    if (!w) return null;
    ins.push(w);
  }
  for (const pair of input.ranks ?? []) {
    for (const rank of pair) {
      if (!Number.isInteger(rank) || rank < 0 || rank >= RANK_LIMIT) return null;
      ins.push(`{ num := ${rank}, scale := 0, unit := .rank }`);
    }
  }
  if (ins.length > 0) fields.push(`ins := [${ins.join(", ")}]`);
  if (input.shown) {
    const { value, bound } = input.shown;
    const digits = [value.num, value.den, bound.num, bound.den];
    if (!digits.every((d) => integer.test(d))) return null;
    // Lean checks that the displayed A and B are the reduced values it computes.
    fields.push(`shown := some ((${value.num}, ${value.den}), (${bound.num}, ${bound.den}))`);
  }
  if (input.wit) {
    const pairs: string[] = [];
    for (const w of input.wit) {
      if (!integer.test(w.num) || !integer.test(w.den) || /^0+$/.test(w.den)) return null;
      pairs.push(`(${w.num}, ${w.den})`);
    }
    fields.push(`wit := [${pairs.join(", ")}]`);
  }
  for (const [name, list] of [
    ["xs", input.xs],
    ["ys", input.ys],
  ] as const) {
    if (!list) continue;
    const terms = list.map(term);
    if (terms.some((t) => t === null)) return null;
    fields.push(`${name} := [${terms.join(", ")}]`);
  }
  return `import Check.Rules
namespace CheckData
open Check
def problem : Problem :=
  { ${fields.join(",\n    ")} }
end CheckData
`;
}

/** Forbidden tokens found in a Lean text (comments included: nothing is excused). */
export function forbiddenTokens(text: string): string[] {
  return [...text.matchAll(new RegExp(FORBIDDEN.source, "g"))].map((m) => m[1] ?? "");
}

/**
 * The axioms Lean printed for each theorem of a template, or null when a theorem printed none.
 * `'x' does not depend on any axioms` gives an empty list.
 */
export function printedAxioms(output: string, theorems: string[]): Record<string, string[]> | null {
  const found: Record<string, string[]> = {};
  for (const name of theorems) {
    const none = output.includes(`'${name}' does not depend on any axioms`);
    const some = new RegExp(`'${name}' depends on axioms: \\[([^\\]]*)\\]`).exec(output);
    if (none) found[name] = [];
    else if (some)
      found[name] = (some[1] ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    else return null;
  }
  return found;
}

export const axiomsAllowed = (axioms: Record<string, string[]>) =>
  Object.values(axioms).every((list) =>
    list.every((axiom) => (ALLOWED_AXIOMS as readonly string[]).includes(axiom)),
  );

/** Methods whose display differs from the certificate's sides and that Lean checks on its own. */
const DISPLAY_CHECKED_BY_LEAN: ReadonlySet<LeanMethod> = new Set([
  "voltageDropDerived",
  "voltageDropLine",
  "shortCircuit",
  "levelSumUpper",
  "levelSumLower",
  "chain",
  "headDischarge",
  "simultaneity",
  "gravityFlow",
]);

/**
 * The display the engine gives (value a/b, effective bound c/d) must be the certificate Lean
 * checks: lhs = a*d, rhs = c*b. A voltage drop decided by squaring (R52) is certified on the
 * squared sides and shows the drop itself: Lean checks that display on its own
 * (`Problem.display`, the sine rounded up verified by `Problem.sineRoundedUp`); so is the
 * breaking capacity against a current recomputed from impedances (R53, `currentRoundedUp`).
 */
export function shownMatchesCertificate(input: LeanInput): boolean {
  if (!input.shown || DISPLAY_CHECKED_BY_LEAN.has(input.method)) return true;
  const { value, bound } = input.shown;
  try {
    return (
      BigInt(value.num) * BigInt(bound.den) === BigInt(input.certificate.lhs) &&
      BigInt(bound.num) * BigInt(value.den) === BigInt(input.certificate.rhs)
    );
  } catch {
    return false;
  }
}

/** What leanShimView reads of the host's file system (a parameter for its tests). */
export type ShimFs = {
  lstat: (path: string) => { isSymbolicLink(): boolean } | undefined;
  readlink: (path: string) => string;
  exists: (path: string) => boolean;
  readdir: (path: string) => string[];
};
const hostFs: ShimFs = {
  lstat: (path) => lstatSync(path, { throwIfNoEntry: false }),
  readlink: (path) => readlinkSync(path),
  exists: existsSync,
  readdir: (path) => {
    try {
      return readdirSync(path);
    } catch {
      return [];
    }
  },
};

/** Longest chain of links followed, as the kernel's own limit. */
const MAX_LINKS = 40;

/** The links met while resolving an absolute path, in order, and the path it resolves to. */
function resolveLinks(path: string, fs: ShimFs): { links: [string, string][]; real: string } {
  const links: [string, string][] = [];
  const pending = path.split("/").filter(Boolean);
  let current = "/";
  while (pending.length > 0) {
    const part = pending.shift() as string;
    if (part === ".") continue;
    // `current` holds no link, so its parent is its lexical parent.
    if (part === "..") {
      current = dirname(current);
      continue;
    }
    const next = join(current, part);
    if (!fs.lstat(next)?.isSymbolicLink()) {
      current = next;
      continue;
    }
    if (links.length >= MAX_LINKS) throw new Error("too many links");
    const target = fs.readlink(next);
    links.push([next, target]);
    pending.unshift(...target.split("/").filter(Boolean));
    if (isAbsolute(target)) current = "/";
  }
  return { links, real: current };
}

const under = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);
/** The system paths are visible in every sandbox, as on the host. */
const visible = isSystemPath;

/**
 * What the sandbox must show for the `lean` found on PATH to run as it does outside: the links on
 * its way, recreated at their path, and read-only the toolchain of a real lean binary, or elan's
 * binary and home (ELAN_HOME, else ~/.elan) with every toolchain linked from it. Null when that
 * would mean binding the root or a directory right under it, or when elan has no home.
 */
export function leanShimView(
  shim: string,
  env: { HOME?: string; ELAN_HOME?: string },
  fs: ShimFs = hostFs,
): { readable: string[]; links: [string, string][] } | null {
  const { links, real } = resolveLinks(shim, fs);
  const bin = dirname(real);
  let readable: string[];
  if (basename(real) === "elan" || fs.exists(join(bin, "elan"))) {
    const home = env.ELAN_HOME || (env.HOME ? join(env.HOME, ".elan") : "");
    if (!isAbsolute(home)) return null;
    const elanHome = resolveLinks(home, fs);
    links.push(...elanHome.links);
    const toolchains = join(elanHome.real, "toolchains");
    const linked = fs
      .readdir(toolchains)
      .map((name) => join(toolchains, name))
      .filter((path) => fs.lstat(path)?.isSymbolicLink())
      .map((path) => {
        // Every link on its way too: one outside the bound directories is recreated.
        const toolchain = resolveLinks(path, fs);
        links.push(...toolchain.links);
        return toolchain.real;
      });
    readable = [bin, elanHome.real, ...linked];
  } else readable = [dirname(bin)];
  // Never the whole root, nor a directory right under it that the sandbox does not show anyway.
  if (readable.some((path) => path === "/" || (dirname(path) === "/" && !visible(path))))
    return null;
  const unique = [...new Set(readable.filter((path) => !visible(path)))];
  const binds = unique.filter((path) => !unique.some((dir) => dir !== path && under(path, dir)));
  return {
    readable: binds,
    links: links.filter(([path]) => !visible(path) && !binds.some((dir) => under(path, dir))),
  };
}

/** The real `lean` binary of the active toolchain, resolved through the elan shim on PATH. */
export async function leanPrefix(
  path = process.env.PATH ?? "",
  cwd?: string,
  sandbox: Sandbox | null = SANDBOX,
): Promise<string | null> {
  const shim = which("lean", path);
  if (!shim) return null;
  const elanHome: Record<string, string> = process.env.ELAN_HOME
    ? { ELAN_HOME: process.env.ELAN_HOME }
    : {};
  const view = leanShimView(shim, { HOME: process.env.HOME, ...elanHome });
  if (!view) return null;
  const run = await runSandboxed(
    shim,
    ["--print-prefix"],
    {
      timeoutMs: 20_000,
      maxOutputBytes: 4096,
      // The elan shim needs HOME (or ELAN_HOME) to find its toolchains; nothing else is passed.
      env: { HOME: process.env.HOME ?? "", PATH: path, ...elanHome },
      // The shim's own installation, and the links that lead to it from PATH. The working
      // directory holds lean-toolchain.
      readable: view.readable,
      links: view.links,
      cwd,
    },
    sandbox,
  );
  const prefix = run.stdout.trim();
  return run.code === 0 && prefix ? prefix : null;
}

const binaryDigests = new Map<string, string>();
/** Digest of the lean binary, computed once per process. */
function binaryDigest(file: string): string {
  let digest = binaryDigests.get(file);
  if (!digest) {
    digest = sha256(readFileSync(file));
    binaryDigests.set(file, digest);
  }
  return digest;
}

/**
 * Compiles the verified rules and the generated module in a fresh directory, then runs Lean on
 * the template copied there. Lean sees only that directory and the toolchain library, may write
 * only there, has limits on time and memory, and no network. No build output of lean/ is used.
 */
export async function runTemplate(
  prefix: string,
  sources: { rules: string; template: string },
  data: string,
  timeoutMs = LEAN_TIMEOUT_MS,
  sandbox: Sandbox | null = SANDBOX,
) {
  const work = realpathSync(mkdtempSync(join(tmpdir(), "axiomrivet-lean-")));
  try {
    mkdirSync(join(work, "Check"));
    writeFileSync(join(work, "Check", "Rules.lean"), sources.rules);
    writeFileSync(join(work, "CheckData.lean"), data);
    writeFileSync(join(work, "Template.lean"), sources.template);
    const env = { LEAN_PATH: [work, join(prefix, "lib", "lean")].join(delimiter) };
    const limits = {
      timeoutMs,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      env,
      cwd: work,
      readable: [prefix],
      writable: [work],
    };
    const lean = join(prefix, "bin", "lean");
    const options = [`--memory=${LEAN_MEMORY_MB}`, `--root=${work}`];
    const compile = (module: string) =>
      runSandboxed(
        lean,
        [...options, "-o", join(work, `${module}.olean`), join(work, `${module}.lean`)],
        limits,
        sandbox,
      );
    for (const module of ["Check/Rules", "CheckData"]) {
      const compiled = await compile(module);
      if (compiled.code !== 0 || compiled.timedOut) return { compiled, run: null };
    }
    return {
      compiled: null,
      run: await runSandboxed(lean, [...options, join(work, "Template.lean")], limits, sandbox),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const TEMPLATES = {
  holds: {
    status: "proved",
    file: "templates/Holds.lean",
    theorems: ["certificate_matches", "requirement_holds"],
  },
  fails: {
    status: "refuted",
    file: "templates/Refutes.lean",
    theorems: ["certificate_matches", "requirement_fails"],
  },
} as const;

/**
 * Runs Lean on the controlled template of what the engine claims. `proved`: the requirement holds;
 * `refuted`: it fails; `rejected`: Lean ran and did not prove the claim (for instance a certificate
 * that does not match the inputs), or a file differs from its pinned digest; `proof_unavailable`:
 * no sandbox to confine Lean, no toolchain, a timeout or a crash. Neither of the last two is ever a result on the requirement.
 */
export async function checkWithLean(
  input: LeanInput,
  options: {
    dir?: string;
    path?: string;
    pins?: Record<string, string>;
    timeoutMs?: number;
    /** The sandbox Lean runs in; null means none, so Lean is not run. */
    sandbox?: Sandbox | null;
  } = {},
): Promise<LeanResult> {
  const started = Date.now();
  const dir = options.dir ?? leanDirectory();
  const result = (
    status: LeanStatus,
    reason: string | null,
    extra: Partial<LeanResult> = {},
  ): LeanResult => ({
    status,
    reason,
    toolchain: null,
    statement: null,
    data: null,
    output: "",
    digests: {},
    axioms: null,
    durationMs: Date.now() - started,
    ...extra,
  });

  const sandbox = options.sandbox === undefined ? SANDBOX : options.sandbox;
  if (await sandboxProblem(sandbox)) return result("proof_unavailable", "sandbox_unavailable");
  const prefix = await leanPrefix(options.path ?? process.env.PATH ?? "", dir, sandbox);
  if (!prefix) return result("proof_unavailable", "toolchain_missing");
  const lean = join(prefix, "bin", "lean");
  const version = await runSandboxed(
    lean,
    ["--version"],
    { timeoutMs: 20_000, maxOutputBytes: 4096, env: {}, readable: [prefix], writable: [] },
    sandbox,
  );
  const toolchain = version.stdout.trim();
  if (
    version.code !== 0 ||
    !toolchain.includes(`version ${PINNED_TOOLCHAIN.replace(/^.*:v/, "")},`)
  )
    return result("proof_unavailable", "toolchain_mismatch", { toolchain });

  // Each source is read once: the bytes verified are the bytes Lean compiles.
  const pins = options.pins ?? PINNED_SOURCES;
  const template = TEMPLATES[input.expected];
  const digests: Record<string, string> = { "bin/lean": binaryDigest(lean) };
  const sources: Record<string, string> = {};
  for (const file of ["Check/Rules.lean", template.file]) {
    const text = readFileSync(join(dir, file), "utf8");
    digests[file] = sha256(text);
    sources[file] = text;
    if (pins[file] !== digests[file])
      return result("rejected", "template_tampered", { toolchain, digests });
    if (forbiddenTokens(text).length > 0)
      return result("rejected", "forbidden_token", { toolchain, digests });
  }
  const data = generateData(input);
  if (!data) return result("proof_unavailable", "unsupported_input", { toolchain, digests });
  if (forbiddenTokens(data).length > 0)
    return result("rejected", "forbidden_token", { toolchain, digests });
  digests["CheckData.lean"] = sha256(data);
  if (!shownMatchesCertificate(input))
    return result("rejected", "value_mismatch", { toolchain, digests });

  const rules = sources["Check/Rules.lean"] ?? "";
  const text = sources[template.file] ?? "";
  const statement = `-- Check/Rules.lean\n${rules}\n-- ${template.file}\n${text}\n-- CheckData.lean\n${data}`;
  const { compiled, run } = await runTemplate(
    prefix,
    { rules, template: text },
    data,
    options.timeoutMs,
    sandbox,
  );
  const output =
    (compiled ? compiled.stdout + compiled.stderr : "") + (run ? run.stdout + run.stderr : "");
  const extra = { toolchain, digests, data, output, statement };
  const last = run ?? compiled;
  if (last?.timedOut) return result("proof_unavailable", "timeout", extra);
  if (!last || last.code === null) return result("proof_unavailable", "crashed", extra);
  if (!run) return result("proof_unavailable", "lean_failed", extra);
  if (run.truncated) return result("proof_unavailable", "output_too_large", extra);
  if (run.code !== 0) return result("rejected", "not_proved", extra);
  const axioms = printedAxioms(run.stdout, [...template.theorems]);
  if (!axioms || !axiomsAllowed(axioms) || /declaration uses .sorry./.test(output))
    return result("rejected", "axioms_not_allowed", { ...extra, axioms });
  return result(template.status, null, { ...extra, axioms });
}

/** The items `prefix.1` ... `prefix.n` of a list input, in order, stopping at the first gap. */
function listItems<T>(count: (i: number) => T | null): T[] {
  const items: T[] = [];
  for (let i = 1; i <= 1000; i++) {
    const item = count(i);
    if (item === null) break;
    items.push(item);
  }
  return items;
}

/** A class label folded for comparison: no white space, lower case (as the engine folds it). */
export const foldLabel = (label: string) => label.replace(/\s+/g, "").toLowerCase();

/**
 * Stated and required rank of each component on its scale, computed here independently of the
 * engine; null when a label is absent from its scale or a scale repeats a label.
 */
export function classRanks(
  stated: string[],
  required: string[],
  scales: string[][],
): [number, number][] | null {
  if (stated.length !== scales.length || required.length !== scales.length) return null;
  const ranks: [number, number][] = [];
  for (const [i, scale] of scales.entries()) {
    const folded = scale.map(foldLabel);
    if (new Set(folded).size !== folded.length) return null;
    const s = folded.indexOf(foldLabel(stated[i] ?? ""));
    const r = folded.indexOf(foldLabel(required[i] ?? ""));
    if (s < 0 || r < 0) return null;
    ranks.push([s, r]);
  }
  return ranks;
}

/**
 * What Lean must check for an engine result: the inputs as written, the engine's certificate and
 * the claim to prove. Null when the engine decided nothing (not_verifiable). The inputs are taken
 * from the request by name here, independently of how the engine reads them.
 */
export function leanInputFor(request: EngineRequest, outcome: EngineOutcome): LeanInput | null {
  if (!outcome.certificate || outcome.state === "not_verifiable") return null;
  const input = (name: string) => request.inputs[name] ?? null;
  const satisfied = outcome.state === "satisfied";
  const isMax = request.requirement.comparator === "le" || request.requirement.comparator === "lt";
  const base = {
    expected: satisfied ? ("holds" as const) : ("fails" as const),
    bound: request.requirement.threshold ?? null,
    comparator: request.requirement.comparator,
    certificate: { lhs: outcome.certificate.lhs, rhs: outcome.certificate.rhs },
    ...(outcome.value &&
      outcome.effective_bound && {
        shown: {
          value: { num: outcome.value.num, den: outcome.value.den },
          bound: { num: outcome.effective_bound.num, den: outcome.effective_bound.den },
        },
      }),
  };
  const plain = (prefix: string): LeanTerm[] =>
    listItems((i) => {
      const x = input(`${prefix}.${i}`);
      return x ? { kind: "q" as const, x } : null;
    });
  const fixed = (): Written[] | null => {
    const names = FIXED_INPUTS[request.rule] ?? [];
    const values = names.map(input);
    return values.every((v) => v !== null) ? (values as Written[]) : null;
  };
  switch (request.rule) {
    case "duct_air_velocity_max":
    case "pipe_water_velocity_max":
    case "threshold": {
      const method: LeanMethod =
        request.rule === "duct_air_velocity_max"
          ? "duct"
          : request.rule === "threshold"
            ? "threshold"
            : // A maximum holds on the upper velocity and fails on the lower; a minimum the reverse.
              satisfied === isMax
              ? "pipeUpper"
              : "pipeLower";
      const a = input(request.rule === "threshold" ? "value" : "flow");
      if (!a || !base.bound) return null;
      return {
        ...base,
        method,
        a,
        b:
          request.rule === "threshold"
            ? null
            : input(request.rule === "duct_air_velocity_max" ? "area" : "diameter"),
        ...(request.requirement.tolerance && { tolerance: request.requirement.tolerance }),
      };
    }
    case "ratio_min":
    case "ratio_max": {
      const [a, b] = [input("numerator"), input("denominator")];
      if (!a || !b) return null;
      return { ...base, method: "ratio", a, b };
    }
    case "sum_balance": {
      const total = input("total");
      if (!total) return null;
      return { ...base, method: "sumBalance", a: total, b: null, xs: plain("part") };
    }
    case "supply_extract_overpressure":
    case "supply_extract_underpressure":
    case "installed_power_vs_load": {
      const [first, second] =
        request.rule === "supply_extract_overpressure"
          ? ["supply", "extract"]
          : request.rule === "supply_extract_underpressure"
            ? ["extract", "supply"]
            : ["installed", "load"];
      return { ...base, method: "covers", a: null, b: null, xs: plain(first), ys: plain(second) };
    }
    // R58 to R60: the capacity against what it feeds, as `covers`.
    case "power_budget": {
      const budget = input("budget");
      if (!budget) return null;
      const devices = listItems<LeanTerm>((i) => {
        const [c, n] = [input(`device.${i}.consumption`), input(`device.${i}.count`)];
        if (!c) return null;
        return n ? { kind: "linear", r: c, l: n } : { kind: "q", x: c };
      });
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: budget }],
        ys: devices,
      };
    }
    case "battery_autonomy": {
      const capacity = input("capacity");
      if (!capacity) return null;
      const loads = listItems<LeanTerm>((i) => {
        const [c, t] = [input(`load.${i}.current`), input(`load.${i}.duration`)];
        return c && t ? { kind: "linear", r: c, l: t } : null;
      });
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: capacity }],
        ys: loads,
      };
    }
    case "loop_capacity": {
      const capacity = input("capacity");
      if (!capacity) return null;
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: capacity }],
        ys: plain("device"),
      };
    }
    // R65: each design area's density times its area, and the allowances, against the demand.
    case "sprinkler_design_flow": {
      const demand = input("design_flow");
      if (!demand) return null;
      const areas = listItems<LeanTerm>((i) => {
        const [r, l] = [input(`design_area.${i}.density`), input(`design_area.${i}.area`)];
        return r && l ? { kind: "linear", r, l } : null;
      });
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: demand }],
        ys: [...areas, ...plain("allowance")],
      };
    }
    // R67: the supply pressure against the demand pressure.
    case "water_supply_vs_demand": {
      const [supply, demand] = [input("supply_pressure"), input("demand_pressure")];
      if (!supply || !demand) return null;
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: supply }],
        ys: [{ kind: "q", x: demand }],
      };
    }
    // R67: the tank's volume against the flow times its duration (a duration is in hours).
    case "tank_volume": {
      const [volume, flow, duration] = [input("tank_volume"), input("flow"), input("duration")];
      if (!volume || !flow || !duration) return null;
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: volume }],
        ys: [{ kind: "linear", r: flow, l: duration }],
      };
    }
    // R65: K^2 P against the minimum flow squared; the discharge shown, rounded down, is checked.
    case "head_discharge": {
      const [k, pressure] = [input("k_factor"), input("pressure")];
      const discharge = outcome.computed && fixedDigits(outcome.computed);
      if (!k || !pressure || !discharge || !base.shown) return null;
      return {
        ...base,
        method: "headDischarge",
        a: null,
        b: null,
        ins: [k, pressure, { value: discharge, unit: "m3/s" }],
      };
    }
    // R66 with R25b: the bracket of the loss the engine found, checked with integer powers; the
    // end that decided: the largest deviation proves a maximum holds, the smallest that it fails.
    case "hazen_williams_consistency": {
      const ins = fixed();
      const wit = outcome.witnesses;
      if (!ins || !wit) return null;
      return {
        ...base,
        method: satisfied ? "hazenUpper" : "hazenLower",
        a: null,
        b: null,
        ins,
        wit: wit.map(([num, den]) => ({ num, den })),
      };
    }
    // R72: the power the flow carries against the emitters' powers.
    case "transported_power_vs_emitters": {
      const ins = fixed();
      if (!ins) return null;
      return { ...base, method: "transportedPower", a: null, b: null, ins, ys: plain("emitter") };
    }
    // R74: the vessel against the volume required, recomputed in Lean.
    case "expansion_vessel": {
      const names = [
        "vessel_volume",
        "water_volume",
        "expansion",
        "initial_pressure",
        "final_pressure",
      ];
      const values = names.map(input);
      // The atmospheric pressure is required (an explicit 0 when the pressures are absolute).
      const atmospheric = input("atmospheric_pressure");
      if (values.some((v) => v === null) || !atmospheric) return null;
      return {
        ...base,
        method: "expansionVessel",
        a: null,
        b: null,
        ins: [...(values as Written[]), atmospheric],
      };
    }
    // R75: E^2 (n - 1) against (c S)^2; the probable flow shown, rounded up, is checked.
    case "domestic_simultaneity": {
      const [design, coefficient, count] = [
        input("design_flow"),
        input("coefficient"),
        input("count"),
      ];
      const probable = outcome.computed && fixedDigits(outcome.computed);
      if (!design || !coefficient || !count || !probable || !base.shown) return null;
      return {
        ...base,
        method: "simultaneity",
        a: null,
        b: null,
        // R106: the single outlets, then each group as its base flow times its number.
        xs: [
          ...plain("outlet"),
          ...listItems<LeanTerm>((i) => {
            const [r, l] = [input(`group.${i}.flow`), input(`group.${i}.outlets`)];
            return r && l ? { kind: "linear", r, l } : null;
          }),
        ],
        ins: [design, coefficient, count, { value: probable, unit: "m3/s" }],
      };
    }
    // R76: K^6 S^6 Rh^4 i^3 against the demand to the sixth power; the capacity shown, rounded
    // down, is checked.
    case "gravity_flow": {
      const ins = fixed();
      const capacity = outcome.computed && fixedDigits(outcome.computed);
      if (!ins || !capacity || !base.shown) return null;
      return {
        ...base,
        method: "gravityFlow",
        a: null,
        b: null,
        ins: [...ins, { value: capacity, unit: "m3/s" }],
      };
    }
    // R77 with R25b: the bracket of ln(De / Di) the engine found, checked with integer powers of
    // e; the largest deviation proves a maximum holds, the smallest that it fails.
    case "insulation_heat_loss_consistency": {
      // R106: the outer surface coefficient, when given, is the sixth fixed input.
      const names = ["conductivity", "temperature_difference", "outer_diameter", "inner_diameter"];
      const values = [...names, "stated"].map(input);
      const surface = input("surface_coefficient");
      const fixedIns = values.every((v) => v !== null) ? (values as Written[]) : null;
      const ins = fixedIns && (surface ? [...fixedIns, surface] : fixedIns);
      const wit = outcome.witnesses;
      if (!ins || !wit) return null;
      return {
        ...base,
        method: satisfied ? "insulationUpper" : "insulationLower",
        a: null,
        b: null,
        ins,
        wit: wit.map(([num, den]) => ({ num, den })),
      };
    }
    case "fan_pressure_vs_network":
    case "pump_pressure_vs_network":
    case "sprinkler_pressure_vs_path": {
      const fan = input(
        request.rule === "fan_pressure_vs_network"
          ? "fan_available"
          : request.rule === "pump_pressure_vs_network"
            ? "pump_available"
            : "available_pressure",
      );
      if (!fan) return null;
      const sections = listItems<LeanTerm>((i) => {
        const [r, l] = [input(`section.${i}.loss_per_m`), input(`section.${i}.length`)];
        return r && l ? { kind: "linear", r, l } : null;
      });
      const fittings = listItems<LeanTerm>((i) => {
        const [zeta, v] = [input(`fitting.${i}.zeta`), input(`fitting.${i}.velocity`)];
        return zeta && v ? { kind: "fitting", zeta, v } : null;
      });
      return {
        ...base,
        method: "covers",
        a: input("density"),
        b: null,
        xs: [{ kind: "q", x: fan }],
        ys: [...sections, ...fittings, ...plain("component")],
      };
    }
    // R108, R110: a result recomputed from the note's own inputs.
    case "coil_enthalpy_consistency":
    case "valve_pressure_drop_consistency": {
      const ins = fixed();
      if (!ins) return null;
      const method = request.rule === "coil_enthalpy_consistency" ? "coilEnthalpy" : "valveDrop";
      return { ...base, method, a: null, b: null, ins };
    }
    // R109: the drops of the sections from the origin.
    case "cumulated_voltage_drop":
      return { ...base, method: "dropSum", a: null, b: null, xs: plain("section") };
    // R111: each group's flow of one head times their number, and the allowances.
    case "sprinkler_heads_flow": {
      const demand = input("design_flow");
      if (!demand) return null;
      const groups = listItems<LeanTerm>((i) => {
        const [r, l] = [input(`head_group.${i}.flow`), input(`head_group.${i}.heads`)];
        return r && l ? { kind: "linear", r, l } : null;
      });
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: demand }],
        ys: [...groups, ...plain("allowance")],
      };
    }
    // R112: the levels against the curve's limits, band by band.
    case "nr_band_limit": {
      const pairs = listItems((i) => {
        const [level, limit] = [input(`band.${i}.level`), input(`band.${i}.limit`)];
        return level && limit ? { level, limit } : null;
      });
      return {
        ...base,
        method: "bandExcess",
        a: null,
        b: null,
        xs: pairs.map((x) => ({ kind: "q" as const, x: x.level })),
        ys: pairs.map((x) => ({ kind: "q" as const, x: x.limit })),
      };
    }
    // R113: k, S, then the fault current and the breaking time, or the let-through energy.
    case "conductor_thermal_withstand": {
      const [k, section] = [input("adiabatic_factor"), input("cross_section")];
      const [current, time, energy] = [
        input("fault_current"),
        input("breaking_time"),
        input("let_through_energy"),
      ];
      if (!k || !section) return null;
      const rest = energy ? [energy] : current && time ? [current, time] : null;
      if (!rest) return null;
      return { ...base, method: "thermal", a: null, b: null, ins: [k, section, ...rest] };
    }
    // R114: the section against the table's minimum, as `covers`.
    case "conductor_section_vs_table": {
      const [section, minimum] = [input("cross_section"), input("minimum_section")];
      if (!section || !minimum) return null;
      return {
        ...base,
        method: "covers",
        a: null,
        b: null,
        xs: [{ kind: "q", x: section }],
        ys: [{ kind: "q", x: minimum }],
      };
    }
    case "power_balance": {
      const consumers = listItems<LeanTerm>((i) => {
        const [p, u, s] = [
          input(`consumer.${i}.power`),
          input(`consumer.${i}.utilisation`),
          input(`consumer.${i}.simultaneity`),
        ];
        return p && u && s ? { kind: "weighted", p, u, s } : null;
      });
      const powerFactor = input("power_factor");
      return {
        ...base,
        method: "powerBalance",
        a: null,
        b: null,
        xs: plain("source"),
        ys: consumers,
        ins: powerFactor ? [powerFactor] : [],
      };
    }
    case "device_rating_vs_design_current": {
      const [rating, design] = [input("device_rating"), input("design_current")];
      if (!rating || !design) return null;
      return { ...base, method: "deviceRating", a: null, b: null, ins: [rating, design] };
    }
    case "permissible_current_vs_device": {
      const [tabulated, rating] = [input("tabulated_current"), input("device_rating")];
      if (!tabulated || !rating) return null;
      const factor = input("device_factor");
      return {
        ...base,
        method: "permissibleCurrent",
        a: null,
        b: null,
        xs: plain("correction"),
        ins: factor ? [tabulated, rating, factor] : [tabulated, rating],
      };
    }
    case "voltage_drop": {
      const names = [
        "phase_factor",
        "current",
        "length",
        "cross_section",
        "resistivity",
        "reactance",
        "power_factor",
      ];
      const values = names.map(input);
      const cos = input("power_factor");
      if (!cos || values.some((v) => v === null)) return null;
      // The sine is always derived from the cosine, never stated, and the display the engine
      // showed is what Lean checks: without it there is nothing to prove.
      const sine = sineUpper(cos);
      if (!sine || !base.shown) return null;
      // Version 2: exactly one reference voltage, whose name says between which conductors the
      // drop is taken. A three-phase drop (a phase factor of one) between phases takes the root of
      // three: its own method. Lean refuses that method on any other phase factor.
      const [simple, line] = [input("phase_to_neutral_voltage"), input("line_voltage")];
      const voltage = simple ?? line;
      if (!voltage || (simple && line)) return null;
      // A wrong guess here proves nothing: Lean recomputes another certificate and rejects it.
      const phase = values[0] as Written;
      const written = Number(phase.value.replace(GROUP_SEPARATORS, "").replace(",", "."));
      const threePhase = written === (fold(phase.unit) === "%" ? 100 : 1);
      return {
        ...base,
        method: line && threePhase ? "voltageDropLine" : "voltageDropDerived",
        a: null,
        b: null,
        ins: [...(values as Written[]), sine, voltage],
      };
    }
    case "breaking_capacity_vs_short_circuit": {
      // A current covering another, plus the threshold: the method of R51's first link.
      const [capacity, current] = [input("breaking_capacity"), input("short_circuit_current")];
      if (!capacity || !current) return null;
      return { ...base, method: "deviceRating", a: null, b: null, ins: [capacity, current] };
    }
    case "breaking_capacity_vs_impedance": {
      const names = ["breaking_capacity", "voltage", "loop_resistance", "loop_reactance"];
      const values = names.map(input);
      const current = outcome.computed && fixedDigits(outcome.computed);
      if (values.some((v) => v === null) || !current || !base.shown) return null;
      return {
        ...base,
        method: "shortCircuit",
        a: null,
        b: null,
        xs: plain("factor"),
        ins: [...(values as Written[]), { value: current, unit: "A" }],
      };
    }
    case "stated_duct_velocity":
    case "coil_power_consistency":
    case "water_flow_consistency":
    case "heat_recovery_efficiency": {
      const ins = fixed();
      if (!ins) return null;
      const methods = {
        stated_duct_velocity: "statedDuct",
        coil_power_consistency: "coilPower",
        water_flow_consistency: "waterFlow",
        heat_recovery_efficiency: "heatRecovery",
      } as const satisfies Record<string, LeanMethod>;
      const method = methods[request.rule];
      return { ...base, method, a: null, b: null, ins };
    }
    case "sound_level_sum":
    case "sound_room_level": {
      // R26 with R25b: the level shown (two decimals), then the room, then the brackets.
      const bands = listItems<LeanTerm>((i) => {
        const l = input(`band.${i}.level`);
        if (!l) return null;
        return { kind: "band", l, c: input(`band.${i}.weighting`) ?? { value: "0", unit: "dB" } };
      });
      const shown = outcome.value && fixedDigits(outcome.value, 2);
      const room = request.rule === "sound_room_level" ? fixed() : [];
      if (!shown || !room || !outcome.witnesses || !base.shown) return null;
      return {
        ...base,
        method: satisfied === isMax ? "levelSumUpper" : "levelSumLower",
        a: null,
        b: null,
        xs: bands,
        ins: [{ value: shown, unit: outcome.value?.unit ?? "dB(A)" }, ...room],
        wit: outcome.witnesses.map(([num, den]) => ({ num, den })),
      };
    }
    case "sound_attenuation_chain": {
      const source = input("source_level");
      if (!source) return null;
      return {
        ...base,
        method: "chain",
        a: null,
        b: null,
        xs: [{ kind: "q", x: source }],
        ys: plain("attenuation"),
      };
    }
    case "heat_loss_consistency": {
      // R29a: walls and bridges as U A and psi L, then the temperatures, the stated loss and the
      // air term when given.
      const [inside, outside, stated] = [
        input("temperature_inside"),
        input("temperature_outside"),
        input("stated"),
      ];
      const [flow, capacity] = [input("air_flow"), input("air_heat_capacity")];
      if (!inside || !outside || !stated || (flow === null) !== (capacity === null)) return null;
      // R106: a wall or a bridge with the temperature on its far side is a `linearAt` term.
      const terms = (prefix: string, field: string) =>
        listItems<LeanTerm>((i) => {
          const [r, l] = [input(`${prefix}.${i}.transmittance`), input(`${prefix}.${i}.${field}`)];
          const t = input(`${prefix}.${i}.temperature_beyond`);
          if (!r || !l) return null;
          return t ? { kind: "linearAt", r, l, t } : { kind: "linear", r, l };
        });
      return {
        ...base,
        method: "heatLoss",
        a: null,
        b: null,
        xs: [...terms("wall", "area"), ...terms("bridge", "length")],
        ins: [inside, outside, stated, ...(flow && capacity ? [flow, capacity] : [])],
      };
    }
    case "friction_loss_consistency": {
      // R25a with R25b: laminar when no witness was needed, else the end of the bracket that
      // decided: the largest deviation proves a maximum holds, the smallest that it fails.
      const ins = fixed();
      if (!ins) return null;
      const wit = outcome.witnesses;
      return {
        ...base,
        method: !wit ? "frictionLaminar" : satisfied ? "frictionUpper" : "frictionLower",
        a: null,
        b: null,
        ins,
        ...(wit && { wit: wit.map(([num, den]) => ({ num, den })) }),
      };
    }
    case "classification_match": {
      const { required_class, scales } = request.requirement;
      if (!request.stated_class || !required_class || !scales) return null;
      const ranks = classRanks(request.stated_class, required_class, scales);
      if (!ranks) return null;
      return { ...base, method: "classMatch", a: null, b: null, bound: null, ranks };
    }
  }
}
