import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OfferItemModel, OfferItemsAnswer } from "@/lib/llm";
import { sha256 } from "@/lib/specification/import.server";
import { AMOUNT_MASK } from "@/lib/tender/amounts";
import {
  createTenderAudit,
  readTenderAudits,
  recordTenderVerdict,
} from "@/lib/tender/audit.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import {
  advanceOfferRun,
  decideOfferItem,
  offerItems,
  quoteOfferItems,
  recordOfferItem,
  setTenderModelSetting,
  startOfferRun,
} from "@/lib/tender/items.server";
import { simulatedOfferItems } from "@/lib/tender/items-simulated";
import { buildOfferFile, OFFER_ITEMS } from "../fixtures/tender";
import { type AccessProject, type Account, accessProject, ok } from "./access-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R90b: the sampled audit of the offer assumptions a model proposes. A campaign of the tender
// file draws each proposed item as the model wrote it, and the fragments the model was sent and
// kept nothing of, which is where a miss hides; an item a person entered is never drawn; each
// result is in one campaign only; and none of it is read or run outside the administrators, who
// read the tender file and run the audits.

let t: AccessProject;
let admin: Account;
/** An administrator who did not create the project: reads the tender file, runs the audits. */
let officer: Account;
/** An approver and nothing else: reads the project, not the tender file, runs no audit. */
let approver: Account;
let pieces: string[];
let hand: string;
let corrected: string;

const SUBJECT = "tender_offer_items";
const CORRECTION = "Les percements restent hors de l'offre (corrigé à la relecture).";
const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));
/** The scans of the project under a model, by what the audit makes of them. */
const scans = (model: string, where: string) =>
  count(`public.tender_item_scan where project_id = '${t.projectId}' and model = '${model}'
    and ${where}`);

function stub(
  name: string,
  answer: (text: string) => OfferItemsAnswer | Promise<OfferItemsAnswer> = simulatedOfferItems,
) {
  const model: OfferItemModel = {
    model: name,
    async proposeOfferItems(_prompt, fragment) {
      return answer(fragment.text);
    },
  };
  return async () => model;
}

/** Runs a model over the pieces until nothing is left, or over `cap` calls. */
async function run(
  name: string,
  over: string[],
  cap?: number,
  answer?: Parameters<typeof stub>[1],
) {
  const resolve = stub(name, answer);
  const left = await quoteOfferItems(t.owner.db, t.projectId, over, resolve);
  if (!left.ok) throw new Error(left.error);
  const started = await startOfferRun(t.owner.db, t.projectId, over, cap ?? left.calls, resolve);
  if (!started.ok) throw new Error(started.error);
  for (let i = 0; i < 60; i++) {
    const step = await advanceOfferRun(t.owner.db, started.runId, resolve, 4);
    if (!step.ok) throw new Error(`advance: ${step.error}`);
    if (step.ended) return;
  }
  throw new Error("the run did not end");
}

async function draw(db: Db = t.owner.db) {
  const drawn = await createTenderAudit(db, t.projectId);
  if (!drawn.ok) throw new Error(drawn.error);
  return drawn.id;
}

async function campaign(auditId?: string, db: Db = t.owner.db) {
  const view = await readTenderAudits(db, t.projectId, auditId);
  if (!view.allowed || !view.audit) throw new Error("no campaign is read");
  const { items } = view.audit;
  return {
    ...view.audit,
    proposals: items.flatMap((i) => (i.type === "proposal" ? [i] : [])),
    fragments: items.flatMap((i) => (i.type === "fragment" ? [i] : [])),
    findings: items.flatMap((i) => (i.type === "finding" ? [i] : [])),
  };
}

/** The populations a campaign recorded for the offer assumptions, by stratum. */
const populations = (auditId: string) =>
  ownerSql(`select coalesce(string_agg(stratum::text || '=' || population, ' '
      order by stratum::text), '')
    from public.tender_sampled_audit_stratum
    where audit_id = '${auditId}' and subject_key = '${SUBJECT}'`);

/** Whether the recorded seed gives the recorded order again. */
const seedGivesOrder = (auditId: string) =>
  ownerSql(`select array_agg(i.drawn_order order by sha256(convert_to(a.seed::text || ':'
        || coalesce(i.finding_id, i.offer_item_id, i.scan_id)::text, 'UTF8')))
      = array_agg(i.drawn_order order by i.drawn_order)
    from public.tender_sampled_audit_item i
    join public.tender_sampled_audit a on a.id = i.audit_id where a.id = '${auditId}'`);

beforeAll(async () => {
  t = await accessProject();
  admin = await newUser();
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
  [officer, approver] = await Promise.all([newUser(), newUser()]);
  for (const [who, role] of [
    [officer, "administrator"],
    [approver, "approver"],
  ] as const)
    await must(
      t.owner.db.rpc("grant_role", {
        p_project_id: t.projectId,
        p_email: who.email,
        p_role: role,
      }),
    );
  // The checker reads the tender file and runs no audit.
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
  pieces = paths.map(
    (path) =>
      (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId,
  );
  expect(await setTenderModelSetting(admin.db, true, "Fabricated Operator")).toEqual({ ok: true });

  // A model reads every fragment; a person enters an item of their own and corrects one of
  // the model's while validating it.
  await run("stub-audit-1", pieces);
  expect(
    await recordOfferItem(t.owner.db, t.projectId, {
      kind: "assumption",
      text: "Le chantier est accessible aux poids lourds.",
      workPackageIds: [],
      article: "",
      equipmentTag: "",
      pieceId: null,
      passage: "",
    }),
  ).toEqual({ ok: true });
  const list = await offerItems(t.owner.db, t.projectId);
  hand = list.find((i) => i.origin === "person")?.id as string;
  corrected = list.find((i) => i.source?.passage === OFFER_ITEMS.exclusion)?.id as string;
  expect(hand).toBeTruthy();
  expect(corrected).toBeTruthy();
  expect(
    await decideOfferItem(t.owner.db, corrected, "validated", {
      kind: "exclusion",
      text: CORRECTION,
      workPackageIds: [],
      article: "",
      equipmentTag: "",
    }),
  ).toEqual({ ok: true });
}, 240_000);

afterAll(async () => {
  await setTenderModelSetting(admin.db, false, "Fabricated Operator");
});

describe("a campaign over what a model proposed", () => {
  let first: string;
  let second: string;

  it("draws each item as the model wrote it, and the fragments it kept nothing of", async () => {
    const proposed = count(
      `public.tender_item where project_id = '${t.projectId}' and origin = 'llm'`,
    );
    const nothing = scans("stub-audit-1", "outcome = 'none' and known = 0");
    // The fixture plants six items and writes sentences that are none.
    expect(proposed).toBeGreaterThanOrEqual(6);
    expect(nothing).toBeGreaterThan(0);
    expect(proposed).toBeLessThanOrEqual(15);
    expect(nothing).toBeLessThanOrEqual(30);

    first = await draw();
    const audit = await campaign();
    expect(audit.id).toBe(first);
    expect(populations(first)).toBe(`finding=${proposed} no_gap=${nothing}`);
    expect(audit.findings).toEqual([]);
    expect(audit.proposals).toHaveLength(proposed);
    expect(audit.fragments).toHaveLength(nothing);
    expect(audit.items.map((i) => i.order)).toEqual(audit.items.map((_, index) => index + 1));
    expect(seedGivesOrder(first)).toBe("t");

    for (const item of audit.items) {
      expect(item.subjectKey).toBe(SUBJECT);
      expect(item.subjectVersion).toBe(1);
      expect(item.indicative).toBe(true);
      expect(item.verdict).toBeNull();
    }
    for (const item of audit.proposals) {
      expect(item.stratum).toBe("finding");
      expect(item.proposal.model).toBe("stub-audit-1");
      expect(item.proposal.source.pieceName).not.toBe("");
    }
    // The item a person entered is not a result of the model.
    expect(audit.proposals.map((i) => i.proposal.id)).not.toContain(hand);
    // The item a person corrected is judged as the model wrote it.
    const judged = audit.proposals.find((i) => i.proposal.id === corrected);
    expect(judged?.proposal.passage).toBe(OFFER_ITEMS.exclusion);
    expect(judged?.proposal.text).not.toBe(CORRECTION);
    expect(judged?.proposal.text).toBe(
      ownerSql(`select text from public.tender_item_version
        where item_id = '${corrected}' and origin = 'llm'`),
    );
    // The option's passage writes its price: shown masked, like every text of the campaign.
    const option = audit.proposals.find((i) => i.proposal.kind === "option");
    expect(option?.proposal.passage).toContain(AMOUNT_MASK);
    const shown = JSON.stringify(audit.items);
    for (const amount of OFFER_ITEMS.amounts) expect(shown).not.toMatch(amount);
    for (const item of audit.fragments) {
      expect(item.stratum).toBe("no_gap");
      expect(item.fragment.model).toBe("stub-audit-1");
      expect(item.fragment.text.length).toBeGreaterThan(0);
      // A whole fragment is shown with no number at all.
      expect(item.fragment.text).not.toMatch(/\p{Nd}/u);
    }
    // The sentence that writes nothing of the kind is among the fragments to judge, or is in
    // one of them.
    expect(audit.fragments.some((i) => i.fragment.text.includes(OFFER_ITEMS.plain))).toBe(true);
  });

  it("starts the next campaign where the last ended: nothing twice, and no fragment whose items were already known", async () => {
    // A second model reads the same pieces: what it finds is already in the register.
    await run("stub-audit-2", pieces);
    const again = scans("stub-audit-2", "outcome = 'none' and known > 0");
    const nothing = scans("stub-audit-2", "outcome = 'none' and known = 0");
    expect(again).toBeGreaterThan(0);
    expect(nothing).toBeGreaterThan(0);
    expect(scans("stub-audit-2", "outcome = 'proposed'")).toBe(0);
    // A third one answers with a passage its fragment does not write: refused, nothing kept.
    await run("stub-audit-3", [pieces[1] as string], 1, () => ({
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
    expect(scans("stub-audit-3", "outcome = 'refused' and known = 0")).toBe(1);
    // A fourth one answers the same on the memo, and on the fragment that writes the
    // assumption it also proposes that item again: its answer there was refused in part and
    // known in part, which is neither an empty answer nor a wholly refused one.
    await run("stub-audit-4", [pieces[0] as string], undefined, (text) => ({
      items: [
        ...(text.includes(OFFER_ITEMS.assumption)
          ? [
              {
                kind: "assumption" as const,
                text: "Accès par la façade nord.",
                passage: OFFER_ITEMS.assumption,
                article: "",
                equipment_tag: "",
              },
            ]
          : []),
        {
          kind: "exclusion" as const,
          text: "Tout est exclu.",
          passage: "Le présent lot ne comprend aucune prestation de calorifuge.",
          article: "",
          equipment_tag: "",
        },
      ],
    }));
    expect(scans("stub-audit-4", "outcome = 'refused' and known > 0")).toBe(1);
    const refusedWhole = 1 + scans("stub-audit-4", "outcome = 'refused' and known = 0");

    second = await draw();
    expect(
      ownerSql(`select b.period_start = a.period_end from public.tender_sampled_audit a,
        public.tender_sampled_audit b where a.id = '${first}' and b.id = '${second}'`),
    ).toBe("t");
    const audit = await campaign();
    expect(populations(second)).toBe(`no_gap=${nothing} other=${refusedWhole}`);
    expect(audit.proposals).toEqual([]);
    expect(refusedWhole).toBeLessThanOrEqual(5);
    expect(audit.fragments.map((i) => i.stratum).sort()).toEqual(
      [...Array(nothing).fill("no_gap"), ...Array(refusedWhole).fill("other")].sort(),
    );
    const refused = audit.fragments.find(
      (i) => i.stratum === "other" && i.fragment.model === "stub-audit-3",
    );
    expect(refused?.fragment).toMatchObject({ refused: 1 });
    // No result of the first campaign is in the second, and none of a scan that found again.
    expect(
      count(`public.tender_sampled_audit_item b
        join public.tender_sampled_audit_item a on a.audit_id = '${first}'
          and coalesce(a.offer_item_id, a.scan_id) = coalesce(b.offer_item_id, b.scan_id)
        where b.audit_id = '${second}'`),
    ).toBe(0);
    expect(
      count(`public.tender_sampled_audit_item i join public.tender_item_scan c on c.id = i.scan_id
        where i.project_id = '${t.projectId}' and c.known > 0`),
    ).toBe(0);
    // A draw with nothing new holds nothing.
    const empty = await draw();
    expect((await campaign(empty)).items).toEqual([]);
    expect(populations(empty)).toBe("");
  });

  it("cuts each stratum at its size, in the order of the seed", async () => {
    // More than a campaign draws: 40 fragments a model kept nothing of and 8 refused answers,
    // written as the database owner under a run of their own.
    ownerSql(`with f as (
        insert into public.tender_fragment (project_id, piece_id, ordinal, text)
        select '${t.projectId}', '${pieces[0]}', 10000 + n,
          'Gaine' || chr(9) || '120' || chr(9) || 'ml' || chr(9) || '45,00' || chr(9)
            || '5 400,00 ' || repeat('x', 5962) || ' total 12 ' || '500 € HT, ligne ' || n
        from generate_series(1, 48) n
        returning id, ordinal
      ), r as (
        insert into public.tender_item_run (project_id, model, prompt_version, quoted_calls,
          call_cap, started_by)
        values ('${t.projectId}', 'stub-audit-bulk', 'offeritems-1', 48, 48,
          '${t.owner.userId}')
        returning id
      ), c as (
        insert into public.tender_item_call (project_id, run_id, fragment_id, created_by)
        select '${t.projectId}', r.id, f.id, '${t.owner.userId}' from r, f
        returning id, fragment_id
      )
      insert into public.tender_item_scan (project_id, call_id, fragment_id, model,
        prompt_version, outcome, proposed, refused, known, created_at)
      select '${t.projectId}', c.id, c.fragment_id, 'stub-audit-bulk', 'offeritems-1',
        (case when f.ordinal <= 10040 then 'none' else 'refused' end)::public.tender_scan_outcome,
        0, case when f.ordinal <= 10040 then 0 else 1 end, 0, clock_timestamp()
      from c join f on f.id = c.fragment_id`);
    const id = await draw();
    expect(populations(id)).toBe("no_gap=40 other=8");
    const audit = await campaign(id);
    expect(audit.fragments.filter((i) => i.stratum === "no_gap")).toHaveLength(30);
    expect(audit.fragments.filter((i) => i.stratum === "other")).toHaveLength(5);
    expect(seedGivesOrder(id)).toBe("t");
    // Each of these fragments is a row of a price table, with no currency beside its amounts,
    // and is longer than what a call sends: the cut falls inside a number whose sign comes
    // after it. The card shows the words, and no number at all.
    for (const item of audit.fragments) {
      expect(item.fragment.cut).toBe(true);
      expect(item.fragment.text).toContain("Gaine");
      expect(item.fragment.text).toContain("total");
      expect(item.fragment.text).not.toMatch(/\p{Nd}/u);
    }
    // The drawn ones are the first of each stratum in the order of the seed.
    expect(
      ownerSql(`with ranked as (
          select c.id, row_number() over (partition by c.outcome order by sha256(convert_to(
            a.seed::text || ':' || c.id::text, 'UTF8'))) as rank,
            case c.outcome when 'none' then 30 else 5 end as size
          from public.tender_item_scan c, public.tender_sampled_audit a
          where a.id = '${id}' and c.model = 'stub-audit-bulk'
            and c.project_id = '${t.projectId}')
        select bool_and((r.rank <= r.size) = exists (
          select 1 from public.tender_sampled_audit_item i
          where i.audit_id = '${id}' and i.scan_id = r.id)) from ranked r`),
    ).toBe("t");

    // On a fragment the question is one: `wrong` is no answer to it.
    const judged = audit.fragments.filter((i) => i.stratum === "no_gap");
    expect(await recordTenderVerdict(t.owner.db, judged[0]?.id as string, "wrong")).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(
      count(`public.tender_sampled_audit_verdict v join public.tender_sampled_audit_item i
        on i.id = v.item_id where i.audit_id = '${id}'`),
    ).toBe(0);
    // Verdicts: three fragments do write an item the model missed, the others do not.
    for (const [index, item] of judged.entries())
      expect(
        await recordTenderVerdict(t.owner.db, item.id, index < 3 ? "missed" : "agreed"),
      ).toEqual({ ok: true });
    const after = await campaign(id);
    const subject = after.subjects.find((s) => s.key === SUBJECT);
    const stratum = (name: string) => subject?.strata.find((s) => s.stratum === name);
    expect(stratum("no_gap")).toMatchObject({
      population: 40,
      drawn: 30,
      reviewed: 30,
      missed: 3,
      agreed: 27,
      measure: "miss",
      complete: true,
      rate: 0.1,
    });
    // The refused answers are not all reviewed: counts, and no rate.
    expect(stratum("other")).toMatchObject({ population: 8, drawn: 5, reviewed: 0, rate: null });
  });

  it("rates the proposed items on false alarms", async () => {
    const audit = await campaign(first);
    for (const [index, item] of audit.proposals.entries())
      expect(
        await recordTenderVerdict(t.owner.db, item.id, index === 0 ? "wrong" : "agreed"),
      ).toEqual({ ok: true });
    const subject = (await campaign(first)).subjects.find((s) => s.key === SUBJECT);
    expect(subject?.strata.find((s) => s.stratum === "finding")).toMatchObject({
      drawn: audit.proposals.length,
      reviewed: audit.proposals.length,
      wrong: 1,
      measure: "false_alarm",
      complete: true,
      rate: 1 / audit.proposals.length,
    });
  });

  it("gives nothing to a reader who runs no audit, to an approver who does not read the tender file, nor to the server's own key", async () => {
    // A named reader without an audit role reads the register, and no campaign.
    expect((await offerItems(t.checker.db, t.projectId)).length).toBeGreaterThan(0);
    expect(await readTenderAudits(t.checker.db, t.projectId)).toEqual({ allowed: false });
    // An approver, who is not named: no campaign, no draw, no verdict.
    expect(await readTenderAudits(approver.db, t.projectId)).toEqual({ allowed: false });
    const item = (await campaign(first)).proposals[0]?.id as string;
    for (const db of [t.checker.db, approver.db, t.limited.db, t.do1.db, t.revoked.db]) {
      expect(await createTenderAudit(db, t.projectId)).toEqual({ ok: false, error: "forbidden" });
      expect(await recordTenderVerdict(db, item, "agreed")).toEqual({
        ok: false,
        error: "forbidden",
      });
      const rows = await db
        .from("tender_sampled_audit_item")
        .select("id")
        .eq("project_id", t.projectId);
      expect(rows.data ?? []).toEqual([]);
    }
    const service = serviceClient();
    for (const table of ["tender_sampled_audit_item", "tender_item_scan", "tender_item"] as const) {
      const read = await service.from(table).select("id").eq("project_id", t.projectId);
      expect(read.error?.code).toBe("42501");
    }
    // An administrator reads the tender file without being named, and runs the audit.
    expect((await campaign(first, officer.db)).proposals.length).toBeGreaterThan(0);
  });

  it("starts no run under a prompt version the validation catalog does not hold, or written another way", async () => {
    // What such a run recorded could never be drawn: no subject, in any campaign.
    const before = count(`public.tender_item_run where project_id = '${t.projectId}'`);
    for (const version of ["offeritems-7", "offeritems-01", "offeritems-001"]) {
      const refused = await t.owner.db.rpc("start_tender_item_run", {
        p_project_id: t.projectId,
        p_piece_ids: pieces,
        p_call_cap: 1,
        p_model: "stub-audit-unknown",
        p_prompt_version: version,
      });
      expect(refused.error?.code).toBe("22023");
    }
    expect(count(`public.tender_item_run where project_id = '${t.projectId}'`)).toBe(before);
  });

  it("holds one result of one kind on a drawn item, and `no_gap` for the offer assumptions only", async () => {
    const item = ownerSql(`select id from public.tender_item
      where project_id = '${t.projectId}' and origin = 'llm' limit 1`);
    const scan = ownerSql(`select id from public.tender_item_scan
      where project_id = '${t.projectId}' limit 1`);
    const into =
      (columns: string, values: string, stratum: string, key = SUBJECT) =>
      () =>
        ownerSql(`insert into public.tender_sampled_audit_item (project_id, audit_id, ${columns},
          subject_kind, subject_key, subject_version, stratum, drawn_order)
        values ('${t.projectId}', '${first}', ${values}, 'feature', '${key}', 1,
          '${stratum}', 9000)`);
    // Two results on one row; a fragment among the proposed items; an item among the
    // fragments; a result of the model under the subject of a pass; no result at all.
    expect(into("offer_item_id, scan_id", `'${item}', '${scan}'`, "finding")).toThrow(/one_result/);
    expect(into("scan_id", `'${scan}'`, "finding")).toThrow(/one_result/);
    expect(into("offer_item_id", `'${item}'`, "no_gap")).toThrow(/one_result/);
    expect(into("scan_id", `'${scan}'`, "no_gap", "tender_pricing_coverage")).toThrow(/one_result/);
    expect(into("finding_id", "null", "finding")).toThrow(/one_result/);
    expect(() =>
      ownerSql(`insert into public.tender_sampled_audit_stratum (project_id, audit_id,
          subject_kind, subject_key, subject_version, stratum, population)
        values ('${t.projectId}', '${first}', 'feature', 'tender_pricing_coverage', 1,
          'no_gap', 1)`),
    ).toThrow(/no_gap/);
  });
});
