import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { runCheck } from "@/lib/checks/run.server";
import { type AccessProject, accessProject, piece, TERM } from "./access-setup";
import { done, ductCheck, ok, projectWithAirVelocity } from "./checks-setup";
import { newUser, ownerSql, serviceClient } from "./helpers";
import { enterZones, smokeProject } from "./smoke-setup";

// Audit lot 5 (J3): what was recorded wrongly about a contract piece or a work package is
// corrected by an administrator or a change manager who reads every work package, each correction
// kept with its reason: a later index replaces a piece, a piece is detached from a work package,
// its kind is corrected, the trade of a work package is corrected. Fabricated texts.

const FORBIDDEN = "42501";
const NO_SENSE = "22023";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY = "23503";
const NOT_REPLACEABLE = "AR050";
const EXPOSURE = "AR032";
const BECOMES_COMMON = "AR117";
const SEPARATION = "AR002";
const INVENTORY_READ = "AR118";
const SMOKE_DELIVERABLE = "AR040";

const code = (r: { error: { code?: string } | null }) => r.error?.code;

let t: AccessProject;
beforeAll(async () => {
  t = await accessProject();
}, 120_000);

const inForce = async () =>
  ok(
    await t.owner.db.rpc("baseline_in_force", {
      p_project_id: t.projectId,
      p_effective_on: "9999-12-31",
    }),
  ).map((r) => r.document_id);

const reads = async (db: AccessProject["owner"]["db"], documentId: string) =>
  (ok(await db.from("document").select("id").eq("id", documentId)) as { id: string }[]).length ===
  1;

describe("a later index replaces a piece", () => {
  it("takes the earlier index out of the baseline, naming the piece that replaces it", async () => {
    const { owner, projectId, wp, docs } = t;
    const later = await piece(
      owner.db,
      projectId,
      "cctp",
      [wp.C],
      `Le ${TERM} du lot C, indice B.`,
    );
    const replace = (db: typeof owner.db, from: string, by: string) =>
      db.rpc("replace_piece", { p_document_id: from, p_by_document_id: by, p_reason: "Indice B" });

    // Not an account that only checks, nor a change manager limited to a work package, nor a
    // design office.
    expect(code(await replace(t.checker.db, docs.cctpC, later))).toBe(FORBIDDEN);
    expect(code(await replace(t.limited.db, docs.cctpC, later))).toBe(FORBIDDEN);
    expect(code(await replace(t.do1.db, docs.cctpC, later))).toBe(FORBIDDEN);
    // By a piece of the same kind, another one.
    expect(code(await replace(owner.db, docs.cctpC, docs.ccapA))).toBe(NO_SENSE);
    expect(code(await replace(owner.db, docs.cctpC, docs.cctpC))).toBe(NO_SENSE);

    done(await replace(owner.db, docs.cctpC, later));
    const now = await inForce();
    expect(now).not.toContain(docs.cctpC);
    expect(now).toContain(later);
    const row = ok(
      await owner.db
        .from("baseline_entry")
        .select("in_baseline, reason, superseded_by_document_id")
        .eq("document_id", docs.cctpC)
        .order("seq", { ascending: false })
        .limit(1)
        .single(),
    );
    expect(row).toEqual({
      in_baseline: false,
      reason: "Indice B",
      superseded_by_document_id: later,
    });
    const revision = ok(
      await owner.db
        .from("piece_revision")
        .select("revised_by_document_id")
        .eq("document_id", docs.cctpC)
        .single(),
    );
    expect(revision.revised_by_document_id).toBe(later);

    // Replaced once: not again, and a replaced piece replaces nothing.
    expect(code(await replace(owner.db, docs.cctpC, later))).toBe(NOT_REPLACEABLE);
    expect(code(await replace(owner.db, later, docs.cctpC))).toBe(NOT_REPLACEABLE);
    // The piece stays readable.
    expect(await reads(owner.db, docs.cctpC)).toBe(true);
  });

  it("recorded the wrong way round is undone by putting the piece back", async () => {
    const { owner, projectId } = t;
    const first = await piece(owner.db, projectId, "ccap", [], `Le ${TERM}, indice A.`);
    const second = await piece(owner.db, projectId, "ccap", [], `Le ${TERM}, indice B.`);
    const replace = (from: string, by: string) =>
      owner.db.rpc("replace_piece", {
        p_document_id: from,
        p_by_document_id: by,
        p_reason: "Nouvel indice",
      });
    // The later index was taken out in place of the earlier one.
    done(await replace(second, first));
    expect(code(await replace(first, second))).toBe(NOT_REPLACEABLE);

    // Put back into the baseline, it is a piece like any other again.
    done(
      await owner.db.rpc("record_baseline_entry", {
        p_document_id: second,
        p_in_baseline: true,
        p_effective_on: new Date().toISOString().slice(0, 10),
        p_reason: "Remplacement saisi a l'envers",
      }),
    );
    done(await replace(first, second));
    expect(code(await replace(second, first))).toBe(NOT_REPLACEABLE);
    const now = await inForce();
    expect(now).toContain(second);
    expect(now).not.toContain(first);
  });
});

describe("a piece is detached from a work package", () => {
  it("removes the link and the reading it gave, with a reason", async () => {
    const { owner, projectId, wp } = t;
    // Linked to A and B, held by one design office each, which was confirmed.
    const shared = await piece(owner.db, projectId, "cctp", [], `Le ${TERM} des lots A et B.`);
    for (const [packageId, partyId] of [
      [wp.A, t.parties.X],
      [wp.B, t.parties.Y],
    ] as const)
      done(
        await owner.db.rpc("link_document_work_package", {
          p_document_id: shared,
          p_work_package_id: packageId,
          p_confirm_external: true,
          p_confirmed_parties: [partyId],
        }),
      );
    const unlink = (db: typeof owner.db, packageId: string, reason: string, common = false) =>
      db.rpc("unlink_document_work_package", {
        p_document_id: shared,
        p_work_package_id: packageId,
        p_reason: reason,
        p_confirm_common: common,
      });
    expect(await reads(t.do1.db, shared)).toBe(true);
    expect(await reads(t.do2.db, shared)).toBe(true);

    expect(code(await unlink(t.checker.db, wp.B, "Erreur de lot"))).toBe(FORBIDDEN);
    expect(code(await unlink(t.limited.db, wp.A, "Erreur de lot"))).toBe(FORBIDDEN);
    expect(code(await unlink(t.do2.db, wp.B, "Erreur de lot"))).toBe(FORBIDDEN);
    expect(code(await unlink(owner.db, wp.B, "  "))).toBe(CHECK_VIOLATION);
    expect(code(await unlink(owner.db, wp.C, "Erreur de lot"))).toBe(FORBIDDEN);
    // The link itself is not deleted by hand, not even by the database owner's role.
    expect(() =>
      ownerSql(`delete from public.document_work_package where document_id = '${shared}'`),
    ).toThrow(/insert-only/);

    done(await unlink(owner.db, wp.B, "Erreur de lot"));
    expect(await reads(t.do2.db, shared)).toBe(false);
    expect(await reads(t.do1.db, shared)).toBe(true);
    expect(await reads(t.limited.db, shared)).toBe(true);

    // Its last work package: the piece would become common to every internal account.
    expect(code(await unlink(owner.db, wp.A, "Piece commune"))).toBe(BECOMES_COMMON);
    done(await unlink(owner.db, wp.A, "Piece commune", true));
    expect(await reads(t.do1.db, shared)).toBe(false);
    expect(await reads(t.limited.db, shared)).toBe(true);

    const kept = ok(
      await owner.db
        .from("document_work_package_unlink")
        .select("work_package_id, reason, left_common, author_id")
        .eq("document_id", shared)
        .order("seq"),
    );
    expect(kept).toEqual([
      {
        work_package_id: wp.B,
        reason: "Erreur de lot",
        left_common: false,
        author_id: owner.userId,
      },
      {
        work_package_id: wp.A,
        reason: "Piece commune",
        left_common: true,
        author_id: owner.userId,
      },
    ]);
    // What was detached is told to the accounts that read every work package only.
    for (const account of [t.limited, t.do1])
      expect(
        ok(
          await account.db
            .from("document_work_package_unlink")
            .select("id")
            .eq("document_id", shared),
        ),
      ).toEqual([]);
    // Linked again afterwards, as any piece.
    done(
      await owner.db.rpc("link_document_work_package", {
        p_document_id: shared,
        p_work_package_id: wp.C,
      }),
    );
  });

  it("takes the file with it, whatever the intake said of its work packages", async () => {
    const { owner, projectId, wp } = t;
    // A piece of packages A and C that came through an intake naming A.
    const staged = await piece(owner.db, projectId, "ccap", [], `Le ${TERM} des lots A et C.`);
    for (const packageId of [wp.A, wp.C])
      done(
        await owner.db.rpc("link_document_work_package", {
          p_document_id: staged,
          p_work_package_id: packageId,
        }),
      );
    const { storage_path: path, sha256 } = ok(
      await owner.db.from("document").select("storage_path, sha256").eq("id", staged).single(),
    );
    ok(
      await serviceClient()
        .from("intake_file")
        .insert({
          project_id: projectId,
          batch_id: randomUUID(),
          ordinal: 0,
          path: "lot-a/piece.pdf",
          file_name: "piece.pdf",
          sha256: sha256 as string,
          byte_size: 6,
          work_package_ids: [wp.A],
          created_by: owner.userId,
        })
        .select("id")
        .single(),
    );
    const readsFile = async (db: typeof owner.db) =>
      ok(await db.rpc("can_read_object", { p_name: path as string }));
    // The account limited to package A reads the piece and its file.
    expect(await reads(t.limited.db, staged)).toBe(true);
    expect(await readsFile(t.limited.db)).toBe(true);

    done(
      await owner.db.rpc("unlink_document_work_package", {
        p_document_id: staged,
        p_work_package_id: wp.A,
        p_reason: "Erreur de lot",
      }),
    );
    expect(await reads(t.limited.db, staged)).toBe(false);
    expect(await readsFile(t.limited.db)).toBe(false);
    expect(await readsFile(owner.db)).toBe(true);
  });

  it("does not hold back the deletion of its project", async () => {
    const owner = await newUser();
    const projectId = ok(
      await owner.db.from("project").insert({ name: "Deleted" }).select("id").single(),
    ).id;
    const packageId = ok(
      await owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "A",
        p_name: "Lot A",
        p_trade: "hvac",
      }),
    );
    const linked = await piece(owner.db, projectId, "cctp", [packageId], `Le ${TERM} du lot A.`);
    const detached = await piece(owner.db, projectId, "cctp", [packageId], `Le ${TERM} detache.`);
    done(
      await owner.db.rpc("unlink_document_work_package", {
        p_document_id: detached,
        p_work_package_id: packageId,
        p_reason: "Erreur de lot",
        p_confirm_common: true,
      }),
    );
    // A link alone is still not deleted.
    expect(() =>
      ownerSql(`delete from public.document_work_package where document_id = '${linked}'`),
    ).toThrow(/insert-only/);
    ownerSql(`delete from public.project where id = '${projectId}'`);
    expect(
      ownerSql(
        `select count(*) from public.document_work_package where document_id = '${linked}'`,
      ).trim(),
    ).toBe("0");
  });
});

describe("the kind of a piece is corrected", () => {
  const correct = (
    db: AccessProject["owner"]["db"],
    documentId: string,
    kind: "cctp" | "ccap" | "technical_note" | "other" | "dpgf" | "drawing",
    extra: { label?: string; reason?: string; confirm?: boolean; parties?: string[] } = {},
  ) =>
    db.rpc("correct_piece_kind", {
      p_document_id: documentId,
      p_kind: kind,
      p_kind_label: extra.label ?? "",
      p_reason: extra.reason ?? "Mal classee a l'import",
      ...(extra.confirm !== undefined && { p_confirm_external: extra.confirm }),
      ...(extra.parties && { p_confirmed_parties: extra.parties }),
    });

  it("moves between the kinds read as text, by the people who decide the links", async () => {
    const { owner, docs } = t;
    expect(code(await correct(t.checker.db, docs.cctpB, "technical_note"))).toBe(FORBIDDEN);
    expect(code(await correct(t.limited.db, docs.cctpA, "technical_note"))).toBe(FORBIDDEN);
    expect(code(await correct(t.do1.db, docs.cctpA, "technical_note"))).toBe(FORBIDDEN);
    // A drawing and a DPGF are read by their own readers: neither side of a correction.
    expect(code(await correct(owner.db, docs.drawingA, "cctp"))).toBe(NO_SENSE);
    expect(code(await correct(owner.db, docs.dpgfA, "cctp"))).toBe(NO_SENSE);
    expect(code(await correct(owner.db, docs.cctpB, "dpgf"))).toBe(NO_SENSE);
    expect(code(await correct(owner.db, docs.cctpB, "drawing"))).toBe(NO_SENSE);
    expect(code(await correct(owner.db, docs.cctpB, "cctp"))).toBe(NO_SENSE);
    expect(code(await correct(owner.db, docs.cctpB, "other"))).toBe(NO_SENSE);
    expect(code(await correct(owner.db, docs.cctpB, "technical_note", { reason: " " }))).toBe(
      CHECK_VIOLATION,
    );
    // Not by hand either.
    expect(() =>
      ownerSql(`update public.document set piece_kind = 'ccap' where id = '${docs.cctpB}'`),
    ).toThrow(/insert-only/);

    // A CCTP of package B becomes a CCAP: its design office no longer reads it.
    expect(await reads(t.do2.db, docs.cctpB)).toBe(true);
    done(await correct(owner.db, docs.cctpB, "ccap"));
    expect(await reads(t.do2.db, docs.cctpB)).toBe(false);
    done(await correct(owner.db, docs.cctpB, "other", { label: "Annexe", confirm: true }));
    const kept = ok(
      await owner.db
        .from("piece_kind_correction")
        .select("from_kind, to_kind, to_label, reason")
        .eq("document_id", docs.cctpB)
        .order("seq"),
    );
    expect(kept).toEqual([
      { from_kind: "cctp", to_kind: "ccap", to_label: null, reason: "Mal classee a l'import" },
      { from_kind: "ccap", to_kind: "other", to_label: "Annexe", reason: "Mal classee a l'import" },
    ]);
    expect(
      ok(
        await owner.db
          .from("document")
          .select("piece_kind, piece_kind_label")
          .eq("id", docs.cctpB)
          .single(),
      ),
    ).toEqual({ piece_kind: "other", piece_kind_label: "Annexe" });
  });

  it("asks for a confirmation when a design office would read the piece", async () => {
    const { owner, docs, parties } = t;
    // The CCAP of package A: design office DO1 holds A and does not read a CCAP.
    expect(await reads(t.do1.db, docs.ccapA)).toBe(false);
    const exposure = ok(
      await owner.db.rpc("kind_exposure", { p_document_id: docs.ccapA, p_kind: "technical_note" }),
    );
    expect(exposure.map((p) => p.party_id)).toEqual([parties.X]);
    // The parties are told to the people who decide the links only.
    for (const account of [t.checker, t.limited, t.do1])
      expect(
        ok(
          await account.db.rpc("kind_exposure", {
            p_document_id: docs.ccapA,
            p_kind: "technical_note",
          }),
        ),
      ).toEqual([]);

    expect(code(await correct(owner.db, docs.ccapA, "technical_note"))).toBe(EXPOSURE);
    // Confirmed for other parties than the ones that would read it: asked again.
    expect(
      code(
        await correct(owner.db, docs.ccapA, "technical_note", {
          confirm: true,
          parties: [parties.Y],
        }),
      ),
    ).toBe(EXPOSURE);
    expect(await reads(t.do1.db, docs.ccapA)).toBe(false);
    done(
      await correct(owner.db, docs.ccapA, "technical_note", {
        confirm: true,
        parties: [parties.X],
      }),
    );
    expect(await reads(t.do1.db, docs.ccapA)).toBe(true);
    expect(await reads(t.do2.db, docs.ccapA)).toBe(false);
  });

  it("asks again when a share recorded for a design office holds again", async () => {
    const { owner, projectId, parties } = t;
    // A note of no work package, shared by hand with design office DO2.
    const note = await piece(owner.db, projectId, "technical_note", [], `Note sur le ${TERM}.`);
    done(
      await owner.db.rpc("share_document", {
        p_document_id: note,
        p_party_id: parties.Y,
        p_action: "share",
      }),
    );
    expect(await reads(t.do2.db, note)).toBe(true);
    // As a CCAP it is shared with nobody, whatever was recorded.
    done(await correct(owner.db, note, "ccap"));
    expect(await reads(t.do2.db, note)).toBe(false);

    // Back to a kind that is shared: the share holds again, which is confirmed first.
    const exposure = ok(
      await owner.db.rpc("kind_exposure", { p_document_id: note, p_kind: "technical_note" }),
    );
    expect(exposure.map((p) => p.party_id)).toEqual([parties.Y]);
    expect(code(await correct(owner.db, note, "technical_note"))).toBe(EXPOSURE);
    expect(await reads(t.do2.db, note)).toBe(false);
    done(await correct(owner.db, note, "technical_note", { confirm: true, parties: [parties.Y] }));
    expect(await reads(t.do2.db, note)).toBe(true);
  });

  it("keeps the kind of a piece an order of precedence ranks by itself", async () => {
    const { owner, projectId, docs } = t;
    done(
      await owner.db.rpc("record_precedence_order", {
        p_project_id: projectId,
        p_ranks: [{ piece_kind: "cctp", document_id: docs.cctpCommon }, { piece_kind: "ccap" }],
      }),
    );
    expect(code(await correct(owner.db, docs.cctpCommon, "technical_note"))).toBe(FOREIGN_KEY);
  });
});

describe("the trade of a work package is corrected", () => {
  it("is recorded with its reason, by the people who decide the work packages", async () => {
    const { owner, wp } = t;
    const correct = (db: typeof owner.db, trade: "hvac" | "piping", reason = "Erreur de saisie") =>
      db.rpc("correct_work_package_trade", {
        p_work_package_id: wp.C,
        p_trade: trade,
        p_reason: reason,
      });
    expect(code(await correct(t.checker.db, "piping"))).toBe(FORBIDDEN);
    expect(code(await correct(t.limited.db, "piping"))).toBe(FORBIDDEN);
    expect(code(await correct(t.do1.db, "piping"))).toBe(FORBIDDEN);
    expect(code(await correct(owner.db, "piping", ""))).toBe(CHECK_VIOLATION);
    expect(code(await correct(owner.db, "hvac"))).toBe(NO_SENSE);
    expect(() =>
      ownerSql(`update public.work_package set trade = 'piping' where id = '${wp.C}'`),
    ).toThrow(/correct_work_package_trade/);
    // The name is still renamed as before.
    done(
      await owner.db.rpc("rename_work_package", { p_work_package_id: wp.C, p_name: "Lot C bis" }),
    );

    done(await correct(owner.db, "piping"));
    expect(
      ok(await owner.db.from("work_package").select("trade, name").eq("id", wp.C).single()),
    ).toEqual({ trade: "piping", name: "Lot C bis" });
    expect(
      ok(
        await owner.db
          .from("work_package_trade_change")
          .select("from_trade, to_trade, reason, author_id")
          .eq("work_package_id", wp.C),
      ),
    ).toEqual([
      {
        from_trade: "hvac",
        to_trade: "piping",
        reason: "Erreur de saisie",
        author_id: owner.userId,
      },
    ]);
  });

  it("into a fire safety trade masks the results its checks showed, and out of it takes another person", async () => {
    const owner = await newUser();
    const manager = await newUser();
    const { projectId, requirementId } = await projectWithAirVelocity(owner.db);
    const packageId = ok(
      await owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CVC",
        p_name: "Lot CVC",
        p_trade: "hvac",
      }),
    );
    done(
      await owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: manager.email,
        p_role: "change_manager",
      }),
    );
    done(
      await owner.db.rpc("set_work_package", {
        p_table: "requirement",
        p_row_id: requirementId,
        p_work_package_id: packageId,
      }),
    );
    const { checkId, deliverableId } = await ductCheck(owner.db, projectId, requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    // A contributor: not a project lead, so it corrects no trade.
    const contributor = await newUser();
    done(
      await owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: contributor.email,
        p_role: "producer",
      }),
    );
    const shown = async () =>
      ok(
        await owner.db
          .from("displayed_check_result")
          .select("rule, displayed_state")
          .eq("check_id", checkId)
          .eq("is_current", true)
          .single(),
      );
    const today = async () =>
      ok(await owner.db.rpc("checks_as_of", { p_project_id: projectId })).find(
        (c) => c.check_id === checkId,
      )?.state;
    const correct = (db: typeof owner.db, trade: "hvac" | "smoke_control") =>
      db.rpc("correct_work_package_trade", {
        p_work_package_id: packageId,
        p_trade: trade,
        p_reason: "Lot de desenfumage saisi en CVC",
      });
    expect(await shown()).toEqual({ rule: "duct_air_velocity_max", displayed_state: "satisfied" });

    // A project with smoke control has no check on a deliverable without work package.
    expect(code(await correct(owner.db, "smoke_control"))).toBe(SMOKE_DELIVERABLE);
    done(
      await owner.db.rpc("set_work_package", {
        p_table: "deliverable",
        p_row_id: deliverableId,
        p_work_package_id: packageId,
      }),
    );
    // Into a fire safety trade: the result its check showed is masked and to run again.
    done(await correct(owner.db, "smoke_control"));
    expect(await shown()).toEqual({
      rule: "duct_air_velocity_max",
      displayed_state: "not_shown_fire_safety",
    });
    expect(await today()).toBe("to_revalidate");

    // Out of it: the mark the package gave is lifted, which is not for the account that set up
    // or ran a check of the package.
    expect(code(await correct(owner.db, "hvac"))).toBe(SEPARATION);
    // Nor for a contributor, who corrects no trade: every project lead holds the change manager
    // role that lifts the mark.
    expect(code(await correct(contributor.db, "hvac"))).toBe(FORBIDDEN);
    done(await correct(manager.db, "hvac"));
    expect(await shown()).toEqual({ rule: "duct_air_velocity_max", displayed_state: "satisfied" });
  }, 180_000);

  it("is refused once an inventory was read under the trade", async () => {
    const s = await smokeProject();
    await enterZones(s.owner.db, s.docs.note);
    expect(
      code(
        await s.owner.db.rpc("correct_work_package_trade", {
          p_work_package_id: s.wp.DES,
          p_trade: "hvac",
          p_reason: "Erreur de saisie",
        }),
      ),
    ).toBe(INVENTORY_READ);
    // The other work package of the project, without inventory, is corrected.
    done(
      await s.owner.db.rpc("correct_work_package_trade", {
        p_work_package_id: s.wp.CVC,
        p_trade: "piping",
        p_reason: "Erreur de saisie",
      }),
    );
  }, 120_000);
});
