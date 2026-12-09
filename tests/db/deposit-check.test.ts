// R102: when an index is marked deposited, its files are read against the register entry's code
// and index; each difference is listed and the deposit is never refused for it. The transmittal
// slip lists the deposited indices a person selects.
import { PDFDocument, StandardFonts } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { readDepositedIndices, readFormCheck } from "@/lib/deposit-check/deposit-check.server";
import { recordIndexWithFile } from "@/lib/execution/import.server";
import { outcome } from "@/lib/workflow/workflow";
import { addExternal } from "./access-setup";
import { depositFile, fixtureBytes } from "./deposit-setup";
import { newUser } from "./helpers";
import { event, must, newEntry, registerTeam, TODAY } from "./register-setup";

/** A one-page drawing whose title block states this text (fabricated in the test). */
async function drawing(titleBlock: string) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([842, 595]).drawText(titleBlock, { x: 500, y: 60, size: 10, font });
  return new Uint8Array(await pdf.save());
}

let t: Awaited<ReturnType<typeof registerTeam>> & {
  office: Awaited<ReturnType<typeof newUser>>;
  wp: string;
  party: string;
};

beforeAll(async () => {
  const team = await registerTeam();
  const office = await newUser();
  const wp = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const party = await must(
    team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: "BE Exemple" }),
  );
  await addExternal(team.owner.db, party, office.email, [wp]);
  t = { ...team, office, wp, party };
}, 120_000);

/** Verified, approved, then deposited: the deposit's own answer. */
async function approveAndDeposit(entryId: string) {
  await must(event(t.checker.db, entryId, "verified"));
  await must(event(t.approver.db, entryId, "approved"));
  return event(t.owner.db, entryId, "deposited", { on: TODAY });
}

describe("the form check of a deposited index", () => {
  it("lists a title block that carries another index, and the deposit still succeeds", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "CVC-PLN-201", {
      kind: "drawing",
      work_package_id: t.wp,
    });
    const file = {
      name: "CVC-PLN-201_IndA.pdf",
      type: "application/pdf",
      bytes: await drawing("Plan de principe CVC-PLN-201 IND B 2026-11-02"),
    };
    await expect(
      recordIndexWithFile(t.owner.db, t.projectId, file, { entryId, index: "A" }, async () =>
        outcome((await event(t.owner.db, entryId, "drafted", { index: "A" })).error),
      ),
    ).resolves.toEqual({ ok: true });
    expect((await approveAndDeposit(entryId)).error).toBeNull();

    const check = await readFormCheck(t.owner.db, entryId, "A");
    expect(check).toMatchObject({ code: "CVC-PLN-201", index: "A", files: 1, unchecked: 0 });
    // The file name agrees with the register; the title block does not.
    expect(check?.findings).toEqual([
      expect.objectContaining({
        kind: "indexDiffers",
        source: "titleBlock",
        fileName: "CVC-PLN-201_IndA.pdf",
        found: "B",
      }),
    ]);
  });

  it("lists a scanned file of the design office as not read", async () => {
    const entryId = await newEntry(t.owner.db, t.projectId, "CVC-PLN-202", {
      kind: "drawing",
      work_package_id: t.wp,
    });
    await must(
      t.owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: t.party }),
    );
    await must(
      depositFile(
        t.office.db,
        t.projectId,
        entryId,
        "A",
        "CVC-PLN-202_IndA.pdf",
        fixtureBytes("scan.pdf"),
      ),
    );
    expect((await approveAndDeposit(entryId)).error).toBeNull();

    const check = await readFormCheck(t.owner.db, entryId, "A");
    expect(check?.files).toBe(1);
    expect(check?.findings).toEqual([
      { kind: "notRead", documentId: expect.any(String), fileName: "CVC-PLN-202_IndA.pdf" },
    ]);
  });

  it("is read by no one outside the project", async () => {
    const [first] = await readDepositedIndices(t.owner.db, t.projectId);
    expect(first).toBeDefined();
    expect(await readFormCheck(t.outsider.db, first?.entryId ?? "", "A")).toBeNull();
    expect(await readDepositedIndices(t.outsider.db, t.projectId)).toEqual([]);
  });

  it("offers every deposited index for the slip, with its date and files", async () => {
    const rows = await readDepositedIndices(t.owner.db, t.projectId);
    expect(rows.map((r) => [r.code, r.index, r.depositedOn, r.files]).sort()).toEqual([
      ["CVC-PLN-201", "A", TODAY, 1],
      ["CVC-PLN-202", "A", TODAY, 1],
    ]);
  });
});
