import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { GROUP_SEPARATORS, THRESHOLD_PATTERN } from "../requirements/values";
import type { EngineOutcome, EngineRequest } from "./engine.server";
import { runSandboxed, SANDBOX, type Sandbox, sandboxProblem } from "./sandbox.server";

// Step 22: an independent second computation by Lean 4 of what the engine certifies. No Lean
// text comes from a model or a document: the templates and the rules are files of this
// repository, pinned by digest; the checker writes only digits and constructor names chosen
// from the lists below into the generated module.

export type LeanStatus = "proved" | "refuted" | "rejected" | "proof_unavailable";

export type LeanMethod = "duct" | "pipeUpper" | "pipeLower" | "threshold";

export type LeanInput = {
  method: LeanMethod;
  /** What the engine claims, and the only template run: `holds` (satisfied) or `fails`. */
  expected: "holds" | "fails";
  /** Flow, or the value of the threshold rule, as written. */
  a: { value: string; unit: string };
  /** Area or diameter as written; absent for the threshold rule. */
  b: { value: string; unit: string } | null;
  /** The threshold as written. */
  bound: { value: string; unit: string };
  /** The tolerance as written; absent means zero. Lean derives the effective bound from it. */
  tolerance?: { value: string; unit: string };
  comparator: "le" | "lt" | "ge" | "gt";
  certificate: { lhs: string; rhs: string };
  /** The value and effective bound the engine displays, which must give the certificate. */
  shown?: { value: { num: string; den: string }; bound: { num: string; den: string } };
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
  "Check/Rules.lean": "0543dfcb6916df5c3b60ed64ea0137ad28c864e3382b7a081a7461fcc0512d86",
  "templates/Holds.lean": "dd914c0cc853e2cd7ca4387711087cc76f6acce23b41006999451f56472bbf44",
  "templates/Refutes.lean": "130288cad1461becc3e0f46d80bab03afe50b006939bd7231e8e0253ae7a9be5",
};

/** Tokens that must not appear in any file Lean runs. */
const FORBIDDEN =
  /(?<![\w#])(sorry|admit|axiom|native_decide|implemented_by|extern|unsafe|opaque|macro|syntax|elab|run_cmd|#eval|#exit)(?!\w)/;

export const LEAN_TIMEOUT_MS = 60_000;
export const LEAN_MEMORY_MB = 2048;
const MAX_OUTPUT_BYTES = 256 * 1024;
/** Digits accepted for an integer of the certificate; larger ones are not formalized. */
const MAX_CERTIFICATE_DIGITS = 80;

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
};

const fold = (unit: string) => unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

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

/** A value as written to `{ num, scale }`, or null when it is not a plain decimal. */
function qty(q: { value: string; unit: string }): string | null {
  const value = q.value.trim();
  const folded = fold(q.unit);
  const unit = Object.hasOwn(UNIT_CONSTRUCTORS, folded) ? UNIT_CONSTRUCTORS[folded] : undefined;
  if (!THRESHOLD_PATTERN.test(value) || !unit) return null;
  const [int = "", frac = ""] = value.replace(GROUP_SEPARATORS, "").split(/[.,]/);
  const digits = `${int}${frac}`.replace(/^0+(?=\d)/, "");
  return `{ num := ${digits}, scale := ${frac.length}, unit := .${unit} }`;
}

/** The generated module: digits and constructor names only, or null if the input is unsupported. */
export function generateData(input: LeanInput): string | null {
  const a = qty(input.a);
  const b = input.b ? qty(input.b) : "{ num := 0, scale := 0, unit := .m }";
  const bound = qty(input.bound);
  const tol = qty(input.tolerance ?? { value: "0", unit: input.bound.unit });
  const integer = new RegExp(`^[0-9]{1,${MAX_CERTIFICATE_DIGITS}}$`);
  if (!a || !b || !bound || !tol) return null;
  if (!integer.test(input.certificate.lhs) || !integer.test(input.certificate.rhs)) return null;
  if (!["duct", "pipeUpper", "pipeLower", "threshold"].includes(input.method)) return null;
  if (!["le", "lt", "ge", "gt"].includes(input.comparator)) return null;
  return `import Check.Rules
namespace CheckData
open Check
def problem : Problem :=
  { method := .${input.method}, a := ${a}, b := ${b}, bound := ${bound}, tol := ${tol},
    cmp := .${input.comparator}, lhs := ${input.certificate.lhs}, rhs := ${input.certificate.rhs} }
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

/**
 * The display the engine gives (value a/b, effective bound c/d) must be the certificate Lean
 * checks: lhs = a*d, rhs = c*b.
 */
export function shownMatchesCertificate(input: LeanInput): boolean {
  if (!input.shown) return true;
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

/** The real `lean` binary of the active toolchain, resolved through the elan shim on PATH. */
export async function leanPrefix(
  path = process.env.PATH ?? "",
  cwd?: string,
  sandbox: Sandbox | null = SANDBOX,
): Promise<string | null> {
  const shim = which("lean", path);
  if (!shim) return null;
  const run = await runSandboxed(
    shim,
    ["--print-prefix"],
    {
      timeoutMs: 20_000,
      maxOutputBytes: 4096,
      // The elan shim needs HOME to find its toolchains; nothing else is passed.
      env: { HOME: process.env.HOME ?? "", PATH: path },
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
    { timeoutMs: 20_000, maxOutputBytes: 4096, env: {}, writable: [] },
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

/**
 * What Lean must check for an engine result: the inputs as written, the engine's certificate and
 * the claim to prove. Null when the engine decided nothing (not_verifiable).
 */
export function leanInputFor(request: EngineRequest, outcome: EngineOutcome): LeanInput | null {
  if (!outcome.certificate || outcome.state === "not_verifiable") return null;
  const input = (name: string) => request.inputs[name] ?? null;
  const method: LeanMethod =
    request.rule === "duct_air_velocity_max"
      ? "duct"
      : request.rule === "threshold"
        ? "threshold"
        : outcome.state === "satisfied"
          ? "pipeUpper"
          : "pipeLower";
  const a = input(request.rule === "threshold" ? "value" : "flow");
  if (!a) return null;
  return {
    method,
    expected: outcome.state === "satisfied" ? "holds" : "fails",
    a,
    b:
      request.rule === "threshold"
        ? null
        : input(request.rule === "duct_air_velocity_max" ? "area" : "diameter"),
    bound: request.requirement.threshold,
    ...(request.requirement.tolerance && { tolerance: request.requirement.tolerance }),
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
}
