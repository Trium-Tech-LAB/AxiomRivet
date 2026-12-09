// R100, part 1: what the electrical loads reconciliation reads, through the caller's client, under
// row-level security (R11): the equipment list, the current notes and their validated items, and
// the values of the datasheets a person validated as check inputs. A design office reads nothing
// of it.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { tagKey } from "../equipment/lines";
import { datasheetUnitKind } from "../requirements/values";
import { all, allIn, currentDocuments, currentPattern } from "../tags/tags.server";
import {
  type BalanceIn,
  type EquipmentIn,
  namesElectricalPower,
  type PowerSource,
  reconcileLoads,
  tagsIn,
  textNamesTag,
} from "./reconcile";

type Client = SupabaseClient<Database>;

const FIRE_SAFETY_TRADES = new Set(["smoke_control", "low_current", "sprinkler"]);

const powerKind = (unit: string | null) => {
  const kind = unit ? datasheetUnitKind(unit) : null;
  return kind === "power" || kind === "apparent_power" ? kind : null;
};

export async function loadsOverview(db: Client, projectId: string) {
  const [access, packages] = await Promise.all([
    db.rpc("my_access", { p_project_id: projectId }),
    db.from("work_package").select("id, code, trade").eq("project_id", projectId).order("code"),
  ]);
  for (const r of [access, packages]) if (r.error) throw new Error(r.error.message);
  const external = (access.data ?? []).some((a) => a.party_kind !== "internal");
  const tradeOf = new Map((packages.data ?? []).map((p) => [p.id, p.trade]));
  const codes = Object.fromEntries((packages.data ?? []).map((p) => [p.id, p.code]));
  const electrical = (id: string | null) => id !== null && tradeOf.get(id) === "electrical_power";
  if (external) return { external, packages: codes, pattern: null, reconciliation: null };

  const [pattern, equipment, lines, notes, datasheets, items] = await Promise.all([
    currentPattern(db, projectId),
    all((from, to) =>
      db
        .from("equipment")
        .select("id, work_package_id, tag")
        .eq("project_id", projectId)
        .order("id")
        .range(from, to),
    ),
    all((from, to) =>
      db
        .from("equipment_line")
        .select("equipment_id, designation, datasheet_entry_id")
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
    currentDocuments(db, projectId, "calculation_note"),
    currentDocuments(db, projectId, "datasheet"),
    all((from, to) =>
      db
        .from("note_item")
        .select(
          "id, item_id, seq, status, quantity, value, unit, passage, inputs, fragment_id, document_id",
        )
        .eq("project_id", projectId)
        .order("seq")
        .range(from, to),
    ),
  ]);

  // The current version of each item of a current note, validated by a person, stating a power.
  // A watt is also a heating or cooling capacity: an item of another trade whose quantity does not
  // name an electrical power is set aside and counted. A power balance's powers are electrical.
  const aside: { text: string; workPackageId: string | null }[] = [];
  const note = new Map(notes.map((n) => [n.id, n]));
  const latest = new Map(items.map((i) => [i.item_id, i]));
  const powers = [...latest.values()].flatMap((i) => {
    const n = note.get(i.document_id);
    const kind = powerKind(i.unit);
    if (i.status !== "validated" || !n || !kind || !i.unit) return [];
    if (!electrical(n.workPackageId) && !namesElectricalPower(i.quantity, kind)) {
      aside.push({
        text: [i.quantity, i.passage, ...i.inputs].join("\n"),
        workPackageId: n.workPackageId,
      });
      return [];
    }
    const source: PowerSource = {
      origin: "note",
      id: i.id,
      documentId: i.document_id,
      document: n.label,
      fragmentId: i.fragment_id,
      passage: i.passage,
      value: i.value,
      unit: i.unit,
      kind,
      comparable: true,
    };
    return [
      {
        ...source,
        text: [i.quantity, i.passage, ...i.inputs].join("\n"),
        ownText: [i.quantity, i.passage].join("\n"),
        workPackageId: n.workPackageId,
      },
    ];
  });
  const balance: BalanceIn[] = powers.flatMap((p) =>
    p.workPackageId !== null && electrical(p.workPackageId)
      ? [{ ...p, workPackageId: p.workPackageId }]
      : [],
  );

  // The values of a current datasheet a person validated as a check input (made from a pair of
  // its comparison, R22): the latest version of each input, validated.
  const sheet = new Map(datasheets.map((d) => [d.id, d]));
  const fragments = await allIn([...sheet.keys()], (chunk, from, to) =>
    db
      .from("fragment")
      .select("id, document_id")
      .in("document_id", chunk)
      .order("id")
      .range(from, to),
  );
  const documentOf = new Map(fragments.map((f) => [f.id, f.document_id]));
  // The checks with an input citing a current datasheet, then the current input of each name of
  // those checks: kept only when it is validated and still cites a current datasheet.
  const cited = await allIn([...documentOf.keys()], (chunk, from, to) =>
    db.from("check_input").select("check_id").in("fragment_id", chunk).order("seq").range(from, to),
  );
  const checkIds = [...new Set(cited.map((i) => i.check_id))];
  const [inputs, checks] = await Promise.all([
    allIn(checkIds, (chunk, from, to) =>
      db
        .from("current_check_input")
        .select("id, check_id, name, label, seq, status, value, unit, fragment_id, passage")
        .in("check_id", chunk)
        .order("seq")
        .range(from, to),
    ),
    allIn(checkIds, (chunk, from, to) =>
      db
        .from("rule_check")
        .select("id, requirement_id")
        .in("id", chunk)
        .order("id")
        .range(from, to),
    ),
  ]);
  const requirementOf = new Map(checks.map((c) => [c.id, c.requirement_id]));
  const versions = await allIn([...new Set(requirementOf.values())], (chunk, from, to) =>
    db
      .from("requirement_version")
      .select("requirement_id, status, text, seq")
      .in("requirement_id", chunk)
      .order("seq")
      .range(from, to),
  );
  // The requirement's current version, read only when it is validated.
  const currentVersion = new Map(versions.map((v) => [v.requirement_id, v]));
  const requirementText = new Map(
    [...currentVersion].flatMap(([id, v]) => (v.status === "validated" ? [[id, v.text]] : [])),
  );
  const sheetPowers = new Map<string, PowerSource[]>();
  const sheetAside = new Map<string, number>();
  for (const i of inputs) {
    const kind = powerKind(i.unit);
    const documentId = i.fragment_id ? documentOf.get(i.fragment_id) : undefined;
    const d = documentId ? sheet.get(documentId) : undefined;
    if (i.status !== "validated" || !kind || !d || !i.fragment_id || !i.passage) continue;
    if (!i.value || !i.unit || !i.check_id || !i.id) continue;
    const requirement = requirementOf.get(i.check_id);
    const text = [requirement ? requirementText.get(requirement) : "", i.label ?? ""].join("\n");
    if (!namesElectricalPower(text, kind)) {
      sheetAside.set(d.entryId, (sheetAside.get(d.entryId) ?? 0) + 1);
      continue;
    }
    sheetPowers.set(d.entryId, [
      ...(sheetPowers.get(d.entryId) ?? []),
      {
        origin: "datasheet",
        id: i.id,
        documentId: d.id,
        document: d.label,
        fragmentId: i.fragment_id,
        passage: i.passage,
        value: i.value,
        unit: i.unit,
        kind,
        comparable: true,
      },
    ]);
  }

  const lineOf = new Map(lines.map((l) => [l.equipment_id, l]));
  // The powers set aside as not electrical, counted for the lines they would have been stated for.
  let notElectrical = 0;
  // A power balance is read when the reader reads a validated power of a current note of an
  // electrical power package: without one, nothing is looked for in it.
  const balanceRead = balance.length > 0;
  const others: EquipmentIn[] = equipment
    .filter((q) => !electrical(q.work_package_id))
    .map((q) => {
      const line = lineOf.get(q.id);
      // A note of its own package naming its tag, as the database reads a tag in a text. Its power
      // is compared only when its quantity and passage name this tag alone: never a subtotal's,
      // nor one its inputs only name.
      const key = tagKey(q.tag);
      const named = (p: { text: string; workPackageId: string | null }) =>
        p.workPackageId === q.work_package_id && textNamesTag(p.text, q.tag);
      const fromNotes = powers.filter(named).map((p) => {
        const own = pattern ? tagsIn(p.ownText, pattern) : [];
        return { ...p, comparable: own.length === 1 && own[0] === key };
      });
      notElectrical +=
        aside.filter(named).length +
        (line?.datasheet_entry_id ? (sheetAside.get(line.datasheet_entry_id) ?? 0) : 0);
      // Several powers of one dimension from one datasheet: which is this line's is not known.
      const sheetOwn = line?.datasheet_entry_id
        ? (sheetPowers.get(line.datasheet_entry_id) ?? [])
        : [];
      const fromSheet = sheetOwn.map((p) => ({
        ...p,
        comparable: sheetOwn.filter((o) => o.kind === p.kind).length === 1,
      }));
      return {
        id: q.id,
        tag: q.tag,
        designation: line?.designation ?? "",
        workPackageId: q.work_package_id,
        fireSafety: FIRE_SAFETY_TRADES.has(tradeOf.get(q.work_package_id) ?? ""),
        stated: [
          ...fromNotes.map(({ text: _text, ownText: _own, workPackageId: _wp, ...s }) => s),
          ...fromSheet,
        ],
      };
    })
    .sort((a, b) => a.tag.localeCompare(b.tag));
  return {
    external,
    packages: codes,
    pattern,
    reconciliation: reconcileLoads(
      others,
      equipment.map((q) => q.tag),
      balance,
      pattern,
      balanceRead,
      notElectrical,
    ),
  };
}

export type LoadsOverview = Awaited<ReturnType<typeof loadsOverview>>;
