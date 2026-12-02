import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { EngineOutcome, EngineRequest } from "./engine.server";
import { runSandboxed } from "./sandbox.server";

// Step 22: an independent second computation by Lean 4 of what the engine certifies. No Lean
// text comes from a model or a document: the templates and the rules are files of this
// repository, pinned by digest; the checker writes only digits and constructor names chosen
// from the lists below into the generated module.

export type LeanStatus = "proved" | "refuted" | "rejected" | "proof_unavailable";

export type LeanMethod = "duct" | "pipeUpper" | "pipeLower" | "threshold";

export type LeanInput = {
  method: LeanMethod;
  /** Flow, or the value of the threshold rule, as written. */
  a: { value: string; unit: string };
  /** Area or diameter as written; absent for the threshold rule. */
  b: { value: string; unit: string } | null;
  bound: { value: string; unit: string };
  comparator: "le" | "lt" | "ge" | "gt";
  certificate: { lhs: string; rhs: string };
};

export type LeanResult = {
  status: LeanStatus;
  reason: string | null;
  toolchain: string | null;
  /** The generated module and the template that was run: the stored, replayable statement. */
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

/** Tokens that must not appear in any file Lean runs. */
const FORBIDDEN =
  /\b(sorry|admit|axiom|native_decide|implemented_by|extern|unsafe|opaque|macro|syntax|elab|run_cmd|#eval)\b/;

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
};

const fold = (unit: string) => unit.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

export const leanDirectory = () => resolve(process.env.LEAN_DIR ?? "lean");

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Files whose digests are pinned in `lean/templates.sha256`. */
export const PINNED_FILES = ["Check/Rules.lean", "templates/Holds.lean", "templates/Refutes.lean"];

export function readManifest(dir: string): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const line of readFileSync(join(dir, "templates.sha256"), "utf8").split("\n")) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line.trim());
    if (match?.[1] && match[2]) manifest[match[2]] = match[1];
  }
  return manifest;
}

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
  const match = /^([0-9]{1,12})(?:[.,]([0-9]{1,12}))?$/.exec(q.value.trim());
  const unit = UNIT_CONSTRUCTORS[fold(q.unit)];
  if (!match || !unit) return null;
  const digits = `${match[1]}${match[2] ?? ""}`.replace(/^0+(?=\d)/, "");
  return `{ num := ${digits}, scale := ${(match[2] ?? "").length}, unit := .${unit} }`;
}

/** The generated module: digits and constructor names only, or null if the input is unsupported. */
export function generateData(input: LeanInput): string | null {
  const a = qty(input.a);
  const b = input.b ? qty(input.b) : "{ num := 0, scale := 0, unit := .m }";
  const bound = qty(input.bound);
  const integer = new RegExp(`^[0-9]{1,${MAX_CERTIFICATE_DIGITS}}$`);
  if (!a || !b || !bound) return null;
  if (!integer.test(input.certificate.lhs) || !integer.test(input.certificate.rhs)) return null;
  if (!["duct", "pipeUpper", "pipeLower", "threshold"].includes(input.method)) return null;
  if (!["le", "lt", "ge", "gt"].includes(input.comparator)) return null;
  return `import Check.Rules
namespace CheckData
open Check
def problem : Problem :=
  { method := .${input.method}, a := ${a}, b := ${b}, bound := ${bound},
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

/** The real `lean` binary of the active toolchain, resolved through the elan shim on PATH. */
export async function leanPrefix(
  path = process.env.PATH ?? "",
  cwd?: string,
): Promise<string | null> {
  const shim = which("lean", path);
  if (!shim) return null;
  const run = await runSandboxed(shim, ["--print-prefix"], {
    timeoutMs: 20_000,
    maxOutputBytes: 4096,
    // The elan shim needs HOME to find its toolchains; nothing else is passed.
    env: { HOME: process.env.HOME ?? "", PATH: path },
    cwd,
  });
  const prefix = run.stdout.trim();
  return run.code === 0 && prefix ? prefix : null;
}

/**
 * Compiles the generated module in a fresh directory, then runs Lean on one template of `dir`.
 * The child sees only LEAN_PATH, with limits on time and memory, and no network.
 */
export async function runTemplate(
  dir: string,
  prefix: string,
  data: string,
  template: string,
  timeoutMs = LEAN_TIMEOUT_MS,
) {
  const work = mkdtempSync(join(tmpdir(), "axiomrivet-lean-"));
  try {
    writeFileSync(join(work, "CheckData.lean"), data);
    const library = join(dir, ".lake", "build", "lib", "lean");
    const env = { LEAN_PATH: [library, join(prefix, "lib", "lean"), work].join(delimiter) };
    const limits = { timeoutMs, maxOutputBytes: MAX_OUTPUT_BYTES, env, cwd: work };
    const lean = join(prefix, "bin", "lean");
    const memory = `--memory=${LEAN_MEMORY_MB}`;
    const compiled = await runSandboxed(
      lean,
      [memory, "-o", join(work, "CheckData.olean"), join(work, "CheckData.lean")],
      limits,
    );
    if (compiled.code !== 0 || compiled.timedOut) return { compiled, run: null };
    return { compiled, run: await runSandboxed(lean, [memory, join(dir, template)], limits) };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const TEMPLATES = {
  holds: { file: "templates/Holds.lean", theorems: ["certificate_matches", "requirement_holds"] },
  refutes: {
    file: "templates/Refutes.lean",
    theorems: ["certificate_matches", "requirement_fails"],
  },
} as const;

/**
 * Runs Lean on the controlled templates for one certificate. `proved`: the requirement holds;
 * `refuted`: it fails; `rejected`: Lean ran and proved neither (for instance a certificate that
 * does not match the inputs) or a file was tampered with; `proof_unavailable`: no toolchain, a
 * timeout or a crash. Neither of the last two is ever a result on the requirement.
 */
export async function checkWithLean(
  input: LeanInput,
  options: {
    dir?: string;
    path?: string;
    manifest?: Record<string, string>;
    timeoutMs?: number;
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

  const prefix = await leanPrefix(options.path ?? process.env.PATH ?? "", dir);
  if (!prefix) return result("proof_unavailable", "toolchain_missing");
  const pinned = readFileSync(join(dir, "lean-toolchain"), "utf8").trim();
  const lean = join(prefix, "bin", "lean");
  const version = await runSandboxed(lean, ["--version"], {
    timeoutMs: 20_000,
    maxOutputBytes: 4096,
    env: {},
  });
  const toolchain = version.stdout.trim();
  const expected = pinned.replace(/^.*:v?/, "");
  if (version.code !== 0 || !toolchain.includes(`version ${expected},`))
    return result("proof_unavailable", "toolchain_mismatch", { toolchain });

  const digests: Record<string, string> = {};
  const manifest = options.manifest ?? readManifest(dir);
  for (const file of PINNED_FILES) {
    const text = readFileSync(join(dir, file), "utf8");
    digests[file] = sha256(text);
    if (manifest[file] !== digests[file])
      return result("rejected", "template_tampered", { toolchain, digests });
    if (forbiddenTokens(text).length > 0)
      return result("rejected", "forbidden_token", { toolchain, digests });
  }
  const library = join(dir, ".lake", "build", "lib", "lean");
  if (!existsSync(join(library, "Check", "Rules.olean")))
    return result("proof_unavailable", "library_not_built", { toolchain, digests });

  const data = generateData(input);
  if (!data) return result("proof_unavailable", "unsupported_input", { toolchain, digests });
  digests["CheckData.lean"] = sha256(data);

  let output = "";
  for (const [state, template] of [
    ["proved", TEMPLATES.holds],
    ["refuted", TEMPLATES.refutes],
  ] as const) {
    const { compiled, run } = await runTemplate(
      dir,
      prefix,
      data,
      template.file,
      options.timeoutMs,
    );
    output += compiled.stdout + compiled.stderr + (run ? run.stdout + run.stderr : "");
    const statement = `${readFileSync(join(dir, template.file), "utf8")}\n-- CheckData.lean\n${data}`;
    const extra = { toolchain, digests, data, output, statement };
    if (compiled.timedOut || run?.timedOut) return result("proof_unavailable", "timeout", extra);
    if (!run) return result("proof_unavailable", "lean_failed", extra);
    if (run.truncated) return result("proof_unavailable", "output_too_large", extra);
    if (run.code !== 0) continue;
    const axioms = printedAxioms(run.stdout, [...template.theorems]);
    if (
      !axioms ||
      !axiomsAllowed(axioms) ||
      /declaration uses .sorry./.test(run.stdout + run.stderr)
    )
      return result("rejected", "axioms_not_allowed", { ...extra, axioms });
    return result(state, null, { ...extra, axioms });
  }
  return result("rejected", "not_proved", { toolchain, digests, data, output });
}

/**
 * What Lean must check for an engine result: the inputs as written and the engine's certificate.
 * Null when the engine decided nothing (not_verifiable).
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
    a,
    b:
      request.rule === "threshold"
        ? null
        : input(request.rule === "duct_air_velocity_max" ? "area" : "diameter"),
    bound: request.requirement.threshold,
    comparator: request.requirement.comparator,
    certificate: { lhs: outcome.certificate.lhs, rhs: outcome.certificate.rhs },
  };
}
