import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import {
  type Decision,
  latestDecisions,
  PAIRING_VERSION,
  PASSAGES_PER_PAGE,
  type PairingRefusal,
  readSources,
  type SourcePassage,
} from "./read.server";
import { searchSourcesFor } from "./search.server";

const refusal = (code: string | undefined): PairingRefusal =>
  code === "AR270"
    ? "notDeliverable"
    : code === "AR272"
      ? "notFound"
      : code === "42501"
        ? "forbidden"
        : "failed";

/**
 * R142: the passages of one index of a deliverable of the register, twenty at a time, each with
 * the passages of the contract and of the standards a person confirmed for it. Read by a person of
 * the internal party who reads the index; a design office reads none of it (it checks nothing).
 */
export const getDeliverablePassages = createServerFn({ method: "GET" })
  .validator(
    z.object({
      documentId: z.uuid(),
      from: z.number().int().min(0).max(100_000).default(0),
      q: z.string().trim().max(200).default(""),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const document = await supabase
      .from("document")
      .select("id, project_id, type, register_entry_id")
      .eq("id", data.documentId)
      .maybeSingle();
    if (document.error) throw new Error(document.error.message);
    const d = document.data;
    if (d?.type !== "execution_document" || !d.register_entry_id)
      return { ok: false as const, error: "notDeliverable" as PairingRefusal };
    const actor = await supabase.rpc("pairing_actor", { p_project_id: d.project_id });
    if (actor.error) throw new Error(actor.error.message);
    const access = await supabase.rpc("my_access", { p_project_id: d.project_id });
    if (access.error) throw new Error(access.error.message);
    if ((access.data ?? []).some((a) => a.party_kind !== "internal"))
      return { ok: false as const, error: "forbidden" as PairingRefusal };
    let query = supabase
      .from("live_fragment")
      .select("id, ordinal, page, sheet, row_number, text", { count: "exact" })
      .eq("document_id", d.id)
      .eq("phase", "execution");
    // A literal filter: % and _ typed by the person are matched as themselves; PostgREST reads *
    // as a wildcard, so it is left out.
    const q = data.q.replaceAll("*", " ").trim();
    if (q) query = query.ilike("text", `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const passages = await query
      .order("ordinal")
      .range(data.from, data.from + PASSAGES_PER_PAGE - 1);
    if (passages.error) throw new Error(passages.error.message);
    const rows = passages.data ?? [];
    const decisions = await latestDecisions(
      supabase,
      rows.map((r) => r.id as string),
    );
    const confirmedIds = [...decisions.values()]
      .filter((x) => x.decision === "confirmed")
      .map((x) => x.sourceFragmentId);
    const sources = await readSources(supabase, confirmedIds);
    return {
      ok: true as const,
      canPair: actor.data === true,
      total: passages.count ?? rows.length,
      from: data.from,
      passages: rows.map((r) => ({
        id: r.id as string,
        page: r.page,
        sheet: r.sheet,
        rowNumber: r.row_number,
        text: r.text as string,
        confirmed: [...decisions.values()]
          .filter((x) => x.fragmentId === r.id && x.decision === "confirmed")
          .flatMap((x): ConfirmedSource[] => {
            const source = sources.get(x.sourceFragmentId);
            return source ? [{ ...source, candidateId: x.candidateId }] : [];
          }),
      })),
    };
  });

/** A source a person confirmed, with the proposal a later decision on the pair goes through. */
export type ConfirmedSource = SourcePassage & { candidateId: string };

export type ProposedPassage = {
  candidateId: string;
  side: "contract" | "reference";
  rank: number;
  source: SourcePassage;
  decision: Decision | null;
};

/**
 * R142: the passages of the contract and of the standards proposed for one passage of a
 * deliverable. The latest search recorded for it is shown as it was; `again` searches anew and
 * records that search. Each proposal is indicative until the feature is validated.
 */
export const proposePassages = createServerFn({ method: "POST" })
  .validator(z.object({ fragmentId: z.uuid(), again: z.boolean().default(false) }))
  .handler(async ({ data }) => {
    const { supabase, user } = await requireUser();
    const passage = await supabase
      .from("live_fragment")
      .select("id, project_id, document_id, phase, text")
      .eq("id", data.fragmentId)
      .maybeSingle();
    if (passage.error) throw new Error(passage.error.message);
    const p = passage.data;
    if (p?.phase !== "execution" || !p.project_id || !p.text || !p.document_id)
      return { ok: false as const, error: "notDeliverable" as PairingRefusal };
    // A passage of a deliverable of the register, checked before any search.
    const index = await supabase
      .from("document")
      .select("type, register_entry_id")
      .eq("id", p.document_id)
      .maybeSingle();
    if (index.error) throw new Error(index.error.message);
    if (index.data?.type !== "execution_document" || !index.data.register_entry_id)
      return { ok: false as const, error: "notDeliverable" as PairingRefusal };
    const projectId = p.project_id;
    let latest = await latestProposal(supabase, data.fragmentId, user.id);
    if (!latest || data.again) {
      const actor = await supabase.rpc("pairing_actor", { p_project_id: projectId });
      if (actor.error) throw new Error(actor.error.message);
      if (actor.data !== true) return { ok: false as const, error: "forbidden" as PairingRefusal };
      const found = await searchSourcesFor(supabase, projectId, p.text);
      const recorded = await supabase.rpc("record_pairing_proposal", {
        p_fragment_id: data.fragmentId,
        p_mode: found.mode,
        p_contract: found.contract,
        p_reference: found.reference,
        p_contract_fallback: found.contractFallback ?? undefined,
        p_reference_fallback: found.referenceFallback ?? undefined,
      });
      if (recorded.error) {
        console.warn(`pairing proposal refused (${recorded.error.code})`);
        return { ok: false as const, error: refusal(recorded.error.code) };
      }
      latest = await latestProposal(supabase, data.fragmentId, user.id);
      if (!latest) throw new Error("the proposal just recorded is not readable");
    }
    const [sources, decisions, validated] = await Promise.all([
      readSources(
        supabase,
        latest.candidates.map((c) => c.source_fragment_id),
      ),
      latestDecisions(supabase, [data.fragmentId]),
      validatedFeatures(supabase),
    ]);
    const proposed: ProposedPassage[] = latest.candidates.flatMap((c) => {
      const source = sources.get(c.source_fragment_id);
      if (!source) return [];
      return [
        {
          candidateId: c.id,
          side: c.side === "reference" ? ("reference" as const) : ("contract" as const),
          rank: c.rank,
          source,
          decision: decisions.get(`${data.fragmentId}/${c.source_fragment_id}`)?.decision ?? null,
        },
      ];
    });
    return {
      ok: true as const,
      searchedAt: latest.created_at,
      mode: latest.mode === "hybrid" ? ("hybrid" as const) : ("full_text" as const),
      contractFallback: latest.contract_fallback,
      referenceFallback: latest.reference_fallback,
      indicative: featureIndicative(validated, "deliverable_pairing", PAIRING_VERSION),
      proposed,
    };
  });

/**
 * The latest search recorded for a passage that the caller may be shown again, with its
 * candidates: one made with full access, or the caller's own. A search by an account limited to
 * some work packages holds only their passages: another reader would miss the rest unaware.
 */
async function latestProposal(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  fragmentId: string,
  userId: string,
) {
  const proposal = await supabase
    .from("pairing_proposal")
    .select("id, mode, contract_fallback, reference_fallback, created_at")
    .eq("fragment_id", fragmentId)
    .or(`author_access.eq.full,author_id.eq.${userId}`)
    .order("seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (proposal.error) throw new Error(proposal.error.message);
  if (!proposal.data) return null;
  const candidates = await supabase
    .from("pairing_candidate")
    .select("id, source_fragment_id, side, rank")
    .eq("proposal_id", proposal.data.id)
    .order("side")
    .order("rank");
  if (candidates.error) throw new Error(candidates.error.message);
  return { ...proposal.data, candidates: candidates.data ?? [] };
}

/** A person confirms or rejects one proposed pairing; the latest decision on a pair holds. */
export const decidePairing = createServerFn({ method: "POST" })
  .validator(z.object({ candidateId: z.uuid(), decision: z.enum(["confirmed", "rejected"]) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_pairing", {
      p_candidate_id: data.candidateId,
      p_decision: data.decision,
    });
    if (error) return { ok: false as const, error: refusal(error.code) };
    return { ok: true as const };
  });
