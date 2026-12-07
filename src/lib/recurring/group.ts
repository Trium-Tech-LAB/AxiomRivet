import { contentWords } from "../chains/threads";

/**
 * R37b: remarks that come back from one deliverable or project to the next, proposed as groups a
 * person confirms. Deterministic, no model; the vectors of R9 add pairs only when hybrid search is
 * on. Nothing is stored or counted here.
 *
 * The unit is a remark thread: the occurrences of one remark on the indices of one deliverable,
 * joined by a person's confirmed links, are one unit, so that a remark raised again on index B is
 * not mistaken for a recurring one (that is R37a's re-raise). A group spans at least two
 * deliverables.
 */
export type Unit = {
  /** The latest remark of the thread, shown and used for similarity. */
  id: string;
  commentIds: string[];
  projectId: string;
  /** Project and document code (or the returned document when no chain): one deliverable. */
  deliverable: string;
  text: string;
};

/** Similarity to the seed of a group, on content words. Higher than the 0.3 of remark threads,
 * which link the same remark between consecutive indices: across deliverables, a low threshold
 * chains unrelated remarks. Not measured on real remarks. */
export const MIN_GROUP_SIMILARITY = 0.5;

export const dice = (a: Set<string>, b: Set<string>) => {
  if (a.size + b.size === 0) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return (2 * shared) / (a.size + b.size);
};

export type Similar = (a: Unit, b: Unit) => boolean;

/** Word similarity to a seed at or above the threshold. */
export function wordSimilar(units: Unit[]): Similar {
  const words = new Map(units.map((u) => [u.id, contentWords(u.text)]));
  return (a, b) =>
    dice(words.get(a.id) ?? new Set(), words.get(b.id) ?? new Set()) >= MIN_GROUP_SIMILARITY;
}

/** Joins the comments of each thread (confirmed links) into one unit. */
export function threadUnits(
  remarks: { id: string; projectId: string; deliverable: string; text: string; at: string }[],
  confirmedLinks: { fromId: string; toId: string }[],
): Unit[] {
  const parent = new Map(remarks.map((r) => [r.id, r.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    parent.set(id, root);
    return root;
  };
  for (const l of confirmedLinks)
    if (parent.has(l.fromId) && parent.has(l.toId)) parent.set(find(l.fromId), find(l.toId));
  const groups = new Map<string, typeof remarks>();
  for (const r of remarks) {
    const key = find(r.id);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((members) => {
    const latest = [...members].sort(
      (x, y) => y.at.localeCompare(x.at) || y.id.localeCompare(x.id),
    )[0];
    if (!latest) throw new Error("empty thread");
    return {
      id: latest.id,
      commentIds: members.map((m) => m.id).sort(),
      projectId: latest.projectId,
      deliverable: latest.deliverable,
      text: latest.text,
    };
  });
}

export type GroupProposal = { units: Unit[]; deliverables: number; projects: number };

/**
 * New groups among units in no theme: each unit not yet used seeds a group of the units similar to
 * it; a group is proposed when it spans two deliverables or more. Larger groups first.
 */
export function proposeGroups(units: Unit[], similar: Similar): GroupProposal[] {
  const ordered = [...units].sort((a, b) => a.id.localeCompare(b.id));
  const used = new Set<string>();
  const out: GroupProposal[] = [];
  for (const seed of ordered) {
    if (used.has(seed.id)) continue;
    const members = [
      seed,
      ...ordered.filter((u) => u !== seed && !used.has(u.id) && similar(seed, u)),
    ];
    const deliverables = new Set(members.map((m) => m.deliverable)).size;
    if (deliverables < 2) continue;
    for (const m of members) used.add(m.id);
    out.push({
      units: members,
      deliverables,
      projects: new Set(members.map((m) => m.projectId)).size,
    });
  }
  const first = (g: GroupProposal) => g.units[0]?.id ?? "";
  return out.sort((a, b) => b.units.length - a.units.length || first(a).localeCompare(first(b)));
}

export type ThemeMatch = { themeId: string; unit: Unit };

/** Units in no theme that resemble a current remark of a theme: proposed to join it. */
export function proposeAdditions(
  free: Unit[],
  themed: { themeId: string; unit: Unit }[],
  similar: Similar,
): ThemeMatch[] {
  const out: ThemeMatch[] = [];
  for (const unit of free) {
    const match = themed.find((t) => similar(t.unit, unit));
    if (match) out.push({ themeId: match.themeId, unit });
  }
  return out;
}
