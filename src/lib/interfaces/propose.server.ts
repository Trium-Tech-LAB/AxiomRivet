import type { SupabaseClient } from "@supabase/supabase-js";
import { findBannedWords } from "@/i18n/banned-words";
import { locatePassage } from "../assessment/verify";
import type { Database } from "../database.types";
import {
  type InterfaceAnswer,
  type InterfaceModel,
  type InterfacePackage,
  LlmError,
  type TokenUsage,
} from "../llm";
import { mayReachModel } from "../reference/passages";
import { readReferenceSettings } from "../reference/settings.server";
import { all, allIn } from "../tags/tags.server";
import { mentionedPackages } from "./mention";
import { buildInterfacePrompt, INTERFACE_PROMPT_VERSION } from "./prompt";

type Client = SupabaseClient<Database>;

/** Fragments sent to the model per request, so that one click never runs unbounded calls. */
export const MAX_FRAGMENTS_PER_RUN = 20;

/** The roles that may record a proposal (propose_interface_item). */
const PROPOSER_ROLES: string[] = ["change_manager", "approver"];

export type InterfaceRefusal = "citation" | "package" | "wording" | "scope" | "model_error";

export type InterfaceRun = {
  proposed: number;
  examined: number;
  refused: { fragmentId: string; reason: InterfaceRefusal }[];
  remaining: number;
  /** Fragments naming a package outside a limited account's scope: left for another account. */
  outOfScope: number;
  calls: number;
  usage: TokenUsage;
};

type Package = InterfacePackage & { id: string };

export type Candidate = {
  id: string;
  text: string;
  article: string | null;
  sectionPath: string[];
  pieceKind: string | null;
  /** Indexes of the packages the piece is linked to; every index when the piece is common. */
  own: number[];
  /** Indexes of the other packages the fragment names. */
  others: number[];
  /** The piece is linked to no package (common to the contract). */
  common: boolean;
};

/**
 * A fragment is a candidate when it names a package other than its piece's own ones; a fragment
 * of a common piece when it names at least two packages (both sides come from the fragment).
 */
export function candidateOf(
  fragment: Omit<Candidate, "own" | "others" | "common">,
  linked: string[],
  packages: Package[],
): Candidate | null {
  const named = mentionedPackages(fragment.text, packages);
  const common = linked.length === 0;
  const own = common
    ? packages.map((p) => p.index)
    : packages.filter((p) => linked.includes(p.id)).map((p) => p.index);
  const others = common ? named : named.filter((i) => !own.includes(i));
  if (common ? named.length < 2 : others.length === 0) return null;
  return { ...fragment, own, others, common };
}

type Guarded = {
  sideA: string;
  sideB: string;
  subject: string;
  location: string | null;
  providesA: string | null;
  providesB: string | null;
  passage: string;
  assigns: string | null;
};

const clean = (text: string, max: number) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t && t.length <= max && findBannedWords(t).length === 0 ? t : null;
};

/**
 * What one item of a model answer may become. The packages are indexes into the list the prompt
 * gave: side A must be an own package, side B a package the fragment itself names (never a
 * package the model brought in), the passage an exact substring of the fragment. A restatement
 * with a banned verdict word is replaced by the quoted passage (exempt, invariant 1) when it fits;
 * free text with one is dropped. An assignment the piece cannot make (a package it does not bind)
 * becomes "only mentions", never a refused proposal.
 */
export function guardInterface(
  candidate: Candidate,
  packages: Package[],
  item: InterfaceAnswer["items"][number],
): { ok: true; value: Guarded } | { ok: false; reason: "citation" | "package" | "wording" } {
  const self = packages.find((p) => p.index === item.self_index);
  const other = packages.find((p) => p.index === item.other_index);
  if (
    !self ||
    !other ||
    self.index === other.index ||
    !candidate.own.includes(self.index) ||
    !candidate.others.includes(other.index) ||
    // On a common piece both sides come from the fragment: the model cannot bring one in.
    (candidate.common && !candidate.others.includes(self.index)) ||
    (!candidate.common && candidate.own.includes(other.index))
  )
    return { ok: false, reason: "package" };
  const passage = locatePassage(candidate.text, item.passage);
  if (!passage?.trim()) return { ok: false, reason: "citation" };
  // A subject with a banned verdict word, or empty, refuses the item: the subject is the tool's
  // own text on the screen, never a quotation.
  const subject = clean(item.subject, 500);
  if (!subject) return { ok: false, reason: "wording" };
  // A piece assigns only a package it binds: its own ones, or any when it is common.
  const binds = (p: Package) => candidate.common || candidate.own.includes(p.index);
  const assigned = item.assigns === "self" ? self : item.assigns === "other" ? other : null;
  return {
    ok: true,
    value: {
      sideA: self.id,
      sideB: other.id,
      subject,
      location: clean(item.location, 500),
      providesA: clean(item.provides_self, 1000),
      providesB: clean(item.provides_other, 1000),
      passage,
      assigns: assigned && binds(assigned) ? assigned.id : null,
    },
  };
}

/** The project's packages in a stable order, as the prompt lists them. */
export async function packagesOf(supabase: Client, projectId: string): Promise<Package[]> {
  const rows = await all((from, to) =>
    supabase
      .from("work_package")
      .select("id, code, name, trade")
      .eq("project_id", projectId)
      .order("code")
      .order("id")
      .range(from, to),
  );
  return rows.map((p, index) => ({ index, id: p.id, code: p.code, name: p.name, trade: p.trade }));
}

/**
 * Proposes interface items from fragments of the contract pieces and change orders in force that
 * name another work package, not yet examined for this prompt version, at most a bounded run.
 */
export async function proposeInterfaces(
  supabase: Client,
  model: InterfaceModel,
  projectId: string,
  /**
   * R81: only these fragments, at most `limit` calls (the review run's remaining cap), and the
   * run's own documents in place of the baseline in force today (a run may be at another date).
   */
  batchScope: {
    fragmentIds?: ReadonlySet<string>;
    limit?: number;
    documentIds?: ReadonlySet<string>;
  } = {},
): Promise<InterfaceRun> {
  const roles = await supabase.rpc("my_roles", { p_project_id: projectId });
  if (roles.error) throw new Error(roles.error.message);
  if (!roles.data.some((r) => PROPOSER_ROLES.includes(r)))
    throw new Error("only a change manager or an approver proposes interfaces");
  const packages = await packagesOf(supabase, projectId);
  const [level, mine] = await Promise.all([
    supabase.rpc("access_level", { p_project_id: projectId }),
    supabase.rpc("my_work_packages", { p_project_id: projectId }),
  ]);
  if (level.error) throw new Error(level.error.message);
  if (mine.error) throw new Error(mine.error.message);
  // A limited account proposes only where every package concerned is in its scope; any other
  // fragment is left unread and unmarked, for an account that can propose on it.
  const scope = new Set(
    level.data === "full"
      ? packages.map((p) => p.index)
      : packages.filter((p) => (mine.data ?? []).includes(p.id)).map((p) => p.index),
  );
  const [settings, inForce, fragments, scanned] = await Promise.all([
    readReferenceSettings(supabase),
    batchScope.documentIds
      ? [...batchScope.documentIds].map((document_id) => ({ document_id }))
      : all((from, to) =>
          supabase
            .rpc("baseline_in_force", { p_project_id: projectId })
            .order("document_id")
            .order("entry_id")
            .range(from, to),
        ),
    all((from, to) =>
      supabase
        .from("live_fragment")
        .select("id, text, article, section_path, document_id, document(piece_kind)")
        // R17: a reference text never reaches this path (contract_source_only refuses it too).
        .eq("project_id", projectId)
        .in("phase", ["contract", "change_order"])
        .order("document_id")
        .order("ordinal")
        .order("part")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("interface_scan")
        .select("fragment_id")
        .eq("project_id", projectId)
        .eq("prompt_version", INTERFACE_PROMPT_VERSION)
        .order("id")
        .range(from, to),
    ),
  ]);
  const inForceIds = new Set(inForce.map((d) => d.document_id));
  const done = new Set(scanned.map((s) => s.fragment_id));
  const documentIds = [...new Set(fragments.map((f) => f.document_id))].filter((id) =>
    inForceIds.has(id),
  );
  const links = await allIn(documentIds, (chunk, from, to) =>
    supabase
      .from("document_work_package")
      .select("document_id, work_package_id")
      .in("document_id", chunk)
      .order("id")
      .range(from, to),
  );
  const linkedOf = new Map<string, string[]>();
  for (const l of links)
    linkedOf.set(l.document_id, [...(linkedOf.get(l.document_id) ?? []), l.work_package_id]);
  let outOfScope = 0;
  const todo = fragments.flatMap((f) => {
    if (done.has(f.id) || !inForceIds.has(f.document_id)) return [];
    if (batchScope.fragmentIds && !batchScope.fragmentIds.has(f.id)) return [];
    if (!mayReachModel(f.document.piece_kind, settings)) return [];
    const c = candidateOf(
      {
        id: f.id,
        text: f.text,
        article: f.article,
        sectionPath: f.section_path,
        pieceKind: f.document.piece_kind,
      },
      linkedOf.get(f.document_id) ?? [],
      packages,
    );
    if (!c) return [];
    // A common piece concerns the packages it names; a linked one, its own and those it names.
    const concerned = c.common ? c.others : [...c.own, ...c.others];
    if (!concerned.every((i) => scope.has(i))) {
      outOfScope++;
      return [];
    }
    return [c];
  });
  const batch = todo.slice(
    0,
    Math.max(0, Math.min(MAX_FRAGMENTS_PER_RUN, batchScope.limit ?? MAX_FRAGMENTS_PER_RUN)),
  );
  const run: InterfaceRun = {
    proposed: 0,
    examined: 0,
    refused: [],
    remaining: todo.length - batch.length,
    outOfScope,
    calls: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
  };
  const listed: InterfacePackage[] = packages.map(({ index, code, name, trade }) => ({
    index,
    code,
    name,
    trade,
  }));
  for (const candidate of batch) {
    let answer: InterfaceAnswer;
    try {
      run.calls++;
      answer = await model.proposeInterfaces(
        buildInterfacePrompt(candidate, listed, candidate.own, settings),
        {
          id: candidate.id,
          text: candidate.text,
          article: candidate.article,
          sectionPath: candidate.sectionPath,
          page: null,
          pieceKind: candidate.pieceKind,
        },
        listed,
        candidate.own,
      );
    } catch (error) {
      if (!(error instanceof LlmError)) throw error;
      run.refused.push({ fragmentId: candidate.id, reason: "model_error" });
      // Marked, so that an answer that always fails does not hold the head of every run; read
      // again only under a new prompt version.
      const failed = await supabase.rpc("mark_interface_examined", {
        p_fragment_id: candidate.id,
        p_model: model.model,
        p_prompt_version: INTERFACE_PROMPT_VERSION,
        p_outcome: "model_error",
      });
      if (failed.error) throw new Error(failed.error.message);
      continue;
    }
    run.usage.inputTokens += answer.usage?.inputTokens ?? 0;
    run.usage.outputTokens += answer.usage?.outputTokens ?? 0;
    run.examined++;
    let proposed = 0;
    let refusal: InterfaceRefusal | null = null;
    for (const item of answer.items) {
      const guarded = guardInterface(candidate, packages, item);
      if (!guarded.ok) {
        refusal ??= guarded.reason;
        continue;
      }
      const g = guarded.value;
      const { error } = await supabase.rpc("propose_interface_item", {
        p_fragment_id: candidate.id,
        p_subject: g.subject,
        p_side_a: g.sideA,
        p_side_b: g.sideB,
        p_passage: g.passage,
        p_model: model.model,
        p_prompt_version: INTERFACE_PROMPT_VERSION,
        p_location: g.location as string,
        p_provides_a: g.providesA as string,
        p_provides_b: g.providesB as string,
        p_assigns: g.assigns as string,
      });
      if (!error) {
        proposed++;
        continue;
      }
      // A citation or a package the database refuses is a refused proposal; anything else stops.
      if (error.code === "23514") refusal ??= "citation";
      else if (error.code === "AR100" || error.code === "AR040") refusal ??= "package";
      else if (error.code === "42501") refusal ??= "scope";
      else throw new Error(error.message);
    }
    if (refusal) run.refused.push({ fragmentId: candidate.id, reason: refusal });
    run.proposed += proposed;
    // Refused for the caller's scope: left for an account that can propose on it.
    if (refusal === "scope" && proposed === 0) continue;
    const examined = await supabase.rpc("mark_interface_examined", {
      p_fragment_id: candidate.id,
      p_model: model.model,
      p_prompt_version: INTERFACE_PROMPT_VERSION,
      p_outcome: proposed > 0 ? "proposed" : refusal ? "refused" : "no_item",
    });
    if (examined.error) throw new Error(examined.error.message);
  }
  return run;
}
