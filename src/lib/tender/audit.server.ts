// R89b, R90b: the sampled audit of the tender file (R5b, evals/AUDIT.md): the findings of its
// passes and what a model proposed, or was sent and proposed nothing in, for the offer
// assumptions. Read and written under the caller's own session. Its campaigns live in tables of
// the tender file: the audit of R5b never holds one of these results, and the server's own key
// reads none of this.
import type { Database } from "../database.types";
import { estimateBySubject, type ReportRow } from "../sampled-audit/estimate";
import { validatedFeatures } from "../validation/features";
import { maskNumbers, shownPassage } from "./amounts";
import { SENT_FRAGMENT_CHARS } from "./kinds";
import { EXCHANGE_COLUMNS, type OfferExchange, showOfferExchanges } from "./offer-exchanges.server";
import { allIn, type Client, fragmentsAround } from "./reading.server";
import type { Detail } from "./register";
import { withSources } from "./register.server";

export type TenderAuditVerdict = Database["public"]["Enums"]["audit_verdict"];

const refusal = (error: { code?: string }) => ({
  ok: false as const,
  error: error.code === "42501" ? ("forbidden" as const) : ("invalid" as const),
});

const fail = (what: string, error: { code?: string } | null) => {
  if (error) throw new Error(`${what}: ${error.code ?? "read"}`);
};

/**
 * Draws a campaign. Its period and its seed are the database's: from the end of the project's
 * previous campaign of the tender file to now, so that no finding is drawn from twice.
 */
export async function createTenderAudit(supabase: Client, projectId: string) {
  const { data, error } = await supabase.rpc("create_tender_sampled_audit", {
    p_project_id: projectId,
  });
  return error ? refusal(error) : { ok: true as const, id: data };
}

export async function recordTenderVerdict(
  supabase: Client,
  itemId: string,
  verdict: TenderAuditVerdict,
) {
  const { error } = await supabase.rpc("record_tender_sampled_audit_verdict", {
    p_item_id: itemId,
    p_verdict: verdict,
  });
  return error ? refusal(error) : { ok: true as const };
}

type Enums = Database["public"]["Enums"];
/** Where a fragment of a tender piece is: its piece and its place in it. */
export type DrawnSource = {
  pieceName: string;
  pieceKind: Enums["tender_kind"] | null;
  pieceKindLabel: string | null;
  article: string | null;
  page: number | null;
  sheet: string | null;
  row: number | null;
};
type DrawnCommon = {
  id: string;
  order: number;
  subjectKey: string;
  subjectVersion: number;
  stratum: Enums["audit_stratum"];
  indicative: boolean;
  verdict: TenderAuditVerdict | null;
};
/**
 * One drawn result: a finding of a pass as the register shows it; an item a model proposed, as
 * the model wrote it; or a fragment a model was sent and kept nothing of.
 */
export type DrawnItem = DrawnCommon &
  (
    | {
        type: "finding";
        finding: {
          id: string;
          pass: Enums["tender_pass"];
          kind: Enums["tender_finding_kind"];
          informative: boolean;
          detail: Detail;
          sources: Awaited<ReturnType<typeof withSources>>[number]["sources"];
        };
      }
    | {
        type: "proposal";
        proposal: {
          id: string;
          kind: Enums["tender_item_kind"];
          text: string;
          article: string | null;
          equipmentTag: string | null;
          passage: string;
          model: string;
          source: DrawnSource;
        };
      }
    | {
        type: "exchange";
        /** R92b: an answer of the assistant that used the offer, as its asker read it. */
        exchange: OfferExchange;
        fileOfFragment: Record<string, string | null>;
      }
    | {
        type: "fragment";
        fragment: {
          id: string;
          text: string;
          cut: boolean;
          refused: number;
          model: string;
          source: DrawnSource;
        };
      }
  );

/**
 * The reviewer's screen: the campaigns of the tender file and, for the chosen one (the latest by
 * default), each drawn finding as the register shows it, with both sides, its latest verdict,
 * and the counts per pass and stratum.
 */
export async function readTenderAudits(supabase: Client, projectId: string, auditId?: string) {
  const allowed = await supabase.rpc("audits_tender", { p_project_id: projectId });
  if (allowed.error || allowed.data !== true) return { allowed: false as const };
  const audits = await supabase
    .from("tender_sampled_audit")
    .select("id, period_start, period_end, seed, created_at")
    .eq("project_id", projectId)
    .order("seq", { ascending: false });
  fail("tender_sampled_audit", audits.error);
  const campaigns = audits.data ?? [];
  const audit = campaigns.find((a) => a.id === auditId) ?? campaigns[0];
  if (!audit) return { allowed: true as const, audits: campaigns, audit: null };

  const drawn = await supabase
    .from("tender_sampled_audit_item")
    .select(
      "id, finding_id, offer_item_id, scan_id, exchange_id, subject_key, subject_version, stratum, drawn_order",
    )
    .eq("audit_id", audit.id)
    .order("drawn_order");
  fail("tender_sampled_audit_item", drawn.error);
  const items = drawn.data ?? [];
  const ids = (key: "finding_id" | "offer_item_id" | "scan_id" | "exchange_id") =>
    items.flatMap((i) => (i[key] ? [i[key]] : []));
  const [verdicts, report, findings, proposed, scans, exchanges, validated] = await Promise.all([
    allIn(
      items.map((i) => i.id),
      (chunk, from, to) =>
        supabase
          .from("tender_sampled_audit_verdict")
          .select("item_id, verdict, seq")
          .in("item_id", chunk)
          .order("seq")
          .range(from, to),
    ),
    supabase.rpc("tender_sampled_audit_report", { p_audit_id: audit.id }),
    allIn(ids("finding_id"), (chunk, from, to) =>
      supabase
        .from("tender_finding")
        .select("id, pass, kind, informative, detail")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("offer_item_id"), (chunk, from, to) =>
      supabase
        .from("tender_item")
        .select("id, fragment_id, passage, model")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("scan_id"), (chunk, from, to) =>
      supabase
        .from("tender_item_scan")
        .select("id, fragment_id, model, refused")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(ids("exchange_id"), (chunk, from, to) =>
      supabase
        .from("tender_assistant_exchange")
        .select(EXCHANGE_COLUMNS)
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
    validatedFeatures(supabase),
  ]);
  fail("tender_sampled_audit_report", report.error);
  // What the model itself wrote of each drawn item: a person's later correction is that
  // person's decision, and is not what the audit judges.
  const [written, fragments] = await Promise.all([
    allIn(
      proposed.map((p) => p.id),
      (chunk, from, to) =>
        supabase
          .from("tender_item_version")
          .select("item_id, kind, text, article, equipment_tag")
          .in("item_id", chunk)
          .eq("origin", "llm")
          .order("id")
          .range(from, to),
    ),
    allIn(
      [...new Set([...proposed, ...scans].flatMap((r) => (r.fragment_id ? [r.fragment_id] : [])))],
      (chunk, from, to) =>
        supabase
          .from("tender_fragment")
          .select("id, piece_id, text, article, page, sheet, row_number")
          .in("id", chunk)
          .order("id")
          .range(from, to),
    ),
  ]);
  const pieces = await allIn([...new Set(fragments.map((f) => f.piece_id))], (chunk, from, to) =>
    supabase
      .from("tender_piece")
      .select("id, file_name, kind, kind_label")
      .in("id", chunk)
      .order("id")
      .range(from, to),
  );
  // Rows come in order: the last verdict of an item is its verdict.
  const verdictOf = new Map(verdicts.map((v) => [v.item_id, v.verdict]));
  const finding = new Map(
    (
      await withSources(
        supabase,
        projectId,
        findings.map((f) => ({ ...f, detail: (f.detail ?? {}) as Detail })),
      )
    ).map((f) => [f.id, f]),
  );
  const proposal = new Map(proposed.map((p) => [p.id, p]));
  const writtenOf = new Map(written.map((w) => [w.item_id, w]));
  const scan = new Map(scans.map((c) => [c.id, c]));
  const shown = await showOfferExchanges(supabase, exchanges);
  const exchange = new Map(shown.exchanges.map((e) => [e.id, e]));
  const fragment = new Map(fragments.map((f) => [f.id, f]));
  // What the neighbouring fragments write around a proposal's fragment (R92 review).
  const aroundOf = await fragmentsAround(
    supabase,
    proposed.flatMap((p) => (p.fragment_id ? [p.fragment_id] : [])),
  );
  const piece = new Map(pieces.map((p) => [p.id, p]));
  /** Where a fragment is: its piece and its place in it. */
  const where = (f: (typeof fragments)[number]): DrawnSource => {
    const p = piece.get(f.piece_id);
    return {
      pieceName: p?.file_name ?? "",
      pieceKind: p?.kind ?? null,
      pieceKindLabel: p?.kind_label ?? null,
      article: f.article,
      page: f.page,
      sheet: f.sheet,
      row: f.row_number,
    };
  };
  return {
    allowed: true as const,
    audits: campaigns,
    audit: {
      ...audit,
      subjects: estimateBySubject((report.data ?? []) as ReportRow[]),
      items: items.flatMap((i): DrawnItem[] => {
        const common = {
          id: i.id,
          order: i.drawn_order,
          subjectKey: i.subject_key,
          subjectVersion: i.subject_version,
          stratum: i.stratum,
          // "Not validated, indicative result" until a person validates the subject (R5a).
          indicative: !validated.has(`${i.subject_key}/${i.subject_version}`),
          verdict: verdictOf.get(i.id) ?? null,
        };
        if (i.finding_id) {
          const f = finding.get(i.finding_id);
          return f ? [{ ...common, type: "finding" as const, finding: f }] : [];
        }
        if (i.offer_item_id) {
          const p = proposal.get(i.offer_item_id);
          const w = writtenOf.get(i.offer_item_id);
          const f = p?.fragment_id ? fragment.get(p.fragment_id) : undefined;
          if (!p || !w || !f || p.passage === null) return [];
          return [
            {
              ...common,
              type: "proposal" as const,
              proposal: {
                id: p.id,
                kind: w.kind,
                text: w.text,
                article: w.article,
                equipmentTag: w.equipment_tag,
                // The passage as the register shows it: its amounts masked, read with the text
                // around it at every place its fragment writes it.
                passage: shownPassage(f.text, p.passage, aroundOf.get(f.id)?.around ?? {}),
                model: p.model ?? "",
                source: where(f),
              },
            },
          ];
        }
        if (i.exchange_id) {
          const e = exchange.get(i.exchange_id);
          return e
            ? [
                {
                  ...common,
                  type: "exchange" as const,
                  exchange: e,
                  fileOfFragment: shown.fileOfFragment,
                },
              ]
            : [];
        }
        const c = i.scan_id ? scan.get(i.scan_id) : undefined;
        const f = c ? fragment.get(c.fragment_id) : undefined;
        if (!c || !f) return [];
        return [
          {
            ...common,
            type: "fragment" as const,
            fragment: {
              id: c.id,
              // What the model was sent of the fragment, shown with no number at all: a whole
              // fragment is where a price table is, and its amounts carry no currency.
              text: maskNumbers(f.text.slice(0, SENT_FRAGMENT_CHARS)),
              cut: f.text.length > SENT_FRAGMENT_CHARS,
              refused: c.refused,
              model: c.model,
              source: where(f),
            },
          },
        ];
      }),
    },
  };
}
