import { beforeAll, describe, expect, it } from "vitest";
import { type AccessProject, accessProject } from "./access-setup";
import { type Db, digest, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R141: the decisions and actions of site meetings. The model proposes from one fragment of dated
// minutes; only a person validates, corrects or rejects; every citation is an exact passage of the
// decision's own minutes; a decision is read whole by an internal account that reads its minutes,
// never by a design office; the follow-up (status, due date) is recorded on a validated decision.

const RULE = "AR261";
const DENIED = "42501";
const CHECK = "23514";

const MINUTES_A =
  "Point 3 : la CTA-01 sera remplacee par un modele a recuperation, decision de la maitrise d'oeuvre.";
const MINUTES_A_ACTION =
  "Point 4 : le lot A transmet la note de calcul des debits avant la reunion 13.";
const MINUTES_B = "Point 7 : le lot B reprend le calorifuge des reseaux de chauffage en sous-sol.";

let p: AccessProject;
const ids: Record<string, string> = {};

async function minutes(
  owner: Db,
  projectId: string,
  texts: string[],
  packages: string[],
  meetingOn: string | null,
) {
  const sha = digest();
  const path = `${projectId}/${sha}`;
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(path, new Blob(["fabricated minutes"]), { contentType: "application/pdf" });
  if (upload.error) throw upload.error;
  const documentId = await must(
    owner.rpc("import_site_minutes", {
      p_project_id: projectId,
      p_file_name: `minutes-${sha.slice(0, 6)}.pdf`,
      p_sha256: sha,
      p_storage_path: path,
      p_fragments: texts.map((text, ordinal) => ({
        ordinal,
        section_path: [],
        article: null,
        page: 1,
        text,
      })),
      p_meeting_number: "12",
      p_meeting_on: meetingOn ?? undefined,
      p_work_package_ids: packages,
    }),
  );
  const fragments = await must(
    owner.from("fragment").select("id, text").eq("document_id", documentId).order("ordinal"),
  );
  return { documentId, fragments: fragments.map((f) => f.id) };
}

const propose = (db: Db, fragmentId: string, text: string, passage: string, kind = "decision") =>
  db.rpc("propose_site_decision", {
    p_fragment_id: fragmentId,
    p_kind: kind as "decision" | "action",
    p_text: text,
    p_passage: passage,
    p_model: "test-model",
    p_prompt_version: "sitedecision-1",
  });

beforeAll(async () => {
  p = await accessProject();
  const a = await minutes(
    p.owner.db,
    p.projectId,
    [MINUTES_A, MINUTES_A_ACTION],
    [p.wp.A],
    "2026-11-20",
  );
  const b = await minutes(p.owner.db, p.projectId, [MINUTES_B], [p.wp.B], "2026-11-27");
  const undated = await minutes(p.owner.db, p.projectId, [MINUTES_B], [], null);
  ids.minutesA = a.documentId;
  ids.fragmentA = a.fragments[0] as string;
  ids.fragmentAction = a.fragments[1] as string;
  ids.minutesB = b.documentId;
  ids.fragmentB = b.fragments[0] as string;
  ids.fragmentUndated = undated.fragments[0] as string;
});

describe("a proposal of the model", () => {
  it("is recorded as proposed, with its exact passage of dated minutes", async () => {
    const id = await must(
      propose(
        p.owner.db,
        ids.fragmentA as string,
        "Remplacer la CTA-01 par un modele a recuperation.",
        "la CTA-01 sera remplacee par un modele a recuperation",
      ),
    );
    ids.proposedA = id;
    const row = await must(
      p.owner.db
        .from("site_decision_version")
        .select("review, origin, model, kind")
        .eq("id", id)
        .single(),
    );
    expect(row).toEqual({
      review: "proposed",
      origin: "llm",
      model: "test-model",
      kind: "decision",
    });
  });

  it("is refused from undated minutes, from a piece that is not minutes, or without its passage", async () => {
    const undated = await propose(
      p.owner.db,
      ids.fragmentUndated as string,
      "Reprendre le calorifuge.",
      "le lot B reprend le calorifuge",
    );
    expect(undated.error?.code).toBe(RULE);
    const cctp = await must(
      p.owner.db.from("fragment").select("id").eq("document_id", p.docs.cctpA).single(),
    );
    const notMinutes = await propose(p.owner.db, cctp.id, "Fixer les gaines.", "fixe les gaines");
    expect(notMinutes.error?.code).toBe(RULE);
    const invented = await propose(
      p.owner.db,
      ids.fragmentA as string,
      "Remplacer la CTA-01.",
      "la CTA-01 sera deposee sans remplacement",
    );
    expect(invented.error?.code).toBe(CHECK);
    const tooShort = await propose(p.owner.db, ids.fragmentA as string, "Lot A.", "le lot");
    expect(tooShort.error?.code).toBe(CHECK);
  });

  it("is refused to an account without a writing role and to a design office", async () => {
    for (const db of [p.checker.db, p.do1.db]) {
      const r = await propose(
        db,
        ids.fragmentA as string,
        "Une decision.",
        "la CTA-01 sera remplacee",
      );
      expect(r.error?.code).toBe(DENIED);
    }
  });

  it("cannot be written or changed directly", async () => {
    const insert = await p.owner.db.from("site_decision_version").insert({
      project_id: p.projectId,
      item_id: ids.proposedA as string,
      review: "validated",
      kind: "decision",
      text: "Valide par le modele.",
      origin: "llm",
      model: "x",
      prompt_version: "sitedecision-1",
      decided_by: p.owner.userId,
    });
    expect(insert.error).not.toBeNull();
    const update = await p.owner.db
      .from("site_decision_version")
      .update({ text: "Autre" })
      .eq("id", ids.proposedA as string)
      .select("id");
    expect(update.data ?? []).toEqual([]);
  });
});

describe("a person's decision", () => {
  it("validates a corrected version, citing only its own minutes", async () => {
    const otherMinutes = await p.owner.db.rpc("decide_site_decision", {
      p_revises_id: ids.proposedA as string,
      p_review: "validated",
      p_kind: "decision",
      p_text: "Remplacer la CTA-01.",
      p_citations: [{ fragment_id: ids.fragmentB, passage: "le lot B reprend le calorifuge" }],
    });
    expect(otherMinutes.error?.code).toBe(RULE);
    const validated = await must(
      p.owner.db.rpc("decide_site_decision", {
        p_revises_id: ids.proposedA as string,
        p_review: "validated",
        p_kind: "decision",
        p_text: "Remplacer la CTA-01 par une CTA a recuperation de chaleur.",
        p_citations: [
          {
            fragment_id: ids.fragmentA,
            passage: "la CTA-01 sera remplacee par un modele a recuperation",
          },
        ],
        p_work_package_id: p.wp.A,
      }),
    );
    ids.validatedA = validated;
    const stale = await p.owner.db.rpc("decide_site_decision", {
      p_revises_id: ids.proposedA as string,
      p_review: "rejected",
      p_kind: "decision",
      p_text: "Rejet.",
      p_citations: [],
    });
    expect(stale.error?.code).toBe(RULE);
    const versions = await must(
      p.owner.db
        .from("site_decision_version")
        .select("review, origin")
        .eq("item_id", (await itemOf(ids.validatedA as string)) as string)
        .order("seq"),
    );
    expect(versions).toEqual([
      { review: "proposed", origin: "llm" },
      { review: "validated", origin: "human" },
    ]);
  });

  it("records an action directly, then its due date and status", async () => {
    const action = await must(
      p.owner.db.rpc("create_site_decision", {
        p_document_id: ids.minutesA as string,
        p_kind: "action",
        p_text: "Transmettre la note de calcul des debits.",
        p_citations: [
          {
            fragment_id: ids.fragmentAction,
            passage: "le lot A transmet la note de calcul des debits avant la reunion 13",
          },
        ],
        p_work_package_id: p.wp.A,
      }),
    );
    const item = (await itemOf(action)) as string;
    ids.actionItem = item;
    await must(
      p.owner.db.rpc("set_site_decision_due", { p_item_id: item, p_due_on: "2026-12-04" }),
    );
    await must(p.owner.db.rpc("set_site_decision_status", { p_item_id: item, p_status: "done" }));
    const status = await must(
      p.owner.db.from("site_decision_status_current").select("status").eq("item_id", item).single(),
    );
    expect(status.status).toBe("done");
    // A correction cannot turn an action done or dated into a decision.
    const latest = await must(
      p.owner.db.from("site_decision_current").select("id").eq("item_id", item).single(),
    );
    const asDecision = await p.owner.db.rpc("decide_site_decision", {
      p_revises_id: latest.id as string,
      p_review: "validated",
      p_kind: "decision",
      p_text: "Transmettre la note de calcul des debits.",
      p_citations: [
        {
          fragment_id: ids.fragmentAction,
          passage: "le lot A transmet la note de calcul des debits avant la reunion 13",
        },
      ],
      p_work_package_id: p.wp.A,
    });
    expect(asDecision.error?.code).toBe(RULE);
  });

  it("keeps a decision in force until cancelled with a reason", async () => {
    const item = (await itemOf(ids.validatedA as string)) as string;
    const done = await p.owner.db.rpc("set_site_decision_status", {
      p_item_id: item,
      p_status: "done",
    });
    expect(done.error?.code).toBe(RULE);
    const due = await p.owner.db.rpc("set_site_decision_due", {
      p_item_id: item,
      p_due_on: "2026-12-04",
    });
    expect(due.error?.code).toBe(RULE);
    const noReason = await p.owner.db.rpc("set_site_decision_status", {
      p_item_id: item,
      p_status: "cancelled",
    });
    expect(noReason.error).not.toBeNull();
  });

  it("takes no status on a proposal", async () => {
    const id = await must(
      propose(
        p.owner.db,
        ids.fragmentB as string,
        "Reprendre le calorifuge.",
        "le lot B reprend le calorifuge",
      ),
    );
    ids.proposedB = id;
    const r = await p.owner.db.rpc("set_site_decision_status", {
      p_item_id: (await itemOf(id)) as string,
      p_status: "open",
    });
    expect(r.error?.code).toBe(RULE);
  });
});

describe("who reads the register", () => {
  it("a design office reads nothing; a limited account reads the decisions of minutes it reads", async () => {
    const external = await p.do1.db.from("site_decision").select("id");
    expect(external.data ?? []).toEqual([]);
    const externalVersions = await p.do1.db.from("site_decision_version").select("id");
    expect(externalVersions.data ?? []).toEqual([]);
    const limited = await must(p.limited.db.from("site_decision").select("document_id"));
    expect(new Set(limited.map((r) => r.document_id))).toEqual(new Set([ids.minutesA]));
    const owner = await must(p.owner.db.from("site_decision").select("document_id"));
    expect(new Set(owner.map((r) => r.document_id))).toEqual(new Set([ids.minutesA, ids.minutesB]));
  });

  it("a limited account cannot propose from minutes it does not read", async () => {
    const r = await propose(
      p.limited.db,
      ids.fragmentB as string,
      "Reprendre le calorifuge.",
      "le lot B reprend le calorifuge",
    );
    expect(r.error?.code).toBe(DENIED);
  });
});

describe("continuous improvement", () => {
  it("takes feedback on a proposal of the model and joins the sampled audit", async () => {
    await must(
      p.owner.db.rpc("send_feedback", {
        p_subject_kind: "site_decision_version",
        p_subject_id: ids.proposedB as string,
        p_category: "wrong",
      }),
    );
    const human = await p.owner.db.rpc("send_feedback", {
      p_subject_kind: "site_decision_version",
      p_subject_id: ids.validatedA as string,
      p_category: "wrong",
    });
    expect(human.error).not.toBeNull();
    const mine = ownerSql(
      `select result_id from public.audit_population('${p.projectId}', '2000-01-01', '2100-01-01') ` +
        "where result_kind = 'site_decision_version'",
    )
      .split("\n")
      .filter(Boolean)
      .map((result_id) => ({ result_id }));
    expect(new Set(mine.map((r) => r.result_id))).toEqual(new Set([ids.proposedA, ids.proposedB]));
  });
});

async function itemOf(versionId: string) {
  const row = await must(
    p.owner.db.from("site_decision_version").select("item_id").eq("id", versionId).single(),
  );
  return row.item_id;
}
