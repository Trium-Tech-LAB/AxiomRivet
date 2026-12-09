// R8 bulk intake: deterministic proposal for one dropped file, from its name first, then from its
// title block or first page (or the first rows of a workbook). The model is asked only about what
// these rules leave open (stage.server.ts). Pure functions: the screen recomputes the duplicate,
// index and problem states as a person corrects the kinds.

import type { PieceKind } from "../contract/kinds";

export type WorkPackageRef = { id: string; code: string };

export type Proposal = {
  kind: PieceKind | null;
  kindLabel: string | null;
  workPackageIds: string[];
  index: string | null;
  datedOn: string | null;
};

/** Upper case, no accent, every run of separators one space, padded so that ` WORD ` matches. */
export function words(text: string): string {
  const folded = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9+]+/g, " ")
    .trim();
  return ` ${folded} `;
}

export const stem = (name: string) => name.replace(/^.*\//, "").replace(/\.[^.]{1,5}$/, "");

/** "Nomenclature", "Tableau des équipements", "Liste des matériels", "Equipment schedule". */
const EQUIPMENT_LIST =
  / NOMENCLATURES? | (?:TABLEAUX?|LISTES?|BORDEREAUX?) (?:DES |D |DE )?(?:EQUIPEMENTS?|MATERIELS?|APPAREILS?|TERMINAUX|DEBITS?) | EQUIPMENT (?:SCHEDULES?|LISTS?) /;

/** Kind keywords in a file name. The earliest match wins: "Annexe 1 au CCTP" is an annex. */
const NAME_RULES: [PieceKind, RegExp][] = [
  ["other", / ANNEXES? /],
  ["cctp", / CCTP /],
  ["ccap", / CCAP /],
  ["dpgf", / DPGF | BPU | DQE | DECOMPOSITION DU PRIX | BORDEREAU DES PRIX /],
  // The list of equipment (a table) is not the works planning: only the first is read for tags
  // and for its totals.
  ["equipment_schedule", EQUIPMENT_LIST],
  ["schedule", / PLANNING | CALENDRIER /],
  ["technical_note", / NOTICE | NOTE DE CALCULS? | NOTE TECHNIQUE /],
  ["meeting_minutes", / CR | COMPTE RENDU | PV /],
  ["document_list", / LISTE DES (?:PIECES|DOCUMENTS|PLANS) /],
  ["drawing", / PLN | PLANS? | SYN | SYNOPTIQUE | COUPES? /],
];

/** Kind statements of a title block or a first page; short acronyms are left to the name. */
const TEXT_RULES: [PieceKind, RegExp][] = [
  ["other", / ANNEXE /],
  ["cctp", / CCTP | CAHIER DES CLAUSES TECHNIQUES /],
  ["ccap", / CCAP | CAHIER DES CLAUSES ADMINISTRATIVES /],
  ["dpgf", / DPGF | BPU | DECOMPOSITION DU PRIX GLOBAL | BORDEREAU DES PRIX | DETAIL QUANTITATIF /],
  ["equipment_schedule", EQUIPMENT_LIST],
  ["schedule", / PLANNING | CALENDRIER D EXECUTION /],
  ["technical_note", / NOTE DE CALCULS? | NOTICE TECHNIQUE | NOTE TECHNIQUE /],
  ["meeting_minutes", / COMPTE RENDU | PROCES VERBAL /],
  ["document_list", / LISTE DES (?:PIECES|DOCUMENTS|PLANS) /],
  ["drawing", / ECHELLE | CARTOUCHE /],
];

/** Title block, first page or first rows: this many characters are read. */
export const TEXT_SAMPLE_CHARS = 3000;

function earliestKind(text: string, rules: [PieceKind, RegExp][]): PieceKind | null {
  let best: { kind: PieceKind; at: number } | null = null;
  for (const [kind, rule] of rules) {
    const at = text.search(rule);
    if (at >= 0 && (best === null || at < best.at)) best = { kind, at };
  }
  return best?.kind ?? null;
}

const INDEX = / (?:IND(?:ICE)?|REV(?:ISION)?) ?([A-Z]|\d{1,2}) /;

/** The index a name or a title block states ("IND B", "Indice 2", "Rev C"), from `words()`. */
export function indexIn(text: string): string | null {
  return INDEX.exec(text)?.[1] ?? null;
}

/** The ISO date of these parts, or null when no such day exists ("2026-02-30"). */
export const validDate = (y = "", m = "", d = "") => {
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
};

/** yyyy-mm(-dd), yyyymmdd or dd mm yyyy, in the separators `words` leaves. A month alone is its 1st. */
export function dateIn(text: string): string | null {
  const iso = / (20\d\d) (0[1-9]|1[0-2])(?: (0[1-9]|[12]\d|3[01]))? /.exec(text);
  if (iso) return validDate(iso[1], iso[2], iso[3] ?? "01");
  const compact = / (20\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01]) /.exec(text);
  if (compact) return validDate(compact[1], compact[2], compact[3]);
  const french = / (0?[1-9]|[12]\d|3[01]) (0?[1-9]|1[0-2]) (20\d\d) /.exec(text);
  return french ? validDate(french[3], french[2], french[1]) : null;
}

/** A work package code, folded: "Lot 04" and "LOT4" are "4". */
const codeKey = (code: string) =>
  code
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^LOT/, "")
    .replace(/^0+(?=\d)/, "");

/**
 * Work packages whose code is a word of the name. A numeric code matches only a lot number
 * ("lot04"), never a bare number, which is often a date or a level; a code of three letters or
 * fewer only in capitals, so that the article "des" is not the package "DES".
 */
function workPackagesIn(name: string, workPackages: WorkPackageRef[]): string[] {
  const raw = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^A-Za-z0-9+]+/)
    .filter(Boolean);
  const tokens = raw.flatMap((t, i) =>
    /^lot$/i.test(t) && /^\d{1,3}$/.test(raw[i + 1] ?? "") ? [] : [t],
  );
  const lots = new Set<string>();
  raw.forEach((t, i) => {
    const lot = /^lot(\d{1,3})$/i.exec(t)?.[1] ?? (/^lot$/i.test(t) ? raw[i + 1] : undefined);
    if (lot && /^\d{1,3}$/.test(lot)) lots.add(codeKey(lot));
  });
  const any = new Set(tokens.map(codeKey));
  const capitals = new Set(tokens.filter((t) => t === t.toUpperCase()).map(codeKey));
  return workPackages
    .filter((wp) => {
      const key = codeKey(wp.code);
      if (key === "") return false;
      if (/^\d+$/.test(key)) return lots.has(key);
      return (/^[A-Z]{1,3}$/.test(key) ? capitals : any).has(key);
    })
    .map((wp) => wp.id);
}

/** A reference such as "NF EN 12345", "DTU 68.3" or "ISO 1234" opening a name or a text. */
const STANDARD_REFERENCE =
  /^\s*(?:(?:NF|XP|FD|BS|DIN)[\s_-]+)?(?:(?:EN|ISO|IEC|DTU)[\s_-]+)*(?:EN|ISO|IEC|DTU|NF)[\s_-]*\d/i;

/**
 * R17: a file whose name or first line opens with a standard's reference is imported on the
 * references screen, never classified by the model. A guard on what a person drops, not a proof:
 * the kind a person declares on import is what the deployment's settings apply to.
 */
export function looksLikeStandard(path: string, sample: string): boolean {
  const name = path.replace(/^.*\//, "");
  const firstLine = sample.trimStart().split("\n", 1)[0] ?? "";
  return STANDARD_REFERENCE.test(name) || STANDARD_REFERENCE.test(firstLine);
}

/** The rules' proposal for one file; null fields are left open. */
export function classifyByRules(
  path: string,
  sample: string,
  workPackages: WorkPackageRef[],
): Proposal {
  const name = words(stem(path));
  const text = words(sample.slice(0, TEXT_SAMPLE_CHARS));
  const kind = earliestKind(name, NAME_RULES) ?? earliestKind(text, TEXT_RULES);
  return {
    kind,
    // An annex is kept as "other" under its own name, as the document gives it.
    kindLabel: kind === "other" ? stem(path).trim().slice(0, 200) || null : null,
    workPackageIds: workPackagesIn(stem(path), workPackages),
    index: indexIn(name) ?? indexIn(text),
    datedOn: dateIn(name) ?? dateIn(text),
  };
}

/** Numbers before letters, each in its own order ("2" < "10", "B" < "C"). */
export function compareIndex(a: string, b: string): number {
  const na = /^\d+$/.test(a);
  const nb = /^\d+$/.test(b);
  if (na !== nb) return na ? -1 : 1;
  return na ? Number(a) - Number(b) : a.localeCompare(b);
}

/** The name without its index and date: two files with the same piece key are two indices. */
export function pieceKey(kind: string, path: string): string {
  const name = words(stem(path))
    .replace(INDEX, " ")
    .replace(/ 20\d\d(?: \d{1,2}){0,2} | 20\d{6} | \d{1,2} \d{1,2} 20\d\d /g, " ")
    .replace(/ +/g, " ");
  return `${kind}|${name.trim()}`;
}

/**
 * The read error a piece survives: a PDF whose first page has no text layer. A drawing is listed,
 * never read; another piece is read where it has text and, when it has none (a scan), received
 * without being read.
 */
const SURVIVABLE_READ_ERROR = "pdfWithoutText";

export type IntakeRow = {
  id: string;
  path: string;
  sha256: string;
  readError: string | null;
  kind: PieceKind | null;
  index: string | null;
  datedOn: string | null;
};

export type RowState = {
  /** The row kept for the same content in this drop. */
  duplicateOf: string | null;
  /** The row of the latest index of the same piece. */
  supersededBy: string | null;
  problem: "unreadable" | "unclassified" | null;
  /** No text layer on the first page of a piece that is not a drawing: it may be a scan. */
  mayBeUnread: boolean;
};

/**
 * Duplicates (same content: the first row is kept), indices of one piece (the latest, by index then
 * date, is proposed in force) and problems (unreadable, unclassified), in drop order.
 */
export function planIntake(rows: IntakeRow[]): Map<string, RowState> {
  const states = new Map<string, RowState>();
  const firstOf = new Map<string, string>();
  const groups = new Map<string, IntakeRow[]>();
  for (const row of rows) {
    const duplicateOf = firstOf.get(row.sha256) ?? null;
    if (!duplicateOf) firstOf.set(row.sha256, row.id);
    const unreadable = row.readError !== null && row.readError !== SURVIVABLE_READ_ERROR;
    const problem = unreadable ? "unreadable" : row.kind === null ? "unclassified" : null;
    states.set(row.id, {
      duplicateOf,
      supersededBy: null,
      problem,
      mayBeUnread: row.readError === SURVIVABLE_READ_ERROR && row.kind !== "drawing",
    });
    if (!duplicateOf && !problem && row.kind && row.index) {
      const key = pieceKey(row.kind, row.path);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const latest = group.reduce((a, b) => {
      const byIndex = compareIndex(b.index as string, a.index as string);
      if (byIndex !== 0) return byIndex > 0 ? b : a;
      return (b.datedOn ?? "") > (a.datedOn ?? "") ? b : a;
    });
    for (const row of group) {
      const state = states.get(row.id);
      if (state && row !== latest) state.supersededBy = latest.id;
    }
  }
  return states;
}
