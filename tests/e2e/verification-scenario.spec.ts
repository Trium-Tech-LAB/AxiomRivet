import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { CCAP_DOCX, DPGF_XLSX } from "../fixtures/baseline";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { buildList, buildReturn, REGISTER_LIST, RETURN_SHEET } from "../fixtures/register";
import { buildTemplate, TEMPLATE } from "../fixtures/reply-sheet";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { passSecondFactor } from "./second-factor";

// R34 of docs/ROADMAP.md, the first half of step 54 of docs/PLAN-v3.md: one project carried
// through what version 1.0 holds, on fabricated documents. A baseline of three pieces over two
// work packages, the document list, a calculation note checked by the engine and returned
// internally, a drawing submitted and returned with a code mapped to "accepted", a remark a
// person flags as possibly outside the contract, the replies written into the project manager's
// own sheet, and the audit chain verified. The steering half (change orders, interfaces, alerts,
// assistant, digest) is R48. What this shows and does not: docs/MEASUREMENT-v3.md, section R34.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

const VELOCITY = "Vitesse maximale admise en gaine principale";
const OUT_OF_SCOPE = TEMPLATE.remarks[5] ?? "";
const IN_SCOPE = TEMPLATE.remarks[3] ?? "";
const REPLY_IN = "Le débit d'air neuf de la CTA 01 est précisé en page 3 de la note.";
const REPLY_OUT = "Les registres coupe-feu ne figurent pas au CCTP de ce lot : demande à examiner.";

type User = Awaited<ReturnType<typeof newUser>>;

/** Loads a page and waits for hydration, so that no input is lost. */
async function go(page: Page, path: string) {
  await page.goto(path);
  await expect(
    page.getByLabel(en.language.label).or(page.getByLabel(fr.language.label)),
  ).toBeEnabled();
}

async function signIn(page: Page, locale: Locale, c: Messages, who: User) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(who.email);
  await page.getByLabel(c.auth.password).fill(who.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`verification scenario of version 1.0 (${locale})`, async ({ page }) => {
    test.setTimeout(300_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);

    // The owner works in the browser; a checker and an approver of ours act from their accounts.
    const [owner, checker, approver] = await Promise.all([newUser(), newUser(), newUser()]);
    await signIn(page, locale, c, owner);
    await page.getByLabel(c.projects.name).fill(`E2E 1.0 ${randomUUID().slice(0, 8)}`);
    await page.getByRole("button", { name: c.projects.create }).click();
    await expect(page.getByRole("link", { name: c.register.open })).toBeVisible();
    const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
    const project = `/projects/${projectId}`;
    for (const [who, role] of [
      [checker, "checker"],
      [approver, "approver"],
    ] as const)
      expect(
        (
          await owner.db.rpc("grant_role", {
            p_project_id: projectId,
            p_email: who.email,
            p_role: role,
          })
        ).error,
      ).toBeNull();

    // 1. The baseline: a CCTP, a CCAP and a DPGF over two work packages.
    const panel = page.getByRole("region", { name: c.specification.title });
    for (const [file, kind] of [
      [CCTP_QUANTIFIED_DOCX.file, "cctp"],
      [CCAP_DOCX.file, "ccap"],
      [DPGF_XLSX.file, "dpgf"],
    ] as const) {
      await panel.getByLabel(c.specification.file).setInputFiles(fixture(file));
      await panel.getByLabel(c.specification.kind).selectOption(kind);
      await panel.getByRole("button", { name: c.specification.import, exact: true }).click();
      await expect(panel.getByRole("heading", { level: 3, name: file })).toBeVisible();
    }
    await page.getByRole("link", { name: c.contract.open }).click();
    await expect(page.getByRole("heading", { level: 1, name: c.contract.title })).toBeVisible();
    for (const [code, name, trade] of [
      ["CVC", "Ventilation", "hvac"],
      ["DES", "Smoke", "smoke_control"],
    ] as const) {
      await page.getByLabel(c.contract.code).fill(code);
      await page.getByLabel(c.contract.name).fill(name);
      await page.getByLabel(c.contract.trade).selectOption(trade);
      await page.getByRole("button", { name: c.contract.add }).click();
      await expect(
        page
          .getByRole("region", { name: c.contract.workPackages })
          .getByRole("cell", { name, exact: true }),
      ).toBeVisible();
    }
    const piece = (file: string) => page.getByRole("row", { name: new RegExp(file) });
    for (const [file, code] of [
      [CCTP_QUANTIFIED_DOCX.file, "CVC"],
      [DPGF_XLSX.file, "DES"],
    ] as const) {
      await piece(file)
        .getByRole("combobox", { name: `${c.contract.link} ${file}` })
        .selectOption({ label: code });
      await piece(file).getByRole("button", { name: c.contract.linkConfirm }).click();
      await expect(piece(file).getByText(code, { exact: true })).toBeVisible();
    }
    // Every piece is in force today; the CCAP stays common to both work packages.
    for (const file of [CCTP_QUANTIFIED_DOCX.file, CCAP_DOCX.file, DPGF_XLSX.file])
      await expect(
        piece(file).getByRole("cell", { name: c.contract.yes, exact: true }),
      ).toBeVisible();
    await expect(piece(CCAP_DOCX.file).getByText(c.contract.common)).toBeVisible();
    const inForce = await owner.db.rpc("baseline_in_force", { p_project_id: projectId });
    expect(inForce.error).toBeNull();
    expect(inForce.data).toHaveLength(3);

    // 2. A requirement of the CCTP validated by a person: 3 m/s in the main ducts.
    await go(page, `${project}/requirements`);
    await page.getByRole("button", { name: c.requirements.propose }).click();
    const requirement = page
      .getByRole("navigation", { name: c.requirements.list })
      .getByRole("button")
      .filter({ hasText: "gaines principales" })
      .first();
    await expect(requirement).toBeVisible({ timeout: 60_000 });
    await requirement.click();
    await page
      .getByRole("form", { name: c.requirements.fields.text })
      .getByRole("button", { name: c.requirements.validate, exact: true })
      .click();
    await expect(page.getByTestId("count-validated")).toHaveText(/^[1-9]/);

    // 3. The document list, and the project's review codes.
    await go(page, `${project}/register`);
    await page.getByRole("link", { name: c.register.list.open }).click();
    await page.getByLabel(c.register.list.file).setInputFiles({
      name: "liste.xlsx",
      mimeType: XLSX,
      buffer: Buffer.from(await buildList()),
    });
    await page
      .getByLabel(c.register.list.workPackage)
      .selectOption(REGISTER_LIST.columns.workPackage);
    await page.getByRole("button", { name: c.register.list.import }).click();
    await expect(page.getByTestId("list-created")).toHaveText("5");
    // A list import gives all its rows one kind (drawings here): the calculation note, which
    // R19 inventories and guards by its kind, is added by hand.
    await page.getByRole("link", { name: c.register.add.open }).click();
    const addEntry = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: c.register.add.submit }) });
    await addEntry.getByLabel(c.register.columns.code, { exact: true }).fill("CVC-NDC-010");
    await addEntry
      .getByLabel(c.register.columns.title, { exact: true })
      .fill("Note de calcul des vitesses");
    await addEntry
      .getByLabel(c.register.columns.kind, { exact: true })
      .selectOption("calculation_note");
    await addEntry
      .getByLabel(c.register.columns.workPackage, { exact: true })
      .selectOption({ label: "CVC" });
    await addEntry.getByRole("button", { name: c.register.add.submit }).click();
    await expect(page.getByTestId("entry-CVC-NDC-010")).toBeVisible();
    await page.getByRole("link", { name: c.register.codes.open }).click();
    await expect(page.getByRole("table", { name: c.register.codes.open })).toBeVisible();
    await page.getByLabel(c.register.codes.code, { exact: true }).fill("VSO");
    await page.getByRole("button", { name: c.register.codes.add }).click();
    await page.getByLabel("VSO", { exact: true }).selectOption("accepted");
    await expect(page.getByLabel("VSO", { exact: true })).toHaveValue("accepted");

    const row = (code: string) => page.getByTestId(`entry-${code}`);
    const entryId = async (code: string) =>
      (
        await owner.db
          .from("register_entry")
          .select("id")
          .eq("project_id", projectId)
          .eq("code", code)
          .single()
      ).data?.id ?? "";
    const by = (who: User, code: string, kind: string, extra: Record<string, string> = {}) =>
      entryId(code).then((id) =>
        who.db.rpc("record_index_event", {
          p_entry_id: id,
          p_kind: kind as "verified",
          ...extra,
        }),
      );

    // 4. The calculation note, index A, read and checked before it leaves us.
    await row("CVC-NDC-010").getByRole("button", { name: c.register.actions.recordIndex }).click();
    await expect(row("CVC-NDC-010").getByTestId("step")).toHaveText(c.register.steps.verification);
    await go(page, project);
    const execution = page.getByRole("form", { name: c.phaseSources.execution });
    await expect(async () => {
      await execution.getByLabel(c.phaseSources.entry).selectOption("");
      await execution
        .getByLabel(c.phaseSources.entry)
        .selectOption({ label: "Note de calcul des vitesses · CVC-NDC-010" });
      await expect(execution.getByRole("option", { name: "A", exact: true })).toHaveCount(1, {
        timeout: 2_000,
      });
    }).toPass();
    await execution.getByLabel(c.phaseSources.index).selectOption("A");
    await execution.getByLabel(c.phaseSources.file).setInputFiles(fixture(NOTE_PDF.file));
    await execution.getByRole("button", { name: c.phaseSources.import }).click();
    await expect(
      page.getByText(`Note de calcul des vitesses · ${t("search.index", { index: "A" })}`),
    ).toBeVisible();

    // A note with no inventory does not leave internal checking.
    expect((await by(checker, "CVC-NDC-010", "verified")).error?.code).toBe("AR070");

    await go(page, `${project}/notes`);
    const note = page.getByTestId("note");
    await note.getByRole("button", { name: c.notes.propose }).click();
    await expect(note.getByTestId("item-proposed").first()).toBeVisible();
    const velocity = note.getByRole("listitem", { name: VELOCITY });
    await velocity.getByRole("button", { name: c.notes.validate, exact: true }).click();
    await expect(velocity.getByText(c.notes.states.validated)).toBeVisible();
    await velocity.getByLabel(c.notes.rule).selectOption("threshold");
    await velocity.getByLabel(c.notes.object).fill("Gaine principale");
    await velocity.getByRole("button", { name: c.notes.createCheck }).click();
    await velocity.getByRole("button", { name: c.checks.run }).click();
    // 4 m/s in the note against 3 m/s in the CCTP: violated, proved by Lean, labelled indicative.
    await expect(velocity.getByTestId("item-check")).toContainText(c.checks.states.violated, {
      timeout: 60_000,
    });
    await expect(velocity.getByTestId("item-check")).toContainText(c.checks.assurance.formal_proof);
    await expect(velocity.getByTestId("item-check")).toContainText(c.notes.indicative);
    // The other proposals are rejected by the person: each a recorded decision.
    const proposed = note.getByTestId("item-proposed");
    while ((await proposed.count()) > 0) {
      const before = await proposed.count();
      await proposed.first().getByRole("button", { name: c.notes.reject }).click();
      await expect(proposed).toHaveCount(before - 1);
    }
    // The checker returns the note for its velocity: it does not leave us.
    expect(
      (
        await by(checker, "CVC-NDC-010", "verification_returned", {
          p_index: "A",
          p_reason: "Vitesse en gaine principale au-dessus de l'exigence du CCTP.",
        })
      ).error,
    ).toBeNull();
    await go(page, `${project}/register`);
    await expect(row("CVC-NDC-010").getByTestId("step")).toHaveText(c.register.steps.drafting);

    // 5. A drawing, index A: verified, approved, deposited, returned VSO, so accepted.
    await row("CVC-PLN-001").getByRole("button", { name: c.register.actions.recordIndex }).click();
    await expect(row("CVC-PLN-001").getByTestId("step")).toHaveText(c.register.steps.verification);
    expect((await by(checker, "CVC-PLN-001", "verified")).error).toBeNull();
    expect((await by(approver, "CVC-PLN-001", "approved")).error).toBeNull();
    await go(page, `${project}/register`);
    await row("CVC-PLN-001").getByRole("button", { name: c.register.actions.deposit }).click();
    await expect(row("CVC-PLN-001").getByTestId("holder")).toHaveText(
      c.register.holders.project_manager,
    );
    await row("CVC-PLN-001")
      .getByLabel(c.register.actions.returnFile)
      .setInputFiles({
        name: "visa-plan-A.xlsx",
        mimeType: XLSX,
        buffer: Buffer.from(await buildReturn("VSO", ["Repérer les bouches sur le plan."])),
      });
    await row("CVC-PLN-001").getByLabel(c.comments.codeCell).fill(RETURN_SHEET.codeCell);
    await row("CVC-PLN-001").getByRole("button", { name: c.register.actions.import }).click();
    await expect(
      page.getByRole("region", { name: c.register.detailLabel }).getByTestId("remark"),
    ).toHaveCount(1);
    await expect(row("CVC-PLN-001").getByTestId("status")).toHaveText(
      c.register.statuses.validated,
    );

    // 6. The project manager's review sheet: imported, its template mapped once.
    await go(page, project);
    const buffer = Buffer.from(await buildTemplate());
    const sheetFile = "visa-cvc-indA.xlsx";
    await page
      .getByLabel(c.comments.file)
      .setInputFiles({ name: sheetFile, mimeType: XLSX, buffer });
    await expect(page.getByLabel(c.comments.columns.comment, { exact: true })).toHaveValue(
      TEMPLATE.commentColumn,
    );
    await page.getByRole("button", { name: c.comments.import }).click();
    await expect(page.getByRole("heading", { level: 3, name: sheetFile })).toBeVisible();
    await page
      .getByLabel(c.replySheet.template)
      .setInputFiles({ name: sheetFile, mimeType: XLSX, buffer });
    await page.getByLabel(c.comments.sheet, { exact: true }).selectOption(TEMPLATE.sheet);
    for (const [field, column] of [
      ["reply", TEMPLATE.columns.reply.column],
      ["contractStatus", TEMPLATE.columns.status.column],
      ["date", TEMPLATE.columns.date.column],
    ] as const)
      await page.getByLabel(c.replySheet.columns[field], { exact: true }).selectOption(column);
    await page.getByLabel(c.replySheet.unvalidated).selectOption("marked");
    await page.getByRole("button", { name: c.replySheet.save }).click();
    await expect(page.getByRole("status").filter({ hasText: c.replySheet.saved })).toBeVisible();

    // 7. Proposals by the model, decided by a person; one remark flagged outside the contract.
    await page.getByRole("link", { name: c.review.open, exact: true }).click();
    const remarks = Object.values(TEMPLATE.remarks);
    await page
      .getByRole("button", {
        // The sheet's five remarks, and the one of the drawing's return.
        name: translatePlural(locale, "review.assess", remarks.length + 1),
        exact: true,
      })
      .click();
    const list = page.getByRole("navigation", { name: c.review.listLabel });
    await expect(list.getByText(c.review.status.notAssessed)).toHaveCount(0);
    const proposal = page.getByRole("complementary", { name: c.review.proposalLabel });
    for (const [remark, reply, status] of [
      [IN_SCOPE, REPLY_IN, undefined],
      [OUT_OF_SCOPE, REPLY_OUT, "potentially_out_of_scope"],
    ] as const) {
      await list.getByRole("listitem").filter({ hasText: remark }).click();
      if (status)
        await proposal
          .getByRole("combobox", { name: c.review.contractStatus })
          .selectOption(status);
      await proposal.getByLabel(c.review.reply, { exact: true }).fill(reply);
      await proposal
        .getByRole("button", { name: c.review.correctAndValidate, exact: true })
        .click();
      await expect(list.getByRole("listitem").filter({ hasText: remark })).toContainText(
        c.review.status.validated,
      );
    }

    // 8. The replies written into the project manager's own sheet.
    await page.getByRole("link", { name: c.nav.project, exact: true }).click();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: c.replySheet.fill.replace("{file}", sheetFile) })
      .click();
    await expect(page.getByTestId("replies-written")).toHaveText("2");
    await expect(page.getByTestId("replies-unvalidated")).toHaveText(String(remarks.length - 2));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await (await download).path());
    const sheet = workbook.getWorksheet(TEMPLATE.sheet);
    expect(sheet?.getCell("D3").value).toBe(REPLY_IN);
    expect(sheet?.getCell("D5").value).toBe(REPLY_OUT);
    expect(sheet?.getCell("E5").value).toBe(c.assessment.contractStatus.potentially_out_of_scope);
    for (const r of [4, 7, 8])
      expect(sheet?.getCell(`D${r}`).value).toBe(c.export.status.notValidated);
    // The project manager's remarks are left as written.
    expect(sheet?.getCell("C5").value).toBe(OUT_OF_SCOPE);

    // 9. The audit chain verifies, recomputed from the local database.
    const stdout = execFileSync("pnpm", ["-s", "audit:verify"], {
      env: { ...process.env },
      encoding: "utf8",
    });
    expect(stdout).toContain("audit chain verified");
  });
}
