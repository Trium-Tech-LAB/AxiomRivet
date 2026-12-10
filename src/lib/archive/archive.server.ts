// R103: the archive of a whole project, part by part.
//
// Who may ask, and which files a part holds, are decided by the database with the person's own
// session (request_project_archive, project_archive_part); the bytes are then read with the
// service role, because a deployment administrator reads no row of a project under row-level
// security. Only the archive's id and the part's number come from the person. Every table is
// read through its explicit list of columns (tables.ts); the exclusions are applied on the rows
// read (rules.ts). Logs carry counts only.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import ExcelJS from "exceljs";
import { zipSync } from "fflate";
import { type Locale, translate } from "@/i18n";
import { anchorFile, readAnchors } from "../audit/anchor.server";
import type { Database } from "../database.types";
import { serviceClient } from "../service.server";
import { registerColumnLabel, registerColumns, registerSheetName } from "./registers";
import { archiveRows, cell, dropTenderChildren, REGISTERS, type Row, type Scope } from "./rules";
import { ARCHIVED, LEFT_OUT, type LeftOutReason, OMITTED_COLUMNS } from "./tables";

type Client = SupabaseClient<Database>;
// Tables named from a list: the typed client cannot follow a name it does not know statically.
type AnyClient = SupabaseClient;

/** A part holds at most this many bytes of files; a larger file is a part of its own. */
export const PART_MAX_BYTES = 100 * 1024 * 1024;
const PAGE = 1000;
/** A stored object's name, as the importers write it: the project, then the digest. */
const STORED_NAME = /^[0-9a-f-]{36}\/[0-9a-f]{64}(-snapshot-\d{1,9}\.(png|jpg))?$/;

const planItem = (v: unknown) => {
  const i = v as { name: string; sha256: string | null; source: string; bytes: number | null };
  return { name: i.name, sha256: i.sha256, source: i.source, bytes: i.bytes };
};
type Item = ReturnType<typeof planItem>;
type PlanPart = { package: string | null; items: Item[] };
type TooLarge = Item & { package: string | null };
type Plan = {
  parts: PlanPart[];
  unlisted: { name: string; bytes: number | null }[];
  /** Files larger than a part: named with their digest, not served through the browser. */
  tooLarge: TooLarge[];
};

export type ArchiveSummary = {
  id: string;
  requestedAt: string;
  /** Part 0 (rows, audit, manifest), then the parts of files with their package and size. */
  parts: { package: string | null; files: number; bytes: number }[];
};

export type ArchiveRefusal = "forbidden" | "noPart" | "expired" | "changed";
/** A refusal the person can act on; any other error is thrown, and shown as a failure. */
function refusal(error: { code?: string } | null): ArchiveRefusal | null {
  if (!error) return null;
  if (error.code === "AR228") return "noPart";
  if (error.code === "42501") return "forbidden";
  throw new Error(`archive: database error ${error.code ?? "unknown"}`);
}

/** Asks for an archive of the project; the database checks who asks and freezes the plan. */
export async function requestArchive(supabase: Client, projectId: string) {
  const { data, error } = await supabase.rpc("request_project_archive", {
    p_project_id: projectId,
  });
  const refused = refusal(error);
  if (refused) return { ok: false as const, error: refused };
  return { ok: true as const, archiveId: data as string };
}

/** The archives of a project, latest first, as the owner or a deployment administrator reads them. */
export async function listArchives(supabase: Client, projectId: string): Promise<ArchiveSummary[]> {
  const { data, error } = await supabase
    .from("project_archive")
    .select("id, created_at, plan")
    .eq("project_id", projectId)
    .order("seq", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  return (data ?? []).map((a) => {
    const plan = a.plan as unknown as Pick<Plan, "parts">;
    return {
      id: a.id,
      requestedAt: a.created_at,
      parts: plan.parts.map((p) => ({
        package: p.package,
        files: p.items.length,
        bytes: p.items.reduce((sum, i) => sum + (i.bytes ?? 0), 0),
      })),
    };
  });
}

/** Every row of a query, page by page, in a stable order. */
async function every(
  query: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: unknown;
    error: { message: string; code?: string } | null;
    count: number | null;
  }>,
): Promise<Row[]> {
  const out: Row[] = [];
  let total: number | null = null;
  for (let from = 0; ; from += PAGE) {
    const { data, error, count } = await query(from, from + PAGE - 1);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    total ??= count;
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  // A server that serves fewer rows per page than asked would end the loop early: never a
  // silently short archive.
  // Rows inserted while the pages were read (a member at work) count too: the person is told the
  // project changed while it was read.
  if (total === null || out.length !== total)
    throw Object.assign(
      new Error(`archive: read ${out.length} rows of ${total ?? "an unknown count"}`),
      { code: total === null ? undefined : "changed" },
    );
  return out;
}

/** One archived table's rows, with only its listed columns, in a stable order. */
function readTable(
  service: AnyClient,
  table: string,
  columns: readonly string[],
  projectId: string,
) {
  return every((from, to) => {
    let q = service
      .from(table)
      .select(columns.join(","), { count: "exact" })
      .eq(table === "project" ? "id" : "project_id", projectId);
    // `id` where there is one; else every column, so that pages neither repeat nor skip a row.
    for (const c of columns.includes("id") ? ["id"] : columns) q = q.order(c);
    return q.range(from, to);
  });
}

const jsonLines = (rows: Row[]) =>
  new TextEncoder().encode(
    rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""),
  );

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Part 0, read when it is downloaded: every archived table as JSON lines, the registers as
 * workbooks, the project's rows of the audit chain read after them, the anchors after those, and
 * the manifest in the locale active now. The files are those the request planned.
 */
async function rowsPart(
  supabase: Client,
  service: Client,
  frame: {
    archiveId: string;
    projectId: string;
    requestedAt: string;
    auditSeq: number;
    auditHash: string;
    plan: Plan;
    standardDocuments: string[];
  },
  locale: Locale,
) {
  const db = service as unknown as AnyClient;
  const { projectId } = frame;
  // The maps the exclusions need, read without any text.
  const fragments = await readTable(db, "fragment", ["id", "document_id"], projectId);
  const versions = await readTable(db, "requirement_version", ["id", "fragment_id"], projectId);
  const scope: Scope = {
    standardDocuments: new Set(frame.standardDocuments),
    fragmentDocument: new Map(fragments.map((f) => [String(f.id), String(f.document_id)])),
    versionFragment: new Map(versions.map((v) => [String(v.id), String(v.fragment_id)])),
  };

  const entries: Record<string, Uint8Array> = {};
  const counts: Record<string, number> = {};
  const tables: Record<string, Row[]> = {};
  const dropped = new Set<string>();
  const tender = new Set<string>();
  for (const [table, columns] of Object.entries(ARCHIVED)) {
    const read = archiveRows(table, await readTable(db, table, columns, projectId), scope);
    for (const id of read.dropped) dropped.add(id);
    for (const id of read.tender) tender.add(id);
    tables[table] = read.rows;
  }
  // A row that points at a row of a tender kind left out (a feedback's triage, a sampled
  // audit's verdict) is left out with it, and so on until none is left.
  for (const id of dropTenderChildren(tables, tender)) dropped.add(id);
  // The check results as the screens show them, from the database with the person's session:
  // the view's own scope is a member's, which a deployment administrator does not have.
  tables.displayed_check_result = archiveRows(
    "displayed_check_result",
    await every((from, to) =>
      supabase
        .rpc("project_archive_results", { p_archive_id: frame.archiveId }, { count: "exact" })
        .range(from, to),
    ),
    scope,
  ).rows;
  // The checks of each submitted revision, as revision_checks shows them.
  tables.revision_check = await every((from, to) =>
    supabase
      .rpc("project_archive_revision_checks", { p_archive_id: frame.archiveId }, { count: "exact" })
      .range(from, to),
  );
  for (const [table, rows] of Object.entries(tables)) {
    entries[`data/${table}.jsonl`] = jsonLines(rows);
    counts[table] = rows.length;
  }

  // The project's rows of the audit chain, read after the tables so that every row read has its
  // event (the tables are read now, the files were planned at the request); none of a table
  // left out, nor of a row left out.
  const audit = (
    await every((from, to) =>
      service
        .from("audit_event")
        .select(
          "seq, project_id, actor_id, action, table_name, row_id, snapshot_digest, created_at, payload, prev_hash, hash",
          { count: "exact" },
        )
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    )
  ).filter(
    (r) =>
      !String(r.table_name).startsWith("tender_") &&
      !(
        String(r.table_name) in LEFT_OUT && LEFT_OUT[String(r.table_name)] !== "displayedInstead"
      ) &&
      !dropped.has(String(r.row_id)),
  );
  entries["audit/events.jsonl"] = jsonLines(audit);
  const first = Number(audit[0]?.seq ?? Number.POSITIVE_INFINITY);
  const lastEvent = audit.at(-1);
  const anchorFileFound = existsSync(anchorFile());
  const anchors = readAnchors(anchorFile())
    .filter((a) => a.seq >= first)
    .map(({ at, seq, hash }) => ({ at, seq, hash }));
  entries["audit/anchors.jsonl"] = jsonLines(anchors);

  // The registers, as workbooks: sheets and headers in the locale active now, each header
  // cell's note giving the column's identifier, as the JSON lines name it.
  for (const [register, names] of Object.entries(REGISTERS)) {
    const workbook = new ExcelJS.Workbook();
    for (const name of names) {
      const rows = tables[name] ?? [];
      const columns = registerColumns(name);
      const sheet = workbook.addWorksheet(registerSheetName(locale, name));
      const header = sheet.addRow(columns.map((c) => registerColumnLabel(locale, c)));
      header.font = { bold: true };
      columns.forEach((c, i) => {
        header.getCell(i + 1).note = c;
      });
      for (const r of rows) sheet.addRow(columns.map((c) => cell(r[c])));
    }
    entries[`registers/${register}.xlsx`] = new Uint8Array(await workbook.xlsx.writeBuffer());
  }

  // Rows that name a stored file the plan does not hold: added after the request.
  const planned = new Set(frame.plan.parts.flatMap((p) => p.items.map((i) => i.name)));
  const standard = new Set(
    (tables.document ?? [])
      .filter((d) => scope.standardDocuments.has(String(d.id)))
      .map((d) => String(d.storage_path)),
  );
  const named = [
    ...(tables.document ?? []).map((d) => d.storage_path),
    ...(tables.index_file ?? []).map((f) => f.storage_path),
    ...(tables.comment ?? []).map((c) => c.snapshot_path),
    ...(tables.snag_list ?? []).map((s) => s.storage_path),
  ].filter(
    (n): n is string => typeof n === "string" && n.startsWith(`${projectId}/`) && !standard.has(n),
  );
  const tooLarge = new Set(frame.plan.tooLarge.map((f) => f.name));
  const addedAfter = [...new Set(named.filter((n) => !planned.has(n) && !tooLarge.has(n)))].sort();

  const manifest = {
    format: "axiomrivet-project-archive/1",
    projectId,
    archiveRequestedAt: frame.requestedAt,
    rowsReadAt: new Date().toISOString(),
    locale,
    audit: {
      // The head of the deployment's whole chain when the archive was asked for.
      requestHeadSeq: frame.auditSeq,
      requestHeadHash: frame.auditHash,
      // The project's last event, read after the rows.
      lastSeq: lastEvent ? Number(lastEvent.seq) : null,
      lastHash: lastEvent ? String(lastEvent.hash) : null,
      events: audit.length,
      anchorFileFound,
      anchors: anchors.length,
    },
    tables: counts,
    parts: frame.plan.parts.map((p, i) => ({
      part: i + 1,
      package: p.package,
      files: p.items.map((f) => ({
        stored: f.name,
        source: f.source,
        sha256: f.sha256,
        bytes: f.bytes,
      })),
    })),
    storedNotReferenced: frame.plan.unlisted,
    tooLargeForAPart: frame.plan.tooLarge.map((f) => ({
      stored: f.name,
      source: f.source,
      sha256: f.sha256,
      bytes: f.bytes,
      package: f.package,
    })),
    namedAfterTheRequest: addedAfter,
    leftOut: leftOutReasons(),
  };
  entries["manifest.json"] = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  entries[`MANIFEST.${locale}.md`] = new TextEncoder().encode(
    manifestText(locale, {
      requestedAt: frame.requestedAt,
      parts: frame.plan.parts.length,
      unlisted: frame.plan.unlisted.length,
      addedAfter: addedAfter.length,
      tooLarge: frame.plan.tooLarge.length,
      lastSeq: lastEvent ? Number(lastEvent.seq) : 0,
      anchorFileFound,
      anchors: anchors.length,
    }),
  );
  return { entries, counts };
}

/** Every reason a table or a column is left out, the same whatever the project holds. */
function leftOutReasons(): LeftOutReason[] {
  const reasons = new Set<LeftOutReason>(Object.values(LEFT_OUT));
  for (const columns of Object.values(OMITTED_COLUMNS))
    for (const reason of Object.values(columns)) reasons.add(reason);
  reasons.add("licensedStandard");
  return [...reasons].sort();
}

/** The manifest a person reads, in the locale active at export time. */
export function manifestText(
  locale: Locale,
  v: {
    requestedAt: string;
    parts: number;
    unlisted: number;
    addedAfter: number;
    tooLarge: number;
    lastSeq: number;
    anchorFileFound: boolean;
    anchors: number;
  },
) {
  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(locale, key, vars);
  return [
    `# ${t("archive.manifest.title")}`,
    "",
    t("archive.manifest.requested", { date: v.requestedAt }),
    t("archive.manifest.parts", { count: v.parts + 1 }),
    "",
    `## ${t("archive.manifest.contentTitle")}`,
    "",
    t("archive.manifest.files"),
    t("archive.manifest.rows"),
    t("archive.manifest.registers"),
    t("archive.manifest.indicative"),
    "",
    `## ${t("archive.manifest.auditTitle")}`,
    "",
    t("archive.manifest.audit", { seq: v.lastSeq }),
    !v.anchorFileFound
      ? t("archive.manifest.noAnchorFile")
      : v.anchors > 0
        ? t("archive.manifest.anchors")
        : t("archive.manifest.noAnchorAfter"),
    "",
    `## ${t("archive.manifest.leftOutTitle")}`,
    "",
    `- ${t("archive.manifest.leftOut.tender")}`,
    `- ${t("archive.manifest.leftOut.standards")}`,
    `- ${t("archive.manifest.leftOut.feedback")}`,
    `- ${t("archive.manifest.leftOut.secrets")}`,
    `- ${t("archive.manifest.leftOut.deployment")}`,
    "",
    t("archive.manifest.quotes"),
    "",
    `## ${t("archive.manifest.listsTitle")}`,
    "",
    t("archive.manifest.unlisted", { count: v.unlisted }),
    t("archive.manifest.addedAfter", { count: v.addedAfter }),
    t("archive.manifest.tooLarge", { count: v.tooLarge }),
    "",
    t("archive.manifest.notImported"),
    "",
  ].join("\n");
}

/** A part of files: each stored file of the plan, checked against its digest. */
async function filesPart(service: Client, projectId: string, items: Item[]) {
  const entries: Record<string, Uint8Array> = {};
  const sums: string[] = [];
  const missing: string[] = [];
  const mismatched: string[] = [];
  for (const item of items) {
    // The name comes from the database; it is still checked to be a stored name of the project.
    if (!STORED_NAME.test(item.name) || !item.name.startsWith(`${projectId}/`)) {
      missing.push(item.name);
      continue;
    }
    const download = await service.storage.from("documents").download(item.name);
    if (download.error || !download.data) {
      missing.push(item.name);
      continue;
    }
    const bytes = new Uint8Array(await download.data.arrayBuffer());
    const digest = sha256(bytes);
    if (item.sha256 && digest !== item.sha256) {
      mismatched.push(item.name);
      continue;
    }
    // The same bytes stored under two names are one file of the part.
    if (`files/${digest}` in entries) continue;
    entries[`files/${digest}`] = bytes;
    sums.push(`${digest}  files/${digest}`);
  }
  entries.SHA256SUMS = new TextEncoder().encode(sums.length ? `${sums.join("\n")}\n` : "");
  entries["part.json"] = new TextEncoder().encode(
    `${JSON.stringify({ files: sums.length, missing, mismatched }, null, 2)}\n`,
  );
  return { entries, files: sums.length, missing: missing.length, mismatched: mismatched.length };
}

export type PartResult =
  | { ok: true; bytes: Uint8Array; part: number; requestedAt: string | null }
  | { ok: false; error: ArchiveRefusal };

/**
 * One part of an archive. The database checks again who asks and records the download before
 * anything is read; the part is then built with the service role.
 */
/**
 * Part 0's build, with the two failures a person can act on named: the 15 minutes after its
 * download ran out while the rows were read (AR233), or the project changed while it was read.
 */
async function partZero<T>(build: () => Promise<T>): Promise<T | { error: ArchiveRefusal }> {
  try {
    return await build();
  } catch (failure) {
    const code = (failure as { code?: string }).code;
    if (code === "AR233") return { error: "expired" };
    if (code === "changed") return { error: "changed" };
    throw failure;
  }
}

export async function buildPart(
  supabase: Client,
  archiveId: string,
  part: number,
  locale: Locale,
  service: Client = serviceClient(),
): Promise<PartResult> {
  const { data, error } = await supabase.rpc("project_archive_part", {
    p_archive_id: archiveId,
    p_part: part,
  });
  const refused = refusal(error);
  if (refused) return { ok: false, error: refused };
  const info = data as Record<string, unknown>;
  const projectId = String(info.projectId);
  if (part === 0) {
    const raw = info.plan as {
      parts: { package: string | null; items: unknown[] }[];
      unlisted: Plan["unlisted"];
      tooLarge?: unknown[];
    };
    const built = await partZero(() =>
      rowsPart(
        supabase,
        service,
        {
          archiveId,
          projectId,
          requestedAt: String(info.requestedAt),
          auditSeq: Number(info.auditSeq),
          auditHash: String(info.auditHash),
          plan: {
            parts: raw.parts.map((p) => ({ package: p.package, items: p.items.map(planItem) })),
            unlisted: raw.unlisted,
            tooLarge: (raw.tooLarge ?? []).map((v) => ({
              ...planItem(v),
              package: (v as { package: string | null }).package,
            })),
          },
          standardDocuments: (info.standardDocuments as string[]) ?? [],
        },
        locale,
      ),
    );
    if ("error" in built) return { ok: false, error: built.error };
    console.info(`archive part 0: ${Object.keys(built.counts).length} tables`);
    return { ok: true, bytes: zipSync(built.entries), part, requestedAt: String(info.requestedAt) };
  }
  const built = await filesPart(
    service,
    projectId,
    ((info.items as unknown[]) ?? []).map(planItem),
  );
  console.info(
    `archive part ${part}: ${built.files} files, ${built.missing} missing, ${built.mismatched} mismatched`,
  );
  // Stored files are kept as they are: no compression that could be mistaken for a change.
  return { ok: true, bytes: zipSync(built.entries, { level: 0 }), part, requestedAt: null };
}
