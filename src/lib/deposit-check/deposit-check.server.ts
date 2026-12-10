// R102: the files of one index read against the register, and the deposited indices of a
// project for the transmittal slip. Read with the caller's own session; nothing is stored.
import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { type Locale, translate } from "@/i18n";
import type { Database } from "../database.types";
import { readSample } from "../intake/sample.server";
import { all } from "../tags/tags.server";
import { type FormFinding, formFindings } from "./check";

type Client = SupabaseClient<Database>;

/** Files read for one index, at most: the check stays a few seconds long. */
export const MAX_CHECKED_FILES = 30;

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as NonNullable<T>;
};

/** The title block as the bulk intake reads it: the first page, or the first rows of a sheet. */
async function titleBlockOf(supabase: Client, path: string, name: string) {
  const file = await supabase.storage.from("documents").download(path);
  if (file.error || !file.data) return null;
  const reading = await readSample(name, new Uint8Array(await file.data.arrayBuffer()));
  if (reading.error) return null;
  const text = reading.sheets
    ? reading.sheets.flatMap((s) => s.rows.map((r) => r.join(" "))).join("\n")
    : reading.text;
  return text.trim() ? text : null;
}

export type FormCheck = {
  code: string;
  index: string;
  files: number;
  /** Files beyond MAX_CHECKED_FILES, not read. */
  unchecked: number;
  findings: FormFinding[];
};

/** The differences of an index's files with the register entry's code and that index. */
export async function readFormCheck(
  supabase: Client,
  entryId: string,
  index: string,
): Promise<FormCheck | null> {
  const entry = must(
    await supabase.from("register_entry").select("code").eq("id", entryId).maybeSingle(),
  );
  if (!("code" in entry)) return null;
  // The design office's deposit at this index: its latest file, as the register's guards read it
  // (index_note_documents). Without one, the index is ours: its execution documents.
  // Paged: an index re-deposited many times holds more rows than the API returns at once.
  const deposits = await all((from, to) =>
    supabase
      .from("index_file")
      .select("id, file_name, storage_path, register_index_event!inner(seq)")
      .eq("entry_id", entryId)
      .eq("index_label", index)
      .order("id")
      .range(from, to),
  );
  const latest = [...deposits].sort(
    (a, b) => b.register_index_event.seq - a.register_index_event.seq,
  )[0];
  const documents = latest
    ? [latest]
    : await all((from, to) =>
        supabase
          .from("document")
          .select("id, file_name, storage_path")
          .eq("register_entry_id", entryId)
          .eq("index_label", index)
          .eq("type", "execution_document")
          .order("imported_at")
          .order("id")
          .range(from, to),
      );
  const checked = documents.slice(0, MAX_CHECKED_FILES);
  // One file at a time: each reading holds a whole file and its parser in memory.
  const files: { documentId: string; fileName: string; titleBlock: string | null }[] = [];
  for (const d of checked)
    files.push({
      documentId: d.id,
      fileName: d.file_name,
      titleBlock: d.storage_path ? await titleBlockOf(supabase, d.storage_path, d.file_name) : null,
    });
  return {
    code: entry.code,
    index,
    files: documents.length,
    unchecked: documents.length - checked.length,
    findings: formFindings({ code: entry.code, index }, files),
  };
}

export type DepositedIndex = {
  entryId: string;
  code: string;
  title: string;
  index: string;
  depositedOn: string;
  files: number;
};

/** The deposited indices of a project the caller reads, latest deposit first. */
export async function readDepositedIndices(
  supabase: Client,
  projectId: string,
): Promise<DepositedIndex[]> {
  // Paged: a project holds more than the 1,000 rows the API returns at once.
  const [events, entries, deposits, documents] = await Promise.all([
    all((from, to) =>
      supabase
        .from("register_index_event")
        .select("entry_id, index_label, occurred_on, seq")
        .eq("project_id", projectId)
        .eq("kind", "deposited")
        .order("seq", { ascending: false })
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("register_entry")
        .select("id, code, title")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("index_file")
        .select("entry_id, index_label")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("document")
        .select("register_entry_id, index_label")
        .eq("project_id", projectId)
        .eq("type", "execution_document")
        .not("register_entry_id", "is", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  const entryOf = new Map(entries.map((e) => [e.id, e]));
  // The files counted as the form check reads them: the design office's latest deposit at that
  // index, else our own execution documents of it.
  const deposited = new Set(deposits.map((f) => `${f.entry_id}\n${f.index_label}`));
  const filesOf = new Map<string, number>();
  for (const d of documents) {
    const key = `${d.register_entry_id}\n${d.index_label}`;
    filesOf.set(key, (filesOf.get(key) ?? 0) + 1);
  }
  for (const key of deposited) filesOf.set(key, 1);
  const seen = new Set<string>();
  const out: DepositedIndex[] = [];
  for (const e of events) {
    const key = `${e.entry_id}\n${e.index_label}`;
    const entry = entryOf.get(e.entry_id);
    // The latest deposit of an index is its date; an entry the caller does not read is left out.
    if (seen.has(key) || !entry || !e.occurred_on) continue;
    seen.add(key);
    out.push({
      entryId: e.entry_id,
      code: entry.code,
      title: entry.title,
      index: e.index_label,
      depositedOn: e.occurred_on,
      files: filesOf.get(key) ?? 0,
    });
  }
  return out.sort(
    (a, b) => b.depositedOn.localeCompare(a.depositedOn) || a.code.localeCompare(b.code),
  );
}

/**
 * Exactly the selected indices, each once, in the order of the deposited list; null when one of
 * them is not deposited (the slip is refused rather than silently shortened).
 */
export function selectDeposited(
  deposited: DepositedIndex[],
  selected: { entryId: string; index: string }[],
): DepositedIndex[] | null {
  const key = (r: { entryId: string; index: string }) => `${r.entryId}\n${r.index}`;
  const known = new Set(deposited.map(key));
  const wanted = new Set(selected.map(key));
  for (const k of wanted) if (!known.has(k)) return null;
  return deposited.filter((d) => wanted.has(key(d)));
}

/** The transmittal slip of the selected indices, in the locale active at export time. */
export async function transmittalSlip(rows: DepositedIndex[], locale: Locale) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("transmittal.sheet"));
  sheet.addRow([
    t("transmittal.columns.code"),
    t("transmittal.columns.title"),
    t("transmittal.columns.index"),
    t("transmittal.columns.date"),
    t("transmittal.columns.files"),
  ]).font = { bold: true };
  for (const r of rows)
    sheet.addRow([
      r.code,
      r.title,
      r.index,
      day.format(new Date(`${r.depositedOn}T00:00:00Z`)),
      r.files,
    ]);
  sheet.columns.forEach((column, i) => {
    column.width = [24, 60, 8, 12, 10][i];
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
