// R12: what passes between us and the design office on its entries, read with the caller's own
// session: the files of its indices, our returns with their remarks and its replies, and the
// package of the project manager's remarks to rework. The policies decide what each side reads;
// nothing here reads our sort of the project manager's remarks (remark_sort).
import type { SupabaseClient } from "@supabase/supabase-js";
import { type LinkEvidence, type LinkProposal, proposeLinks } from "../chains/threads";
import type { Database } from "../database.types";
import type { LinkKind } from "../links/templates";
import type { RefusalCause } from "../refusals/list";
import { browserUrl } from "../supabase-config";

type Client = SupabaseClient<Database>;
type LinkState = "proposed" | "confirmed" | "rejected";

export type Exchange = {
  files: {
    id: string;
    index: string;
    fileName: string;
    at: string;
    url: string | null;
    /** Stated by the design office for its company, under its order's clause (R12); no amount. */
    hours: number | null;
    /**
     * Whether these bytes are imported as a document of that index, so the tool reads them (R15,
     * R19); null when the reader cannot tell (an external account reads no execution document).
     */
    read: boolean | null;
    /** Whether the reader may read it now: who imports the entry's execution document (may_import). */
    canRead: boolean;
  }[];
  returns: {
    eventId: string;
    index: string;
    kind: "verification_returned" | "approval_returned";
    /** Its cause in the register of refusals (R12b); null once withdrawn. */
    cause: RefusalCause | null;
    reason: string | null;
    at: string;
    remarks: {
      id: string;
      ordinal: number;
      body: string;
      replies: { id: string; body: string; at: string }[];
    }[];
  }[];
  /** The latest package of the project manager's remarks to rework, with the packages of the
   * other files returned for the same index. */
  rework: {
    id: string;
    returnDocumentId: string;
    at: string;
    /** R12a: with the possible impacts we kept on each, those the reader's scope holds. */
    remarks: {
      id: string;
      text: string;
      impacts: { entryId: string; code: string; title: string; kind: LinkKind }[];
    }[];
  } | null;
  /** Ours only: our remarks raised again on a later return, proposed or decided. */
  links: (LinkProposal & { state: LinkState; evidence: LinkEvidence })[];
};

export const noExchange = (): Exchange => ({ files: [], returns: [], rework: null, links: [] });

const must = <T>(result: { data: T | null; error: { message: string } | null }) => {
  if (result.error) throw new Error(result.error.message);
  return result.data ?? ([] as T);
};

/** The exchange of each entry, keyed by entry id. `links`: compute thread proposals (our side). */
export async function readExchanges(
  supabase: Client,
  entryIds: string[],
  links: boolean,
): Promise<Map<string, Exchange>> {
  const out = new Map<string, Exchange>(entryIds.map((id) => [id, noExchange()]));
  if (entryIds.length === 0) return out;
  const [files, events, remarks, replies, packages, decided, causes] = await Promise.all([
    supabase
      .from("index_file")
      .select(
        "id, project_id, entry_id, index_label, file_name, sha256, storage_path, created_at, declared_hours",
      )
      .in("entry_id", entryIds)
      .order("created_at"),
    supabase
      .from("register_index_event")
      .select("id, entry_id, index_label, kind, reason, created_at, seq")
      .in("entry_id", entryIds)
      .in("kind", ["verification_returned", "approval_returned"])
      .order("seq"),
    supabase
      .from("index_remark")
      .select("id, entry_id, event_id, ordinal, body")
      .in("entry_id", entryIds)
      .order("ordinal"),
    supabase
      .from("index_remark_reply")
      .select("id, remark_id, body, created_at")
      .in("entry_id", entryIds)
      .order("seq"),
    supabase
      .from("rework_package")
      .select(
        "id, entry_id, return_document_id, index_label, created_at, rework_package_remark(comment_id)",
      )
      .in("entry_id", entryIds)
      // The packages of one act share their time: the id keeps the reading stable.
      .order("created_at")
      .order("id"),
    links
      ? supabase
          .from("index_remark_link")
          .select("from_remark_id, to_remark_id, decision, score, evidence")
          .in("entry_id", entryIds)
          .order("seq")
      : null,
    supabase
      .from("refusal")
      .select("event_id, cause, refusal_withdrawal(id)")
      .in("entry_id", entryIds)
      .eq("kind", "index_returned"),
  ]);
  const causeOf = new Map(
    must(causes)
      .filter((c) => c.refusal_withdrawal.length === 0)
      .map((c) => [c.event_id, c.cause as RefusalCause]),
  );
  const commentIds = must(packages).flatMap((p) =>
    p.rework_package_remark.map((r) => r.comment_id),
  );
  const packageIds = must(packages).map((p) => p.id);
  const [comments, impacts] = await Promise.all([
    commentIds.length
      ? supabase.from("comment").select("id, original_text, ordinal").in("id", commentIds)
      : { data: [], error: null },
    packageIds.length
      ? supabase
          .from("rework_package_impact")
          .select("package_id, comment_id, link_kind, impacted_entry_id")
          .in("package_id", packageIds)
      : { data: [], error: null },
  ]);
  const impactedIds = [...new Set(must(impacts).map((i) => i.impacted_entry_id))];
  const impacted = impactedIds.length
    ? must(await supabase.from("register_entry").select("id, code, title").in("id", impactedIds))
    : [];
  const entryOf = new Map(impacted.map((e) => [e.id, e]));
  const textOf = new Map(must(comments).map((c) => [c.id, c.original_text]));
  // The remarks of a package in the order of their sheet: the embedded rows come in no set order.
  const ordinalOf = new Map(must(comments).map((c) => [c.id, c.ordinal]));
  const bySheet = (a: { comment_id: string }, b: { comment_id: string }) =>
    (ordinalOf.get(a.comment_id) ?? 0) - (ordinalOf.get(b.comment_id) ?? 0) ||
    a.comment_id.localeCompare(b.comment_id);

  // An execution document of the entry at that index holding these very bytes: a later deposit
  // under the same index is unread until its own bytes are imported.
  const fileEntries = [...new Set(must(files).map((f) => f.entry_id))];
  const imported = links
    ? fileEntries.length
      ? must(
          await supabase
            .from("document")
            .select("register_entry_id, index_label, sha256")
            .in("register_entry_id", fileEntries)
            .eq("type", "execution_document"),
        )
      : []
    : null;
  const readKeys = imported
    ? new Set(imported.map((d) => `${d.register_entry_id}/${d.index_label}/${d.sha256}`))
    : null;
  // Who imports the execution document of an entry reads its deposits (may_import).
  const readable = new Set<string>();
  if (readKeys) {
    const entries = new Map(must(files).map((f) => [f.entry_id, f.project_id]));
    await Promise.all(
      [...entries].map(async ([entryId, projectId]) => {
        const allowed = await supabase.rpc("may_import", {
          p_project_id: projectId,
          p_source: "execution_document",
          p_entry_id: entryId,
        });
        if (allowed.error) throw new Error(allowed.error.message);
        if (allowed.data === true) readable.add(entryId);
      }),
    );
  }
  const urls = await Promise.all(
    must(files).map(async (f) => {
      const signed = await supabase.storage
        .from("documents")
        .createSignedUrl(f.storage_path, 60 * 60, { download: f.file_name });
      // As the browser reaches Storage (the proxy), not as the server does (the gateway).
      return browserUrl(signed.data?.signedUrl);
    }),
  );
  must(files).forEach((f, i) => {
    out.get(f.entry_id)?.files.push({
      id: f.id,
      index: f.index_label,
      fileName: f.file_name,
      at: f.created_at,
      url: urls[i] ?? null,
      hours: f.declared_hours,
      read: readKeys ? readKeys.has(`${f.entry_id}/${f.index_label}/${f.sha256}`) : null,
      canRead: readable.has(f.entry_id),
    });
  });
  for (const e of must(events))
    out.get(e.entry_id)?.returns.push({
      eventId: e.id,
      index: e.index_label,
      kind: e.kind as Exchange["returns"][number]["kind"],
      cause: causeOf.get(e.id) ?? null,
      reason: e.reason,
      at: e.created_at,
      remarks: must(remarks)
        .filter((r) => r.event_id === e.id)
        .map((r) => ({
          id: r.id,
          ordinal: r.ordinal,
          body: r.body,
          replies: must(replies)
            .filter((x) => x.remark_id === r.id)
            .map((x) => ({ id: x.id, body: x.body, at: x.created_at })),
        })),
    });
  // The latest package of each entry, with the packages of the other files returned for the same
  // index: one package per file, read together (audit lot 4b, part 2).
  const latestIndex = new Map<string, string | null>();
  for (const p of must(packages)) latestIndex.set(p.entry_id, p.index_label);
  for (const p of must(packages)) {
    const exchange = out.get(p.entry_id);
    const index = latestIndex.get(p.entry_id) ?? null;
    const together =
      index !== null && p.index_label === index && exchange?.rework ? exchange.rework.remarks : [];
    if (exchange && (index === null || p.index_label === index))
      exchange.rework = {
        id: p.id,
        returnDocumentId: p.return_document_id,
        at: p.created_at,
        remarks: together.concat(
          [...p.rework_package_remark].sort(bySheet).map((r) => ({
            id: r.comment_id,
            text: textOf.get(r.comment_id) ?? "",
            impacts: must(impacts)
              .filter((i) => i.package_id === p.id && i.comment_id === r.comment_id)
              .map((i) => ({
                entryId: i.impacted_entry_id,
                code: entryOf.get(i.impacted_entry_id)?.code ?? "",
                title: entryOf.get(i.impacted_entry_id)?.title ?? "",
                kind: i.link_kind,
              })),
          })),
        ),
      };
  }
  if (links) {
    const decision = new Map<string, "confirmed" | "rejected">();
    for (const d of decided ? must(decided) : [])
      decision.set(`${d.from_remark_id}>${d.to_remark_id}`, d.decision);
    for (const exchange of out.values()) {
      const rounds = exchange.returns.map((r) =>
        r.remarks.map((m) => ({ id: m.id, page: null, rect: null, text: m.body })),
      );
      for (let i = 0; i + 1 < rounds.length; i++)
        for (const p of proposeLinks(rounds[i] ?? [], rounds[i + 1] ?? []))
          exchange.links.push({ ...p, state: decision.get(`${p.fromId}>${p.toId}`) ?? "proposed" });
    }
  }
  return out;
}

/** R143: the work packages the caller's design office holds on a project, to add an entry on. */
export async function officePackages(supabase: SupabaseClient<Database>, projectId: string) {
  const ids = await supabase.rpc("my_work_packages", { p_project_id: projectId });
  if (ids.error) throw new Error(ids.error.message);
  if ((ids.data ?? []).length === 0) return [];
  const rows = await supabase
    .from("work_package")
    .select("id, code, name")
    .in("id", ids.data as string[])
    .order("code");
  if (rows.error) throw new Error(rows.error.message);
  return rows.data;
}
