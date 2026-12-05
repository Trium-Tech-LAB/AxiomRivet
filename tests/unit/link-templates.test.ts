import { describe, expect, it } from "vitest";
import { proposeTemplateLinks } from "@/lib/links/templates";

// R12a: the template of a deliverable type proposes its usual links; a person confirms each.

const e = (
  id: string,
  kind: "calculation_note" | "drawing" | "datasheet" | "other",
  wp: string | null = "A",
) => ({
  id,
  kind,
  workPackageId: wp,
});

describe("template links", () => {
  const note = e("note", "calculation_note");
  const entries = [
    note,
    e("schematic", "drawing"),
    e("plan", "drawing"),
    e("ahu", "datasheet"),
    e("other-package", "drawing", "B"),
    e("common", "drawing", null),
    e("misc", "other"),
  ];

  it("proposes a calculation note's drawings and datasheets in its work package", () => {
    expect(proposeTemplateLinks(note, entries, [])).toEqual([
      { fromId: "note", toId: "schematic", kind: "sizes" },
      { fromId: "note", toId: "plan", kind: "sizes" },
      { fromId: "note", toId: "ahu", kind: "specifies_equipment_of" },
    ]);
  });

  it("leaves out links already made, and proposes nothing for a type without a template", () => {
    expect(
      proposeTemplateLinks(note, entries, [
        { fromId: "note", toId: "plan", kind: "sizes" },
        { fromId: "note", toId: "ahu", kind: "refers_to" },
      ]).map((p) => p.toId),
    ).toEqual(["schematic", "ahu"]);
    expect(proposeTemplateLinks(e("schematic", "drawing"), entries, [])).toEqual([]);
  });
});
