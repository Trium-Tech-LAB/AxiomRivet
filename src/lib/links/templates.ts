// R12a: the usual links of a deliverable type, proposed for a person to confirm. A proposal writes
// nothing: confirming it is the person's act (create_entry_link, origin `template`).
import type { Database } from "../database.types";

export type LinkKind = Database["public"]["Enums"]["entry_link_kind"];
export type EntryKind = Database["public"]["Enums"]["register_kind"];
export const LINK_KINDS = [
  "sizes",
  "represents",
  "specifies_equipment_of",
  "refers_to",
] as const satisfies readonly LinkKind[];

// A calculation note sizes its schematic and the drawings of its zones, and selects the equipment
// of its datasheets. shortcut: no as-built index target yet, add it when R45 builds one.
export const TEMPLATES: Partial<Record<EntryKind, { target: EntryKind; kind: LinkKind }[]>> = {
  calculation_note: [
    { target: "drawing", kind: "sizes" },
    { target: "datasheet", kind: "specifies_equipment_of" },
  ],
};

type Entry = { id: string; kind: EntryKind; workPackageId: string | null };
type Link = { fromId: string; toId: string; kind: LinkKind };

/**
 * The links the template of `entry`'s type proposes: to every entry of a target type in the same
 * work package (or both common), not already linked so.
 */
export function proposeTemplateLinks(entry: Entry, entries: Entry[], links: Link[]) {
  return (TEMPLATES[entry.kind] ?? []).flatMap(({ target, kind }) =>
    entries
      .filter(
        (e) =>
          e.id !== entry.id &&
          e.kind === target &&
          e.workPackageId === entry.workPackageId &&
          !links.some((l) => l.fromId === entry.id && l.toId === e.id && l.kind === kind),
      )
      .map((e) => ({ fromId: entry.id, toId: e.id, kind })),
  );
}
