import { beforeAll, describe, expect, it } from "vitest";
import { createAudit } from "@/lib/sampled-audit/sampled-audit.server";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import {
  createTenderAudit,
  readTenderAudits,
  recordTenderVerdict,
} from "@/lib/tender/audit.server";
import { recordTenderPair, runTenderComparison } from "@/lib/tender/compare.server";
import { importTenderDrop, type TenderDecision } from "@/lib/tender/import.server";
import { AS_PRICED, buildSignedPieces, buildTenderFile } from "../fixtures/tender";
import { type AccessProject, type Account, accessProject, ok } from "./access-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R89b: the sampled audit of the tender file's findings. A campaign draws each finding once,
// where it first appeared, in the order its recorded seed gives; a verdict is a person's inserted
// row; and none of it is read or run outside the administrators, who read the tender file and run
// the audits: not by a member who holds no administrator role, not by the server's own key, and
// the project's own sampled audit (R5b) never holds a finding of the tender file.

let t: AccessProject;
/** An administrator who did not create the project: reads the tender file, runs the audits. */
let officer: Account;
/** An approver and nothing else: reads the project, not the tender file, runs no audit. */
let approver: Account;
let signedDpgf: string;

const TODAY = new Date().toISOString().slice(0, 10);
const TABLES = [
  "tender_sampled_audit",
  "tender_sampled_audit_stratum",
  "tender_sampled_audit_item",
  "tender_sampled_audit_verdict",
] as const;
const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));

async function contractPiece(name: string, bytes: Uint8Array, options: object) {
  const imported = await importSpecificationFile(
    t.owner.db,
    t.projectId,
    { name, type: "application/octet-stream", bytes },
    options as never,
  );
  if (!imported.ok) throw new Error(imported.error);
  return imported.documentId;
}

async function run() {
  const result = await runTenderComparison(t.owner.db, t.projectId, TODAY);
  if (!result.ok) throw new Error(result.error);
  return result.readingId;
}

/** A campaign of this file's project, which holds findings of the passes only. */
async function campaign(db: Db = t.owner.db, auditId?: string) {
  const view = await readTenderAudits(db, t.projectId, auditId);
  if (!view.allowed || !view.audit) throw new Error("no campaign is read");
  return {
    ...view.audit,
    items: view.audit.items.map((item) => {
      if (item.type !== "finding") throw new Error(`drawn ${item.type}: no model ran here`);
      return item;
    }),
  };
}

/** What a refusal tells: compared between an identifier that exists and one that does not. */
const told = (r: {
  error: { code?: string; message?: string; details?: string; hint?: string } | null;
}) => ({
  code: r.error?.code,
  message: r.error?.message,
  details: r.error?.details,
  hint: r.error?.hint,
});

beforeAll(async () => {
  t = await accessProject();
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
  const fixture = await buildTenderFile();
  const paths = [AS_PRICED.cctp, AS_PRICED.dpgf, AS_PRICED.drawing];
  const kinds = ["cctp", "dpgf", "drawing"] as const;
  const decisions: TenderDecision[] = paths.map((path, i) => ({
    sha256: sha256(fixture.files[path] as Uint8Array),
    kind: "tender_document",
    standing: "internal",
    pieceKind: kinds[i],
    index: path === AS_PRICED.cctp ? "A" : null,
    workPackageIds: path === AS_PRICED.drawing ? [] : [t.wp.A],
    rows:
      path === AS_PRICED.dpgf ? { sheet: AS_PRICED.sheet, mapping: AS_PRICED.tenderMapping } : null,
  }));
  const imported = await importTenderDrop(
    t.owner.db,
    t.projectId,
    paths.map((path) => ({ path, bytes: fixture.files[path] as Uint8Array })),
    decisions,
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  const id = (path: string) =>
    (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId;
  const pieces = await buildSignedPieces();
  const signed = {
    cctp: await contractPiece("CCTP CVC indice B.docx", pieces.cctp, {
      kind: "cctp",
      workPackageIds: [t.wp.A],
    }),
    dpgf: await contractPiece("DPGF CVC signé.xlsx", pieces.dpgf, {
      kind: "dpgf",
      workPackageIds: [t.wp.A],
      dpgf: { sheet: AS_PRICED.sheet, mapping: AS_PRICED.baselineMapping },
    }),
  };
  for (const [pieceId, decision, documentId] of [
    [id(AS_PRICED.cctp), "paired", signed.cctp],
    [id(AS_PRICED.dpgf), "paired", signed.dpgf],
    [id(AS_PRICED.drawing), "no_counterpart", null],
  ] as const)
    expect(await recordTenderPair(t.owner.db, pieceId, decision, documentId)).toEqual({
      ok: true,
    });
  signedDpgf = signed.dpgf;
  // Two readings of the same file: every finding is recorded twice, on the same key.
  await run();
  await run();
}, 240_000);

describe("a campaign of the tender file", () => {
  let first: string;

  it("draws each finding once, where it first appeared, in the order its seed gives", async () => {
    const recorded = count(`public.tender_finding where project_id = '${t.projectId}'`);
    const distinct = Number(
      ownerSql(
        `select count(distinct (kind, object_key, finding_key)) from public.tender_finding
         where project_id = '${t.projectId}'`,
      ),
    );
    expect(distinct).toBeGreaterThan(6);
    expect(recorded).toBe(2 * distinct);

    const drawn = await createTenderAudit(t.owner.db, t.projectId);
    if (!drawn.ok) throw new Error(drawn.error);
    first = drawn.id;
    const audit = await campaign();
    expect(audit.id).toBe(first);
    expect(Number.isSafeInteger(audit.seed)).toBe(true);
    expect(
      ownerSql(`select sizes::text from public.tender_sampled_audit where id = '${first}'`),
    ).toBe('{"other": 5, "no_gap": 30, "finding": 15}');
    // The population is counted once per finding, and stored with the campaign.
    expect(
      Number(
        ownerSql(
          `select sum(population) from public.tender_sampled_audit_stratum
           where audit_id = '${first}'`,
        ),
      ),
    ).toBe(distinct);
    const gaps = Number(
      ownerSql(
        `select count(distinct (kind, object_key, finding_key)) from public.tender_finding
         where project_id = '${t.projectId}' and not informative`,
      ),
    );
    expect(audit.items.length).toBe(Math.min(gaps, 15) + Math.min(distinct - gaps, 5));
    expect(audit.items.map((i) => i.order)).toEqual(audit.items.map((_, index) => index + 1));
    expect(new Set(audit.items.map((i) => i.finding.id)).size).toBe(audit.items.length);
    // None of the drawn findings has an earlier twin: the first reading's row is the result.
    expect(
      count(
        `public.tender_sampled_audit_item i join public.tender_finding f on f.id = i.finding_id
         where i.audit_id = '${first}' and exists (
           select 1 from public.tender_finding e
           where e.project_id = f.project_id and e.kind = f.kind
             and e.object_key = f.object_key and e.finding_key = f.finding_key and e.seq < f.seq)`,
      ),
    ).toBe(0);
    // The recorded seed gives the recorded order again.
    expect(
      ownerSql(
        `select array_agg(i.drawn_order order by
             sha256(convert_to(a.seed::text || ':' || i.finding_id::text, 'UTF8')))
           = array_agg(i.drawn_order order by i.drawn_order)
         from public.tender_sampled_audit_item i
         join public.tender_sampled_audit a on a.id = i.audit_id where a.id = '${first}'`,
      ),
    ).toBe("t");
    // Each finding comes as the register shows it: its kind, its sources on both sides, and
    // the label of a pass nobody validated.
    for (const item of audit.items) {
      expect(item.subjectKey).toBe(`tender_${item.finding.pass}`);
      expect(item.stratum).toBe(item.finding.informative ? "other" : "finding");
      expect(item.finding.sources.length).toBeGreaterThan(0);
      expect(item.indicative).toBe(true);
      expect(item.verdict).toBeNull();
    }
  });

  it("starts the next campaign where the last one ended, and draws no finding a second time", async () => {
    // A third reading finds the same findings again: nothing first appears after the first draw.
    await run();
    const drawn = await createTenderAudit(t.owner.db, t.projectId);
    if (!drawn.ok) throw new Error(drawn.error);
    expect(
      ownerSql(
        `select b.period_start = a.period_end from public.tender_sampled_audit a,
           public.tender_sampled_audit b where a.id = '${first}' and b.id = '${drawn.id}'`,
      ),
    ).toBe("t");
    const audit = await campaign();
    expect(audit.id).toBe(drawn.id);
    expect(audit.items).toEqual([]);
    expect(audit.subjects).toEqual([]);
    // The first campaign is still read by its identifier.
    expect((await campaign(t.owner.db, first)).items.length).toBeGreaterThan(6);
  });

  it("takes no period, no seed and no size from its caller", async () => {
    // A period or a seed of one's own would let the same findings be drawn again until a
    // convenient sample comes up: the function has no such argument.
    for (const given of [
      { p_seed: 1 },
      { p_sizes: { finding: 1 } },
      { p_period_start: "2000-01-01T00:00:00Z" },
      { p_period_end: "2100-01-01T00:00:00Z" },
    ]) {
      const refused = await t.owner.db.rpc("create_tender_sampled_audit", {
        p_project_id: t.projectId,
        ...given,
      } as never);
      expect(refused.error?.code).toMatch(/^PGRST20[23]$/);
    }
  });

  it("cuts each stratum at its size, takes the first of the seed's order, and leaves every finding in one campaign only", async () => {
    // A reading with more than a campaign draws: 40 gaps and 12 lines listed for information,
    // written as the database owner. Their rows are dated long ago: the period of a campaign
    // follows the instant of the reading, taken under the lock a draw takes too.
    ownerSql(`with r as (
        insert into public.tender_reading (project_id, pass, effective_on, recorded_at, counts,
          content_digest, created_by)
        values ('${t.projectId}', 'pricing_coverage', current_date, clock_timestamp(), '{}',
          repeat('a', 64), '${t.owner.userId}')
        returning id)
      insert into public.tender_finding (reading_id, project_id, pass, kind, informative,
        document_id, object_key, finding_key, created_by, created_at)
      select r.id, '${t.projectId}', 'pricing_coverage', k.kind,
        public.tender_finding_informative(k.kind), '${signedDpgf}',
        'line:fabricated:' || k.kind::text || ':' || n,
        encode(sha256(convert_to(k.kind::text || n, 'UTF8')), 'hex'), '${t.owner.userId}',
        '2000-01-01T00:00:00Z'
      from r, (values ('quantity_differs'::public.tender_finding_kind, 40),
        ('pricing_line_with_mention', 12)) k(kind, many), generate_series(1, k.many) n`);
    const drawn = await createTenderAudit(t.owner.db, t.projectId);
    if (!drawn.ok) throw new Error(drawn.error);
    const audit = await campaign();
    expect(audit.id).toBe(drawn.id);
    const of = (stratum: string) => audit.items.filter((i) => i.stratum === stratum);
    expect([of("finding").length, of("other").length]).toEqual([15, 5]);
    expect(audit.items.every((i) => i.subjectKey === "tender_pricing_coverage")).toBe(true);
    expect(
      ownerSql(
        `select string_agg(stratum || ':' || population, ' ' order by stratum)
         from public.tender_sampled_audit_stratum where audit_id = '${drawn.id}'`,
      ),
    ).toBe("finding:40 other:12");
    // Worked out again here from the recorded period and seed: the drawn findings are the first
    // of each stratum in the order of the seed, and their order on the screen is that order.
    const expected = ownerSql(
      `with a as (select * from public.tender_sampled_audit where id = '${drawn.id}'),
       first as (
         select distinct on (f.kind, f.object_key, f.finding_key) f.id, f.informative, f.reading_id
         from public.tender_finding f where f.project_id = '${t.projectId}'
         order by f.kind, f.object_key, f.finding_key, f.seq),
       ranked as (
         select x.id, k.draw_key, x.informative,
           row_number() over (partition by x.informative order by k.draw_key) as rank
         from first x join public.tender_reading r on r.id = x.reading_id, a,
           lateral (select sha256(convert_to(a.seed::text || ':' || x.id::text, 'UTF8'))
             as draw_key) k
         where r.recorded_at >= a.period_start and r.recorded_at < a.period_end)
       select string_agg(id::text, ',' order by draw_key) from ranked
       where rank <= case when informative then 5 else 15 end`,
    );
    expect(audit.items.map((i) => i.finding.id).join(",")).toBe(expected);
    // Over every campaign of the project: no finding drawn twice, and the populations add up to
    // the findings of the project, each counted once.
    expect(
      count(
        `(select finding_id from public.tender_sampled_audit_item
          where project_id = '${t.projectId}' group by finding_id having count(*) > 1) twice`,
      ),
    ).toBe(0);
    expect(
      Number(
        ownerSql(
          `select sum(population) from public.tender_sampled_audit_stratum
           where project_id = '${t.projectId}'`,
        ),
      ),
    ).toBe(
      Number(
        ownerSql(
          `select count(distinct (kind, object_key, finding_key)) from public.tender_finding
           where project_id = '${t.projectId}'`,
        ),
      ),
    );
    // The campaigns follow one another: each starts where the one before ended.
    expect(
      ownerSql(
        `select bool_and(period_start = previous) from (
           select period_start, lag(period_end) over (order by seq) as previous
           from public.tender_sampled_audit where project_id = '${t.projectId}') c
         where previous is not null`,
      ),
    ).toBe("t");
  });

  describe("a verdict", () => {
    it("is a person's inserted row, the latest wins, and the counts follow", async () => {
      const [one, two, ...rest] = (await campaign(t.owner.db, first)).items;
      if (!one || !two) throw new Error("two drawn findings were expected");
      expect(await recordTenderVerdict(t.owner.db, one.id, "agreed")).toEqual({ ok: true });
      expect(await recordTenderVerdict(t.owner.db, two.id, "wrong")).toEqual({ ok: true });
      expect(await recordTenderVerdict(t.owner.db, one.id, "missed")).toEqual({ ok: true });
      let audit = await campaign(t.owner.db, first);
      expect(audit.items.slice(0, 2).map((i) => i.verdict)).toEqual(["missed", "wrong"]);
      const totals = () =>
        audit.subjects.reduce(
          (sum, s) => ({
            drawn: sum.drawn + s.total.drawn,
            reviewed: sum.reviewed + s.total.reviewed,
            agreed: sum.agreed + s.total.agreed,
            wrong: sum.wrong + s.total.wrong,
            missed: sum.missed + s.total.missed,
            revised: sum.revised + s.total.revised,
          }),
          { drawn: 0, reviewed: 0, agreed: 0, wrong: 0, missed: 0, revised: 0 },
        );
      expect(totals()).toEqual({
        drawn: audit.items.length,
        reviewed: 2,
        agreed: 0,
        wrong: 1,
        missed: 1,
        revised: 1,
      });
      // No rate while a drawn finding of the stratum is not reviewed.
      for (const s of audit.subjects)
        for (const e of s.strata) expect(e.rate).toBe(e.complete ? e.rate : null);
      expect(audit.subjects.flatMap((s) => s.strata).some((e) => !e.complete)).toBe(true);
      // Every earlier verdict stays in the table.
      expect(count(`public.tender_sampled_audit_verdict where item_id = '${one.id}'`)).toBe(2);

      for (const item of rest)
        expect(await recordTenderVerdict(t.owner.db, item.id, "agreed")).toEqual({ ok: true });
      audit = await campaign(t.owner.db, first);
      expect(totals().reviewed).toBe(audit.items.length);
      // On the gaps, the rate is the share of false alarms; a "missed" verdict is in no rate.
      const gaps = audit.subjects.flatMap((s) => s.strata).filter((e) => e.stratum === "finding");
      expect(gaps.length).toBeGreaterThan(0);
      for (const e of gaps) {
        expect(e.measure).toBe("false_alarm");
        expect(e.rate).toBe(e.wrong / e.reviewed);
      }
      expect(gaps.reduce((sum, e) => sum + e.wrong, 0)).toBe(1);
    });

    it("is not written by hand, changed or removed", async () => {
      const item = (await campaign(t.owner.db, first)).items[0];
      if (!item) throw new Error("a drawn finding was expected");
      const byHand = await t.owner.db.from("tender_sampled_audit_verdict").insert({
        project_id: t.projectId,
        item_id: item.id,
        verdict: "agreed",
        author_id: t.owner.userId,
      });
      expect(byHand.error?.code).toBe("42501");
      for (const table of TABLES) {
        expect(() =>
          ownerSql(`update public.${table} set project_id = project_id
                    where project_id = '${t.projectId}'`),
        ).toThrow(/insert-only/);
        expect(() =>
          ownerSql(`delete from public.${table} where project_id = '${t.projectId}'`),
        ).toThrow(/insert-only/);
      }
    });
  });

  describe("who runs it", () => {
    const nothingFor = async (who: Account) => {
      expect((await who.db.rpc("audits_tender", { p_project_id: t.projectId })).data).not.toBe(
        true,
      );
      for (const table of TABLES) {
        const rows = await who.db.from(table).select("id").eq("project_id", t.projectId);
        expect(rows.data ?? []).toEqual([]);
      }
      expect(await readTenderAudits(who.db, t.projectId)).toEqual({ allowed: false });
      expect(await readTenderAudits(who.db, t.projectId, first)).toEqual({ allowed: false });
      expect(await createTenderAudit(who.db, t.projectId)).toEqual({
        ok: false,
        error: "forbidden",
      });
      // An identifier that exists is refused in the words of one that does not.
      const item = ownerSql(
        `select id from public.tender_sampled_audit_item where audit_id = '${first}' limit 1`,
      );
      const unknown = crypto.randomUUID();
      const refusals = async (itemId: string, auditId: string, projectId: string) => [
        told(
          await who.db.rpc("record_tender_sampled_audit_verdict", {
            p_item_id: itemId,
            p_verdict: "agreed",
          }),
        ),
        told(await who.db.rpc("tender_sampled_audit_report", { p_audit_id: auditId })),
        told(await who.db.rpc("create_tender_sampled_audit", { p_project_id: projectId })),
      ];
      const existing = await refusals(item, first, t.projectId);
      expect(existing.map((e) => [e.code, e.message])).toEqual([
        ["42501", "item not found"],
        ["42501", "campaign not found"],
        ["42501", "campaign not found"],
      ]);
      expect(existing).toEqual(await refusals(unknown, unknown, unknown));
    };

    it("is kept from an approver who reads no tender file, and the project's own audit run by an administrator holds no finding of it", async () => {
      const before = TABLES.map((table) =>
        count(`public.${table} where project_id = '${t.projectId}'`),
      );
      expect(before.every((n) => n > 0)).toBe(true);
      await nothingFor(approver);
      expect(
        TABLES.map((table) => count(`public.${table} where project_id = '${t.projectId}'`)),
      ).toEqual(before);
      // An administrator runs the project's sampled audit (R5b): it draws no finding of the
      // tender file, and names none of its subjects.
      const ordinary = await createAudit(officer.db, { projectId: t.projectId });
      if (!ordinary.ok) throw new Error(ordinary.error);
      expect(
        count(
          `public.sampled_audit_item where project_id = '${t.projectId}'
           and (result_kind = 'tender_finding' or subject_key like 'tender\\_%')`,
        ),
      ).toBe(0);
      expect(
        count(
          `public.sampled_audit_stratum where project_id = '${t.projectId}'
           and subject_key like 'tender\\_%'`,
        ),
      ).toBe(0);
      // Nor does the audit trail tell the approver, who reads the rest of it, that a campaign of
      // the tender file exists. For who reads the tender file it holds one row per campaign,
      // with the digest that covers its sample, and one per verdict: no row per drawn finding.
      const trail = async (db: Db) =>
        await must(
          db
            .from("audit_event")
            .select("table_name, row_id, snapshot_digest")
            .eq("project_id", t.projectId),
        );
      const mine = (rows: Awaited<ReturnType<typeof trail>>) =>
        rows.filter((r) => r.table_name.startsWith("tender_"));
      const approvers = await trail(approver.db);
      expect(approvers.length).toBeGreaterThan(0);
      expect(mine(approvers)).toEqual([]);
      const owners = mine(await trail(t.owner.db)).filter((r) =>
        r.table_name.startsWith("tender_sampled_audit"),
      );
      expect(owners.map((r) => r.table_name).sort()).toEqual([
        ...Array(before[0]).fill("tender_sampled_audit"),
        ...Array(before[3]).fill("tender_sampled_audit_verdict"),
      ]);
      expect(
        owners
          .filter((r) => r.table_name === "tender_sampled_audit")
          .map((r) => `${r.row_id}:${r.snapshot_digest}`)
          .sort()
          .join(" "),
      ).toBe(
        ownerSql(
          `select string_agg(id || ':' || content_digest, ' ' order by id::text)
           from public.tender_sampled_audit where project_id = '${t.projectId}'`,
        ),
      );
    });

    it("is kept from a reader of the tender file who holds no audit role", async () => {
      await ok(
        t.owner.db.rpc("grant_tender_reader", {
          p_project_id: t.projectId,
          p_user_id: t.checker.userId,
        }),
      );
      expect((await t.checker.db.rpc("reads_tender", { p_project_id: t.projectId })).data).toBe(
        true,
      );
      await nothingFor(t.checker);
      await ok(
        t.owner.db.rpc("withdraw_tender_reader", {
          p_project_id: t.projectId,
          p_user_id: t.checker.userId,
        }),
      );
    });

    it("is kept from a limited member, an external design office and a revoked member", async () => {
      for (const who of [t.limited, t.do1, t.revoked]) await nothingFor(who);
    });

    it("is closed to the server's own key", async () => {
      const service = serviceClient();
      for (const table of TABLES) {
        expect((await service.from(table).select("id").limit(1)).error?.code).toBe("42501");
        expect((await service.from(table).insert({} as never)).error?.code).toBe("42501");
      }
      const item = ownerSql(
        `select id from public.tender_sampled_audit_item where audit_id = '${first}' limit 1`,
      );
      expect(
        (await service.rpc("create_tender_sampled_audit", { p_project_id: t.projectId })).error
          ?.code,
      ).toBe("42501");
      expect(
        (await service.rpc("tender_sampled_audit_report", { p_audit_id: first })).error?.code,
      ).toBe("42501");
      expect(
        (
          await service.rpc("record_tender_sampled_audit_verdict", {
            p_item_id: item,
            p_verdict: "agreed",
          })
        ).error?.code,
      ).toBe("42501");
      expect(
        (
          await service.rpc(
            "tender_audit_population" as never,
            {
              p_project_id: t.projectId,
              p_period_start: "2000-01-01T00:00:00Z",
              p_period_end: "2100-01-01T00:00:00Z",
            } as never,
          )
        ).error?.code,
      ).toBe("42501");
    });

    it("is run by an administrator without being named as a reader, until the role is withdrawn", async () => {
      expect((await officer.db.rpc("reads_tender", { p_project_id: t.projectId })).data).toBe(true);
      const audit = await campaign(officer.db, first);
      const item = audit.items[0];
      if (!item) throw new Error("a drawn finding was expected");
      expect(await recordTenderVerdict(officer.db, item.id, "agreed")).toEqual({ ok: true });
      expect(
        ownerSql(
          `select author_id from public.tender_sampled_audit_verdict
           where item_id = '${item.id}' order by seq desc limit 1`,
        ),
      ).toBe(officer.userId);
      expect((await createTenderAudit(officer.db, t.projectId)).ok).toBe(true);
      await ok(
        t.owner.db.rpc("revoke_role", {
          p_project_id: t.projectId,
          p_user_id: officer.userId,
          p_role: "administrator",
        }),
      );
      await nothingFor(officer);
    });
  });
});
