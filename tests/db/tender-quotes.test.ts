import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Json } from "@/lib/database.types";
import { readValue } from "@/lib/datasheet/compare";
import { readDeadlines } from "@/lib/deadlines/deadlines.server";
import { type DatasheetModel, LlmError, type Prompt } from "@/lib/llm";
import { importSpecificationFile, sha256 } from "@/lib/specification/import.server";
import { AMOUNT_MASK, holdsAmount } from "@/lib/tender/amounts";
import { importTenderDrop } from "@/lib/tender/import.server";
import { setTenderModelSetting } from "@/lib/tender/items.server";
import { textNamesTag } from "@/lib/tender/quotes";
import {
  readTenderQuotes,
  recordPricedReference,
  recordQuoteDetail,
  runQuoteComparison,
  setQuoteLine,
} from "@/lib/tender/quotes.server";
import {
  exportTenderHandover,
  readTenderHandover,
  readTenderRegister,
} from "@/lib/tender/register.server";
import { oracleReader } from "../../evals/lib/datasheet/pipeline";
import { DS_REQUIREMENTS } from "../fixtures/datasheets";
import { addExternal, ok } from "./access-setup";
import { datasheet, file, writeRequirement } from "./datasheet-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { must } from "./register-setup";

// R91: the equipment a quote prices, against the requirements. A person links a quote to lines
// of the equipment list and records its reference and dates; behind the deployment's setting,
// R22's comparison runs on the quote read without its amounts; the database keeps only rows it
// can check again, writes the findings itself, and gives nothing of it to an account that does
// not read the tender file. Fabricated corpus of the R22 bench (two quotes).

type Account = Awaited<ReturnType<typeof newUser>>;
let owner: Account;
/** A full internal member named as a reader of the tender file: reads, writes nothing. */
let reader: Account;
/** A full internal member nobody named: reads nothing of the tender file. */
let member: Account;
let limited: Account;
let office: Account;
let outsider: Account;
let admin: Account;
let projectId: string;
let wp: { CVC: string; DES: string };
let cctp: string;
const requirements: Record<string, { version: string; requirement: string }> = {};
const equipment: Record<string, string> = {};
let quoteCta: string;
let quoteVed: string;

const OPERATOR = "Fabricated Operator";
const TABLES = [
  "tender_quote_detail",
  "tender_quote_line",
  "tender_priced_reference",
  "tender_quote_call",
  "tender_quote_comparison",
  "tender_quote_row",
] as const;
const count = (query: string) => Number(ownerSql(`select count(*) from ${query}`));
const passageOf = (key: string) => DS_REQUIREMENTS.find((r) => r.key === key)?.passage ?? "";
const today = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const daysFromToday = (days: number) => {
  const date = new Date(`${today()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** A model of the test's own: the bench's scripted reader, recording every prompt it is sent. */
function scripted(quote: "dv-cta-01" | "dv-ved-01") {
  const inner = oracleReader(quote);
  const sent: Prompt[] = [];
  const model: DatasheetModel = {
    model: "scripted-oracle",
    async compareDatasheet(prompt, input) {
      sent.push(prompt);
      return inner.compareDatasheet(prompt, input);
    },
  };
  return { sent, resolve: async () => model };
}

/**
 * The deployment's setting is one row for the whole database, and other test files turn it on
 * and off too: this file runs in a group of its own (vitest.config.ts).
 */
async function setting(on: boolean) {
  expect(await setTenderModelSetting(admin.db, on, OPERATOR)).toEqual({ ok: true });
}

const quotes = async (db: Db = owner.db) => {
  const view = await readTenderQuotes(db, projectId);
  if (!view) throw new Error("the quotes are not read");
  return view;
};
/** The lines a quote is linked to now, as the server reads them before recording. */
const linesOf = async (pieceId: string) =>
  ((await must(owner.db.rpc("tender_quote_links", { p_project_id: projectId }))) ?? [])
    .filter((l) => l.piece_id === pieceId)
    .map((l) => l.equipment_id);

const quoteOf = async (id: string, db: Db = owner.db) => {
  const quote = (await quotes(db)).quotes.find((q) => q.id === id);
  if (!quote) throw new Error("quote not listed");
  return quote;
};
const findings = async (db: Db = owner.db) =>
  (await readTenderRegister(db, projectId, { pass: "priced_equipment" })).findings;

async function cells(exported: { base64: string }) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(exported.base64, "base64") as never);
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
  [owner, reader, member, limited, office, outsider, admin] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Fabricated Admin', 'Test operator')`);
  projectId = (
    await must(owner.db.from("project").insert({ name: "Priced equipment" }).select("id").single())
  ).id;
  const pack = (code: string, trade: "hvac" | "smoke_control") =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: code,
        p_trade: trade,
      }),
    );
  wp = { CVC: await pack("CVC", "hvac"), DES: await pack("DES", "smoke_control") };
  const piece = await importSpecificationFile(owner.db, projectId, file("datasheet-cctp.docx"));
  if (!piece.ok) throw new Error(piece.error);
  cctp = piece.documentId;
  for (const key of [
    "R01",
    "R03",
    "R05",
    "R06",
    "R07",
    "R08",
    "R09",
    "R10",
    "R11",
    "R12",
    "R18",
    "R19",
    "R31",
    "R32",
    "R33",
    "R34",
  ])
    requirements[key] = await writeRequirement(owner.db, cctp, key, wp);

  // Neither writes the tender file: an approver is no producer, no lead and not the owner (a
  // checker would be: it holds the producer role in its bundle).
  for (const role of [reader, member]) {
    await must(
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: role.email,
        p_role: "approver",
      }),
    );
  }
  await ok(
    owner.db.rpc("grant_tender_reader", { p_project_id: projectId, p_user_id: reader.userId }),
  );
  const internal = await must(
    owner.db.from("party").select("id").eq("project_id", projectId).eq("kind", "internal").single(),
  );
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: limited.email,
      p_work_package_ids: [wp.CVC],
    }),
  );
  const officeParty = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Fictif" }),
  );
  await addExternal(owner.db, officeParty, office.email, [wp.CVC, wp.DES]);

  for (const [tag, designation, pack] of [
    ["CTA-01", "Centrale de traitement d'air", wp.CVC],
    ["VEX-02", "Ventilateur d'extraction", wp.CVC],
    ["VED-01", "Ventilateur de désenfumage", wp.DES],
    ["VDS-01", "Volet de désenfumage", wp.DES],
  ] as const) {
    await must(
      owner.db.rpc("record_equipment_line", {
        p_work_package_id: pack,
        p_tag: tag,
        p_designation: designation,
      }),
    );
    equipment[tag] = (
      await must(
        owner.db.from("equipment").select("id").eq("project_id", projectId).eq("tag", tag).single(),
      )
    ).id;
  }

  const files = [
    { path: "Devis/quote-cta-01.docx", bytes: file("quote-cta-01.docx").bytes },
    { path: "Devis/quote-ved-01-en.docx", bytes: file("quote-ved-01-en.docx").bytes },
  ];
  const imported = await importTenderDrop(
    owner.db,
    projectId,
    files,
    files.map((f, i) => ({
      sha256: sha256(f.bytes),
      kind: i === 0 ? ("supplier_quote" as const) : ("subcontractor_quote" as const),
      standing: "internal" as const,
      workPackageIds: [],
    })),
  );
  if (!imported.ok || imported.outcomes.some((o) => !o.ok))
    throw new Error(`tender import: ${JSON.stringify(imported)}`);
  const id = (path: string) =>
    (imported.outcomes.find((o) => o.path === path && o.ok) as { pieceId: string }).pieceId;
  quoteCta = id("Devis/quote-cta-01.docx");
  quoteVed = id("Devis/quote-ved-01-en.docx");
  await setting(false);
}, 240_000);

afterAll(async () => {
  await setting(false);
});

describe("the test of units and values", () => {
  it("is one function, called by the rows of a datasheet and by the rows of a quote", () => {
    const source = (name: string) =>
      ownerSql(`select prosrc from pg_proc where proname = '${name}'
        and pronamespace = 'public'::regnamespace`);
    for (const trigger of ["datasheet_row_citations", "tender_quote_row_citations"]) {
      expect(source(trigger)).toContain(
        "public.datasheet_value_written(new.passage, new.value, new.unit)",
      );
      // Neither holds a test of its own: no unit, no pattern.
      expect(source(trigger)).not.toMatch(/datasheet_unit|regexp_replace|normalize\(/);
    }
    // Not exposed: only the two triggers call it.
    expect(
      ownerSql(`select has_function_privilege('authenticated',
        'public.datasheet_value_written(text, text, text)', 'execute')`),
    ).toBe("f");
  });

  it("reads a value as the server does, and never an amount as one", () => {
    const written = (passage: string, value: string, unit: string) =>
      ownerSql(`select public.datasheet_value_written($a$${passage}$a$, $a$${value}$a$,
        $a$${unit}$a$)`) === "t";
    const cases: [string, string, string][] = [
      [
        "Débit d'air neuf soufflé au point de fonctionnement chiffré : 2 900 m³/h.",
        "2 900",
        "m³/h",
      ],
      ["Puissance absorbée du ventilateur chiffré : 0,70 kW.", "0,70", "kW"],
      ["Centrale double flux, quantité 1, prix unitaire 18 450,00 € HT.", "18 450,00", "€"],
      ["Centrale double flux, quantité 1, prix unitaire 18 450,00 € HT.", "18 450,00", "HT"],
      ["Location d'une nacelle pour la pose : 65 € / h, sur deux journées.", "65", "h"],
      ["Mise en service : forfait de 3 200,00 € HT.", "3 200,00", "m³/h"],
      ["Poids de la centrale en ordre de marche : 480 kg, garantie de 24 mois.", "480", "kg"],
    ];
    for (const [passage, value, unit] of cases)
      expect([passage, unit, written(passage, value, unit)]).toEqual([
        passage,
        unit,
        readValue("french", passage, value, unit) !== null,
      ]);
    expect(cases.map(([p, v, u]) => written(p, v, u))).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("what a person records of a quote", () => {
  it("is proposed by the rules from the quote's own text, and recorded only by a person", async () => {
    const quote = await quoteOf(quoteCta);
    expect(quote.detail).toBeNull();
    expect(quote.proposal).toEqual({
      supplierReference: "FAB-DV-2041",
      quotedOn: "2026-03-12",
      validUntil: "2026-06-10",
    });
    expect((await quoteOf(quoteVed)).proposal).toEqual({
      supplierReference: "FAB-Q-0778",
      quotedOn: "2026-04-03",
      validUntil: "2026-06-30",
    });
    expect(count(`public.tender_quote_detail where project_id = '${projectId}'`)).toBe(0);
    expect(
      await recordQuoteDetail(owner.db, {
        pieceId: quoteCta,
        supplierReference: " FAB-DV-2041 ",
        quotedOn: "2026-03-12",
        validUntil: "2026-06-10",
      }),
    ).toEqual({ ok: true });
    const recorded = (await quoteOf(quoteCta)).detail;
    expect(recorded).toMatchObject({
      supplierReference: "FAB-DV-2041",
      quotedOn: "2026-03-12",
      validUntil: "2026-06-10",
      // Who recorded it, for the readers of the tender file.
      by: owner.email,
    });
    // In the audit trail, which only the readers of the tender file read.
    expect(
      count(`public.audit_event where table_name = 'tender_quote_detail'
        and project_id = '${projectId}'`),
    ).toBe(1);
    expect(
      (
        await member.db
          .from("audit_event")
          .select("id")
          .eq("project_id", projectId)
          .eq("table_name", "tender_quote_detail")
      ).data ?? [],
    ).toEqual([]);
  });

  it("refuses an amount in a reference and a validity before the quote's day", async () => {
    const before = count(`public.tender_quote_detail where project_id = '${projectId}'`);
    for (const supplierReference of ["18 450,00 € HT", "FAB 4500EUR", "Total 12 500 euros"])
      expect(
        await recordQuoteDetail(owner.db, {
          pieceId: quoteCta,
          supplierReference,
          quotedOn: null,
          validUntil: null,
        }),
      ).toEqual({ ok: false, error: "invalid" });
    expect(
      await recordQuoteDetail(owner.db, {
        pieceId: quoteCta,
        supplierReference: "FAB-DV-2041",
        quotedOn: "2026-03-12",
        validUntil: "2026-03-11",
      }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(
      await recordPricedReference(owner.db, {
        equipmentId: equipment["CTA-01"] as string,
        reference: "AF-3000 à 18 450 €",
      }),
    ).toEqual({ ok: false, error: "invalid" });
    expect(count(`public.tender_quote_detail where project_id = '${projectId}'`)).toBe(before);
    expect(count(`public.tender_priced_reference where project_id = '${projectId}'`)).toBe(0);
  });

  it("is written by a writer of the tender file only, refused in the same words", async () => {
    const unknown = "00000000-0000-4000-8000-000000000000";
    for (const who of [reader, member, limited, office, outsider]) {
      const calls = [
        who.db.rpc("record_tender_quote_detail", { p_piece_id: quoteCta }),
        who.db.rpc("record_tender_quote_detail", { p_piece_id: unknown }),
        who.db.rpc("set_tender_quote_line", {
          p_piece_id: quoteCta,
          p_equipment_id: equipment["CTA-01"] as string,
          p_linked: true,
        }),
        who.db.rpc("claim_tender_quote_call", {
          p_piece_id: quoteCta,
          p_model: "m",
          p_prompt_version: "pricedequipment-1",
        }),
      ];
      for (const call of calls) {
        const { error } = await call;
        expect([error?.code, error?.message]).toEqual(["42501", "quote not found"]);
      }
      const reference = await who.db.rpc("record_tender_priced_reference", {
        p_equipment_id: equipment["CTA-01"] as string,
        p_reference: "AF-3000",
      });
      expect([reference.error?.code, reference.error?.message]).toEqual([
        "42501",
        "equipment not found",
      ]);
    }
    // The owner gets the same words for a quote that does not exist, and another refusal for a
    // piece that is not a quote.
    const missing = await owner.db.rpc("record_tender_quote_detail", { p_piece_id: unknown });
    expect([missing.error?.code, missing.error?.message]).toEqual(["42501", "quote not found"]);
    // No direct write, whoever asks.
    for (const table of TABLES) {
      const insert = await owner.db.from(table).insert({ project_id: projectId } as never);
      expect(insert.error?.code).toBe("42501");
    }
  });
});

describe("the lines a quote prices", () => {
  it("are proposed by the rules from the tags the quote names, and linked by a person", async () => {
    const quote = await quoteOf(quoteCta);
    expect(quote.lines).toEqual([]);
    expect(quote.proposedLines.map((l) => l.tag)).toEqual(["CTA-01", "VEX-02"]);
    expect((await quoteOf(quoteVed)).proposedLines.map((l) => l.tag)).toEqual(["VDS-01", "VED-01"]);
    // The rule is the database's own (text_names_tag), read the same way on the server.
    for (const [text, tag] of [
      ["Centrale CTA 01 chiffrée", "CTA-01"],
      ["Référence XCTA-01 seulement", "CTA-01"],
      ["CTA-012 et CTA-01B", "CTA-01"],
      ["Voir VEX02.", "VEX-02"],
    ] as const)
      expect([text, textNamesTag(text, tag)]).toEqual([
        text,
        ownerSql(`select public.text_names_tag($a$${text}$a$, '${tag}')`) === "t",
      ]);
    for (const tag of ["CTA-01", "VEX-02"])
      expect(
        await setQuoteLine(owner.db, {
          pieceId: quoteCta,
          equipmentId: equipment[tag] as string,
          linked: true,
        }),
      ).toEqual({ ok: true });
    // Linking again writes no row; a line of another project is refused.
    expect(
      await setQuoteLine(owner.db, {
        pieceId: quoteCta,
        equipmentId: equipment["CTA-01"] as string,
        linked: true,
      }),
    ).toEqual({ ok: true });
    expect(count(`public.tender_quote_line where piece_id = '${quoteCta}'`)).toBe(2);
    expect(
      await setQuoteLine(owner.db, {
        pieceId: quoteCta,
        equipmentId: "00000000-0000-4000-8000-000000000000",
        linked: true,
      }),
    ).toEqual({ ok: false, error: "invalid" });
    const linked = await quoteOf(quoteCta);
    expect(linked.lines.map((l) => l.tag)).toEqual(["CTA-01", "VEX-02"]);
    expect(linked.proposedLines).toEqual([]);
    // No reading yet: a link is not a finding.
    expect(
      count(
        `public.tender_reading where project_id = '${projectId}' and pass = 'priced_equipment'`,
      ),
    ).toBe(0);
  });
});

describe("the comparison of a quote", () => {
  it("makes no call while the deployment's setting is off", async () => {
    await setting(false);
    const model = scripted("dv-cta-01");
    expect(await runQuoteComparison(owner.db, quoteCta, model.resolve)).toEqual({
      ok: false,
      error: "settingOff",
    });
    expect(model.sent).toEqual([]);
    expect(count(`public.tender_quote_call where project_id = '${projectId}'`)).toBe(0);
    expect((await quotes()).modelOn).toBe(false);
    // Nor a row written past the functions, by the database's owner included.
    expect(() =>
      ownerSql(`insert into public.tender_quote_call (project_id, piece_id, model, prompt_version,
        author_id) values ('${projectId}', '${quoteCta}', 'm', 'pricedequipment-1',
        '${owner.userId}')`),
    ).toThrow(/goes to no model/);
  });

  it("is refused for a quote linked to no line, and under a prompt outside the catalog", async () => {
    await setting(true);
    const model = scripted("dv-ved-01");
    expect(await runQuoteComparison(owner.db, quoteVed, model.resolve)).toEqual({
      ok: false,
      error: "notLinked",
    });
    expect(model.sent).toEqual([]);
    const invented = await owner.db.rpc("claim_tender_quote_call", {
      p_piece_id: quoteCta,
      p_model: "m",
      p_prompt_version: "pricedequipment-2",
    });
    expect(invented.error?.code).toBe("22023");
    expect(count(`public.tender_quote_call where project_id = '${projectId}'`)).toBe(0);
  });

  it("reads the quote without its amounts and keeps rows the database checked", async () => {
    await setting(true);
    const model = scripted("dv-cta-01");
    const run = await runQuoteComparison(owner.db, quoteCta, model.resolve);
    // Nine pairs, a requirement the quote does not answer and two characteristics no requirement
    // concerns. The bench's reader also cites the two option lines with their price, which it
    // was never sent: the server finds neither passage in what it sent and removes both rows.
    expect(run).toEqual({ ok: true, outcome: "compared", rows: 12 });
    // One call, and nothing of a price in it: neither an amount the rule knows nor its digits.
    expect(model.sent).toHaveLength(1);
    const sent = `${model.sent[0]?.system}\n${model.sent[0]?.user}`;
    expect(holdsAmount(sent)).toBe(false);
    for (const digits of ["18 450", "2 150", "1 740", "21 930", "26 316", "6 579"])
      expect(sent).not.toContain(digits);
    expect(sent).toContain(AMOUNT_MASK);
    expect(sent).toContain("2 900 m³/h");

    const quote = await quoteOf(quoteCta);
    const comparison = quote.comparison;
    expect(comparison).toMatchObject({
      model: "scripted-oracle",
      outcome: "compared",
      requirementCount: 10,
      removed: 2,
      notShown: 0,
      indicative: true,
      stale: false,
    });
    expect(quote.fireSafety).toBe(false);
    const flags = (comparison?.rows ?? []).map((r) => `${r.kind}:${r.flag ?? ""}`).sort();
    expect(flags).toEqual(
      [
        "pair:gap",
        "pair:gap",
        "pair:gap",
        "pair:within",
        "pair:within",
        "pair:within",
        "pair:within",
        "pair:to_compare",
        "pair:to_compare",
        "no_characteristic:",
        "no_requirement:",
        "no_requirement:",
      ].sort(),
    );
    // A reader who writes nothing reads the same comparison.
    expect((await quoteOf(quoteCta, reader.db)).comparison?.rows).toHaveLength(12);
    expect((await quotes(reader.db)).canWrite).toBe(false);
  });

  it("makes of a planted gap a finding citing the quote's passage and the requirement", async () => {
    const found = await findings();
    const gaps = found.filter((f) => f.kind === "priced_value_differs");
    expect(gaps).toHaveLength(3);
    const flow = gaps.find((f) => f.detail.value === "2 900");
    expect(flow).toMatchObject({
      pass: "priced_equipment",
      informative: false,
      detail: { value: "2 900", unit: "m³/h" },
      pieceId: quoteCta,
      documentId: cctp,
      workPackageIds: [wp.CVC],
      status: "to_triage",
    });
    expect(flow?.sources).toEqual([
      {
        side: "tender",
        name: "quote-cta-01.docx",
        passage: "Débit d'air neuf soufflé au point de fonctionnement chiffré : 2 900 m³/h.",
        submitted: false,
      },
      {
        side: "baseline",
        name: "datasheet-cctp.docx",
        passage: passageOf("R01"),
        submitted: false,
      },
    ]);
    // A value to compare and a requirement the quote does not answer are listed for information;
    // a value within its bound and a characteristic no requirement concerns are no finding.
    expect(found.map((f) => `${f.kind}:${f.informative}`).sort()).toEqual([
      "priced_requirement_unanswered:true",
      "priced_value_differs:false",
      "priced_value_differs:false",
      "priced_value_differs:false",
      "priced_value_to_compare:true",
      "priced_value_to_compare:true",
    ]);
    const unanswered = found.find((f) => f.kind === "priced_requirement_unanswered");
    expect(unanswered?.sources).toEqual([
      { side: "tender", name: "quote-cta-01.docx", passage: null, submitted: false },
      {
        side: "baseline",
        name: "datasheet-cctp.docx",
        passage: passageOf("R08"),
        submitted: false,
      },
    ]);
    // The reading holds counts only, and its findings are those of the rows.
    const counts = JSON.parse(
      ownerSql(`select counts::text from public.tender_reading where project_id = '${projectId}'
        and pass = 'priced_equipment' order by seq desc limit 1`),
    );
    expect(counts).toEqual({
      quotes_linked: 1,
      quotes_compared: 1,
      quote_rows: 12,
      pairs: 9,
      values_differing: 3,
      values_to_compare: 2,
      requirements_unanswered: 1,
      without_requirement: 2,
      requirements_changed: 0,
      rows_not_kept: 0,
      rows_removed: 2,
    });
    // A finding a person may sort as any other of the register.
    const triaged = await owner.db.rpc("triage_tender_finding", {
      p_finding_id: flow?.id as string,
      p_status: "watch_point",
      p_note: "Débit chiffré sous l'exigence.",
    });
    expect(triaged.error).toBeNull();
  });

  it("shows a cited price line with its amounts masked, on every screen of the tender file", async () => {
    // A model that cites the price line beside a requirement: the database keeps the passage
    // exact, and nothing shows its amount.
    const line =
      "Centrale double flux, modèle fictif AF-3000, quantité 1, prix unitaire 18 450,00 € HT.";
    const model: DatasheetModel = {
      model: "scripted-price-line",
      async compareDatasheet(_prompt, input) {
        const fragment = input.fragments.find((f) => f.text.includes("AF-3000"));
        const masked = fragment?.text.split("\n").find((l) => l.includes("AF-3000")) ?? "";
        const r = input.requirements.find((x) => x.passage === passageOf("R07"));
        return {
          rows: [
            {
              characteristic: {
                fragment_id: fragment?.id ?? "",
                passage: masked,
                value: "",
                unit: "",
              },
              requirement: { requirement_id: r?.id ?? "", passage: r?.passage ?? "" },
            },
          ],
        };
      },
    };
    expect(await runQuoteComparison(owner.db, quoteCta, async () => model)).toEqual({
      ok: true,
      outcome: "compared",
      rows: 1,
    });
    expect(
      ownerSql(`select r.passage from public.tender_quote_row r
        join public.tender_quote_comparison c on c.id = r.comparison_id
        where c.piece_id = '${quoteCta}' order by c.seq desc, r.ordinal limit 1`),
    ).toBe(line);
    const shown = `Centrale double flux, modèle fictif AF-3000, quantité 1, prix unitaire ${AMOUNT_MASK} HT.`;
    const quote = await quoteOf(quoteCta);
    expect(quote.comparison?.rows.map((r) => r.passage)).toEqual([shown]);
    const found = await findings();
    // The latest comparison replaces the one before: its findings are the register's.
    expect(found.map((f) => f.kind)).toEqual(["priced_value_to_compare"]);
    expect(found[0]?.sources[0]?.passage).toBe(shown);
    expect(JSON.stringify([quote, found])).not.toContain("18 450");
    // Back to the bench's reader for the tests that follow.
    expect((await runQuoteComparison(owner.db, quoteCta, scripted("dv-cta-01").resolve)).ok).toBe(
      true,
    );
    // The gap sorted before is found again under the same key: its status is kept.
    const again = (await findings()).find((f) => f.detail.value === "2 900");
    expect(again?.status).toBe("watch_point");
  });

  it("masks an amount split between two fragments of a quote, on the register as in the comparison", async () => {
    // Two fragments of the quote: the first ends on a number, the next opens with its sign.
    const last = Number(
      ownerSql(`select max(ordinal) from public.tender_fragment where piece_id = '${quoteCta}'`),
    );
    const head = "Centrale double flux AF-3000, débit de 800 m3/h pour 12 500";
    ownerSql(`insert into public.tender_fragment (project_id, piece_id, ordinal, text) values
      ('${projectId}', '${quoteCta}', ${last + 1}, '${head}'),
      ('${projectId}', '${quoteCta}', ${last + 2}, '€ HT, livraison comprise.')`);
    const model: DatasheetModel = {
      model: "scripted-split-amount",
      async compareDatasheet(_prompt, input) {
        const fragment = input.fragments.find((f) => f.text.includes("débit de 800"));
        const r = input.requirements.find((x) => x.passage === passageOf("R07"));
        return {
          rows: [
            {
              characteristic: {
                fragment_id: fragment?.id ?? "",
                passage: fragment?.text ?? "",
                value: "",
                unit: "",
              },
              requirement: { requirement_id: r?.id ?? "", passage: r?.passage ?? "" },
            },
          ],
        };
      },
    };
    expect(await runQuoteComparison(owner.db, quoteCta, async () => model)).toEqual({
      ok: true,
      outcome: "compared",
      rows: 1,
    });
    const shown = `Centrale double flux AF-3000, débit de 800 m3/h pour ${AMOUNT_MASK}`;
    expect((await quoteOf(quoteCta)).comparison?.rows.map((r) => r.passage)).toEqual([shown]);
    const found = await findings();
    expect(found[0]?.sources[0]?.passage).toBe(shown);
    expect(JSON.stringify(found)).not.toContain("12 500");
    expect((await runQuoteComparison(owner.db, quoteCta, scripted("dv-cta-01").resolve)).ok).toBe(
      true,
    );
  });

  it("keeps the earlier comparison when a call fails, and records nothing of it", async () => {
    const comparisons = () =>
      count(`public.tender_quote_comparison where piece_id = '${quoteCta}'`);
    const before = comparisons();
    const failing: DatasheetModel = {
      model: "scripted-failure",
      async compareDatasheet() {
        throw new LlmError("no answer");
      },
    };
    expect(await runQuoteComparison(owner.db, quoteCta, async () => failing)).toEqual({
      ok: false,
      error: "modelError",
    });
    expect(comparisons()).toBe(before);
    expect((await quoteOf(quoteCta)).comparison?.rows).toHaveLength(12);
    // The claim is the trace of the call.
    expect(count(`public.tender_quote_call where piece_id = '${quoteCta}'`)).toBe(before + 1);
    // And the database refuses a comparison recorded as failed, or by another account.
    const claim = await must(
      owner.db.rpc("claim_tender_quote_call", {
        p_piece_id: quoteCta,
        p_model: "m",
        p_prompt_version: "pricedequipment-1",
      }),
    );
    const record = (db: Db, outcome: "model_error" | "nothing_found") =>
      db.rpc("record_tender_quote_comparison", {
        p_call_id: claim,
        p_outcome: outcome,
        p_requirement_count: 0,
        p_removed: 0,
        p_not_shown: 0,
        p_rows: [],
        p_equipment_ids: [],
      });
    expect((await record(owner.db, "model_error")).error?.code).toBe("22023");
    expect((await record(reader.db, "nothing_found")).error?.code).toBe("42501");
    expect(comparisons()).toBe(before);
  });

  it("refuses a row whose citation, value, requirement or flag the database cannot check", async () => {
    const fragment = await must(
      owner.db
        .from("tender_fragment")
        .select("id, text")
        .eq("piece_id", quoteCta)
        .like("text", "%2 900 m³/h%")
        .single(),
    );
    const other = await must(
      owner.db.from("tender_fragment").select("id").eq("piece_id", quoteVed).limit(1).single(),
    );
    const passage = "Débit d'air neuf soufflé au point de fonctionnement chiffré : 2 900 m³/h.";
    const good = {
      kind: "pair",
      fragment_id: fragment.id,
      passage,
      value: "2 900",
      unit: "m³/h",
      requirement_version_id: requirements.R01?.version,
      requirement_passage: passageOf("R01"),
      flag: "gap",
    };
    const attempt = async (row: Record<string, unknown>) => {
      const claim = await must(
        owner.db.rpc("claim_tender_quote_call", {
          p_piece_id: quoteCta,
          p_model: "m",
          p_prompt_version: "pricedequipment-1",
        }),
      );
      const { error } = await owner.db.rpc("record_tender_quote_comparison", {
        p_call_id: claim,
        p_outcome: "compared",
        p_requirement_count: 1,
        p_removed: 0,
        p_not_shown: 0,
        p_rows: [row] as unknown as Json,
        p_equipment_ids: await linesOf(quoteCta),
      });
      return error?.code ?? "ok";
    };
    const before = count(`public.tender_quote_comparison where piece_id = '${quoteCta}'`);
    for (const bad of [
      // A passage the fragment does not write, a fragment of another quote, a short passage.
      { ...good, passage: passage.replace("2 900", "3 900") },
      { ...good, fragment_id: other.id },
      { ...good, passage: "2 900 m³/h.", value: null, unit: null, flag: "to_compare" },
      // A value not written there, an amount as a value, a flag that is not the database's.
      { ...good, value: "3 200" },
      { ...good, flag: "within" },
      {
        ...good,
        passage:
          "Centrale double flux, modèle fictif AF-3000, quantité 1, prix unitaire 18 450,00 € HT.",
        value: "18 450,00",
        unit: "€",
      },
      // A requirement of another work package (smoke control), or a version that is not cited.
      {
        ...good,
        requirement_version_id: requirements.R18?.version,
        requirement_passage: passageOf("R18"),
        flag: "gap",
      },
      { ...good, requirement_passage: passageOf("R03") },
    ])
      expect([bad, await attempt(bad)]).toEqual([bad, "23514"]);
    expect(count(`public.tender_quote_comparison where piece_id = '${quoteCta}'`)).toBe(before);
    // A comparison is recorded once for its call.
    const claim = await must(
      owner.db.rpc("claim_tender_quote_call", {
        p_piece_id: quoteCta,
        p_model: "m",
        p_prompt_version: "pricedequipment-1",
      }),
    );
    const lines = await linesOf(quoteCta);
    const record = (ids = lines) =>
      owner.db.rpc("record_tender_quote_comparison", {
        p_call_id: claim,
        p_outcome: "compared",
        p_requirement_count: 1,
        p_removed: 0,
        p_not_shown: 0,
        p_rows: [good],
        p_equipment_ids: ids,
      });
    // The lines the server read the requirements from are the lines linked when it records.
    const vex = { pieceId: quoteCta, equipmentId: equipment["VEX-02"] as string };
    expect(await setQuoteLine(owner.db, { ...vex, linked: false })).toEqual({ ok: true });
    expect((await record()).error?.code).toBe("AR129");
    expect(await setQuoteLine(owner.db, { ...vex, linked: true })).toEqual({ ok: true });
    expect((await record([...lines, crypto.randomUUID()])).error?.code).toBe("AR129");
    expect((await record()).error).toBeNull();
    expect((await record()).error?.code).toBe("23505");
    // Back to the bench's reader.
    expect((await runQuoteComparison(owner.db, quoteCta, scripted("dv-cta-01").resolve)).ok).toBe(
      true,
    );
  });

  it("states of a fire safety quote possible gaps only", async () => {
    for (const tag of ["VED-01", "VDS-01"])
      expect(
        await setQuoteLine(owner.db, {
          pieceId: quoteVed,
          equipmentId: equipment[tag] as string,
          linked: true,
        }),
      ).toEqual({ ok: true });
    const model = scripted("dv-ved-01");
    const run = await runQuoteComparison(owner.db, quoteVed, model.resolve);
    expect(run).toMatchObject({ ok: true, outcome: "compared" });
    for (const digits of ["9,800", "7,150", "410.00"])
      expect(model.sent[0]?.user).not.toContain(digits);
    const quote = await quoteOf(quoteVed);
    expect(quote.fireSafety).toBe(true);
    // The two values within their bound are counted, and no row says that nothing differs.
    expect(quote.comparison?.notShown).toBe(2);
    expect(quote.comparison?.rows.filter((r) => r.flag === "within")).toEqual([]);
    expect(
      count(`public.tender_quote_row r join public.tender_quote_comparison c
        on c.id = r.comparison_id where c.piece_id = '${quoteVed}' and r.flag = 'within'`),
    ).toBe(0);
    expect(quote.comparison?.rows.map((r) => `${r.kind}:${r.flag ?? ""}`).sort()).toEqual(
      ["pair:gap", "pair:gap", "pair:to_compare", "no_characteristic:", "no_requirement:"].sort(),
    );
    // The database refuses such a row whatever the server sends: the trade is its own reading.
    const fragment = await must(
      owner.db
        .from("tender_fragment")
        .select("id")
        .eq("piece_id", quoteVed)
        .like("text", "%0.45 m²%")
        .single(),
    );
    const claim = await must(
      owner.db.rpc("claim_tender_quote_call", {
        p_piece_id: quoteVed,
        p_model: "m",
        p_prompt_version: "pricedequipment-1",
      }),
    );
    const within = await owner.db.rpc("record_tender_quote_comparison", {
      p_call_id: claim,
      p_outcome: "compared",
      p_requirement_count: 1,
      p_removed: 0,
      p_not_shown: 0,
      p_equipment_ids: await linesOf(quoteVed),
      p_rows: [
        {
          kind: "pair",
          fragment_id: fragment.id,
          passage: "Free area of each priced damper: 0.45 m².",
          value: "0.45",
          unit: "m²",
          requirement_version_id: requirements.R31?.version,
          requirement_passage: passageOf("R31"),
          flag: "within",
        },
      ],
    });
    expect([within.error?.code, within.error?.message]).toEqual([
      "23514",
      "a quote of a fire safety trade keeps no value within its bound",
    ]);
    // Its gaps are findings like the others.
    const gaps = (await findings()).filter(
      (f) => f.pieceId === quoteVed && f.kind === "priced_value_differs",
    );
    expect(gaps.map((f) => f.detail.value).sort()).toEqual(["11000", "18"]);
  });

  it("hides a value within its bound once a fire safety line is linked after the comparison", async () => {
    const before = await quoteOf(quoteCta);
    const within = before.comparison?.rows.filter((r) => r.flag === "within").length ?? 0;
    expect(before.fireSafety).toBe(false);
    expect(within).toBeGreaterThan(0);
    const ved = { pieceId: quoteCta, equipmentId: equipment["VED-01"] as string };
    expect(await setQuoteLine(owner.db, { ...ved, linked: true })).toEqual({ ok: true });
    const after = await quoteOf(quoteCta);
    expect(after.fireSafety).toBe(true);
    expect(after.comparison?.stale).toBe(true);
    expect(after.comparison?.rows.filter((r) => r.flag === "within")).toEqual([]);
    expect(after.comparison?.notShown).toBe((before.comparison?.notShown ?? 0) + within);
    expect(await setQuoteLine(owner.db, { ...ved, linked: false })).toEqual({ ok: true });
    expect((await quoteOf(quoteCta)).comparison?.rows).toHaveLength(
      before.comparison?.rows.length ?? -1,
    );
  });

  it("follows the links and the requirements: a finding leaves with what it stood on", async () => {
    const all = async () => (await findings()).filter((f) => f.pieceId === quoteCta);
    expect(await all()).toHaveLength(6);
    // The requirement on the flow is decided again: its row gives no finding any more.
    const revised = await must(
      owner.db.rpc("decide_requirement", {
        p_revises_id: requirements.R01?.version as string,
        p_status: "validated",
        p_text: passageOf("R01"),
        p_passage: passageOf("R01"),
        p_quantity_kind: "volume_flow",
        p_comparator: "ge",
        p_threshold: "2 500",
        p_unit: "m³/h",
      }),
    );
    expect(revised).toBeTruthy();
    // A link taken away and put back writes two readings from what the tables hold then.
    const readings = () =>
      count(
        `public.tender_reading where project_id = '${projectId}' and pass = 'priced_equipment'`,
      );
    const before = readings();
    const vex = { pieceId: quoteCta, equipmentId: equipment["VEX-02"] as string };
    expect(await setQuoteLine(owner.db, { ...vex, linked: false })).toEqual({ ok: true });
    expect((await quoteOf(quoteCta)).comparison?.stale).toBe(true);
    expect(await setQuoteLine(owner.db, { ...vex, linked: true })).toEqual({ ok: true });
    expect(readings()).toBe(before + 2);
    expect((await quoteOf(quoteCta)).comparison?.stale).toBe(false);
    const after = await all();
    expect(after).toHaveLength(5);
    expect(after.find((f) => f.detail.value === "2 900")).toBeUndefined();
    expect(
      ownerSql(`select counts ->> 'requirements_changed' from public.tender_reading
        where project_id = '${projectId}' and pass = 'priced_equipment' order by seq desc limit 1`),
    ).toBe("1");
    // A quote linked to no line any more gives no finding at all.
    for (const tag of ["CTA-01", "VEX-02"])
      await setQuoteLine(owner.db, {
        pieceId: quoteCta,
        equipmentId: equipment[tag] as string,
        linked: false,
      });
    expect(await all()).toEqual([]);
    // Linked to a line of another work package only: the comparison's rows stand on the
    // requirements of the packages it was linked to then, and give no finding any more.
    const ved = { pieceId: quoteCta, equipmentId: equipment["VED-01"] as string };
    expect(await setQuoteLine(owner.db, { ...ved, linked: true })).toEqual({ ok: true });
    expect(await all()).toEqual([]);
    // A requirement common to every work package stays in scope, as the comparison chose it.
    const common = requirements.R08?.requirement as string;
    const packageOf = ownerSql(
      `select work_package_id from public.requirement where id = '${common}'`,
    ).trim();
    ownerSql(`update public.requirement set work_package_id = null where id = '${common}'`);
    expect(await setQuoteLine(owner.db, { ...ved, linked: false })).toEqual({ ok: true });
    expect(await setQuoteLine(owner.db, { ...ved, linked: true })).toEqual({ ok: true });
    expect((await all()).map((f) => f.kind)).toEqual(["priced_requirement_unanswered"]);
    ownerSql(
      `update public.requirement set work_package_id = '${packageOf}' where id = '${common}'`,
    );
    expect(await setQuoteLine(owner.db, { ...ved, linked: false })).toEqual({ ok: true });
    for (const tag of ["CTA-01", "VEX-02"])
      await setQuoteLine(owner.db, {
        pieceId: quoteCta,
        equipmentId: equipment[tag] as string,
        linked: true,
      });
    // Compared again against the requirement as it stands: the flow is within its new bound.
    expect((await runQuoteComparison(owner.db, quoteCta, scripted("dv-cta-01").resolve)).ok).toBe(
      true,
    );
    expect((await all()).filter((f) => f.kind === "priced_value_differs")).toHaveLength(2);
  });
});

describe("the reference of the model priced", () => {
  it("is kept in the tender file and set against the datasheet submitted for the line", async () => {
    const line = async () => (await quoteOf(quoteCta)).lines.find((l) => l.tag === "CTA-01");
    expect(await line()).toMatchObject({ pricedReference: null, referenceState: null });
    expect(
      await recordPricedReference(owner.db, {
        equipmentId: equipment["CTA-01"] as string,
        reference: "ZZ-9000",
      }),
    ).toEqual({ ok: true });
    // No datasheet submitted for the line yet: nothing to say.
    expect(await line()).toMatchObject({ pricedReference: "ZZ-9000", referenceState: null });
    const document = await datasheet(
      owner.db,
      projectId,
      "FT-CVC-CTA-01",
      wp.CVC,
      "datasheet-cta-01.docx",
    );
    const entry = await must(
      owner.db.from("document").select("register_entry_id").eq("id", document).single(),
    );
    await must(
      owner.db.rpc("record_equipment_line", {
        p_work_package_id: wp.CVC,
        p_tag: "CTA-01",
        p_designation: "Centrale de traitement d'air",
        p_datasheet_entry_id: entry.register_entry_id as string,
      }),
    );
    expect((await line())?.referenceState).toBe("not_written");
    // The code of the datasheet's entry is written in what was submitted.
    expect(
      await recordPricedReference(owner.db, {
        equipmentId: equipment["CTA-01"] as string,
        reference: "ft cvc cta 01",
      }),
    ).toEqual({ ok: true });
    expect((await line())?.referenceState).toBe("written");
    // Nothing of it is on the equipment line, which other accounts read.
    expect(
      ownerSql(`select string_agg(designation, '|') from public.equipment_line
        where equipment_id = '${equipment["CTA-01"]}'`),
    ).not.toMatch(/ZZ-9000|ft cvc/);
    // An empty reference withdraws it.
    expect(
      await recordPricedReference(owner.db, {
        equipmentId: equipment["CTA-01"] as string,
        reference: " ",
      }),
    ).toEqual({ ok: true });
    expect(await line()).toMatchObject({ pricedReference: null, referenceState: null });
  });
});

describe("the validity date of a quote", () => {
  it("appears in the deadlines of a reader of the tender file, and of no other account", async () => {
    const validUntil = daysFromToday(10);
    expect(
      await recordQuoteDetail(owner.db, {
        pieceId: quoteCta,
        supplierReference: "FAB-DV-2041",
        quotedOn: "2026-03-12",
        validUntil,
      }),
    ).toEqual({ ok: true });
    // Beyond the window: not listed yet.
    expect(
      await recordQuoteDetail(owner.db, {
        pieceId: quoteVed,
        supplierReference: "FAB-Q-0778",
        quotedOn: null,
        validUntil: daysFromToday(200),
      }),
    ).toEqual({ ok: true });
    const mine = async (who: Account) =>
      (await readDeadlines(who.db)).filter(
        (l) => l.projectId === projectId && l.kind === "tender_quote",
      );
    const expected = [
      {
        projectId,
        projectName: "Priced equipment",
        source: { quote: "validity" },
        kind: "tender_quote",
        id: quoteCta,
        label: "quote-cta-01.docx",
        on: validUntil,
        detail: "FAB-DV-2041",
      },
    ];
    expect(await mine(owner)).toEqual(expected);
    expect(await mine(reader)).toEqual(expected);
    for (const who of [member, limited, office, outsider]) {
      expect(await mine(who)).toEqual([]);
      const direct = await who.db.rpc("tender_quote_validity", { p_project_id: projectId });
      expect(direct.data ?? []).toEqual([]);
      // And no line of theirs names the quote, its reference or its date.
      expect(JSON.stringify(await readDeadlines(who.db))).not.toMatch(/quote-cta|FAB-DV-2041/);
    }
    // Recorded again with no day: the line is gone, the rows stay.
    expect(
      await recordQuoteDetail(owner.db, {
        pieceId: quoteCta,
        supplierReference: "FAB-DV-2041",
        quotedOn: "2026-03-12",
        validUntil: null,
      }),
    ).toEqual({ ok: true });
    expect(await mine(owner)).toEqual([]);
    expect(
      await recordQuoteDetail(owner.db, {
        pieceId: quoteCta,
        supplierReference: "FAB-DV-2041",
        quotedOn: "2026-03-12",
        validUntil,
      }),
    ).toEqual({ ok: true });
  });
});

describe("the handover sheet", () => {
  it("lists the equipment priced with the quote's reference and validity, and no amount", async () => {
    const sheet = await readTenderHandover(owner.db, projectId);
    const group = (code: string) => sheet.groups.find((g) => g.code === code);
    expect(group("CVC")?.priced.map((p) => [p.tag, p.quote, p.supplierReference])).toEqual([
      ["CTA-01", "quote-cta-01.docx", "FAB-DV-2041"],
      ["VEX-02", "quote-cta-01.docx", "FAB-DV-2041"],
    ]);
    expect(group("DES")?.priced.map((p) => p.tag)).toEqual(["VDS-01", "VED-01"]);
    expect(group("CVC")?.priced[0]?.validUntil).toBe(daysFromToday(10));
    const exported = await cells(await exportTenderHandover(owner.db, projectId, "en"));
    const priced = exported.sheets.find((s) => s.name === "Priced equipment");
    expect(priced?.rows.filter((r) => r[1] === "CTA-01")).toEqual([
      [
        "CVC",
        "CTA-01",
        "Centrale de traitement d'air",
        "quote-cta-01.docx",
        "FAB-DV-2041",
        "2026-03-12",
        daysFromToday(10),
        "",
      ],
    ]);
    expect(holdsAmount(exported.text)).toBe(false);
    for (const digits of ["18 450", "21 930", "9,800"]) expect(exported.text).not.toContain(digits);
  });
});

describe("feedback and the sampled audit", () => {
  it("take a row of a comparison from a reader, under the feature of the priced equipment", async () => {
    const row = (await quoteOf(quoteCta)).comparison?.rows[0];
    const sent = await reader.db.rpc("send_feedback", {
      p_subject_kind: "tender_quote_row",
      p_subject_id: row?.id as string,
      p_category: "wrong",
      p_comment: "Fabricated comment.",
    });
    expect(sent.error).toBeNull();
    expect(
      ownerSql(`select subject_key || '/' || subject_version from public.feedback
        where id = '${sent.data}'`),
    ).toBe("tender_priced_equipment/1");
    for (const who of [member, limited, office, outsider]) {
      const refused = await who.db.rpc("send_feedback", {
        p_subject_kind: "tender_quote_row",
        p_subject_id: row?.id as string,
        p_category: "wrong",
      });
      expect([refused.error?.code, refused.error?.message]).toEqual(["42501", "result not found"]);
      // Nor does such an account read the feedback a reader sent.
      expect(
        (
          await who.db
            .from("feedback")
            .select("id")
            .eq("id", sent.data as string)
        ).data ?? [],
      ).toEqual([]);
    }
    // A finding of the pass stands under the same feature, at its comparison's prompt.
    const finding = (await findings())[0];
    const onFinding = await reader.db.rpc("send_feedback", {
      p_subject_kind: "tender_finding",
      p_subject_id: finding?.id as string,
      p_category: "wrong",
    });
    expect(onFinding.error).toBeNull();
    expect(
      ownerSql(`select subject_key || '/' || subject_version from public.feedback
        where id = '${onFinding.data}'`),
    ).toBe("tender_priced_equipment/1");
  });

  it("draw the findings of the pass in a campaign of the tender file", () => {
    const population = ownerSql(`select coalesce(string_agg(distinct p.subject_key || '/'
        || p.subject_version || ':' || p.stratum, ' ' order by p.subject_key || '/'
        || p.subject_version || ':' || p.stratum), '')
      from public.tender_audit_population('${projectId}', '-infinity', 'infinity') p`);
    expect(population).toBe("tender_priced_equipment/1:finding tender_priced_equipment/1:other");
  });
});

describe("the quotes outside the readers of the tender file", () => {
  it("are read by no other account, and not by the server's own key", async () => {
    for (const table of TABLES)
      expect(count(`public.${table} where project_id = '${projectId}'`)).toBeGreaterThan(0);
    for (const who of [member, limited, office, outsider]) {
      expect(await readTenderQuotes(who.db, projectId)).toBeNull();
      for (const table of TABLES)
        expect((await who.db.from(table).select("project_id")).data ?? []).toEqual([]);
      const links = await who.db.rpc("tender_quote_links", { p_project_id: projectId });
      expect(links.data ?? []).toEqual([]);
      expect(
        (await who.db.from("tender_finding").select("id").eq("project_id", projectId)).data ?? [],
      ).toEqual([]);
    }
    const service = serviceClient();
    for (const table of TABLES)
      expect((await service.from(table).select("project_id")).error?.code).toBe("42501");
    for (const call of [
      service.rpc("tender_quote_links", { p_project_id: projectId }),
      service.rpc("tender_quote_validity", { p_project_id: projectId }),
      service.rpc("record_tender_quote_detail", { p_piece_id: quoteCta }),
    ])
      expect((await call).error).not.toBeNull();
    // A reader reads every table and writes none.
    for (const table of TABLES) {
      expect(
        ((await reader.db.from(table).select("project_id")).data ?? []).length,
      ).toBeGreaterThan(0);
      expect(
        (await reader.db.from(table).delete().eq("project_id", projectId)).error,
      ).not.toBeNull();
    }
  });

  it("keeps its rows: no update, no delete, by the owner included", async () => {
    for (const table of TABLES) {
      const update = await owner.db
        .from(table)
        .update({ project_id: projectId } as never)
        .eq("project_id", projectId);
      expect(update.error?.code).toBe("42501");
      expect(() =>
        ownerSql(`delete from public.${table} where project_id = '${projectId}'`),
      ).toThrow(/insert-only/);
    }
  });
});
