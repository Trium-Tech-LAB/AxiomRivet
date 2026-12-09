// R87, R88: what the passes of the tender file share on the server: reading every row of a query
// under the caller's own session, and the latest reading of a pass with its findings.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "../database.types";

export type Client = SupabaseClient<Database>;
export type TenderPass = Database["public"]["Enums"]["tender_pass"];
export type FindingKind = Database["public"]["Enums"]["tender_finding_kind"];

// Every row of a query, page by page; a failure is told by its code, never by the database's
// message (nothing of the tender file reaches a log line).
const PAGE = 1000;
type Paged<T> = PromiseLike<{ data: T[] | null; error: { code?: string } | null }>;
export async function all<T>(page: (from: number, to: number) => Paged<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`tender file: ${error.code ?? "read"}`);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}
const CHUNK = 100;
export async function allIn<T>(
  ids: string[],
  page: (chunk: string[], from: number, to: number) => Paged<T>,
): Promise<T[]> {
  const out: T[] = [];
  for (let at = 0; at < ids.length; at += CHUNK) {
    const chunk = ids.slice(at, at + CHUNK);
    out.push(...(await all((from, to) => page(chunk, from, to))));
  }
  return out;
}

export type TenderFindingRow = {
  id: string;
  kind: FindingKind;
  informative: boolean;
  workPackageId: string | null;
  pieceId: string | null;
  documentId: string | null;
  detail: Record<string, Json | undefined>;
  sources: { side: "tender" | "baseline"; name: string; passage: string | null }[];
};

export type TenderReading = {
  id: string;
  effectiveOn: string;
  recordedAt: string;
  counts: Record<string, number>;
  findings: TenderFindingRow[];
};

/** The latest reading of a pass, with its findings and the name of each piece they cite. */
export async function latestReading(
  supabase: Client,
  projectId: string,
  pass: TenderPass,
): Promise<TenderReading | null> {
  const latest = await supabase
    .from("tender_reading")
    .select("id, effective_on, recorded_at, counts")
    .eq("project_id", projectId)
    .eq("pass", pass)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest.error) throw new Error(`tender_reading: ${latest.error.code}`);
  if (!latest.data) return null;
  const readingId = latest.data.id;
  const findings = await all((from, to) =>
    supabase
      .from("tender_finding")
      .select("id, kind, informative, work_package_id, piece_id, document_id, detail")
      .eq("reading_id", readingId)
      .order("seq")
      .range(from, to),
  );
  const sources = await allIn(
    findings.map((f) => f.id),
    (chunk, from, to) =>
      supabase
        .from("tender_finding_source")
        .select("finding_id, ordinal, side, piece_id, document_id, passage")
        .in("finding_id", chunk)
        .order("finding_id")
        .order("ordinal")
        .range(from, to),
  );
  // A piece cited by an earlier reading may no longer be in force: named all the same.
  const ids = (column: "piece_id" | "document_id") => [
    ...new Set(sources.flatMap((s) => (s[column] ? [s[column] as string] : []))),
  ];
  const [pieces, documents] = await Promise.all([
    allIn(ids("piece_id"), (chunk, from, to) =>
      supabase
        .from("tender_piece")
        .select("id, file_name")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("document_id"), (chunk, from, to) =>
      supabase.from("document").select("id, file_name").in("id", chunk).order("id").range(from, to),
    ),
  ]);
  const nameOf = new Map([...pieces, ...documents].map((x) => [x.id, x.file_name]));
  return {
    id: readingId,
    effectiveOn: latest.data.effective_on,
    recordedAt: latest.data.recorded_at,
    counts: latest.data.counts as Record<string, number>,
    findings: findings.map((f) => ({
      id: f.id,
      kind: f.kind,
      informative: f.informative,
      workPackageId: f.work_package_id,
      pieceId: f.piece_id,
      documentId: f.document_id,
      detail: (f.detail ?? {}) as Record<string, Json | undefined>,
      sources: sources
        .filter((s) => s.finding_id === f.id)
        .map((s) => ({
          side: s.side,
          name: nameOf.get((s.side === "tender" ? s.piece_id : s.document_id) ?? "") ?? "",
          passage: s.passage,
        })),
    })),
  };
}

/**
 * R92 review: what the neighbouring fragments of their piece write around tender fragments, as
 * a reading saw them, so that a passage is shown masked with an amount split between two
 * fragments. Keyed by fragment id; a fragment the caller cannot read is absent.
 */
export async function fragmentsAround(supabase: Client, ids: string[]) {
  const fragments = await allIn([...new Set(ids)], (chunk, from, to) =>
    supabase
      .from("tender_fragment")
      .select("id, piece_id, ordinal, text")
      .in("id", chunk)
      .order("id")
      .range(from, to),
  );
  // The neighbours of each chunk of fragments, asked for by their pieces and places: a bounded
  // list in each request.
  const near: { piece_id: string; ordinal: number; text: string }[] = [];
  for (let at = 0; at < fragments.length; at += 100) {
    const chunk = fragments.slice(at, at + 100);
    near.push(
      ...(await all((from, to) =>
        supabase
          .from("tender_fragment")
          .select("id, piece_id, ordinal, text")
          .in("piece_id", [...new Set(chunk.map((f) => f.piece_id))])
          .in("ordinal", [...new Set(chunk.flatMap((f) => [f.ordinal - 1, f.ordinal + 1]))])
          .order("id")
          .range(from, to),
      )),
    );
  }
  const at = new Map(near.map((f) => [`${f.piece_id}:${f.ordinal}`, f.text]));
  return new Map(
    fragments.map((f) => [
      f.id,
      {
        text: f.text,
        around: {
          before: `${at.get(`${f.piece_id}:${f.ordinal - 1}`) ?? ""}\n`,
          after: `\n${at.get(`${f.piece_id}:${f.ordinal + 1}`) ?? ""}`,
        },
      },
    ]),
  );
}
