import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { all, allIn } from "../tags/tags.server";
import { featureIndicative, validatedFeatures } from "../validation/features";
import { packagesOf } from "./propose.server";

type Client = SupabaseClient<Database>;

export type InterfaceReview = Database["public"]["Enums"]["interface_review"];
export type InterfaceState = Database["public"]["Enums"]["interface_state"];

export type InterfaceCitation = {
  id: string;
  fragmentId: string;
  documentName: string | null;
  passage: string;
  assigns: string | null;
  /** False once the cited piece left the contract baseline: the citation no longer counts. */
  inForce: boolean;
};

export type InterfaceFlag = {
  kind: "gap" | "overlap" | "stale";
  assigned: string[];
  uncitedSides: ("a" | "b")[];
  citations: { id: string; fragmentId: string; passage: string; assigns: string | null }[];
  hidden: number;
  /** Citations of the item whose piece is no longer in force (not counted in the flag). */
  stale: number;
};

export type InterfaceItem = {
  id: string;
  versionId: string;
  review: InterfaceReview;
  origin: "llm" | "human";
  indicative: boolean;
  subject: string;
  location: string | null;
  sideA: string;
  sideB: string;
  providesA: string | null;
  providesB: string | null;
  decidedAt: string;
  citations: InterfaceCitation[];
  due: string | null;
  status: { status: InterfaceState; reason: string | null; onVersion: boolean } | null;
  links: { kind: "comment" | "register_entry" | "change_order"; id: string; label: string }[];
  flag: InterfaceFlag | null;
  /** R39: the register documents this item waits on (prerequisites in force the reader reads). */
  waitsOn: { id: string; entryId: string; label: string }[];
};

export type EntryLinkAcross = {
  fromCode: string;
  toCode: string;
  fromPackage: string;
  toPackage: string;
  kind: Database["public"]["Enums"]["entry_link_kind"];
};

/**
 * R38: the interface register of a project as the caller reads it. Rows of the screen are the
 * packages in the caller's scope (D2, one contractor's side; for an account reading the whole
 * project, the coordinator of R44, that is every package), columns every package.
 */
export async function readInterfaces(supabase: Client, projectId: string) {
  const [packages, level, mine, validated] = await Promise.all([
    packagesOf(supabase, projectId),
    supabase.rpc("access_level", { p_project_id: projectId }),
    supabase.rpc("my_work_packages", { p_project_id: projectId }),
    validatedFeatures(supabase),
  ]);
  if (level.error) throw new Error(level.error.message);
  if (mine.error) throw new Error(mine.error.message);
  const rows =
    level.data === "full"
      ? packages.map((p) => p.id)
      : packages.filter((p) => (mine.data ?? []).includes(p.id)).map((p) => p.id);

  const versions = await all((from, to) =>
    supabase
      .from("interface_item_current")
      .select("*")
      .eq("project_id", projectId)
      .order("item_id")
      .range(from, to),
  );
  const itemIds = versions.map((v) => v.item_id as string);
  const versionIds = versions.map((v) => v.id as string);
  const [citations, dues, statuses, links, flags, inForce] = await Promise.all([
    allIn(versionIds, (chunk, from, to) =>
      supabase
        .from("interface_citation")
        .select(
          "id, version_id, document_id, fragment_id, passage, assigns_work_package_id, document(file_name)",
        )
        .in("version_id", chunk)
        .order("id")
        .range(from, to),
    ),
    allIn(itemIds, (chunk, from, to) =>
      supabase
        .from("interface_due_current")
        .select("item_id, due_on")
        .in("item_id", chunk)
        .order("item_id")
        .range(from, to),
    ),
    allIn(itemIds, (chunk, from, to) =>
      supabase
        .from("interface_status_current")
        .select("item_id, status, reason, version_id")
        .in("item_id", chunk)
        .order("item_id")
        .range(from, to),
    ),
    allIn(itemIds, (chunk, from, to) =>
      supabase
        .from("interface_link_current")
        .select("item_id, comment_id, entry_id, change_order_id, linked")
        .in("item_id", chunk)
        .order("item_id")
        .order("seq")
        .range(from, to),
    ),
    all((from, to) => supabase.rpc("interface_flags", { p_project_id: projectId }).range(from, to)),
    all((from, to) =>
      supabase
        .rpc("baseline_in_force", { p_project_id: projectId })
        .select("document_id, entry_id")
        .order("document_id")
        .order("entry_id")
        .range(from, to),
    ),
  ]);
  const inForceDocuments = new Set(inForce.map((b) => b.document_id as string));
  const prerequisites = await allIn(itemIds, (chunk, from, to) =>
    supabase
      .from("register_prerequisite_in_force")
      .select("id, waiting_item_id, prerequisite_entry_id")
      .in("waiting_item_id", chunk)
      .order("seq")
      .range(from, to),
  );
  const prerequisiteEntries = await allIn(
    [...new Set(prerequisites.map((p) => p.prerequisite_entry_id as string))],
    (chunk, from, to) =>
      supabase
        .from("register_entry")
        .select("id, code, title")
        .in("id", chunk)
        .order("id")
        .range(from, to),
  );
  const prerequisiteLabel = new Map(prerequisiteEntries.map((e) => [e.id, `${e.code} ${e.title}`]));
  const waitsOnOf = new Map<string, InterfaceItem["waitsOn"]>();
  for (const p of prerequisites) {
    const label = prerequisiteLabel.get(p.prerequisite_entry_id as string);
    if (label === undefined) continue;
    const item = p.waiting_item_id as string;
    waitsOnOf.set(item, [
      ...(waitsOnOf.get(item) ?? []),
      { id: p.id as string, entryId: p.prerequisite_entry_id as string, label },
    ]);
  }
  const linked = links.filter((l) => l.linked);
  const [comments, entries, changeOrders] = await Promise.all([
    allIn(
      linked.flatMap((l) => (l.comment_id ? [l.comment_id] : [])),
      (chunk, from, to) =>
        supabase
          .from("comment")
          .select("id, original_text")
          .in("id", chunk)
          .order("id")
          .range(from, to),
    ),
    allIn(
      linked.flatMap((l) => (l.entry_id ? [l.entry_id] : [])),
      (chunk, from, to) =>
        supabase
          .from("register_entry")
          .select("id, code, title")
          .in("id", chunk)
          .order("id")
          .range(from, to),
    ),
    allIn(
      linked.flatMap((l) => (l.change_order_id ? [l.change_order_id] : [])),
      (chunk, from, to) =>
        supabase
          .from("change_order")
          .select("document_id, number")
          .in("document_id", chunk)
          .order("document_id")
          .range(from, to),
    ),
  ]);
  const commentLabel = new Map(comments.map((c) => [c.id, c.original_text.slice(0, 120)]));
  const entryLabel = new Map(entries.map((e) => [e.id, `${e.code} ${e.title}`]));
  const orderLabel = new Map(changeOrders.map((c) => [c.document_id, c.number]));
  const citationsOf = new Map<string, InterfaceCitation[]>();
  for (const c of citations)
    citationsOf.set(c.version_id, [
      ...(citationsOf.get(c.version_id) ?? []),
      {
        id: c.id,
        fragmentId: c.fragment_id,
        documentName: c.document?.file_name ?? null,
        passage: c.passage,
        assigns: c.assigns_work_package_id,
        inForce: inForceDocuments.has(c.document_id),
      },
    ]);
  const dueOf = new Map(dues.map((d) => [d.item_id as string, d.due_on]));
  const statusOf = new Map(statuses.map((s) => [s.item_id as string, s]));
  const linksOf = new Map<string, InterfaceItem["links"]>();
  for (const l of linked) {
    const link = l.comment_id
      ? { kind: "comment" as const, id: l.comment_id, label: commentLabel.get(l.comment_id) }
      : l.entry_id
        ? { kind: "register_entry" as const, id: l.entry_id, label: entryLabel.get(l.entry_id) }
        : {
            kind: "change_order" as const,
            id: l.change_order_id as string,
            label: orderLabel.get(l.change_order_id as string),
          };
    if (link.label === undefined) continue;
    const item = l.item_id as string;
    linksOf.set(item, [...(linksOf.get(item) ?? []), { ...link, label: link.label }]);
  }
  const flagOf = new Map(
    flags.map((f) => [
      f.item_id,
      {
        kind: f.flag as InterfaceFlag["kind"],
        assigned: f.assigned ?? [],
        uncitedSides: (f.uncited_sides ?? []) as InterfaceFlag["uncitedSides"],
        citations: (f.citations as InterfaceFlag["citations"]) ?? [],
        hidden: f.hidden ?? 0,
        stale: f.stale ?? 0,
      },
    ]),
  );

  const items: InterfaceItem[] = versions.map((v) => {
    const status = statusOf.get(v.item_id as string);
    return {
      id: v.item_id as string,
      versionId: v.id as string,
      review: v.review as InterfaceReview,
      origin: v.origin as "llm" | "human",
      indicative:
        v.origin === "llm" &&
        featureIndicative(validated, "interface_proposal", v.prompt_version as string | null),
      subject: v.subject as string,
      location: v.location,
      sideA: v.side_a_work_package_id as string,
      sideB: v.side_b_work_package_id as string,
      providesA: v.provides_a,
      providesB: v.provides_b,
      decidedAt: v.decided_at as string,
      citations: citationsOf.get(v.id as string) ?? [],
      due: dueOf.get(v.item_id as string) ?? null,
      status: status
        ? {
            status: status.status as InterfaceState,
            reason: status.reason,
            onVersion: status.version_id === v.id,
          }
        : null,
      links: linksOf.get(v.item_id as string) ?? [],
      flag: flagOf.get(v.item_id as string) ?? null,
      waitsOn: waitsOnOf.get(v.item_id as string) ?? [],
    };
  });

  // R12a links between register entries of two packages: the interface register reuses them
  // rather than a second mechanism between documents (docs/ROADMAP.md, R12a).
  const [entryLinks, withdrawals] = await Promise.all([
    all((from, to) =>
      supabase
        .from("entry_link")
        .select("id, kind, from_entry_id, to_entry_id")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("entry_link_withdrawal")
        .select("link_id")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
  ]);
  const withdrawn = new Set(withdrawals.map((w) => w.link_id));
  const live = entryLinks.filter((l) => !withdrawn.has(l.id));
  const ends = await allIn(
    [...new Set(live.flatMap((l) => [l.from_entry_id, l.to_entry_id]))],
    (chunk, from, to) =>
      supabase
        .from("register_entry")
        .select("id, code, work_package_id")
        .in("id", chunk)
        .order("id")
        .range(from, to),
  );
  const entry = new Map(ends.map((e) => [e.id, e]));
  const across: EntryLinkAcross[] = live.flatMap((l) => {
    const a = entry.get(l.from_entry_id);
    const b = entry.get(l.to_entry_id);
    if (!a?.work_package_id || !b?.work_package_id || a.work_package_id === b.work_package_id)
      return [];
    return [
      {
        fromCode: a.code,
        toCode: b.code,
        fromPackage: a.work_package_id,
        toPackage: b.work_package_id,
        kind: l.kind,
      },
    ];
  });

  // What a person may link to an item: register entries of a package and change orders.
  const [registerEntries, orders] = await Promise.all([
    all((from, to) =>
      supabase
        .from("register_entry")
        .select("id, code, title, work_package_id")
        .eq("project_id", projectId)
        .not("work_package_id", "is", null)
        .order("code")
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      supabase
        .from("change_order")
        .select("document_id, number")
        .eq("project_id", projectId)
        .order("number")
        .range(from, to),
    ),
  ]);

  return {
    packages: packages.map(({ id, code, name, trade }) => ({ id, code, name, trade })),
    rows,
    // An account reading every package coordinates them all (D2, R44): every row, every column.
    coordinator: level.data === "full",
    items,
    entryLinks: across,
    entries: registerEntries.map((e) => ({
      id: e.id,
      label: `${e.code} ${e.title}`,
      workPackageId: e.work_package_id as string,
    })),
    changeOrders: orders.map((o) => ({ id: o.document_id, number: o.number })),
  };
}

export type InterfaceRegister = Awaited<ReturnType<typeof readInterfaces>>;
