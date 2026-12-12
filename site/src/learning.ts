// R136: the anonymised report of what a server learned to classify. Built here, read by the
// server's administrator, and sent only by their action to the project's site, which applies the
// same rules (site/src/learning.ts; tests/unit/learning-report.test.ts holds the two together).
// A report holds counts, kinds, origins, prompt versions and model names, and words of the public
// trade vocabulary below: any other word becomes `<word>`, any number `<n>`. Never a file name, a
// path, a passage, a confirmed example, a person, a project or anything of the tender file.

/**
 * Public words of the building services trades and of French construction documents, as file
 * names and kind labels use them (upper case, accents folded). Nothing here names a client, a
 * company, a place or a project. Adding a word is a pull request.
 */
export const TRADE_VOCABULARY: readonly string[] = [
  "ACOUSTIQUE",
  "ANNEXE",
  "ANNEXES",
  "APD",
  "APS",
  "AVP",
  "BILAN",
  "BPU",
  "CALCUL",
  "CALCULS",
  "CALENDRIER",
  "CARNET",
  "CCAP",
  "CCTP",
  "CFA",
  "CFO",
  "CHAUFFAGE",
  "CLIMATISATION",
  "COMPTE",
  "COUPE",
  "COUPES",
  "CR",
  "CTA",
  "CVC",
  "DCE",
  "DEBITS",
  "DESENFUMAGE",
  "DETAIL",
  "DETAILS",
  "DIUO",
  "DOE",
  "DPGF",
  "DQE",
  "ECLAIRAGE",
  "ELECTRICITE",
  "EQUIPEMENTS",
  "ESSAIS",
  "ETUDE",
  "ETUDES",
  "EXE",
  "FICHE",
  "FICHES",
  "FT",
  "INDICE",
  "LISTE",
  "LOT",
  "MATERIELS",
  "NIVEAU",
  "NOMENCLATURE",
  "NOTE",
  "NOTICE",
  "PHOTO",
  "PHOTOS",
  "PIECES",
  "PLAN",
  "PLANNING",
  "PLANS",
  "PLN",
  "PLOMBERIE",
  "PRO",
  "PROCES",
  "PV",
  "RAPPORT",
  "RENDU",
  "RESEAU",
  "RESEAUX",
  "SCHEMA",
  "SCHEMAS",
  "SPRINKLER",
  "SSI",
  "SYN",
  "SYNOPTIQUE",
  "SYNTHESE",
  "TABLEAU",
  "TECHNIQUE",
  "THERMIQUE",
  "VENTILATION",
  "VERBAL",
  "VISA",
  "VMC",
] as const;

const VOCABULARY = new Set(TRADE_VOCABULARY);
export const PIECE_KINDS_REPORTED = [
  "cctp",
  "ccap",
  "dpgf",
  "drawing",
  "schedule",
  "equipment_schedule",
  "technical_note",
  "meeting_minutes",
  "document_list",
  "change_order",
  "other",
] as const;
const KINDS = new Set<string>(PIECE_KINDS_REPORTED);
const ORIGINS = new Set(["rule", "pattern", "model"]);
const OUTCOMES = new Set(["confirmed", "corrected", "unconfirmed"]);
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;
const PROMPT = /^[a-z]+-[0-9]{1,6}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-(?:dev|alpha|beta|rc)(?:\.\d{1,4})?)?$/;

export const REPORT_LIMITS = { agreement: 500, patterns: 200, labels: 200, files: 10_000_000 };
/** Longest label a report carries, once reduced. */
export const LABEL_CHARS = 200;
/** Largest report body built, in bytes of JSON: under the 64 KiB the server and the site accept. */
export const REPORT_BYTES = 60_000;

/** The words of a text, accents folded, upper case, split at every other character. */
function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
}

/**
 * A text reduced to the vocabulary: its words of the vocabulary kept, any number `<n>`, any other
 * word `<word>`. Null when no word of the vocabulary is left: such a text is left out.
 */
export function reduceToVocabulary(text: string): string | null {
  const reduced = words(text).map((w) =>
    /^\d+$/.test(w) ? "<n>" : VOCABULARY.has(w) ? w : "<word>",
  );
  return reduced.some((w) => VOCABULARY.has(w)) ? reduced.join(" ") : null;
}

export type AgreementLine = {
  proposed_kind: string | null;
  origin: string | null;
  model: string | null;
  prompt_version: string | null;
  outcome: string;
  confirmed_kind: string | null;
  files: number;
};
export type PatternLine = { position: number; token: string; kind: string };
export type LabelLine = { label: string; pieces: number };
export type LearningReport = {
  schema: 1;
  app_version: string;
  agreement: AgreementLine[];
  patterns: PatternLine[];
  labels: LabelLine[];
};

/**
 * The report from what the server holds: the counts of R131, the patterns in force of R133 and
 * the labels of R134 reduced to the vocabulary. A model name outside the expected shape becomes
 * `<model>`; a pattern or a label without a word of the vocabulary is left out.
 */
export function buildLearningReport(input: {
  appVersion: string;
  agreement: AgreementLine[];
  patterns: PatternLine[];
  labels: LabelLine[];
}): LearningReport {
  const labels = new Map<string, number>();
  for (const l of input.labels) {
    const reduced = reduceToVocabulary(l.label);
    // A label longer than LABEL_CHARS once reduced is left out, never cut: the site refuses it.
    if (reduced && reduced.length <= LABEL_CHARS)
      labels.set(reduced, (labels.get(reduced) ?? 0) + l.pieces);
  }
  const report: LearningReport = {
    schema: 1,
    app_version: input.appVersion,
    agreement: [...input.agreement]
      .sort((a, b) => b.files - a.files)
      .slice(0, REPORT_LIMITS.agreement)
      .map((a) => ({
        ...a,
        model: a.model === null ? null : MODEL.test(a.model) ? a.model : "<model>",
        prompt_version:
          a.prompt_version === null
            ? null
            : PROMPT.test(a.prompt_version)
              ? a.prompt_version
              : null,
      })),
    patterns: input.patterns
      .filter((p) => VOCABULARY.has(p.token))
      .slice(0, REPORT_LIMITS.patterns)
      .map((p) => ({ position: p.position, token: p.token, kind: p.kind })),
    labels: [...labels]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, REPORT_LIMITS.labels)
      .map(([label, pieces]) => ({ label, pieces })),
  };
  // Past REPORT_BYTES, the lines that count the fewest files or pieces go first (labels, then
  // agreement lines, then patterns), so a large deployment still sends a report the site takes.
  while (new TextEncoder().encode(JSON.stringify(report)).length > REPORT_BYTES) {
    if (report.labels.length > 0) report.labels.pop();
    else if (report.agreement.length > 0) report.agreement.pop();
    else if (report.patterns.length > 0) report.patterns.pop();
    else break;
  }
  return report;
}

const count = (v: unknown, max: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const kindOrNull = (v: unknown) => v === null || (typeof v === "string" && KINDS.has(v));
const exactKeys = (o: object, keys: string[]) =>
  Object.keys(o).length === keys.length && keys.every((k) => k in o);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
/** A label as a report carries it: vocabulary words, `<word>` and `<n>`, at least one word kept. */
const isReducedLabel = (v: unknown) =>
  typeof v === "string" &&
  v.length <= LABEL_CHARS &&
  /^(?:[A-Z0-9]+|<word>|<n>)(?: (?:[A-Z0-9]+|<word>|<n>))*$/.test(v) &&
  v.split(" ").every((w) => w === "<word>" || w === "<n>" || VOCABULARY.has(w)) &&
  v.split(" ").some((w) => VOCABULARY.has(w));

/** The report a body describes, or the first part refused: the site's own rules. */
export function parseLearningReport(
  input: unknown,
): LearningReport | { error: "invalid"; field: string } {
  const refuse = (field: string) => ({ error: "invalid" as const, field });
  if (
    !isObject(input) ||
    !exactKeys(input, ["schema", "app_version", "agreement", "patterns", "labels"])
  )
    return refuse("body");
  if (input.schema !== 1) return refuse("schema");
  if (typeof input.app_version !== "string" || !VERSION.test(input.app_version))
    return refuse("app_version");
  const { agreement, patterns, labels } = input;
  if (
    !Array.isArray(agreement) ||
    agreement.length > REPORT_LIMITS.agreement ||
    !agreement.every(
      (a) =>
        isObject(a) &&
        exactKeys(a, [
          "proposed_kind",
          "origin",
          "model",
          "prompt_version",
          "outcome",
          "confirmed_kind",
          "files",
        ]) &&
        kindOrNull(a.proposed_kind) &&
        kindOrNull(a.confirmed_kind) &&
        (a.origin === null || (typeof a.origin === "string" && ORIGINS.has(a.origin))) &&
        (a.model === null ||
          a.model === "<model>" ||
          (typeof a.model === "string" && MODEL.test(a.model))) &&
        (a.prompt_version === null ||
          (typeof a.prompt_version === "string" && PROMPT.test(a.prompt_version))) &&
        typeof a.outcome === "string" &&
        OUTCOMES.has(a.outcome) &&
        count(a.files, REPORT_LIMITS.files),
    )
  )
    return refuse("agreement");
  if (
    !Array.isArray(patterns) ||
    patterns.length > REPORT_LIMITS.patterns ||
    !patterns.every(
      (p) =>
        isObject(p) &&
        exactKeys(p, ["position", "token", "kind"]) &&
        count(p.position, 2) &&
        typeof p.token === "string" &&
        VOCABULARY.has(p.token) &&
        typeof p.kind === "string" &&
        KINDS.has(p.kind),
    )
  )
    return refuse("patterns");
  if (
    !Array.isArray(labels) ||
    labels.length > REPORT_LIMITS.labels ||
    !labels.every(
      (l) =>
        isObject(l) &&
        exactKeys(l, ["label", "pieces"]) &&
        isReducedLabel(l.label) &&
        count(l.pieces, REPORT_LIMITS.files),
    )
  )
    return refuse("labels");
  return input as unknown as LearningReport;
}
