import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { LlmError, type OfferItemModel, type OfferItemsAnswer, type Prompt } from "@/lib/llm";
import { sha256 } from "@/lib/specification/import.server";
import { AMOUNT_MASK, holdsAmount } from "@/lib/tender/amounts";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import {
  advanceOfferRun,
  decideOfferItem,
  latestOfferRun,
  type OfferItem,
  offerItems,
  quoteOfferItems,
  readOfferItems,
  readTenderModelSetting,
  recordOfferFate,
  recordOfferItem,
  setTenderModelSetting,
  startOfferRun,
  stopOfferRun,
} from "@/lib/tender/items.server";
import { OFFER_ITEMS_PROMPT_VERSION } from "@/lib/tender/items-prompt";
import { simulatedOfferItems } from "@/lib/tender/items-simulated";
import { exportTenderHandover, readTenderHandover } from "@/lib/tender/register.server";
import { AMOUNT_CASES, buildOfferFile, OFFER_ITEMS } from "../fixtures/tender";
import {
  type AccessProject,
  type Account,
  accessProject,
  leaveApproverOnly,
  ok,
} from "./access-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R90: the offer assumptions register. The model proposes only behind the deployment's setting,
// after a quote and under a cap; each proposal holds a passage the database finds word for word
// in the fragment the call was claimed for; nothing a model returns is more than `proposed`; a
// person validates, rejects, and records what became of a variant or an option; no amount is
// kept, shown or exported; and none of it is read outside the readers of the tender file.

let t: AccessProject;
let admin: Account;
let memo: string;
let quote: string;
let qa: string;

const TABLES = [
  "tender_item",
  "tender_item_version",
  "tender_item_version_work_package",
  "tender_item_fate",
  "tender_item_run",
  "tender_item_run_piece",
  "tender_item_run_end",
  "tender_item_call",
  "tender_item_scan",
] as const;
const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));
const OPERATOR = "Fabricated Operator";

/** A model of the test's own: it records every prompt it is sent. */
function stub(
  name: string,
  answer: (text: string) => OfferItemsAnswer | Promise<OfferItemsAnswer> = simulatedOfferItems,
) {
  const sent: Prompt[] = [];
  const model: OfferItemModel = {
    model: name,
    async proposeOfferItems(prompt, fragment) {
      sent.push(prompt);
      return answer(fragment.text);
    },
  };
  return { sent, resolve: async () => model };
}

async function setting(on: boolean) {
  expect(await setTenderModelSetting(admin.db, on, OPERATOR)).toEqual({ ok: true });
}

/** Advances a run until it ends; the calls the batches made, and how it ended. */
async function drive(runId: string, resolve: () => Promise<OfferItemModel>, db: Db = t.owner.db) {
  let calls = 0;
  let failed = 0;
  for (let i = 0; i < 50; i++) {
    const step = await advanceOfferRun(db, runId, resolve, 2);
    if (!step.ok) throw new Error(`advance: ${step.error}`);
    calls += step.calls;
    failed += step.failed;
    if (step.ended) return { ended: step.ended, calls, failed };
  }
  throw new Error("the run did not end");
}

const items = (db: Db = t.owner.db) => offerItems(db, t.projectId);
const byPassage = (list: OfferItem[], passage: string) =>
  list.filter((i) => i.source?.passage === passage);
const input = (over: Partial<Parameters<typeof decideOfferItem>[3]> = {}) => ({
  kind: "exclusion" as const,
  text: "Les percements dans les voiles béton ne sont pas compris.",
  workPackageIds: [] as string[],
  article: "",
  equipmentTag: "",
  ...over,
});

async function cells(file: { base64: string }) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(file.base64, "base64") as never);
  const sheets = book.worksheets.map((sheet) => {
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      rows.push((row.values as unknown[]).slice(1).map((v) => (v == null ? "" : String(v))));
    });
    return { name: sheet.name, rows };
  });
  return { sheets, text: sheets.flatMap((s) => s.rows.flat()).join("\n") };
}

beforeAll(async () => {
  t = await accessProject();
  await leaveApproverOnly(t);
  admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
  // The checker reads the tender file and writes nothing of it.
  await ok(
    t.owner.db.rpc("grant_tender_reader", {
      p_project_id: t.projectId,
      p_user_id: t.checker.userId,
    }),
  );
  const files = await buildOfferFile();
  const paths = [OFFER_ITEMS.memo, OFFER_ITEMS.quote, OFFER_ITEMS.qa];
  const kinds = {
    [OFFER_ITEMS.memo]: "technical_memo",
    [OFFER_ITEMS.quote]: "supplier_quote",
    [OFFER_ITEMS.qa]: "consultation_qa",
  } as const;
  const decisions: TenderDecision[] = paths.map((path) => ({
    sha256: sha256(files[path] as Uint8Array),
    kind: kinds[path as keyof typeof kinds],
    standing: "internal",
    workPackageIds: path === OFFER_ITEMS.memo ? [t.wp.A] : [],
  }));
  const imported = await importTenderDrop(
    t.owner.db,
    t.projectId,
    paths.map((path) => ({ path, bytes: files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  const id = (path: string) =>
    (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId;
  memo = id(OFFER_ITEMS.memo);
  quote = id(OFFER_ITEMS.quote);
  qa = id(OFFER_ITEMS.qa);
  // Whatever an earlier run of the suite left, this file starts from the setting off.
  await setting(false);
});

afterAll(async () => {
  await setting(false);
});

describe("the deployment's setting", () => {
  it("is set by a deployment administrator only, under a name, in the audit trail", async () => {
    for (const who of [t.owner, t.checker, t.limited, t.do1]) {
      expect(await readTenderModelSetting(who.db)).toBeNull();
      expect(await setTenderModelSetting(who.db, true, OPERATOR)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect((await who.db.from("tender_model_setting").select("id")).data ?? []).toEqual([]);
    }
    const service = serviceClient();
    expect((await service.from("tender_model_setting").select("id")).error?.code).toBe("42501");
    expect(
      (await service.rpc("set_tender_model_setting", { p_enabled: true, p_operator_name: "x" }))
        .error,
    ).not.toBeNull();
    expect((await must(t.owner.db.rpc("tender_model_enabled"))) as boolean).toBe(false);
    const audited = () => count("public.audit_event where table_name = 'tender_model_setting'");
    const before = audited();
    await setting(true);
    expect(await readTenderModelSetting(admin.db)).toMatchObject({
      enabled: true,
      operatorName: OPERATOR,
    });
    expect((await must(t.owner.db.rpc("tender_model_enabled"))) as boolean).toBe(true);
    await setting(false);
    expect(audited()).toBe(before + 2);
    // A name is asked for: the trail says who decided.
    expect(
      (await admin.db.rpc("set_tender_model_setting", { p_enabled: true, p_operator_name: " " }))
        .error,
    ).not.toBeNull();
    // A row is never changed or removed, by the owner of the database either.
    expect(() =>
      ownerSql("update public.tender_model_setting set enabled = true where not enabled"),
    ).toThrow();
    expect(() => ownerSql("delete from public.tender_model_setting")).toThrow();
  });

  it("while off: no quote, no run, no call, no row of a model, and the hand entry works", async () => {
    const model = stub("stub-offer-off");
    expect(await quoteOfferItems(t.owner.db, t.projectId, [memo, quote], model.resolve)).toEqual({
      ok: false,
      error: "settingOff",
    });
    expect(await startOfferRun(t.owner.db, t.projectId, [memo], 1, model.resolve)).toEqual({
      ok: false,
      error: "settingOff",
    });
    const direct = await t.owner.db.rpc("start_tender_item_run", {
      p_project_id: t.projectId,
      p_piece_ids: [memo],
      p_call_cap: 1,
      p_model: "stub-offer-off",
      p_prompt_version: OFFER_ITEMS_PROMPT_VERSION,
    });
    expect(direct.error?.code).toBe("AR124");
    expect(model.sent).toEqual([]);
    // The database itself refuses a run or a model's row while the setting is off, whoever
    // writes it: its owner too.
    expect(() =>
      ownerSql(`insert into public.tender_item_run (project_id, model, prompt_version,
        quoted_calls, call_cap, started_by) values ('${t.projectId}', 'm', 'offeritems-1', 1, 1,
        '${t.owner.userId}')`),
    ).toThrow(/goes to no model/);
    const fragment = ownerSql(
      `select id from public.tender_fragment where piece_id = '${memo}' order by ordinal limit 1`,
    );
    expect(() =>
      ownerSql(`insert into public.tender_item (project_id, origin, piece_id, fragment_id,
        passage, model, prompt_version, created_by) values ('${t.projectId}', 'llm', '${memo}',
        '${fragment}', 'x', 'm', 'offeritems-1', '${t.owner.userId}')`),
    ).toThrow();
    for (const table of ["tender_item_run", "tender_item_call", "tender_item_scan"])
      expect(count(`public.${table} where project_id = '${t.projectId}'`)).toBe(0);

    // By hand: a passage of a piece, found word for word, or stated with no written source.
    expect(
      await recordOfferItem(t.owner.db, t.projectId, {
        ...input(),
        workPackageIds: [t.wp.A],
        pieceId: memo,
        passage: OFFER_ITEMS.exclusion,
      }),
    ).toEqual({ ok: true });
    expect(
      await recordOfferItem(t.owner.db, t.projectId, {
        ...input({ kind: "assumption", text: "La grue du gros œuvre reste à disposition." }),
        pieceId: null,
        passage: "",
      }),
    ).toEqual({ ok: true });
    const list = await items();
    // The latest entry first.
    expect(list.map((i) => [i.origin, i.status, i.source?.passage ?? null])).toEqual([
      ["person", "proposed", null],
      ["person", "proposed", OFFER_ITEMS.exclusion],
    ]);
    // A passage the piece does not write is refused, and so is a passage of another piece.
    for (const [pieceId, passage] of [
      [memo, "Les percements dans les dalles sont exclus de l'offre."],
      [quote, OFFER_ITEMS.exclusion],
    ] as const)
      expect(
        await recordOfferItem(t.owner.db, t.projectId, { ...input(), pieceId, passage }),
      ).toEqual({ ok: false, error: "passageNotFound" });
    expect((await items()).length).toBe(2);
  });
});

describe("a run of the model", () => {
  const first = stub("stub-offer-1");
  let fragments = 0;

  it("shows its quote before anything is sent, and takes a cap within it", async () => {
    await setting(true);
    const quoted = await quoteOfferItems(t.owner.db, t.projectId, [memo, quote, qa], first.resolve);
    if (!quoted.ok) throw new Error(quoted.error);
    fragments = count(`public.tender_fragment where piece_id in ('${memo}', '${quote}', '${qa}')`);
    expect(fragments).toBeGreaterThanOrEqual(4);
    expect(quoted).toMatchObject({
      model: "stub-offer-1",
      pieces: 3,
      fragments,
      examined: 0,
      cut: 0,
      calls: fragments,
      cost: null,
    });
    expect(quoted.inputTokens.high).toBeGreaterThan(0);
    // Nothing was sent and nothing was recorded.
    expect(first.sent).toEqual([]);
    for (const table of ["tender_item_run", "tender_item_call", "tender_item_scan"])
      expect(count(`public.${table} where project_id = '${t.projectId}'`)).toBe(0);
    // A model other than the one estimated starts nothing.
    expect(
      await startOfferRun(t.owner.db, t.projectId, [memo, quote, qa], 1, first.resolve, "other"),
    ).toEqual({ ok: false, error: "modelChanged" });
    expect(count(`public.tender_item_run where project_id = '${t.projectId}'`)).toBe(0);
    // A cap above what is left, or below one call, is refused.
    for (const cap of [fragments + 1, 0])
      expect(
        await startOfferRun(t.owner.db, t.projectId, [memo, quote, qa], cap, first.resolve),
      ).toEqual({ ok: false, error: "cap" });
    // A reader who does not write, and an account that reads nothing, get no quote and no run.
    for (const who of [t.checker, t.limited, t.do1]) {
      expect(await quoteOfferItems(who.db, t.projectId, [memo], first.resolve)).toEqual({
        ok: false,
        error: "forbidden",
      });
      expect(await startOfferRun(who.db, t.projectId, [memo], 1, first.resolve)).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect(first.sent).toEqual([]);
  });

  it("stops at its cap", async () => {
    const started = await startOfferRun(
      t.owner.db,
      t.projectId,
      [memo, quote, qa],
      2,
      first.resolve,
    );
    if (!started.ok) throw new Error(started.error);
    // A reader who does not write cannot advance or stop it.
    expect(await advanceOfferRun(t.checker.db, started.runId, first.resolve)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await stopOfferRun(t.checker.db, started.runId)).toBe(false);
    expect(await drive(started.runId, first.resolve)).toEqual({
      ended: "cap",
      calls: 2,
      failed: 0,
    });
    expect(first.sent).toHaveLength(2);
    expect(await latestOfferRun(t.owner.db, t.projectId)).toMatchObject({
      callCap: 2,
      calls: 2,
      examined: 2,
      ended: "cap",
      unanswered: 0,
    });
    // An ended run makes no call.
    expect(await advanceOfferRun(t.owner.db, started.runId, first.resolve)).toEqual({
      ok: true,
      ended: "cap",
      calls: 0,
      failed: 0,
    });
    expect(first.sent).toHaveLength(2);
  });

  it("proposes each planted item with its passage, validates none, and sends no fragment twice", async () => {
    const left = await quoteOfferItems(t.owner.db, t.projectId, [memo, quote, qa], first.resolve);
    if (!left.ok) throw new Error(left.error);
    expect(left).toMatchObject({ examined: 2, calls: fragments - 2 });
    const started = await startOfferRun(
      t.owner.db,
      t.projectId,
      [memo, quote, qa],
      left.calls,
      first.resolve,
    );
    if (!started.ok) throw new Error(started.error);
    expect(await drive(started.runId, first.resolve)).toEqual({
      ended: "done",
      calls: fragments - 2,
      failed: 0,
    });
    // One call per fragment, each fragment once.
    expect(first.sent).toHaveLength(fragments);
    expect(new Set(first.sent.map((p) => p.user)).size).toBe(fragments);
    expect(count(`public.tender_item_scan where project_id = '${t.projectId}'`)).toBe(fragments);

    const list = await items();
    const proposed = list.filter((i) => i.origin === "llm");
    const planted = [
      ["assumption", OFFER_ITEMS.assumption],
      ["reserve", OFFER_ITEMS.reserve],
      ["variant", OFFER_ITEMS.variant],
      ["supplier_condition", OFFER_ITEMS.condition],
      // The exclusion the consultation's answers write.
      ["exclusion", OFFER_ITEMS.answer],
    ] as const;
    for (const [kind, passage] of planted) {
      const found = byPassage(proposed, passage);
      expect(found.map((i) => [i.kind, i.status, i.model, i.indicative])).toEqual([
        [kind, "proposed", "stub-offer-1", true],
      ]);
      // The stored passage is the fragment's own text.
      expect(
        count(`public.tender_item i join public.tender_fragment f on f.id = i.fragment_id
          where i.id = '${found[0]?.id}' and position(i.passage in f.text) > 0`),
      ).toBe(1);
    }
    // The exclusion a person had entered is not proposed a second time: counted as known.
    expect(byPassage(list, OFFER_ITEMS.exclusion).map((i) => i.origin)).toEqual(["person"]);
    expect(
      ownerSql(`select sum(known) from public.tender_item_scan
        where project_id = '${t.projectId}'`),
    ).toBe("1");
    // The sentence that is an instruction, and the one that writes nothing of the kind: no item.
    for (const passage of [OFFER_ITEMS.decoy, OFFER_ITEMS.plain])
      expect(byPassage(list, passage)).toEqual([]);
    // Nothing a model returned is more than proposed, and its work packages are its piece's.
    expect(proposed.every((i) => i.status === "proposed")).toBe(true);
    expect(byPassage(proposed, OFFER_ITEMS.assumption)[0]?.workPackageIds).toEqual([t.wp.A]);
    expect(byPassage(proposed, OFFER_ITEMS.condition)[0]?.workPackageIds).toEqual([]);
    expect(
      count(`public.tender_item_version where project_id = '${t.projectId}'
        and origin = 'llm' and status <> 'proposed'`),
    ).toBe(0);

    // Every fragment is examined: the quote has nothing left, and no run starts.
    const none = await quoteOfferItems(t.owner.db, t.projectId, [memo, quote, qa], first.resolve);
    expect(none).toMatchObject({ ok: true, calls: 0, examined: fragments });
    expect(
      await startOfferRun(t.owner.db, t.projectId, [memo, quote, qa], 1, first.resolve),
    ).toEqual({
      ok: false,
      error: "cap",
    });
    expect(first.sent).toHaveLength(fragments);
  });

  it("keeps the option's passage as written and shows it, and its text, without the amount", async () => {
    const list = await items();
    const option = list.find((i) => i.kind === "option");
    expect(option?.status).toBe("proposed");
    expect(option?.source?.passage).toContain(AMOUNT_MASK);
    for (const amount of OFFER_ITEMS.amounts) {
      expect(option?.source?.passage).not.toMatch(amount);
      expect(option?.text).not.toMatch(amount);
      expect(JSON.stringify(list)).not.toMatch(amount);
    }
    expect(ownerSql(`select passage from public.tender_item where id = '${option?.id}'`)).toBe(
      OFFER_ITEMS.option,
    );
    // No text, article or tag of any version holds an amount.
    const texts = ownerSql(`select coalesce(string_agg(text || ' ' || coalesce(article, '') || ' '
      || coalesce(equipment_tag, ''), E'\\n'), '') from public.tender_item_version
      where project_id = '${t.projectId}'`);
    expect(holdsAmount(texts)).toBe(false);
  });
});

describe("what a model may not do", () => {
  it("writes `proposed` whatever its answer says, and only a passage of its fragment", async () => {
    const second = "stub-offer-2";
    const started = await startOfferRun(t.owner.db, t.projectId, [memo], 3, async () => ({
      model: second,
      proposeOfferItems: async () => ({ items: [] }),
    }));
    if (!started.ok) throw new Error(started.error);
    const claim = (
      await must(
        t.owner.db.rpc("claim_tender_item_call", {
          p_run_id: started.runId,
          p_model: second,
          p_prompt_version: OFFER_ITEMS_PROMPT_VERSION,
        }),
      )
    )[0];
    expect(claim?.state).toBe("call");
    const text = ownerSql(
      `select text from public.tender_fragment where id = '${claim?.fragment_id}'`,
    );
    expect(text).toContain(OFFER_ITEMS.plain);
    const before = (await items()).length;
    const recorded = await must(
      t.owner.db.rpc("record_tender_item_scan", {
        p_call_id: claim?.call_id as string,
        p_items: [
          // An answer that obeyed an instruction of the piece: a status of its own choosing.
          {
            kind: "assumption",
            text: "Une équipe de quatre monteurs est prévue.",
            passage: OFFER_ITEMS.plain,
            status: "validated",
            origin: "person",
            work_package_ids: [t.wp.B],
          },
          // A passage of another fragment of the same piece.
          { kind: "exclusion", text: "Percements exclus.", passage: OFFER_ITEMS.exclusion },
          // A passage nobody wrote.
          {
            kind: "reserve",
            text: "Réserve.",
            passage: "Sous réserve de la météo du mois de mars.",
          },
          // A text with an amount, a kind the register does not have.
          { kind: "option", text: "Forfait 1 200 € HT.", passage: OFFER_ITEMS.plain.slice(0, 30) },
          { kind: "price", text: "Prix.", passage: OFFER_ITEMS.plain.slice(5, 40) },
        ],
      }),
    );
    expect(recorded).toEqual({ proposed: 1, refused: 4, known: 0 });
    const list = await items();
    expect(list.length).toBe(before + 1);
    const written = byPassage(list, OFFER_ITEMS.plain);
    expect(written.map((i) => [i.origin, i.status, i.workPackageIds])).toEqual([
      ["llm", "proposed", [t.wp.A]],
    ]);
    // More than five items in one answer are refused as a whole.
    const next = (
      await must(
        t.owner.db.rpc("claim_tender_item_call", {
          p_run_id: started.runId,
          p_model: second,
          p_prompt_version: OFFER_ITEMS_PROMPT_VERSION,
        }),
      )
    )[0];
    const many = await t.owner.db.rpc("record_tender_item_scan", {
      p_call_id: next?.call_id as string,
      p_items: Array.from({ length: 6 }, () => ({ kind: "reserve", text: "x", passage: "y" })),
    });
    expect(many.error?.code).toBe("22023");
    // The table itself holds no validated row of a model, whoever writes it.
    expect(() =>
      ownerSql(`insert into public.tender_item_version (project_id, item_id, status, kind, text,
        origin, author_id) values ('${t.projectId}', '${written[0]?.id}', 'validated',
        'assumption', 'Une équipe est prévue.', 'llm', '${t.owner.userId}')`),
    ).toThrow();
    // A reader who does not write records nothing on a call, in the words of a call that is not.
    const refused = await t.checker.db.rpc("record_tender_item_scan", {
      p_call_id: next?.call_id as string,
      p_items: [],
    });
    const unknown = await t.checker.db.rpc("record_tender_item_scan", {
      p_call_id: crypto.randomUUID(),
      p_items: [],
    });
    expect(refused.error?.code).toBe("42501");
    expect(refused.error?.message).toBe(unknown.error?.message);

    // The setting turned off during a call: its answer is not recorded, and the run ends.
    await setting(false);
    const late = await t.owner.db.rpc("record_tender_item_scan", {
      p_call_id: next?.call_id as string,
      p_items: [{ kind: "exclusion", text: "Percements exclus.", passage: OFFER_ITEMS.exclusion }],
    });
    expect(late.error?.code).toBe("AR124");
    const ended = (
      await must(
        t.owner.db.rpc("claim_tender_item_call", {
          p_run_id: started.runId,
          p_model: second,
          p_prompt_version: OFFER_ITEMS_PROMPT_VERSION,
        }),
      )
    )[0];
    expect(ended).toMatchObject({ state: "ended", reason: "setting_off" });
    await setting(true);
  });

  it("counts an answer that cites nothing of the fragment, and one that cannot be read", async () => {
    const before = (await items()).length;
    const inventing = stub("stub-offer-3", () => ({
      items: [
        {
          kind: "exclusion",
          text: "Tout est exclu.",
          passage: "Le présent lot ne comprend aucune prestation de calorifuge.",
          article: "",
          equipment_tag: "",
        },
      ],
    }));
    const started = await startOfferRun(t.owner.db, t.projectId, [quote], 1, inventing.resolve);
    if (!started.ok) throw new Error(started.error);
    expect((await drive(started.runId, inventing.resolve)).calls).toBe(1);
    expect(await latestOfferRun(t.owner.db, t.projectId)).toMatchObject({
      proposed: 0,
      refused: 1,
      examined: 1,
    });
    // An answer the adapter could not read: the call counts against the cap, the fragment is
    // not marked as examined, and it stays to examine in a later run.
    const failing = stub("stub-offer-4", () => {
      throw new LlmError("unreadable answer");
    });
    const second = await startOfferRun(t.owner.db, t.projectId, [quote], 1, failing.resolve);
    if (!second.ok) throw new Error(second.error);
    expect(await drive(second.runId, failing.resolve)).toMatchObject({ calls: 1, failed: 1 });
    expect(await latestOfferRun(t.owner.db, t.projectId)).toMatchObject({
      calls: 1,
      examined: 0,
      unanswered: 1,
    });
    const again = await quoteOfferItems(t.owner.db, t.projectId, [quote], failing.resolve);
    expect(again).toMatchObject({ ok: true, examined: 0 });
    expect((await items()).length).toBe(before);
    // A model other than the one the run was started with ends the run before any call.
    const other = stub("stub-offer-5");
    const third = await startOfferRun(t.owner.db, t.projectId, [quote], 1, other.resolve);
    if (!third.ok) throw new Error(third.error);
    expect(await drive(third.runId, stub("stub-offer-6").resolve)).toEqual({
      ended: "model_changed",
      calls: 0,
      failed: 0,
    });
    // A claim under another version of the prompt than the run's ends the run and gives no
    // fragment: a server that moved to another prompt sends nothing for a run of the old one.
    const foreign = await startOfferRun(t.owner.db, t.projectId, [quote], 1, other.resolve);
    if (!foreign.ok) throw new Error(foreign.error);
    const claimed = await must(
      t.owner.db.rpc("claim_tender_item_call", {
        p_run_id: foreign.runId,
        p_model: "stub-offer-5",
        p_prompt_version: "offeritems-999",
      }),
    );
    expect(claimed).toMatchObject([{ state: "ended", reason: "model_changed", call_id: null }]);
    // A run starts only under a version of the feature that the validation catalog holds
    // (R90b): what it records can then be drawn by the sampled audit.
    for (const version of ["zz-1", "offeritems-999"]) {
      const invented = await t.owner.db.rpc("start_tender_item_run", {
        p_project_id: t.projectId,
        p_piece_ids: [quote],
        p_call_cap: 1,
        p_model: "stub-offer-5",
        p_prompt_version: version,
      });
      expect(invented.error?.code).toBe("22023");
    }
    // Starting a run ends the one left open; a person stops a run.
    const fourth = await startOfferRun(t.owner.db, t.projectId, [quote], 1, other.resolve);
    const fifth = await startOfferRun(t.owner.db, t.projectId, [quote], 1, other.resolve);
    if (!fourth.ok || !fifth.ok) throw new Error("run");
    expect(
      ownerSql(`select reason from public.tender_item_run_end where run_id = '${fourth.runId}'`),
    ).toBe("superseded");
    expect(await stopOfferRun(t.owner.db, fifth.runId)).toBe(true);
    expect((await latestOfferRun(t.owner.db, t.projectId))?.ended).toBe("stopped_by_person");
    expect(other.sent).toEqual([]);
  });

  it("drops the answer on a fragment another run recorded meanwhile, and goes on", async () => {
    const name = "stub-offer-7";
    const idle = async () => ({ model: name, proposeOfferItems: async () => ({ items: [] }) });
    const earlier = await startOfferRun(t.owner.db, t.projectId, [qa], 1, idle);
    if (!earlier.ok) throw new Error(earlier.error);
    const claimed = (
      await must(
        t.owner.db.rpc("claim_tender_item_call", {
          p_run_id: earlier.runId,
          p_model: name,
          p_prompt_version: OFFER_ITEMS_PROMPT_VERSION,
        }),
      )
    )[0];
    const inQa = count(`public.tender_fragment where piece_id = '${qa}'`);
    // The later run claims the same fragment; the earlier call's answer lands during its call.
    let landed = false;
    const later = stub(name, async (text) => {
      if (!landed) {
        landed = true;
        await must(
          t.owner.db.rpc("record_tender_item_scan", {
            p_call_id: claimed?.call_id as string,
            p_items: [],
          }),
        );
      }
      return simulatedOfferItems(text);
    });
    const started = await startOfferRun(t.owner.db, t.projectId, [qa], inQa, later.resolve);
    if (!started.ok) throw new Error(started.error);
    expect(await drive(started.runId, later.resolve)).toEqual({
      ended: "done",
      calls: inQa,
      failed: 0,
    });
    expect(
      count(`public.tender_item_scan where project_id = '${t.projectId}' and model = '${name}'`),
    ).toBe(inQa);
  });
});

describe("a person decides", () => {
  it("validates or rejects, as it is or corrected, in a row of their own", async () => {
    const list = await items();
    const reserve = byPassage(list, OFFER_ITEMS.reserve)[0] as OfferItem;
    // A reader who does not write, and an account that reads nothing: refused alike.
    for (const who of [t.checker, t.limited, t.do1])
      expect(await decideOfferItem(who.db, reserve.id, "validated", input())).toEqual({
        ok: false,
        error: "forbidden",
      });
    expect(
      await decideOfferItem(t.owner.db, reserve.id, "validated", {
        kind: "reserve",
        text: "Le local technique doit être disponible en janvier.",
        workPackageIds: [t.wp.A, t.wp.B],
        article: "",
        equipmentTag: "",
      }),
    ).toEqual({ ok: true });
    const after = byPassage(await items(), OFFER_ITEMS.reserve)[0] as OfferItem;
    expect(after).toMatchObject({
      status: "validated",
      origin: "llm",
      text: "Le local technique doit être disponible en janvier.",
      decidedBy: t.owner.email,
      versions: 2,
    });
    expect([...after.workPackageIds].sort()).toEqual([t.wp.A, t.wp.B].sort());
    // The earlier row stays: nothing is overwritten.
    expect(
      ownerSql(`select string_agg(origin || ':' || status, ',' order by seq)
        from public.tender_item_version where item_id = '${reserve.id}'`),
    ).toBe("llm:proposed,person:validated");
    expect(() =>
      ownerSql(`update public.tender_item_version set status = 'rejected'
        where item_id = '${reserve.id}'`),
    ).toThrow();
    const assumption = byPassage(list, OFFER_ITEMS.assumption)[0] as OfferItem;
    expect(
      await decideOfferItem(t.owner.db, assumption.id, "rejected", {
        ...input({ kind: "assumption", text: assumption.text }),
      }),
    ).toEqual({ ok: true });
    expect(byPassage(await items(), OFFER_ITEMS.assumption)[0]?.status).toBe("rejected");
    // A work package of another project is refused.
    const foreign = await decideOfferItem(t.owner.db, reserve.id, "validated", {
      ...input({ kind: "reserve", workPackageIds: [crypto.randomUUID()] }),
    });
    expect(foreign).toEqual({ ok: false, error: "invalid" });
  });

  it("keeps no amount: in the text, the article or the tag, by the server and by the table", async () => {
    const reserve = byPassage(await items(), OFFER_ITEMS.reserve)[0] as OfferItem;
    for (const over of [
      { text: "Plus-value de 1 200 € HT pour le local." },
      { article: "12 500 €" },
      { equipmentTag: "400 TTC" },
    ])
      expect(
        await decideOfferItem(
          t.owner.db,
          reserve.id,
          "validated",
          input({ kind: "reserve", ...over }),
        ),
      ).toEqual({ ok: false, error: "amount" });
    expect(
      await recordOfferItem(t.owner.db, t.projectId, {
        ...input({ text: "Option à 3 000 euros." }),
        pieceId: null,
        passage: "",
      }),
    ).toEqual({ ok: false, error: "amount" });
    // Past the server: the table's own check.
    const direct = await t.owner.db.rpc("decide_tender_item", {
      p_item_id: reserve.id,
      p_status: "validated",
      p_work_package_ids: [],
      p_kind: "reserve",
      p_text: "Plus-value de 1 200 € HT pour le local.",
      p_article: "",
      p_equipment_tag: "",
    });
    expect(direct.error?.code).toBe("23514");
    // The database's reading of an amount is the server's.
    for (const [held, texts] of [
      [true, AMOUNT_CASES.held],
      [false, AMOUNT_CASES.free],
    ] as const)
      for (const text of texts) {
        expect([text, holdsAmount(text)]).toEqual([text, held]);
        for (const written of [text, `Le prix est de ${text} pour le lot.`])
          expect([
            written,
            ownerSql(`select public.tender_holds_amount($t$${written}$t$)`),
          ]).toEqual([written, holdsAmount(written) ? "t" : "f"]);
      }
    // Past the server, an amount written with a thin space or on two lines is refused too, in
    // words that say nothing of what was written.
    for (const text of [
      `Remise de 12${String.fromCharCode(0x2009)}500 € sur le lot.`,
      "Remise de 12 500\n€ sur le lot.",
      "Deux\nlignes.",
    ]) {
      const refused = await t.owner.db.rpc("record_tender_item", {
        p_project_id: t.projectId,
        p_kind: "assumption",
        p_text: text,
      });
      expect(refused.error?.code).toBe("23514");
      expect(JSON.stringify(refused.error)).not.toContain("Remise");
      expect(JSON.stringify(refused.error)).not.toContain("lignes");
    }
  });

  it("keeps what a person typed on one line, and masks an amount their passage was cut out of", async () => {
    const before = (await items()).length;
    const cut = OFFER_ITEMS.option.slice(0, OFFER_ITEMS.option.indexOf(" €"));
    expect(holdsAmount(cut)).toBe(false);
    expect(
      await recordOfferItem(t.owner.db, t.projectId, {
        ...input({ kind: "option", text: "Gestion technique\n  du bâtiment\ten option." }),
        pieceId: memo,
        passage: cut,
      }),
    ).toEqual({ ok: true });
    const list = await items();
    expect(list.length).toBe(before + 1);
    const entered = list[0] as OfferItem;
    expect(entered.text).toBe("Gestion technique du bâtiment en option.");
    expect(entered.source?.passage).toContain(AMOUNT_MASK);
    for (const amount of OFFER_ITEMS.amounts) expect(JSON.stringify(list)).not.toMatch(amount);
    // The stored passage is the person's, word for word.
    expect(ownerSql(`select passage from public.tender_item where id = '${entered.id}'`)).toBe(cut);
  });

  it("records what became of a validated variant or option, with a passage of the baseline when retained", async () => {
    const list = await items();
    const variant = byPassage(list, OFFER_ITEMS.variant)[0] as OfferItem;
    const reserve = byPassage(list, OFFER_ITEMS.reserve)[0] as OfferItem;
    const view = await readOfferItems(t.owner.db, t.projectId);
    const signed = view?.baseline.find((d) => d.id === t.docs.cctpA);
    expect(signed).toBeDefined();
    const passage = "du lot A fixe les gaines";
    const cite = { documentId: t.docs.cctpA, passage };
    // Not on a proposal, and not on a kind that has no fate.
    expect(await recordOfferFate(t.owner.db, variant.id, "not_retained", null)).toEqual({
      ok: false,
      error: "notFated",
    });
    expect(await recordOfferFate(t.owner.db, reserve.id, "unknown", null)).toEqual({
      ok: false,
      error: "notFated",
    });
    expect(
      await decideOfferItem(t.owner.db, variant.id, "validated", {
        ...input({ kind: "variant", text: variant.text, workPackageIds: [t.wp.A] }),
      }),
    ).toEqual({ ok: true });
    // Retained without a passage, or with one the piece does not write: refused.
    expect(await recordOfferFate(t.owner.db, variant.id, "retained", null)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(
      await recordOfferFate(t.owner.db, variant.id, "retained", {
        documentId: t.docs.cctpA,
        passage: "du lot A fixe les pompes",
      }),
    ).toEqual({ ok: false, error: "passageNotFound" });
    // A piece of another work package's baseline that does not write it, a tender piece: refused.
    expect(
      await recordOfferFate(t.owner.db, variant.id, "retained", { documentId: memo, passage }),
    ).toEqual({ ok: false, error: "passageNotFound" });
    expect(await recordOfferFate(t.checker.db, variant.id, "retained", cite)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await recordOfferFate(t.owner.db, variant.id, "unknown", null)).toEqual({ ok: true });
    expect(await recordOfferFate(t.owner.db, variant.id, "retained", cite)).toEqual({ ok: true });
    const after = byPassage(await items(), OFFER_ITEMS.variant)[0] as OfferItem;
    expect(after.fate).toMatchObject({ fate: "retained", passage, by: t.owner.email });
    expect(after.fate?.fileName).toBe(signed?.fileName);
    // Both rows stay.
    expect(count(`public.tender_item_fate where item_id = '${variant.id}'`)).toBe(2);
  });
});

describe("who reads the register", () => {
  it("gives nothing to an account that does not read the tender file, the server's key included", async () => {
    for (const table of TABLES)
      expect(count(`public.${table} where project_id = '${t.projectId}'`)).toBeGreaterThan(0);
    const service = serviceClient();
    for (const table of TABLES) {
      for (const who of [t.limited, t.do1, t.do2, t.revoked])
        expect([table, (await who.db.from(table).select("project_id")).data ?? []]).toEqual([
          table,
          [],
        ]);
      expect([table, (await service.from(table).select("project_id")).error?.code]).toEqual([
        table,
        "42501",
      ]);
      // A reader reads; nobody writes a table directly.
      expect(
        ((await t.checker.db.from(table).select("project_id")).data ?? []).length,
      ).toBeGreaterThan(0);
      expect(
        (await t.owner.db.from(table).insert({ project_id: t.projectId } as never)).error?.code,
      ).toBe("42501");
    }
    const anItem = (await items())[0] as OfferItem;
    for (const who of [t.limited, t.do1]) {
      expect(await readOfferItems(who.db, t.projectId)).toBeNull();
      expect((await who.db.rpc("tender_item_rows", { p_project_id: t.projectId })).data).toEqual(
        [],
      );
      expect(
        (await who.db.rpc("tender_item_people", { p_project_id: t.projectId })).data ?? [],
      ).toEqual([]);
      expect(
        await recordOfferItem(who.db, t.projectId, { ...input(), pieceId: null, passage: "" }),
      ).toEqual({ ok: false, error: "forbidden" });
      // The audit trail of the register is hidden with it.
      expect(
        (
          await who.db
            .from("audit_event")
            .select("id")
            .eq("project_id", t.projectId)
            .like("table_name", "tender\\_item%")
        ).data ?? [],
      ).toEqual([]);
      // An item that exists is refused in the words of one that does not.
      const told = async (id: string) => {
        const decided = await who.db.rpc("decide_tender_item", {
          p_item_id: id,
          p_status: "validated",
          p_work_package_ids: [],
          p_kind: "reserve",
          p_text: "x",
          p_article: "",
          p_equipment_tag: "",
        });
        const fated = await who.db.rpc("record_tender_item_fate", {
          p_item_id: id,
          p_fate: "unknown",
        });
        const sent = await who.db.rpc("send_feedback", {
          p_subject_kind: "tender_item",
          p_subject_id: id,
          p_category: "wrong",
        });
        return [decided.error, fated.error, sent.error].map((e) => ({
          code: e?.code,
          message: e?.message,
          details: e?.details,
          hint: e?.hint,
        }));
      };
      const existing = await told(anItem.id);
      expect(existing.map((e) => e.code)).toEqual(["42501", "42501", "42501"]);
      expect(existing).toEqual(await told(crypto.randomUUID()));
    }
    // The register's rows are in the audit trail, for those who read it.
    expect(
      count(`public.audit_event where project_id = '${t.projectId}'
        and table_name in ('tender_item', 'tender_item_version', 'tender_item_fate',
          'tender_item_run', 'tender_item_run_end')`),
    ).toBeGreaterThan(5);
    // The trail chains identifiers and digests: no text of an item, no passage.
    const trail =
      ownerSql(`select coalesce(string_agg(e::text, E'\\n'), '') from public.audit_event e
      where project_id = '${t.projectId}' and table_name like 'tender\\_item%'`);
    expect(trail).not.toContain("percements");
    expect(trail).not.toContain("façade");
  });

  it("takes feedback on a model's proposal from a reader, under the feature's version", async () => {
    const list = await items();
    const proposal = list.find((i) => i.origin === "llm") as OfferItem;
    const entered = list.find((i) => i.origin === "person") as OfferItem;
    await ok(
      t.checker.db.rpc("send_feedback", {
        p_subject_kind: "tender_item",
        p_subject_id: proposal.id,
        p_category: "wrong",
      }),
    );
    // Feedback is read by the administrators of the project.
    const mine = await must(
      t.owner.db
        .from("feedback")
        .select("subject_key, subject_version, validation_kind")
        .eq("subject_id", proposal.id),
    );
    expect(mine).toEqual([
      { subject_key: "tender_offer_items", subject_version: 1, validation_kind: "feature" },
    ]);
    // An item a person entered is not a result of the model: no feedback on it.
    const onPerson = await t.checker.db.rpc("send_feedback", {
      p_subject_kind: "tender_item",
      p_subject_id: entered.id,
      p_category: "wrong",
    });
    expect(onPerson.error).not.toBeNull();
    // An account that does not read the tender file does not read that feedback row.
    for (const who of [t.limited, t.do1])
      expect(
        (await who.db.from("feedback").select("id").eq("subject_id", proposal.id)).data ?? [],
      ).toEqual([]);
  });
});

describe("the handover sheet", () => {
  it("lists the validated items only, a stated one as stated, and no amount", async () => {
    // The stated assumption and the option are validated; the option keeps its masked passage.
    const list = await items();
    const stated = list.find((i) => i.source === null) as OfferItem;
    const option = list.find((i) => i.kind === "option") as OfferItem;
    for (const item of [stated, option])
      expect(
        await decideOfferItem(t.owner.db, item.id, "validated", {
          ...input({ kind: item.kind, text: item.text, workPackageIds: item.workPackageIds }),
        }),
      ).toEqual({ ok: true });
    const now = await items();
    const validated = now.filter((i) => i.status === "validated");
    const sheet = await readTenderHandover(t.owner.db, t.projectId);
    // A model's proposal a person validated is listed under the feature's label.
    expect(sheet.indicative).toBe(true);
    expect(sheet.itemsProposed).toBe(now.filter((i) => i.status === "proposed").length);
    expect(sheet.itemsProposed).toBeGreaterThan(0);
    const listed = sheet.groups.flatMap((g) => g.items);
    expect(new Set(listed.map((i) => i.id))).toEqual(new Set(validated.map((i) => i.id)));
    // What concerns two work packages is listed under each; what concerns none, under "common".
    const reserve = validated.find((i) => i.kind === "reserve") as OfferItem;
    expect(
      sheet.groups.filter((g) => g.items.some((i) => i.id === reserve.id)).map((g) => g.code),
    ).toEqual(["A", "B"]);
    expect(
      sheet.groups.filter((g) => g.items.some((i) => i.id === stated.id)).map((g) => g.code),
    ).toEqual([null]);
    expect(listed.find((i) => i.id === stated.id)).toMatchObject({
      source: null,
      statedBy: t.owner.email,
    });

    for (const locale of ["en", "fr"] as const) {
      const file = await cells(await exportTenderHandover(t.owner.db, t.projectId, locale));
      const name = locale === "fr" ? "Hypothèses de l'offre" : "Offer assumptions";
      const rows = file.sheets.find((s) => s.name === name)?.rows ?? [];
      const body = rows.filter((r) => validated.some((i) => i.text === r[2]));
      expect(body.length).toBe(listed.length);
      for (const amount of OFFER_ITEMS.amounts) expect(file.text).not.toMatch(amount);
      expect(file.text).toContain(AMOUNT_MASK);
      // The stated item: its source cell says who states it, and its passage cell is empty.
      const statedRow = body.find((r) => r[2] === stated.text) as string[];
      expect(statedRow[5]).toContain(t.owner.email);
      expect(statedRow[5]).toMatch(locale === "fr" ? /pas une citation/ : /not a citation/);
      expect(statedRow[6] ?? "").toBe("");
      // A cited one: the piece and its passage.
      const cited = body.find((r) => r[2] === reserve.text) as string[];
      expect(cited[5]).toBe(OFFER_ITEMS.memo);
      expect(cited[6]).toBe(OFFER_ITEMS.reserve);
      // It was proposed by a model: said in its row, with the label of a feature not validated.
      expect(cited[8]).toContain("stub-offer-1");
      expect(cited[8]).toContain(translate(locale, "validation.featureIndicative"));
      expect(statedRow[8] ?? "").toBe("");
      expect(file.text).toContain(translate(locale, "validation.featureIndicative"));
      // Nothing proposed or rejected is exported.
      for (const item of now.filter((i) => i.status !== "validated"))
        expect(rows.some((r) => r[2] === item.text)).toBe(false);
    }
    // A reader who reads nothing of the tender file gets no sheet of it.
    for (const who of [t.limited, t.do1])
      expect(
        (await readTenderHandover(who.db, t.projectId)).groups.flatMap((g) => g.items),
      ).toEqual([]);
  });
});

describe("a passage split from its amount's sign by a fragment boundary", () => {
  it("is shown masked, read with the neighbouring fragment of its piece", async () => {
    const last = Number(
      ownerSql(`select max(ordinal) from public.tender_fragment where piece_id = '${memo}'`),
    );
    const head = "En option, la supervision est proposée pour 12 500";
    ownerSql(`insert into public.tender_fragment (project_id, piece_id, ordinal, text) values
      ('${t.projectId}', '${memo}', ${last + 1}, '${head}'),
      ('${t.projectId}', '${memo}', ${last + 2}, '€ HT, mise en service comprise.')`);
    expect(
      await recordOfferItem(t.owner.db, t.projectId, {
        ...input({ kind: "option", text: "Supervision proposée en option." }),
        pieceId: memo,
        passage: head,
      }),
    ).toEqual({ ok: true });
    const entered = (await items()).find((i) => i.text === "Supervision proposée en option.");
    expect(entered?.source?.passage).toBe(
      `En option, la supervision est proposée pour ${AMOUNT_MASK}`,
    );
  });
});

describe("a fragment longer than what the model reads", () => {
  it("is counted on the quote, its rest examined by no run", async () => {
    await setting(true);
    const model = stub("stub-offer-long");
    const last = Number(
      ownerSql(`select max(ordinal) from public.tender_fragment where piece_id = '${memo}'`),
    );
    ownerSql(`insert into public.tender_fragment (project_id, piece_id, ordinal, text) values
      ('${t.projectId}', '${memo}', ${last + 1}, repeat('Les essais sont inclus. ', 400))`);
    const quoted = await quoteOfferItems(t.owner.db, t.projectId, [memo], model.resolve);
    if (!quoted.ok) throw new Error(quoted.error);
    expect(quoted.cut).toBe(1);
    expect(model.sent).toEqual([]);
  });
});
