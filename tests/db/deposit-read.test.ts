import { beforeAll, describe, expect, it } from "vitest";
import { readDepositFile } from "@/lib/execution/import.server";
import { readExchanges } from "@/lib/office/office.server";
import { readSource } from "@/lib/source/read.server";
import { NOTE_DOCX, NOTE_PDF } from "../fixtures/calc-notes";
import { addExternal } from "./access-setup";
import { depositFile, fixtureBytes, readAndSettle } from "./deposit-setup";
import { newUser, ownerSql } from "./helpers";
import { event, must, newEntry, registerTeam } from "./register-setup";

// Audit of 1.2, bug 2: a calculation note the design office deposits is verified only once the
// bytes of its latest deposit at that index are read and its inventory settled; a deposit made
// again under the same index after a return is unread until its own bytes are read.

const NOTE_UNSETTLED = "AR070";

let t: Awaited<ReturnType<typeof registerTeam>> & {
  office: Awaited<ReturnType<typeof newUser>>;
  note: string;
  other: string;
};

const deposit = (entryId: string, index: string, name: string) =>
  must(depositFile(t.office.db, t.projectId, entryId, index, name, fixtureBytes(name)));

const exchange = async (entryId: string) =>
  (await readExchanges(t.owner.db, [entryId], true)).get(entryId)?.files ?? [];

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
  const note = await newEntry(team.owner.db, team.projectId, "NDC-RD-01", {
    work_package_id: wp,
    kind: "calculation_note",
  });
  const other = await newEntry(team.owner.db, team.projectId, "NDC-RD-02", {
    kind: "calculation_note",
    work_package_id: wp,
  });
  for (const id of [note, other])
    await must(team.owner.db.rpc("assign_register_entry", { p_entry_id: id, p_party_id: party }));
  await addExternal(team.owner.db, party, office.email, [wp]);
  t = { ...team, office, note, other };
}, 120_000);

describe("a deposited calculation note", () => {
  it("is verified only once its latest deposit is read and settled", async () => {
    const first = await deposit(t.note, "A", NOTE_PDF.file);
    expect((await exchange(t.note)).map((f) => [f.read, f.canRead])).toEqual([[false, true]]);
    expect((await event(t.checker.db, t.note, "verified")).error?.code).toBe(NOTE_UNSETTLED);
    // Only a producer or a lead imports: an approver's read is refused before anything is stored.
    expect((await readDepositFile(t.approver.db, first)).ok).toBe(false);
    expect((await exchange(t.note))[0]?.read).toBe(false);
    const firstNote = await readAndSettle(t.owner.db, t.checker.db, first);
    expect((await exchange(t.note))[0]?.read).toBe(true);
    // Audit lot 4: the note of an index, for the register's guards, is the file last deposited.
    const noteOfIndex = () => ownerSql(`select public.index_note_documents('${t.note}', 'A')`);
    expect(noteOfIndex()).toBe(firstNote);

    // Returned, then deposited again under the same index with other bytes: unread again.
    await must(
      t.checker.db.rpc("return_index", {
        p_entry_id: t.note,
        p_kind: "verification_returned",
        p_reason: "Bilan à reprendre",
        p_remarks: ["Le débit du local 104 manque."],
      }),
    );
    const second = await deposit(t.note, "A", NOTE_DOCX.file);
    expect((await exchange(t.note)).map((f) => f.read)).toEqual([true, false]);
    expect((await event(t.checker.db, t.note, "verified")).error?.code).toBe(NOTE_UNSETTLED);
    const secondNote = await readAndSettle(t.owner.db, t.checker.db, second);
    expect(noteOfIndex()).toBe(secondNote);
    expect((await event(t.checker.db, t.note, "verified")).error).toBeNull();
  });

  it("refuses bytes already read for another entry or index, with their own reason", async () => {
    const same = await deposit(t.other, "A", NOTE_PDF.file);
    expect(await readDepositFile(t.owner.db, same)).toEqual({
      ok: false,
      error: "depositSameAsEarlier",
    });
    expect((await event(t.checker.db, t.other, "verified")).error?.code).toBe(NOTE_UNSETTLED);
  });

  it("opens in the source viewer for those who read the deposit, never for others", async () => {
    const [file] = await exchange(t.note);
    if (!file) throw new Error("no deposit");
    // Audit of 1.2: a deposit was a download link only.
    for (const reader of [t.owner.db, t.checker.db, t.office.db]) {
      const view = await readSource(reader, { indexFileId: file.id });
      expect(view?.kind).toBe("pdf");
      expect(view?.fileName).toBe(NOTE_PDF.file);
    }
    expect(await readSource(t.outsider.db, { indexFileId: file.id })).toBeNull();
  });
});
