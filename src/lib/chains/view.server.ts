import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { allIn } from "../tags/tags.server";
import { readChains } from "./import.server";
import { remarksOf } from "./replies.server";
import { remarkRoutes } from "./routes.server";
import {
  attachReplies,
  type LinkEvidence,
  linkEvidence,
  linkScore,
  proposeLinks,
  type Remark,
} from "./threads";

type Client = SupabaseClient<Database>;
type ReplyRow = Pick<
  Database["public"]["Tables"]["reply"]["Row"],
  | "id"
  | "review_return_id"
  | "document_id"
  | "ordinal"
  | "anchor"
  | "reference"
  | "remark_text"
  | "reply_text"
>;

/** Signals of a remark, stored as identifiers; labels live in the catalogs. None says that a
 * remark is addressed: they report what the returns and the replies show. */
export const THREAD_SIGNALS = ["raised_again", "not_raised_again"] as const;
export const REPLY_SIGNALS = ["replied", "no_reply_found"] as const;
export type ThreadSignal = (typeof THREAD_SIGNALS)[number];
export type ReplySignal = (typeof REPLY_SIGNALS)[number];

export type LinkState = "proposed" | "confirmed" | "rejected";

export type ViewRemark = Remark & {
  ordinal: number;
  returnId: string;
  threadSignal: ThreadSignal | null;
  replySignal: ReplySignal | null;
};

export type ViewReturn = {
  id: string;
  documentId: string;
  revision: string;
  /** The index, with the place of the file among those returned for it when there are several
   * ("B (2/3)"): what a column or a choice of this return is headed with. */
  label: string;
  reviewCode: string | null;
  returnedOn: string | null;
  remarks: ViewRemark[];
  replySheets: number;
};

export type ThreadLinkView = {
  fromId: string;
  toId: string;
  score: number;
  evidence: LinkEvidence;
  state: LinkState;
};

export type ReplyView = {
  id: string;
  returnId: string;
  reference: string | null;
  remarkText: string | null;
  replyText: string;
  cell: string;
  /** The remark it is attached to or proposed for, with how and in which state. */
  link:
    | { commentId: string; method: "reference"; state: "attached" | "rejected" }
    | {
        commentId: string;
        method: "similarity";
        state: LinkState;
        score: number;
        evidence: LinkEvidence;
      }
    | null;
};

export type ChainView = {
  documentCode: string;
  returns: ViewReturn[];
  links: ThreadLinkView[];
  counts: { proposed: number; confirmed: number; rejected: number };
  replies: ReplyView[];
  /** Rows of the tracking screen: remark ids per return index, one row per thread. */
  threads: (string | null)[][];
};

const pairKey = (a: string, b: string) => `${a}>${b}`;

/** Everything the chain screens show for one document code; null when the chain does not exist. */
export async function readChainView(
  supabase: Client,
  projectId: string,
  documentCode: string,
): Promise<ChainView | null> {
  const chain = (await readChains(supabase, projectId)).find(
    (c) => c.documentCode === documentCode,
  );
  if (!chain) return null;
  // Each returned file whole, and the return of it that holds each remark: a chain shows the
  // remarks its own returns hold, and a reply sheet answers the file, whichever return holds the
  // remark a reply is attached to.
  const documentIds = chain.returns.map((r) => r.documentId);
  const [fileRemarks, routes, fileReturns, threadRows, replyLinkRows] = await Promise.all([
    Promise.all(documentIds.map((id) => remarksOf(supabase, id))),
    Promise.all(documentIds.map((id) => remarkRoutes(supabase, id))),
    allIn<{ id: string; document_id: string }>(documentIds, (chunk, from, to) =>
      supabase
        .from("review_return")
        .select("id, document_id")
        .in("document_id", chunk)
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("thread_link")
      .select("from_comment_id, to_comment_id, decision, seq")
      .eq("project_id", projectId)
      .order("seq"),
    supabase
      .from("reply_link")
      .select("reply_id, comment_id, method, decision, seq")
      .eq("project_id", projectId)
      .order("seq"),
  ]);
  for (const result of [threadRows, replyLinkRows])
    if (result.error) throw new Error(result.error.message);
  const remarks = chain.returns.map((ret, i) =>
    (fileRemarks[i] ?? []).filter((c) => routes[i]?.get(c.id)?.returnId === ret.id),
  );
  const held = new Set(remarks.flat().map((r) => r.id));

  // The replies of the sheets imported against a return of these files, and those attached to a
  // remark of this chain: an account limited to a work package reads a reply through the remark
  // it is attached to, and not the return of another work package the sheet was imported against.
  const REPLY =
    "id, review_return_id, document_id, ordinal, anchor, reference, remark_text, reply_text";
  const fileOfReturn = new Map(fileReturns.map((r) => [r.id, r.document_id]));
  for (const ret of chain.returns) fileOfReturn.set(ret.id, ret.documentId);
  const ofFiles = await allIn<ReplyRow>([...fileOfReturn.keys()], (chunk, from, to) =>
    supabase
      .from("reply")
      .select(REPLY)
      .in("review_return_id", chunk)
      .order("document_id")
      .order("ordinal")
      .range(from, to),
  );
  const known = new Set(ofFiles.map((r) => r.id));
  const attachedIds = [
    ...new Set(
      (replyLinkRows.data ?? [])
        .filter((l) => held.has(l.comment_id) && !known.has(l.reply_id))
        .map((l) => l.reply_id),
    ),
  ];
  const attachedRows = await allIn<ReplyRow>(attachedIds, (chunk, from, to) =>
    supabase
      .from("reply")
      .select(REPLY)
      .in("id", chunk)
      .order("document_id")
      .order("ordinal")
      .range(from, to),
  );
  const replyRows = [...ofFiles, ...attachedRows].sort(
    (a, b) => a.document_id.localeCompare(b.document_id) || a.ordinal - b.ordinal,
  );

  // Latest decision per pair (invariant 6: decisions are inserted, never updated).
  const threadDecision = new Map<string, "confirmed" | "rejected">();
  for (const row of threadRows.data ?? [])
    threadDecision.set(pairKey(row.from_comment_id, row.to_comment_id), row.decision);
  const replyDecision = new Map<string, "attached" | "confirmed" | "rejected">();
  for (const row of replyLinkRows.data ?? [])
    replyDecision.set(pairKey(row.reply_id, row.comment_id), row.decision);

  // Proposals between consecutive returns, plus any decided pair the proposals no longer give.
  const links: ThreadLinkView[] = [];
  const byId = new Map(remarks.flat().map((r) => [r.id, r]));
  const listed = new Set<string>();
  // A remark that names a document its file is not attached to is only held here: it starts and
  // follows no thread of this chain.
  const about = remarks.map((list, i) => list.filter((c) => routes[i]?.get(c.id)?.about));
  // A remark is raised again at the next index, in any of the files returned for it: an index
  // may be returned by several files, and two files of one index start no thread.
  const revisions = [...new Set(chain.returns.map((r) => r.revision))];
  const nextRevision = (revision: string) => revisions[revisions.indexOf(revision) + 1];
  const pairs = chain.returns.flatMap((from, i) =>
    chain.returns.flatMap((to, j) => (to.revision === nextRevision(from.revision) ? [[i, j]] : [])),
  );
  for (const [i = 0, j = 0] of pairs)
    for (const p of proposeLinks(about[i] ?? [], about[j] ?? [])) {
      const key = pairKey(p.fromId, p.toId);
      listed.add(key);
      links.push({ ...p, state: threadDecision.get(key) ?? "proposed" });
    }
  for (const [key, decision] of threadDecision) {
    const [fromId = "", toId = ""] = key.split(">");
    const a = byId.get(fromId);
    const b = byId.get(toId);
    if (listed.has(key) || !a || !b) continue;
    const evidence = linkEvidence(a, b);
    links.push({ fromId, toId, score: linkScore(evidence), evidence, state: decision });
  }

  const replies: ReplyView[] = [];
  const sheetsOf = new Map<string, Set<string>>();
  for (const [index, ret] of chain.returns.entries()) {
    const ofFile = new Set((fileRemarks[index] ?? []).map((c) => c.id));
    // The replies to this file: by the return their sheet was imported against, or, when the
    // caller does not read that return, by the remark of the file they are attached to.
    const rows = replyRows.filter((r) => {
      const file = fileOfReturn.get(r.review_return_id);
      if (file) return file === ret.documentId;
      return (replyLinkRows.data ?? []).some(
        (l) => l.reply_id === r.id && ofFile.has(l.comment_id),
      );
    });
    const attachments = attachReplies(
      rows.map((r) => ({ id: r.id, reference: r.reference, remarkText: r.remark_text })),
      fileRemarks[index] ?? [],
    );
    // A reply sheet answers the whole returned file: each of its returns has it, the one
    // whose remarks it answers nowhere included, so that those are told unanswered.
    if (rows.length > 0) sheetsOf.set(ret.id, new Set(rows.map((r) => r.document_id)));
    for (const row of rows) {
      const matched = attachments.find((a) => a.replyId === row.id);
      const matchedDecision = matched && replyDecision.get(pairKey(row.id, matched.commentId));
      // A reply is listed with the return that holds the remark it answers; one that answers no
      // remark, or whose attachment was rejected, with the return its sheet was imported against.
      const elsewhere = matched && !held.has(matched.commentId);
      if (elsewhere && matchedDecision !== "rejected") continue;
      const own = matched && routes[index]?.get(matched.commentId)?.returnId === ret.id;
      if (!own && row.review_return_id !== ret.id) continue;
      const found = own ? matched : undefined;
      const decided = found && matchedDecision;
      let link: ReplyView["link"] = null;
      if (found?.method === "reference")
        link = {
          commentId: found.commentId,
          method: "reference",
          state: decided === "rejected" ? "rejected" : "attached",
        };
      else if (found?.method === "similarity")
        link = {
          commentId: found.commentId,
          method: "similarity",
          state: decided === "confirmed" || decided === "rejected" ? decided : "proposed",
          score: found.score,
          evidence: found.evidence,
        };
      const anchor = (row.anchor ?? {}) as { cell?: unknown };
      replies.push({
        id: row.id,
        returnId: ret.id,
        reference: row.reference,
        remarkText: row.remark_text,
        replyText: row.reply_text,
        cell: typeof anchor.cell === "string" ? anchor.cell : "",
        link,
      });
    }
  }

  const confirmed = links.filter((l) => l.state === "confirmed");
  const returns: ViewReturn[] = chain.returns.map((ret, index) => {
    const isLast = ret.revision === revisions.at(-1);
    const sameIndex = chain.returns.filter((r) => r.revision === ret.revision);
    const sheets = sheetsOf.get(ret.id)?.size ?? 0;
    return {
      id: ret.id,
      documentId: ret.documentId,
      revision: ret.revision,
      label:
        sameIndex.length > 1
          ? `${ret.revision} (${sameIndex.indexOf(ret) + 1}/${sameIndex.length})`
          : ret.revision,
      reviewCode: ret.reviewCode,
      returnedOn: ret.returnedOn,
      replySheets: sheets,
      remarks: (remarks[index] ?? []).map((remark) => {
        const outgoing = links.filter((l) => l.fromId === remark.id);
        // A remark only held here (it names a document its file is not attached to) follows no
        // thread of this chain, so its absence from the next return says nothing.
        const heldOnly = routes[index]?.get(remark.id)?.about === false;
        const threadSignal: ThreadSignal | null = confirmed.some((l) => l.fromId === remark.id)
          ? "raised_again"
          : isLast || heldOnly || outgoing.some((l) => l.state === "proposed")
            ? null
            : "not_raised_again";
        const mine = replies.filter((r) => r.link?.commentId === remark.id);
        const replySignal: ReplySignal | null = mine.some(
          (r) => r.link?.state === "attached" || r.link?.state === "confirmed",
        )
          ? "replied"
          : sheets === 0 || mine.some((r) => r.link?.state === "proposed")
            ? null
            : "no_reply_found";
        return { ...remark, returnId: ret.id, threadSignal, replySignal };
      }),
    };
  });

  return {
    documentCode,
    returns,
    links,
    counts: {
      proposed: links.length,
      confirmed: confirmed.length,
      rejected: links.filter((l) => l.state === "rejected").length,
    },
    replies,
    threads: threadRows_(returns, confirmed),
  };
}

/** One row per thread: confirmed links joined across returns, unlinked remarks on rows of their own. */
function threadRows_(returns: ViewReturn[], confirmed: ThreadLinkView[]): (string | null)[][] {
  const column = new Map<string, number>();
  returns.forEach((r, i) => {
    for (const m of r.remarks) column.set(m.id, i);
  });
  // A remark may be raised again in each file of the next index: every successor is kept.
  const next = new Map<string, string[]>();
  for (const l of confirmed) next.set(l.fromId, [...(next.get(l.fromId) ?? []), l.toId]);
  const hasPrevious = new Set(confirmed.map((l) => l.toId));
  const rows: (string | null)[][] = [];
  const walk = (row: (string | null)[], id: string) => {
    const at = column.get(id);
    if (at === undefined || row[at] !== null) return;
    row[at] = id;
    for (const to of next.get(id) ?? []) {
      const column_ = column.get(to);
      if (column_ === undefined) continue;
      if (row[column_] === null) walk(row, to);
      else {
        // Two successors in one file: the second on a row of its own, under its origin.
        const branch: (string | null)[] = returns.map(() => null);
        branch[at] = id;
        rows.push(branch);
        walk(branch, to);
      }
    }
  };
  for (const ret of returns)
    for (const remark of ret.remarks) {
      if (hasPrevious.has(remark.id)) continue;
      const row: (string | null)[] = returns.map(() => null);
      rows.push(row);
      walk(row, remark.id);
    }
  return rows;
}
