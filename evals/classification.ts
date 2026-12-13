// R135: measurement M-classification. Stages a fabricated set of files, lets a person confirm them
// (here the run, with the kind the generator meant), lets a deployment administrator validate the
// naming patterns those confirmations suggest (here the run, under a stated policy), then stages a
// second set of the same families, and prints counts and ratios only:
//   pnpm eval:classification [--files 300] [--model simulated|deployment] [--keep]
// It runs against the local development stack only (it creates accounts and a deployment
// administrator for its own run), never against a shared or production server. Every file is
// invented here; nothing of a real project is read. `--model deployment` classifies with the model
// the deployment's settings name (src/lib/llm.ts), as the screens do; the default is the simulated
// model, which never claims a kind, so that the run measures the rules and the patterns alone.
//
// The share "classified without correction" of a file is: a kind was proposed, and the person
// confirmed that kind. Each set is staged in drops of at most 300 files (R8's limit), the
// classification as the screen runs it (rules, patterns in force, then the model with confirmed
// examples for at most 20 files per drop). Patterns are the deployment's and are never deleted:
// each run's house prefixes carry a suffix of their own, and the run withdraws the patterns it
// validated unless --keep.

import { parseArgs } from "node:util";
import { confirmIntake } from "../src/lib/intake/confirm.server.ts";
import { stageIntakeFiles } from "../src/lib/intake/stage.server.ts";
import { type ClassificationModel, NoProviderError, SimulatedModel } from "../src/lib/llm.ts";
import { resolveModel } from "../src/lib/model-settings/settings.server.ts";
import { supabaseUrl } from "../src/lib/supabase-config.ts";
import { newUser, ownerSql } from "../tests/db/helpers.ts";
import { newProject, pdf } from "../tests/db/intake-fixtures.ts";

const { values: args } = parseArgs({
  options: {
    files: { type: "string", default: "300" },
    model: { type: "string", default: "simulated" },
    keep: { type: "boolean", default: false },
  },
});
const PER_SET = Number(args.files);
if (!Number.isInteger(PER_SET) || PER_SET < 50 || PER_SET > 300)
  throw new Error("--files takes 50 to 300 (one drop per set)");
if (args.model !== "simulated" && args.model !== "deployment")
  throw new Error("--model takes simulated or deployment");
const host = new URL(supabaseUrl).hostname;
if (host !== "127.0.0.1" && host !== "localhost")
  throw new Error("M-classification runs against the local development stack only");

// 1. The fabricated families ------------------------------------------------------------------------

/** A small deterministic generator: the same sets at every run, but for the run's suffix. */
let seed = 135;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31;
};
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
const n = (width: number) => String(Math.floor(random() * 10 ** width)).padStart(width, "0");
const SUFFIX = Array.from({ length: 3 }, () =>
  String.fromCharCode(65 + Math.floor(Math.random() * 26)),
).join("");

type Kind = "cctp" | "drawing" | "technical_note" | "equipment_schedule" | "schedule" | "other";
type Planned = { path: string; lines: string[]; truth: Kind; family: string };

const LOTS = ["CVC", "04", "05", "DES"] as const;
const body = (i: number, ...more: string[]) => [
  `Piece fabriquee ${i} de la mesure M-classification.`,
  ...more,
];

/** Families of pieces: names the built-in rules read, and a house naming they do not. */
const FAMILIES: { family: string; weight: number; make: (i: number) => Planned }[] = [
  {
    family: "rules: CCTP",
    weight: 15,
    make: (i) => ({
      path: `Marche/CCTP lot ${pick(LOTS)} ${i}.pdf`,
      lines: body(i, `Article ${n(2)} - Generalites.`),
      truth: "cctp",
      family: "rules: CCTP",
    }),
  },
  {
    family: "rules: drawing",
    weight: 20,
    make: (i) => ({
      path: `Graphique/PLN-${pick(LOTS)}-${n(4)}-${i}.pdf`,
      lines: body(i, `Niveau ${pick(["R1", "R2", "RDC"])}.`),
      truth: "drawing",
      family: "rules: drawing",
    }),
  },
  {
    family: "house: technical note",
    weight: 15,
    make: (i) => ({
      path: `Etudes/NDC${SUFFIX}-${pick(LOTS)}-${n(3)}-${i}.pdf`,
      lines: body(i, "Hypotheses de dimensionnement fabriquees."),
      truth: "technical_note",
      family: "house: technical note",
    }),
  },
  {
    family: "house: equipment list",
    weight: 10,
    make: (i) => ({
      path: `Etudes/TEQ${SUFFIX}_${pick(LOTS)}_${n(3)}_${i}.pdf`,
      lines: body(i, "Repere, debit, puissance fabriques."),
      truth: "equipment_schedule",
      family: "house: equipment list",
    }),
  },
  {
    family: "house: works schedule",
    weight: 8,
    make: (i) => ({
      path: `Suivi/PHS${SUFFIX} ${n(3)} ${i}.pdf`,
      lines: body(i, "Semaines et taches fabriquees."),
      truth: "schedule",
      family: "house: works schedule",
    }),
  },
  {
    family: "house: drawing",
    weight: 12,
    make: (i) => ({
      path: `Graphique/GRA${SUFFIX}-${n(4)}-${i}.pdf`,
      lines: body(i, "Vue fabriquee."),
      truth: "drawing",
      family: "house: drawing",
    }),
  },
  {
    // One prefix for two kinds: no pattern can hold for it.
    family: "house: mixed prefix",
    weight: 10,
    make: (i) => {
      const truth = random() < 0.5 ? "technical_note" : "drawing";
      return {
        path: `Divers/DOC${SUFFIX}-${n(4)}-${i}.pdf`,
        lines: body(i, "Contenu fabrique."),
        truth,
        family: "house: mixed prefix",
      };
    },
  },
  {
    family: "other",
    weight: 10,
    make: (i) => ({
      path: `Divers/Photo ${n(4)} ${i}.pdf`,
      lines: body(i, "Releve fabrique."),
      truth: "other",
      family: "other",
    }),
  },
];

function plan(count: number, offset: number): Planned[] {
  const total = FAMILIES.reduce((s, f) => s + f.weight, 0);
  const out: Planned[] = [];
  for (let i = 0; i < count; i++) {
    const at = random() * total;
    let below = 0;
    const family =
      FAMILIES.find((f) => {
        below += f.weight;
        return at < below;
      }) ?? FAMILIES[0];
    out.push(family?.make(offset + i) as Planned);
  }
  return out;
}

// 2. One set: staged, then confirmed as meant --------------------------------------------------------

type Line = { files: number; proposed: number; asProposed: number };
type Tally = Record<string, Line>;
const add = (tally: Tally, key: string, proposed: boolean, right: boolean) => {
  const line = tally[key] ?? { files: 0, proposed: 0, asProposed: 0 };
  tally[key] = line;
  line.files += 1;
  if (proposed) line.proposed += 1;
  if (right) line.asProposed += 1;
};
const ratio = (l: Line) => (l.files ? Math.round((1000 * l.asProposed) / l.files) / 10 : 0);

async function runSet(
  person: Awaited<ReturnType<typeof newUser>>,
  model: ClassificationModel | null,
  planned: Planned[],
) {
  const { projectId } = await newProject(person.db);
  const started = Date.now();
  const staged = await stageIntakeFiles(
    person.db,
    model,
    projectId,
    await Promise.all(planned.map(async (p) => ({ path: p.path, bytes: await pdf(p.lines) }))),
  );
  if (!staged.ok) throw new Error(staged.error);
  const classifySeconds = (Date.now() - started) / 1000;
  const rows = await person.db
    .from("intake_file")
    .select("id, path, kind, origin")
    .eq("batch_id", staged.batchId)
    .order("ordinal");
  if (rows.error) throw rows.error;
  const byPath = new Map(planned.map((p) => [p.path, p]));
  const byFamily: Tally = {};
  const byKind: Tally = {};
  const byOrigin: Tally = {};
  const all: Tally = {};
  for (const r of rows.data ?? []) {
    const p = byPath.get(r.path);
    if (!p) throw new Error("unexpected staged row");
    const right = r.kind === p.truth;
    add(byFamily, p.family, r.kind !== null, right);
    add(byKind, p.truth, r.kind !== null, right);
    add(byOrigin, r.origin ?? "none", r.kind !== null, right);
    add(all, "all", r.kind !== null, right);
  }
  // The person confirms each file as the generator meant it.
  const items = (rows.data ?? []).map((r) => {
    const truth = byPath.get(r.path)?.truth as Kind;
    return { id: r.id, kind: truth, kindLabel: truth === "other" ? "Photo" : null };
  });
  let confirmed = 0;
  let failed = 0;
  for (let i = 0; i < items.length; i += 100) {
    const outcomes = await confirmIntake(person.db, { projectId, items: items.slice(i, i + 100) });
    confirmed += outcomes.filter((o) => o.ok).length;
    failed += outcomes.filter((o) => !o.ok).length;
  }
  return { projectId, classifySeconds, all, byFamily, byKind, byOrigin, confirmed, failed };
}

// 3. The run -----------------------------------------------------------------------------------------

async function main() {
  let model: ClassificationModel | null = new SimulatedModel();
  if (args.model === "deployment") {
    try {
      model = await resolveModel("piece_classification");
    } catch (error) {
      if (error instanceof NoProviderError) throw new Error("no model is configured");
      throw error;
    }
  }
  const person = await newUser();
  const admin = await newUser();
  const grant = (action: "grant" | "revoke") =>
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', '${action}', 'M-classification',
      'M-classification')`);
  grant("grant");
  const validated: string[] = [];
  try {
    const before = await runSet(person, model, plan(PER_SET, 0));

    // The administrator's policy here: validate a proposed pattern only when no confirmed file
    // with that word at that place is of another kind; the most corrected first, one per place.
    const proposals = await admin.db.rpc("classification_pattern_proposals");
    if (proposals.error) throw proposals.error;
    // Proposals of this run: its house prefixes and the lot codes of its names (the local
    // database may hold other runs' and tests' corrections).
    const own = (proposals.data ?? []).filter(
      (p) => p.token.endsWith(SUFFIX) || (LOTS as readonly string[]).includes(p.token),
    );
    let refusedByPolicy = 0;
    for (const p of own) {
      if (p.disagreeing > 0) {
        refusedByPolicy += 1;
        continue;
      }
      const done = await admin.db.rpc("validate_classification_pattern", {
        p_position: p.position,
        p_token: p.token,
        p_kind: p.kind,
        p_operator_name: "M-classification",
      });
      if (done.error?.code === "AR257") continue;
      if (done.error) throw done.error;
      validated.push(done.data as string);
    }

    const after = await runSet(person, model, plan(PER_SET, PER_SET));
    const out = {
      model: args.model,
      filesPerSet: PER_SET,
      patterns: {
        proposed: own.length,
        validated: validated.length,
        leftByPolicy: refusedByPolicy,
      },
      before: { ...before, projectId: undefined },
      after: { ...after, projectId: undefined },
      ratios: {
        before: ratio(before.all.all as Line),
        after: ratio(after.all.all as Line),
      },
    };
    console.log(JSON.stringify(out, null, 2));
  } finally {
    if (!args.keep)
      for (const id of validated)
        await admin.db.rpc("withdraw_classification_pattern", {
          p_pattern_id: id,
          p_operator_name: "M-classification",
        });
    grant("revoke");
  }
}

await main();
