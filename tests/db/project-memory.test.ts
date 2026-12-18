import { beforeAll, describe, expect, it } from "vitest";
import { askQuestion } from "@/lib/assistant/assistant.server";
import type { AssistantModel } from "@/lib/llm";
import { type AccessProject, accessProject } from "./access-setup";
import { type Db, digest, serviceClient } from "./helpers";
import { importReturn, must } from "./register-setup";

// R140: what the people of a project already validated, listed beside an answer of the assistant,
// found without a model: validated replies to remarks, validated requirements that apply today,
// validated site decisions not cancelled. Never a proposal, a rejected or superseded item, a
// cancelled decision, an item of another project, nor anything for a design office; a limited
// account sees only what it reads.

const QUESTION = "Quel debit d'air neuf pour la centrale de traitement d'air du lot A ?";

/** A model that proposes nothing: the answer is "not found", the exchange is stored. */
const silent = async (): Promise<AssistantModel> => ({
  model: "test",
  answerQuestion: async () => ({ sentences: [], differing: [] }),
});

let p: AccessProject;
let other: AccessProject;
const ids: Record<string, string> = {};

const ask = (db: Db, projectId: string, question = QUESTION) =>
  askQuestion(db, silent, {
    arms: [],
    projectId,
    question,
    asOf: new Date().toISOString().slice(0, 10),
    filters: {},
  });

const memory = async (db: Db, exchangeIds: string[]) => {
  const r = await db.rpc("project_memory", { p_exchange_ids: exchangeIds });
  if (r.error) throw new Error(r.error.message);
  return r.data ?? [];
};

async function minutes(owner: Db, projectId: string, text: string, packages: string[]) {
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
      p_fragments: [{ ordinal: 0, section_path: [], article: null, page: 1, text }],
      p_meeting_number: "9",
      p_meeting_on: "2026-11-20",
      p_work_package_ids: packages,
    }),
  );
  const fragment = await must(
    owner.from("fragment").select("id").eq("document_id", documentId).single(),
  );
  return { documentId, fragmentId: fragment.id };
}

const decision = (db: Db, documentId: string, fragmentId: string, text: string, passage: string) =>
  must(
    db.rpc("create_site_decision", {
      p_document_id: documentId,
      p_kind: "decision",
      p_text: text,
      p_citations: [{ fragment_id: fragmentId, passage }],
    }),
  );

const remarks = async (db: Db, projectId: string, code: string, texts: string[]) => {
  const returned = await importReturn(db, projectId, code, "A", null, texts);
  const rows = await must(
    db.from("comment").select("id").eq("document_id", returned).order("ordinal"),
  );
  return rows.map((r) => r.id);
};

const assess = (
  db: Db,
  commentId: string,
  reply: string,
  status: "validated" | "proposed" | "rejected",
  fragment: { id: string; text: string },
  revises?: string,
) =>
  must(
    db.rpc("record_assessment", {
      p_comment_id: commentId,
      ...(revises ? { p_revises_id: revises } : {}),
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: reply,
      p_origin: "human",
      p_status: status,
      p_citations: [{ fragment_id: fragment.id, passage: fragment.text }],
    }),
  );

beforeAll(async () => {
  [p, other] = await Promise.all([accessProject(), accessProject()]);
  const owner = p.owner.db;
  const cctp = await must(
    owner.from("fragment").select("id, text").eq("document_id", p.docs.cctpA).single(),
  );
  // Remarks: validated, proposed only, validated then rejected, and one without the words.
  const [validated, proposed, withdrawn, unrelated] = await remarks(owner, p.projectId, "NDC-M", [
    "Preciser le debit d'air neuf de la centrale de traitement d'air.",
    "Le debit d'air neuf de la centrale est-il suffisant en occupation ?",
    "Justifier le debit d'air neuf de la centrale de traitement.",
    "Fournir la notice du ventilateur de desenfumage.",
  ]);
  ids.validatedRemark = validated as string;
  await assess(owner, validated as string, "Le debit est fixe a l'article 1.", "validated", cctp);
  await assess(owner, proposed as string, "Proposition non validee.", "proposed", cctp);
  const first = await assess(owner, withdrawn as string, "Reponse retiree.", "validated", cctp);
  await assess(owner, withdrawn as string, "Reponse retiree.", "rejected", cctp, first);
  await assess(owner, unrelated as string, "La notice sera transmise.", "validated", cctp);

  // A requirement on the same words, validated; another one only proposed.
  const req = async (text: string, validate: boolean) => {
    const id = await must(
      owner.rpc("propose_requirement", {
        p_fragment_id: cctp.id,
        p_text: text,
        p_passage: cctp.text,
        p_origin: "human",
      }),
    );
    if (validate)
      await must(
        owner.rpc("decide_requirement", {
          p_revises_id: id,
          p_status: "validated",
          p_text: text,
          p_passage: cctp.text,
        }),
      );
  };
  await req("Debit d'air neuf de la centrale de traitement d'air selon le CCTP.", true);
  await req("Debit d'air neuf de la centrale en mode nuit.", false);

  // Site decisions: one in minutes of package A, one of package B, one cancelled.
  const a = await minutes(
    owner,
    p.projectId,
    "Point 2 : le debit d'air neuf de la centrale de traitement d'air est porte a la valeur du CCTP.",
    [p.wp.A],
  );
  const b = await minutes(
    owner,
    p.projectId,
    "Point 5 : le debit d'air neuf de la centrale du lot B reste inchange.",
    [p.wp.B],
  );
  ids.decisionA = await decision(
    owner,
    a.documentId,
    a.fragmentId,
    "Porter le debit d'air neuf de la centrale de traitement d'air a la valeur du CCTP.",
    "le debit d'air neuf de la centrale de traitement d'air est porte a la valeur du CCTP",
  );
  ids.decisionB = await decision(
    owner,
    b.documentId,
    b.fragmentId,
    "Garder le debit d'air neuf de la centrale du lot B.",
    "le debit d'air neuf de la centrale du lot B reste inchange",
  );
  const cancelled = await decision(
    owner,
    a.documentId,
    a.fragmentId,
    "Ancienne decision sur le debit d'air neuf de la centrale.",
    "le debit d'air neuf de la centrale de traitement d'air",
  );
  const cancelledItem = await must(
    owner.from("site_decision_version").select("item_id").eq("id", cancelled).single(),
  );
  await must(
    owner.rpc("set_site_decision_status", {
      p_item_id: cancelledItem.item_id,
      p_status: "cancelled",
      p_reason: "Remplacee au point 2.",
    }),
  );

  // Another project, on the same words: never listed.
  const otherRemark = await remarks(other.owner.db, other.projectId, "NDC-O", [
    "Preciser le debit d'air neuf de la centrale de traitement d'air du batiment.",
  ]);
  const otherCctp = await must(
    other.owner.db.from("fragment").select("id, text").eq("document_id", other.docs.cctpA).single(),
  );
  await assess(
    other.owner.db,
    otherRemark[0] as string,
    "Reponse d'un autre projet.",
    "validated",
    otherCctp,
  );
});

describe("the memory beside an answer", () => {
  it("lists what people validated in the project, and nothing else", async () => {
    const exchange = await ask(p.owner.db, p.projectId);
    const rows = await memory(p.owner.db, [exchange]);
    const replies = rows.filter((r) => r.kind === "reply");
    expect(replies.map((r) => r.item_id)).toEqual([ids.validatedRemark]);
    expect(replies[0]?.text).toBe("Le debit est fixe a l'article 1.");
    expect(replies[0]?.decided_by).toBe(p.owner.userId);
    const requirements = rows.filter((r) => r.kind === "requirement");
    expect(requirements.map((r) => r.text)).toEqual([
      "Debit d'air neuf de la centrale de traitement d'air selon le CCTP.",
    ]);
    const decisions = rows.filter((r) => r.kind === "decision");
    expect(decisions.map((r) => r.text).sort()).toEqual([
      "Garder le debit d'air neuf de la centrale du lot B.",
      "Porter le debit d'air neuf de la centrale de traitement d'air a la valeur du CCTP.",
    ]);
    expect(decisions.every((r) => r.meeting_on === "2026-11-20")).toBe(true);
    expect(rows.every((r) => r.total >= 1 && r.matched >= 2)).toBe(true);
  });

  it("shows a limited account only the decisions of minutes it reads", async () => {
    const exchange = await ask(p.limited.db, p.projectId);
    const rows = await memory(p.limited.db, [exchange]);
    expect(rows.filter((r) => r.kind === "decision").map((r) => r.text)).toEqual([
      "Porter le debit d'air neuf de la centrale de traitement d'air a la valeur du CCTP.",
    ]);
  });

  it("gives nothing for another person's exchange or to a design office", async () => {
    const exchange = await ask(p.owner.db, p.projectId);
    expect(await memory(p.do1.db, [exchange])).toEqual([]);
    expect(await memory(other.owner.db, [exchange])).toEqual([]);
  });

  it("finds nothing for a question that shares fewer than two words with an item", async () => {
    const exchange = await ask(p.owner.db, p.projectId, "Quelle couleur pour les portes ?");
    expect(await memory(p.owner.db, [exchange])).toEqual([]);
  });
});
