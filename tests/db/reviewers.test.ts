import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { findSavedMapping, saveMapping } from "@/lib/comments/mapping.server";
import { previewSheets } from "@/lib/comments/xlsx";
import { awaitedReturns } from "@/lib/late-returns/build";
import { missingFor, readReviewersOfReturns } from "@/lib/late-returns/late-returns.server";
import { readRefusals } from "@/lib/refusals/refusals.server";
import { readEntry, readRegister } from "@/lib/register/register.server";
import { keptByReviewer, NOT_RECORDED } from "@/lib/reviewers/reviewers";
import {
  entryReviewerKeys,
  readFileReviewers,
  readReviewers,
} from "@/lib/reviewers/reviewers.server";
import { addExternal } from "./access-setup";
import { newUser, storedAt } from "./helpers";
import { deposit, must, newEntry, registerTeam, stateOf, TODAY } from "./register-setup";

// R99: the reviewer of each returned file. Each file names its reviewer; each reviewer has its own
// table of codes; a code unknown to the reviewer of its file is not mapped, never read through
// another reviewer's table or the project's. Labels are invented.

type Team = Awaited<ReturnType<typeof registerTeam>>;
type Account = Awaited<ReturnType<typeof newUser>>;
let t: Team & { producer: Account; office: Account; A: string; pm: string; ct: string };

const LABEL_TAKEN = "AR223";
const NOT_OFFERED = "AR224";
const OTHER_REVIEWER = "AR225";
const REFUSED = "42501";

const keep = (
  db: Account["db"],
  label: string,
  kind: "project_manager" | "technical_inspector" | "architect",
  extra: { id?: string; expected?: boolean; withdrawn?: boolean; project?: string } = {},
) =>
  db.rpc("keep_reviewer", {
    p_project_id: extra.project ?? t.projectId,
    p_reviewer_id: (extra.id ?? null) as string,
    p_label: label,
    p_kind: kind,
    p_expected: extra.expected ?? false,
    p_withdrawn: extra.withdrawn ?? false,
  });

/** One file returned for an index, named for a reviewer in the same transaction. */
async function returned(
  db: Account["db"],
  code: string,
  index: string,
  reviewCode: string | null,
  /** A remark's text, or its text and the document code it names. */
  remarks: (string | [string, string])[],
  reviewerId: string | null,
) {
  return db.rpc("import_review_return", {
    p_project_id: t.projectId,
    p_file_name: `visa-${randomUUID()}.xlsx`,
    ...storedAt(t.projectId),
    p_source_entry_count: remarks.length,
    p_skipped_entries: [],
    p_comments: remarks.map((remark, i) => ({
      ordinal: i + 1,
      anchor: { kind: "cell", sheet: "Visa", cell: `C${i + 3}` },
      original_text: typeof remark === "string" ? remark : remark[0],
      reviewed_document: typeof remark === "string" ? null : remark[1],
    })),
    p_document_code: code,
    p_revision: index,
    p_review_code: reviewCode ?? undefined,
    p_returned_on: TODAY,
    p_type: "review_sheet",
    p_reviewer_id: reviewerId ?? undefined,
  });
}

const mapCode = (code: string, meaning: "accepted" | "resubmit" | "refused", reviewer?: string) =>
  must(
    t.owner.db
      .from("review_code_meaning")
      .insert({ project_id: t.projectId, code, meaning, reviewer_id: reviewer ?? null })
      .select("id"),
  );

async function ours(code: string) {
  const id = await newEntry(t.owner.db, t.projectId, code, {
    kind: "drawing",
    work_package_id: t.A,
  });
  await deposit(t, id, "A");
  return id;
}

beforeAll(async () => {
  const team = await registerTeam();
  const [producer, office] = await Promise.all([newUser(), newUser()]);
  await must(
    team.owner.db.rpc("grant_role", {
      p_project_id: team.projectId,
      p_email: producer.email,
      p_role: "producer",
    }),
  );
  const A = await must(
    team.owner.db.rpc("create_work_package", {
      p_project_id: team.projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
  const X = await must(
    team.owner.db.rpc("create_party", { p_project_id: team.projectId, p_name: "BE Exemple" }),
  );
  await addExternal(team.owner.db, X, office.email, [A]);
  t = { ...team, producer, office, A, pm: "", ct: "" };
  t.pm = await must(keep(team.owner.db, "MOE Exemple", "project_manager", { expected: true }));
  t.ct = await must(keep(team.owner.db, "Bureau de contrôle Exemple", "technical_inspector"));
  // The project's own table (files whose reviewer is not recorded) and each reviewer's.
  await mapCode("VSO", "accepted");
  await mapCode("B", "resubmit", t.pm);
  await mapCode("B", "accepted", t.ct);
}, 300_000);

describe("the list of reviewers", () => {
  it("is kept by an administrator or a change manager, one current label each", async () => {
    expect((await keep(t.owner.db, "moe exemple", "architect")).error?.code).toBe(LABEL_TAKEN);
    expect((await keep(t.producer.db, "Architecte Exemple", "architect")).error?.code).toBe(
      REFUSED,
    );
    expect((await keep(t.outsider.db, "Architecte Exemple", "architect")).error?.code).toBe(
      REFUSED,
    );
    // Withdrawn and expected at once is refused; withdrawn frees nothing of its files.
    expect(
      (await keep(t.owner.db, "Architecte", "architect", { expected: true, withdrawn: true })).error
        ?.code,
    ).toBe("22023");
    const list = await readReviewers(t.owner.db, t.projectId);
    expect(list.map((r) => [r.label, r.kind, r.expected])).toEqual([
      ["Bureau de contrôle Exemple", "technical_inspector", false],
      ["MOE Exemple", "project_manager", true],
    ]);
    // An external design office reads no reviewer.
    expect(await readReviewers(t.office.db, t.projectId)).toEqual([]);
  });
});

describe("the reviewer of each returned file", () => {
  it("keeps each reviewer's code and meaning for two files of one index", async () => {
    const entry = await ours("RV-1");
    const pmFile = await must(returned(t.owner.db, "RV-1", "A", "B", ["Reprendre."], t.pm));
    const ctFile = await must(returned(t.producer.db, "RV-1", "A", "B", ["Noter."], t.ct));
    const read = await readEntry(t.owner.db, entry);
    expect(read?.returns.map((r) => [r.documentId, r.code, r.reviewerId, r.meaning])).toEqual([
      [pmFile, "B", t.pm, "resubmit"],
      [ctFile, "B", t.ct, "accepted"],
    ]);
    // The file received last decides, read through its own reviewer's table.
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      return_document_id: ctFile,
      return_reviewer_id: t.ct,
      latest_reviewer_id: t.ct,
      derived_reason: "accepted",
    });
  });

  it("lists a code unknown to the file's reviewer as not mapped, never read elsewhere", async () => {
    const entry = await ours("RV-2");
    // VSO is mapped in the project's table only: for the inspector's file it is not mapped.
    await must(returned(t.owner.db, "RV-2", "A", "VSO", [], t.ct));
    expect(await stateOf(t.owner.db, entry)).toMatchObject({
      step: "code",
      return_reviewer_id: t.ct,
      derived_reason: "code_not_mapped",
    });
    // A file whose reviewer is not recorded reads the project's table.
    const other = await ours("RV-3");
    await must(returned(t.owner.db, "RV-3", "A", "VSO", [], null));
    expect(await stateOf(t.owner.db, other)).toMatchObject({
      step: "done",
      return_reviewer_id: null,
      derived_reason: "accepted",
    });
    // The project's table started for the inspector: VSO now reads for its file, as its own row.
    expect(await must(t.owner.db.rpc("start_reviewer_codes", { p_reviewer_id: t.ct }))).toBe(1);
    expect(await stateOf(t.owner.db, entry)).toMatchObject({ derived_reason: "accepted" });
    expect(
      (await t.producer.db.rpc("start_reviewer_codes", { p_reviewer_id: t.pm })).error?.code,
    ).toBe(REFUSED);
  });

  it("is changed afterwards only by who keeps the reviewers, the same one recording nothing", async () => {
    await ours("RV-4");
    const file = await must(returned(t.producer.db, "RV-4", "A", "B", [], null));
    expect(
      (await t.producer.db.rpc("name_file_reviewer", { p_document_id: file, p_reviewer_id: t.pm }))
        .error?.code,
    ).toBe(REFUSED);
    const first = await must(
      t.owner.db.rpc("name_file_reviewer", { p_document_id: file, p_reviewer_id: t.pm }),
    );
    expect(
      await must(
        t.owner.db.rpc("name_file_reviewer", { p_document_id: file, p_reviewer_id: t.pm }),
      ),
    ).toBe(first);
    const rows = await must(
      t.owner.db.from("review_file_reviewer").select("reviewer_id").eq("document_id", file),
    );
    expect(rows.map((r) => r.reviewer_id)).toEqual([t.pm]);
    // Put back to "not recorded".
    await must(
      t.owner.db.rpc("name_file_reviewer", {
        p_document_id: file,
        p_reviewer_id: null as unknown as string,
      }),
    );
    const files = await readFileReviewers(t.owner.db, t.projectId);
    expect(files.ofFile.get(file)).toBe(NOT_RECORDED);
    // An importer attaching such a file again cannot name a reviewer over that decision.
    await ours("RV-4b");
    const second = await must(
      returned(t.producer.db, "RV-4", "A", "B", [["Voir le plan.", "RV-4b"]], null),
    );
    for (const id of [t.pm, null])
      await must(
        t.owner.db.rpc("name_file_reviewer", {
          p_document_id: second,
          p_reviewer_id: id as unknown as string,
        }),
      );
    const over = await t.producer.db.rpc("attach_review_return", {
      p_document_id: second,
      p_document_code: "RV-4b",
      p_revision: "A",
      p_review_code: "B",
      p_returned_on: TODAY,
      p_reviewer_id: t.pm,
    });
    expect(over.error?.code).toBe(OTHER_REVIEWER);
    expect((await readFileReviewers(t.owner.db, t.projectId)).ofFile.get(second)).toBe(
      NOT_RECORDED,
    );
  });

  it("refuses a withdrawn reviewer, one of another project, and a second reviewer at re-attach", async () => {
    const withdrawn = await must(keep(t.owner.db, "Architecte retiré", "architect"));
    await must(
      keep(t.owner.db, "Architecte retiré", "architect", { id: withdrawn, withdrawn: true }),
    );
    await ours("RV-5");
    expect((await returned(t.owner.db, "RV-5", "A", "B", [], withdrawn)).error?.code).toBe(
      NOT_OFFERED,
    );
    const elsewhere = await must(
      t.owner.db.from("project").insert({ name: "Autre" }).select("id").single(),
    );
    const foreign = await must(
      keep(t.owner.db, "MOE ailleurs", "project_manager", { project: elsewhere.id }),
    );
    expect((await returned(t.owner.db, "RV-5", "A", "B", [], foreign)).error?.code).toBe(
      NOT_OFFERED,
    );
    // A file of the inspector attached to another document's index under the project manager.
    await ours("RV-6");
    const file = await must(
      returned(t.owner.db, "RV-5", "A", "B", [["Voir le plan.", "RV-6"]], t.ct),
    );
    const again = await t.owner.db.rpc("attach_review_return", {
      p_document_id: file,
      p_document_code: "RV-6",
      p_revision: "A",
      p_review_code: "B",
      p_returned_on: TODAY,
      p_reviewer_id: t.pm,
    });
    expect(again.error?.code).toBe(OTHER_REVIEWER);
    const rows = await must(
      t.owner.db.from("review_file_reviewer").select("reviewer_id").eq("document_id", file),
    );
    expect(rows.map((r) => r.reviewer_id)).toEqual([t.ct]);
  });
});

describe("the reviewer proposed from a saved sheet mapping", () => {
  it("is the one reviewer whose mappings fit, a mapping saved with none standing against nobody", async () => {
    const workbook = new ExcelJS.Workbook();
    const ws = workbook.addWorksheet("Visa");
    ws.addRow(["N°", "Document", "Observation"]);
    ws.addRow([1, "RV-M", "Débit à justifier."]);
    const sheets = await previewSheets(new Uint8Array(await workbook.xlsx.writeBuffer()));
    const sheet = sheets[0];
    if (!sheet) throw new Error("no sheet");
    const used = (reviewerId?: string) => ({
      sheet: "Visa",
      mapping: {
        comment: "C",
        reviewedDocument: "B",
        itemMark: null,
        author: null,
        workPackage: null,
        dueDate: null,
      },
      codeCell: null,
      ...(reviewerId && { reviewerId }),
    });
    const project = await must(
      t.owner.db.from("project").insert({ name: "Mappings" }).select("id").single(),
    );
    const pm = await must(
      keep(t.owner.db, "MOE mapping", "project_manager", { project: project.id }),
    );
    const ct = await must(
      keep(t.owner.db, "CT mapping", "technical_inspector", { project: project.id }),
    );
    // Saved before reviewers existed, then for the project manager: the project manager is proposed.
    await saveMapping(t.owner.db, project.id, sheet, used());
    await saveMapping(t.owner.db, project.id, sheet, used(pm));
    expect((await findSavedMapping(t.owner.db, project.id, sheets))?.reviewerId).toBe(pm);
    // A mapping saved again with none still proposes the project manager.
    await saveMapping(t.owner.db, project.id, sheet, used());
    expect((await findSavedMapping(t.owner.db, project.id, sheets))?.reviewerId).toBe(pm);
    // The inspector's mapping fits the same layout: nobody is proposed.
    await saveMapping(t.owner.db, project.id, sheet, used(ct));
    expect((await findSavedMapping(t.owner.db, project.id, sheets))?.reviewerId).toBeUndefined();
  });
});

describe("filters by reviewer", () => {
  it("keep the rows of that reviewer only, in the register, the remarks and the refusals", async () => {
    const entry = await ours("RV-7");
    const pmFile = await must(returned(t.owner.db, "RV-7", "A", "B", ["Avis MOE."], t.pm));
    const ctFile = await must(returned(t.owner.db, "RV-7", "A", "B", ["Avis BC."], t.ct));
    const lone = await ours("RV-8");
    await must(returned(t.owner.db, "RV-8", "A", "B", ["Sans viseur."], null));
    const rows = await readRegister(t.owner.db, t.projectId);
    const keys = await entryReviewerKeys(t.owner.db, t.projectId, rows);
    const kept = (filter: string) =>
      rows.filter((r) => keptByReviewer(keys[r.entryId], filter)).map((r) => r.code);
    expect(kept(t.pm)).toContain("RV-7");
    expect(kept(t.pm)).not.toContain("RV-8");
    expect(kept(NOT_RECORDED)).toContain("RV-8");
    expect(kept(NOT_RECORDED)).not.toContain("RV-7");
    void lone;
    void entry;
    // Remarks: each by its file's reviewer.
    const files = await readFileReviewers(t.owner.db, t.projectId);
    expect(files.ofFile.get(pmFile)).toBe(t.pm);
    expect(files.ofFile.get(ctFile)).toBe(t.ct);
    // Refusals: a refused remark carries its file's reviewer.
    const ctRemark = await must(
      t.owner.db.from("comment").select("id").eq("document_id", ctFile).single(),
    );
    await must(
      t.owner.db.rpc("sort_remarks", { p_comment_ids: [ctRemark.id], p_action: "reply_only" }),
    );
    await must(
      t.owner.db.rpc("refuse_remark", {
        p_comment_id: ctRemark.id,
        p_cause: "other",
        p_note: "Test.",
      }),
    );
    const refusals = await readRefusals(t.owner.db, t.projectId);
    const refused = refusals.find((r) => r.remark?.documentId === ctFile);
    expect(refused?.reviewerKey).toBe(t.ct);
    expect(refusals.filter((r) => keptByReviewer(r.reviewerKey, t.pm))).toEqual([]);
    // An external design office reads no reviewer of any file.
    const external = await t.office.db
      .from("review_file_reviewer_state")
      .select("document_id")
      .eq("project_id", t.projectId);
    expect(external.data ?? []).toEqual([]);
  });
});

describe("R95 names the expected reviewers that have not returned", () => {
  it("keeps an index returned by the inspector awaited from the project manager", async () => {
    await ours("RV-9");
    await must(returned(t.owner.db, "RV-9", "A", "B", [], t.ct));
    const awaited = async () =>
      awaitedReturns(
        (await readRegister(t.owner.db, t.projectId)).map((r) => ({
          ...r,
          reviewDays: null,
          reviewLevel: "none" as const,
        })),
        missingFor(await readReviewersOfReturns(t.owner.db, t.projectId)),
      ).find((a) => a.code === "RV-9");
    expect((await awaited())?.missing).toEqual(["MOE Exemple"]);
    // Returned by the project manager too: no longer awaited.
    await must(returned(t.owner.db, "RV-9", "A", "B", [], t.pm));
    expect(await awaited()).toBeUndefined();
  });
});
