import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { askQuestion } from "@/lib/assistant/assistant.server";
import type { AssistantModel, AssistantProposal, CandidateFragment, Prompt } from "@/lib/llm";
import { sha256 } from "@/lib/specification/import.server";
import { askOfferQuestion } from "@/lib/tender/assistant.server";
import { readTenderAudits } from "@/lib/tender/audit.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import { setTenderModelSetting } from "@/lib/tender/items.server";
import { TenderTextWithheld } from "@/lib/tender/kinds";
import { readOfferExchanges } from "@/lib/tender/offer-exchanges.server";
import { type BenchProject, setupBenchProject } from "../../evals/lib/assistant/setup";
import { buildOfferAssistantFile, OFFER_ASSISTANT } from "../fixtures/tender";
import { ok } from "./access-setup";
import { type Db, newUser, ownerSql, stampedInsert } from "./helpers";

// R92b: the offer as a source group of the assistant (R43), on the assistant bench's fabricated
// project extended with a fabricated tender file. Off by default for each question and offered
// only while the deployment's setting is on; a citation of the offer is labelled by the database
// ("offer", internal or submitted, its piece and date); the exchange is kept apart, read by its
// asker while that account reads the tender file and by the accounts that audit it; an answer
// without the source group cites no tender fragment. Amounts never reach the model or the screen.

type Account = Awaited<ReturnType<typeof newUser>>;
const must = <T>(r: { data: T; error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};
let b: BenchProject;
let admin: Account;
/** A full internal member named as a reader of the tender file. */
let reader: Account;
/** A full internal member nobody named. */
let member: Account;
const OPERATOR = "Fabricated Operator";
const NOW = { x: "2025-09-01" };
const QUESTION = "Quel est le débit nominal de la CTA-01 ?";
let memo: string;

async function setting(on: boolean) {
  expect(await setTenderModelSetting(admin.db, on, OPERATOR)).toEqual({ ok: true });
}

/**
 * A model of the test's own: it records every prompt and cites, in one sentence each, the first
 * forty characters of every passage it is sent that names the CTA-01, and points at the first two
 * citations as differing.
 */
function scripted() {
  const sent: Prompt[] = [];
  const model: AssistantModel = {
    model: "scripted-assistant",
    async answerQuestion(prompt: Prompt, passages: CandidateFragment[]) {
      sent.push(prompt);
      const cited = passages.filter((p) => p.text.includes("CTA-01"));
      const answer: AssistantProposal = {
        sentences: cited.map((p) => ({
          lead: "Selon ce passage",
          citations: [{ fragment_id: p.id, passage: p.text.slice(0, 40) }],
        })),
        differing:
          cited.length >= 2 ? [{ sentence_a: 0, citation_a: 0, sentence_b: 1, citation_b: 0 }] : [],
      };
      return answer;
    },
  };
  return { sent, resolve: async () => model };
}
const noModel = async (): Promise<AssistantModel> => {
  throw new Error("no model call expected");
};
const ask = (db: Db, resolve: () => Promise<AssistantModel>, question = QUESTION) =>
  askOfferQuestion(db, resolve, {
    projectId: b.projectId,
    question,
    asOf: NOW.x,
    filters: {},
  });

type StoredCitation = {
  fragment_id?: string;
  tender_fragment_id?: string;
  passage: string;
  offer?: boolean;
  labels: Record<string, unknown>;
};
const citationsOf = (row: { sentences: unknown }) =>
  (row.sentences as { citations: StoredCitation[] }[]).flatMap((s) => s.citations);
const exchange = async (db: Db, id: string) =>
  must(await db.from("tender_assistant_exchange").select("*").eq("id", id).single());

beforeAll(async () => {
  b = await setupBenchProject(`tender-assistant-${Date.now()}`);
  [admin, reader, member] = await Promise.all([newUser(), newUser(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
  for (const account of [reader, member])
    await ok(
      b.owner.db.rpc("grant_role", {
        p_project_id: b.projectId,
        p_email: account.email,
        p_role: "checker",
      }),
    );
  await ok(
    b.owner.db.rpc("grant_tender_reader", { p_project_id: b.projectId, p_user_id: reader.userId }),
  );
  const files = await buildOfferAssistantFile();
  const paths = [OFFER_ASSISTANT.memo, OFFER_ASSISTANT.letter, OFFER_ASSISTANT.quote];
  const decisions: TenderDecision[] = [
    {
      sha256: sha256(files[OFFER_ASSISTANT.memo] as Uint8Array),
      kind: "technical_memo",
      standing: "internal",
      datedOn: OFFER_ASSISTANT.memoDate,
    },
    {
      sha256: sha256(files[OFFER_ASSISTANT.letter] as Uint8Array),
      kind: "offer_letter",
      standing: "submitted",
      datedOn: OFFER_ASSISTANT.letterDate,
    },
    {
      sha256: sha256(files[OFFER_ASSISTANT.quote] as Uint8Array),
      kind: "supplier_quote",
      standing: "internal",
    },
  ];
  const imported = await importTenderDrop(
    b.owner.db,
    b.projectId,
    paths.map((path) => ({ path, bytes: files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  memo = (
    imported.outcomes.find((o) => o.path === OFFER_ASSISTANT.memo && o.ok) as { pieceId: string }
  ).pieceId;
  await setting(false);
});

afterAll(async () => {
  await setting(false);
});

describe("the offer as a source group of the assistant (R92b)", () => {
  it("is refused while the deployment's setting is off: nothing is searched, sent or stored", async () => {
    const { sent, resolve } = scripted();
    await expect(ask(reader.db, resolve)).rejects.toBeInstanceOf(TenderTextWithheld);
    expect(sent).toEqual([]);
    // Written directly, the database refuses it too (R90's guard).
    const direct = await stampedInsert(reader.db, "tender_assistant_exchange", {
      project_id: b.projectId,
      question: QUESTION,
      as_of: NOW.x,
      recorded_at: new Date().toISOString(),
      status: "not_found",
      model_called: false,
      prompt_version: "assistantoffer-1",
    });
    expect(direct.error?.code).toBe("AR124");
    expect(
      Number(
        ownerSql(
          `select count(*) from public.tender_assistant_exchange where project_id = '${b.projectId}'`,
        ),
      ),
    ).toBe(0);
  });

  it("labels each citation of the offer, masks its amounts and keeps the exchange apart", async () => {
    await setting(true);
    const { sent, resolve } = scripted();
    const id = await ask(reader.db, resolve);
    expect(sent).toHaveLength(1);
    const prompt = `${sent[0]?.system}\n${sent[0]?.user}`;
    // The offer reached the model, its amount masked; the supplier's quote was not searched.
    expect(prompt).toContain(OFFER_ASSISTANT.flow);
    expect(prompt).toContain(OFFER_ASSISTANT.mark);
    for (const amount of OFFER_ASSISTANT.amounts) expect(prompt).not.toMatch(amount);
    expect(prompt).not.toContain("REPERE-OFFRE-R92B-DEVIS");

    const row = await exchange(reader.db, id);
    expect(row.status).toBe("answered");
    expect(row.prompt_version).toBe("assistantoffer-1");
    expect(row.tender_passages.length).toBeGreaterThan(0);
    const citations = citationsOf(row);
    const ofOffer = citations.filter((c) => c.tender_fragment_id);
    const ofContract = citations.filter((c) => c.fragment_id);
    expect(ofOffer.length).toBeGreaterThan(0);
    expect(ofContract.length).toBeGreaterThan(0);
    // The labels are the database's: the offer, its standing, its piece and its date.
    for (const c of ofOffer) {
      expect(c.offer).toBe(true);
      expect(c.labels.phase).toBe("offer");
      expect(["internal", "submitted"]).toContain(c.labels.piece);
    }
    const internal = ofOffer.find((c) => c.labels.piece === "internal");
    expect(internal?.labels).toMatchObject({
      number: OFFER_ASSISTANT.memo,
      date: OFFER_ASSISTANT.memoDate,
    });
    const submitted = ofOffer.find((c) => c.labels.piece === "submitted");
    expect(submitted?.labels).toMatchObject({
      number: OFFER_ASSISTANT.letter,
      date: OFFER_ASSISTANT.letterDate,
    });
    for (const c of ofContract) expect(c.labels.phase).not.toBe("offer");
    // A difference is never named between the offer and the contract.
    for (const d of row.contradictions as { a: [number, number]; b: [number, number] }[]) {
      const sentences = row.sentences as { citations: StoredCitation[] }[];
      expect(sentences[d.a[0]]?.citations[d.a[1]]?.tender_fragment_id).toBeUndefined();
      expect(sentences[d.b[0]]?.citations[d.b[1]]?.tender_fragment_id).toBeUndefined();
    }
    // Not among the assistant's own exchanges.
    expect(must(await reader.db.from("assistant_exchange").select("id").eq("id", id))).toHaveLength(
      0,
    );
    // Read back by its asker, with no amount on the screen.
    const view = await readOfferExchanges(reader.db, b.projectId, reader.userId);
    expect(view?.settingOn).toBe(true);
    expect(view?.exchanges.map((e) => e.id)).toContain(id);
    const shown = JSON.stringify(view);
    for (const amount of OFFER_ASSISTANT.amounts) expect(shown).not.toMatch(amount);
    // The asker reports on it; the feedback stays in the tender file's circle.
    await ok(
      reader.db.rpc("send_feedback", {
        p_subject_kind: "tender_assistant_exchange",
        p_subject_id: id,
        p_category: "unclear",
        p_comment: "",
      }),
    );
    const notReader = await member.db.rpc("send_feedback", {
      p_subject_kind: "tender_assistant_exchange",
      p_subject_id: id,
      p_category: "wrong",
    });
    expect(notReader.error?.code).toBe("42501");
  });

  it("cites no tender fragment in an answer without the source group", async () => {
    const { sent, resolve } = scripted();
    const id = await askQuestion(reader.db, resolve, {
      arms: [],
      projectId: b.projectId,
      question: QUESTION,
      asOf: NOW.x,
      filters: {},
    });
    const prompt = sent.map((p) => `${p.system}\n${p.user}`).join("\n");
    expect(prompt).not.toContain(OFFER_ASSISTANT.mark);
    const row = must(await reader.db.from("assistant_exchange").select("*").eq("id", id).single());
    const fragments = new Set(
      ownerSql(`select id from public.tender_fragment where project_id = '${b.projectId}'`).split(
        "\n",
      ),
    );
    expect(row.passages.some((p) => fragments.has(p))).toBe(false);
    expect(JSON.stringify(row.sentences)).not.toContain(OFFER_ASSISTANT.mark);
  });

  it("answers a question asking for a verdict with the contract's sources only, with no call", async () => {
    const id = await ask(reader.db, noModel, "La CTA-01 de l'offre est-elle conforme au CCTP ?");
    const row = await exchange(reader.db, id);
    expect(row.fixed).toEqual(["no_opinion"]);
    expect(row.model_called).toBe(false);
    expect(row.tender_passages).toEqual([]);
    expect(citationsOf(row).every((c) => c.fragment_id)).toBe(true);
  });

  it("gives an account that does not read the tender file nothing of it", async () => {
    const { sent, resolve } = scripted();
    for (const account of [member, b.other])
      await expect(ask(account.db, resolve)).rejects.toMatchObject({ code: "42501" });
    expect(sent).toEqual([]);
    for (const account of [member, b.other]) {
      expect(await readOfferExchanges(account.db, b.projectId, account.userId)).toBeNull();
      expect(
        must(
          await account.db.rpc("tender_assistant_search", {
            p_project_id: b.projectId,
            p_question: QUESTION,
          }),
        ),
      ).toEqual([]);
      expect(
        must(
          await account.db
            .from("tender_assistant_exchange")
            .select("id")
            .eq("project_id", b.projectId),
        ),
      ).toEqual([]);
    }
  });

  it("is read by its asker while that account reads the tender file, and by the owner", async () => {
    const asked = must(
      await reader.db.from("tender_assistant_exchange").select("id").eq("asked_by", reader.userId),
    );
    expect(asked.length).toBeGreaterThan(0);
    // The owner, an administrator of the project, audits the tender file and reads them.
    expect(
      must(
        await b.owner.db
          .from("tender_assistant_exchange")
          .select("id")
          .eq("asked_by", reader.userId),
      ),
    ).toHaveLength(asked.length);
    await ok(
      b.owner.db.rpc("withdraw_tender_reader", {
        p_project_id: b.projectId,
        p_user_id: reader.userId,
      }),
    );
    expect(
      must(
        await reader.db
          .from("tender_assistant_exchange")
          .select("id")
          .eq("asked_by", reader.userId),
      ),
    ).toEqual([]);
    await ok(
      b.owner.db.rpc("grant_tender_reader", {
        p_project_id: b.projectId,
        p_user_id: reader.userId,
      }),
    );
  });

  it("checks a stored exchange again: exact passages, its own labels, no difference with the offer", async () => {
    const fragment = must(
      await reader.db
        .from("tender_fragment")
        .select("id, text")
        .eq("piece_id", memo)
        .like("text", "%débit nominal%")
        .single(),
    );
    const base = {
      project_id: b.projectId,
      question: QUESTION,
      as_of: NOW.x,
      recorded_at: new Date().toISOString(),
      status: "answered",
      model_called: false,
      prompt_version: "assistantoffer-1",
      tender_passages: [fragment.id],
    };
    const cite = (passage: string, labels: Record<string, string> = {}) => ({
      lead: "",
      text: "",
      citations: [{ tender_fragment_id: fragment.id, passage, labels }],
    });
    // A passage the fragment does not write.
    const invented = await stampedInsert(reader.db, "tender_assistant_exchange", {
      ...base,
      sentences: [cite("Le débit nominal de la CTA-01 est de 9 999 m³/h")],
    });
    expect(invented.error?.code).toBe("23514");
    // A fragment not sent.
    const unsent = await stampedInsert(reader.db, "tender_assistant_exchange", {
      ...base,
      tender_passages: [],
      sentences: [cite(fragment.text.slice(0, 40))],
    });
    expect(unsent.error?.code).toBe("23514");
    // A difference set between the offer and anything else.
    const differing = await stampedInsert(reader.db, "tender_assistant_exchange", {
      ...base,
      sentences: [cite(fragment.text.slice(0, 40)), cite(fragment.text.slice(0, 40))],
      contradictions: [{ kind: "differing", a: [0, 0], b: [1, 0], precedence: null }],
    });
    expect(differing.error?.code).toBe("23514");
    // Labels written by the writer are replaced with the database's.
    const forged = must(
      await stampedInsert(reader.db, "tender_assistant_exchange", {
        ...base,
        sentences: [cite(fragment.text.slice(0, 40), { phase: "contract", piece: "cctp" })],
      })
        .select("sentences")
        .single(),
    );
    expect(citationsOf(forged)[0]?.labels).toMatchObject({
      phase: "offer",
      piece: "internal",
      number: OFFER_ASSISTANT.memo,
    });
    // A supplier's quote is never a source of the assistant, even sent by hand.
    const quoteFragment = ownerSql(
      `select f.id from public.tender_fragment f join public.tender_piece p on p.id = f.piece_id
        where p.project_id = '${b.projectId}' and p.kind = 'supplier_quote' limit 1`,
    ).trim();
    expect(quoteFragment).not.toBe("");
    const quoteText = ownerSql(
      `select text from public.tender_fragment where id = '${quoteFragment}'`,
    ).trim();
    const quoted = await stampedInsert(reader.db, "tender_assistant_exchange", {
      ...base,
      tender_passages: [quoteFragment],
      sentences: [
        {
          lead: "",
          text: "",
          citations: [{ tender_fragment_id: quoteFragment, passage: quoteText.slice(0, 30) }],
        },
      ],
    });
    expect(quoted.error?.code).toBe("42501");
    // The fixed "no opinion" answer is sent nothing of the offer.
    const noOpinion = await stampedInsert(reader.db, "tender_assistant_exchange", {
      ...base,
      status: "answered",
      fixed: ["no_opinion"],
      sentences: [],
    });
    expect(noOpinion.error?.code).toBe("23514");
    // The asker is the account that writes: no column names another one.
    const otherAsker = await stampedInsert(reader.db, "tender_assistant_exchange", {
      ...base,
      asked_by: member.userId,
      sentences: [cite(fragment.text.slice(0, 40))],
    });
    expect(otherAsker.error?.code).toBe("42501");
    // Another account's exchange cannot be written in its name.
    const other = await stampedInsert(member.db, "tender_assistant_exchange", base);
    expect(other.error).not.toBeNull();
    // Inserted rows only.
    const update = await reader.db
      .from("tender_assistant_exchange")
      .update({ question: "changed" })
      .eq("project_id", b.projectId);
    expect(update.error).not.toBeNull();
  });

  it("is drawn by the sampled audit of the tender file, an answer that found nothing as a possible miss", async () => {
    const nothing = await ask(reader.db, noModel, "Xylophone quadrichromique zébré ?");
    expect((await exchange(reader.db, nothing)).status).toBe("not_found");
    const campaign = must(
      await b.owner.db.rpc("create_tender_sampled_audit", { p_project_id: b.projectId }),
    );
    const items = must(
      await b.owner.db
        .from("tender_sampled_audit_item")
        .select("id, exchange_id, subject_key, subject_version, stratum")
        .eq("audit_id", campaign),
    ).filter((i) => i.exchange_id);
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) {
      expect(i.subject_key).toBe("tender_assistant");
      expect(i.subject_version).toBe(1);
    }
    expect(new Set(items.map((i) => i.stratum))).toEqual(new Set(["finding", "no_gap", "other"]));
    const missed = items.find((i) => i.exchange_id === nothing);
    expect(missed?.stratum).toBe("no_gap");
    // On an answer that found nothing, a verdict says whether the sources held one.
    const wrong = await b.owner.db.rpc("record_tender_sampled_audit_verdict", {
      p_item_id: missed?.id ?? "",
      p_verdict: "wrong",
    });
    expect(wrong.error?.code).toBe("22023");
    await ok(
      b.owner.db.rpc("record_tender_sampled_audit_verdict", {
        p_item_id: missed?.id ?? "",
        p_verdict: "agreed",
      }),
    );
    // The reviewer's screen shows each answer as its asker read it, with no amount.
    const view = await readTenderAudits(b.owner.db, b.projectId, campaign);
    if (!view.allowed || !view.audit) throw new Error("no campaign");
    const drawn = view.audit.items.filter((i) => i.type === "exchange");
    expect(drawn).toHaveLength(items.length);
    const shown = JSON.stringify(drawn);
    for (const amount of OFFER_ASSISTANT.amounts) expect(shown).not.toMatch(amount);
    expect(shown).toContain(QUESTION);
    // A member who does not audit the tender file draws nothing.
    const refused = await reader.db.rpc("create_tender_sampled_audit", {
      p_project_id: b.projectId,
    });
    expect(refused.error?.code).toBe("42501");
  });
});
