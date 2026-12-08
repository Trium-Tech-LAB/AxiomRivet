import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { translatePlural } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { piece } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { deposit, importReturn, must } from "../db/register-setup";
import { buildList, buildReturn, REGISTER_LIST, RETURN_SHEET } from "../fixtures/register";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The owner, signed up outside the browser, then signed in in it. */
async function start(page: Page, locale: "en" | "fr", c: Messages) {
  const owner = await newUser();
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(owner.email);
  await page.getByLabel(c.auth.password).fill(owner.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, locale, owner.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
  await page.getByLabel(c.projects.name).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: c.projects.create }).click();
  await expandMenu(page, { name: c.register.open });
  await expect(page.getByRole("link", { name: c.register.open })).toBeVisible();
  const projectId = /projects\/([0-9a-f-]{36})/.exec(page.url())?.[1] ?? "";
  return { projectId, owner };
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`register: list, codes, lifecycle, sort at intake and a second return in two actions (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const { projectId, owner } = await start(page, locale, c);
    // A checker and an approver of ours, acting from their own accounts.
    const [checker, approver] = await Promise.all([newUser(), newUser()]);
    for (const [who, role] of [
      [checker, "checker"],
      [approver, "approver"],
    ] as const) {
      const granted = await owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: who.email,
        p_role: role,
      });
      expect(granted.error).toBeNull();
    }
    for (const [code, trade] of [
      ["CVC", "hvac"],
      ["DES", "smoke_control"],
    ] as const)
      await owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: code,
        p_trade: trade,
      });
    const entryId = async (code: string) =>
      (await owner.db.from("register_entry").select("id").eq("code", code).single()).data?.id ?? "";
    const by = async (who: typeof checker, code: string, kind: "verified" | "approved") =>
      expect(
        (await who.db.rpc("record_index_event", { p_entry_id: await entryId(code), p_kind: kind }))
          .error,
      ).toBeNull();

    await expandMenu(page, { name: c.register.open });
    await page.getByRole("link", { name: c.register.open }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.register.title);
    await expect(page.getByText(c.register.empty)).toBeVisible();

    // Import the list, columns mapped.
    await page.getByRole("link", { name: c.register.list.open }).click();
    await page.getByLabel(c.register.list.file).setInputFiles({
      name: "liste.xlsx",
      mimeType: XLSX,
      buffer: Buffer.from(await buildList()),
    });
    await page
      .getByLabel(c.register.list.workPackage)
      .selectOption(REGISTER_LIST.columns.workPackage);
    await page.getByLabel(c.register.list.plannedOn).selectOption(REGISTER_LIST.columns.plannedOn);
    await page.getByRole("button", { name: c.register.list.import }).click();
    await expect(page.getByTestId("list-created")).toHaveText("5");
    await expect(page.getByTestId("list-skipped")).toHaveText("2");
    await expect(page.getByTestId("list-source-rows")).toHaveText(
      String(REGISTER_LIST.rows.length),
    );

    // Map the project's review codes.
    await page.getByRole("link", { name: c.register.codes.open }).click();
    for (const code of ["VSO", "VAO"]) {
      await page.getByLabel(c.register.codes.code, { exact: true }).fill(code);
      await page.getByRole("button", { name: c.register.codes.add }).click();
      await expect(page.getByLabel(code, { exact: true })).toBeVisible();
    }
    await page.getByLabel("VAO", { exact: true }).selectOption("resubmit");
    await expect(page.getByLabel("VAO", { exact: true })).toHaveValue("resubmit");

    // Counts per work package, each opening its list.
    const counts = page.getByRole("table", { name: c.register.countsLabel });
    await expect(counts.getByRole("row")).toHaveCount(3);
    const cvcToDo = counts.getByRole("row", { name: /^CVC/ }).getByRole("link").first();
    await expect(cvcToDo).toHaveText("3");
    await cvcToDo.click();
    const list = page.getByRole("table", { name: c.register.listLabel });
    await expect(list.locator("tbody tr")).toHaveCount(3);
    await page.getByRole("link", { name: new RegExp(c.register.clearFilter) }).click();
    await expect(list.locator("tbody tr")).toHaveCount(5);

    const row = (code: string) => page.getByTestId(`entry-${code}`);
    const expectRow = async (code: string, index: string, holder: string, step: string) => {
      await expect(row(code).getByTestId("index")).toContainText(index);
      await expect(row(code).getByTestId("holder")).toHaveText(holder);
      await expect(row(code).getByTestId("step")).toHaveText(step);
    };
    await expectRow("CVC-NDC-002", "", c.register.holders.design_office, c.register.steps.drafting);
    // The ranked list says what placed each row.
    await expect(row("CVC-PLN-001").getByTestId("placed-by")).toHaveText(
      c.register.criteria.c5.replace("{value}", "2025-01-15"),
    );

    // Index A of the calculation note: received, verified, approved, deposited.
    await row("CVC-NDC-002").getByRole("button", { name: c.register.actions.recordIndex }).click();
    await expectRow("CVC-NDC-002", "A", c.register.holders.us, c.register.steps.verification);
    await by(checker, "CVC-NDC-002", "verified");
    await by(approver, "CVC-NDC-002", "approved");
    await page.reload();
    await expectRow("CVC-NDC-002", "A", c.register.holders.us, c.register.steps.deposit);
    await row("CVC-NDC-002").getByRole("button", { name: c.register.actions.deposit }).click();
    await expectRow("CVC-NDC-002", "A", c.register.holders.project_manager, c.register.steps.visa);

    // Holder filter: only the project manager's.
    const holderFilter = (label: string) =>
      page
        .getByRole("group", { name: c.register.holderFilter })
        .getByRole("link", { name: new RegExp(`^${label}`) });
    await holderFilter(c.register.holders.project_manager).click();
    await expect(list.locator("tbody tr")).toHaveCount(1);
    await holderFilter(c.register.holders.design_office).click();
    await expect(list.locator("tbody tr")).toHaveCount(4);
    for (const holder of await list.getByTestId("holder").allTextContents())
      expect(holder).toBe(c.register.holders.design_office);
    await holderFilter(c.register.allHolders).click();

    // First return: the mapping is set once, with the cell of the review code.
    await row("CVC-NDC-002")
      .getByLabel(c.register.actions.returnFile)
      .setInputFiles({
        name: "visa-A.xlsx",
        mimeType: XLSX,
        buffer: Buffer.from(
          await buildReturn("VAO", ["Justifier le débit de soufflage.", "Reprendre la note."]),
        ),
      });
    await expect(
      row("CVC-NDC-002").getByLabel(c.comments.columns.comment, { exact: true }),
    ).toHaveValue(RETURN_SHEET.commentColumn);
    await row("CVC-NDC-002").getByLabel(c.comments.codeCell).fill(RETURN_SHEET.codeCell);
    await row("CVC-NDC-002").getByRole("button", { name: c.register.actions.import }).click();
    const detail = page.getByRole("region", { name: c.register.detailLabel });
    await expect(detail.getByTestId("remark")).toHaveCount(2);
    await expect(detail.getByTestId("sort")).toHaveText([
      c.register.sort.to_sort,
      c.register.sort.to_sort,
    ]);
    await expectRow("CVC-NDC-002", "A", c.register.holders.us, c.register.steps.sort);
    await expect(row("CVC-NDC-002").getByTestId("status")).toHaveText(
      c.register.statuses.in_progress,
    );
    // The model proposes a sort in the background (simulated here): a proposal to confirm, labelled
    // not validated, with its feedback button; the remark stays to sort.
    const proposal = detail
      .getByTestId("remark")
      .filter({ hasText: "Reprendre la note." })
      .getByTestId("sort-proposal");
    await expect(proposal).toContainText(
      c.register.sort.proposed.replace("{action}", c.register.sort.rework),
      { timeout: 15_000 },
    );
    await expect(proposal).toContainText(c.validation.featureIndicative);
    await expect(proposal.getByRole("button", { name: c.feedback.button })).toBeVisible();
    await expect(
      detail.getByTestId("remark").filter({ hasText: "Justifier" }).getByTestId("sort-proposal"),
    ).toHaveCount(0);

    // The assessment of a remark reads it as possibly outside the contract: its contract status
    // stands beside the sort, with a warning before and after it is sent for rework (audit lot 4).
    const contractText = "Le present lot comprend les reseaux aerauliques du batiment A.";
    const pieceId = await piece(owner.db, projectId, "cctp", [], contractText);
    const fragment = await must(
      owner.db.from("fragment").select("id").eq("document_id", pieceId).limit(1).single(),
    );
    const assessed = await must(
      owner.db
        .from("comment")
        .select("id")
        .eq("project_id", projectId)
        .eq("original_text", "Reprendre la note.")
        .single(),
    );
    await must(
      owner.db.rpc("record_assessment", {
        p_comment_id: assessed.id,
        p_technical_merit: "justified",
        p_contract_status: "potentially_out_of_scope",
        p_proposed_reply: "Proposition du modele.",
        p_origin: "llm",
        p_model: "simulated",
        p_prompt_version: "e2e",
        p_status: "proposed",
        p_citations: [{ fragment_id: fragment.id, passage: contractText }],
      }),
    );
    await page.reload();
    // A click before hydration would be lost.
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    const contract = detail
      .getByTestId("remark")
      .filter({ hasText: "Reprendre la note." })
      .getByTestId("remark-contract");
    await expect(contract).toContainText(c.assessment.contractStatus.potentially_out_of_scope);
    await expect(contract).toContainText(c.register.sort.contractProposed);
    await expect(contract.getByTestId("remark-contract-alert")).toHaveText(
      c.register.sort.contractBeforeRework,
    );
    await expect(
      detail.getByTestId("remark").filter({ hasText: "Justifier" }).getByTestId("remark-contract"),
    ).toHaveCount(0);

    // The sort at intake: one reply, one rework (a selection).
    await detail
      .getByTestId("remark")
      .filter({ hasText: "Justifier" })
      .getByRole("button", { name: c.register.sort.reply_only })
      .click();
    await detail
      .getByLabel(c.register.sort.select.replace("{remark}", "Reprendre la note."))
      .check();
    await detail.getByRole("button", { name: c.register.sort.rework, exact: true }).first().click();
    await expect(detail.getByTestId("sort")).toHaveText([
      c.register.sort.reply_only,
      c.register.sort.rework,
    ]);
    await expect(contract.getByTestId("remark-contract-alert")).toHaveText(
      c.register.sort.contractRework,
    );
    await expectRow(
      "CVC-NDC-002",
      "A",
      c.register.holders.design_office,
      c.register.steps.drafting,
    );
    await expect(row("CVC-NDC-002").getByTestId("placed-by")).toHaveText(
      c.register.criteria.c4.replace("{value}", "1"),
    );
    // One rework remark open: first of the ranked list.
    await expect(list.locator("tbody tr").first()).toHaveAttribute(
      "data-testid",
      "entry-CVC-NDC-002",
    );

    // Index B, through to the visa.
    await expect(
      row("CVC-NDC-002").getByLabel(c.register.actions.index, { exact: true }),
    ).toHaveValue("B");
    await row("CVC-NDC-002").getByRole("button", { name: c.register.actions.recordIndex }).click();
    await expectRow("CVC-NDC-002", "B", c.register.holders.us, c.register.steps.verification);
    await by(checker, "CVC-NDC-002", "verified");
    await by(approver, "CVC-NDC-002", "approved");
    await page.reload();
    await row("CVC-NDC-002").getByRole("button", { name: c.register.actions.deposit }).click();
    await expectRow("CVC-NDC-002", "B", c.register.holders.project_manager, c.register.steps.visa);

    // Second return of the project: file choice, then Import. No mapping screen.
    await row("CVC-NDC-002")
      .getByLabel(c.register.actions.returnFile)
      .setInputFiles({
        name: "visa-B.xlsx",
        mimeType: XLSX,
        buffer: Buffer.from(await buildReturn("VSO", ["Débit de soufflage justifié."])),
      });
    await expect(
      row("CVC-NDC-002").getByLabel(c.comments.columns.comment, { exact: true }),
    ).toHaveCount(0);
    await row("CVC-NDC-002").getByRole("button", { name: c.register.actions.import }).click();
    await expect(detail.getByTestId("remark")).toHaveCount(1);
    await expect(detail.getByTestId("remark")).toContainText("Débit de soufflage justifié.");
    // Code VSO read from its cell and mapped to accepted: the document is validated.
    await expect(row("CVC-NDC-002").getByTestId("status")).toHaveText(
      c.register.statuses.validated,
    );
    await expect(
      row("CVC-NDC-002").getByRole("link", {
        name: translatePlural(locale, "register.actions.sort", 1),
      }),
    ).toBeVisible();

    // A return imported without its code does not end the cycle: the entry waits for the code,
    // entered here by a person (audit lot 4).
    await deposit({ owner, checker, approver }, await entryId("CVC-FT-003"), "A");
    await importReturn(owner.db, projectId, "CVC-FT-003", "A", null, []);
    await page.reload();
    await expectRow("CVC-FT-003", "A", c.register.holders.us, c.register.steps.code);
    const codeForm = row("CVC-FT-003").getByTestId("return-code");
    await expect(codeForm.getByRole("button")).toBeEnabled();
    await codeForm.getByLabel(c.register.actions.returnCode).fill("VSO");
    await codeForm.getByRole("button", { name: c.register.actions.recordReturnCode }).click();
    await expect(row("CVC-FT-003").getByTestId("step")).toHaveText(c.register.steps.done);
    await expect(row("CVC-FT-003").getByTestId("status")).toHaveText(c.register.statuses.validated);

    // Export: one sheet, in ranked order.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: c.register.export.button }).click();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(await (await download).path());
    const sheet = workbook.worksheets[0];
    expect(workbook.worksheets).toHaveLength(1);
    expect(sheet?.getCell("A1").value).toBe(c.register.columns.rank);
    const shown = (await list
      .locator("tbody tr")
      .evaluateAll((rows) =>
        rows.map((r) => r.getAttribute("data-testid")?.replace("entry-", "")),
      )) as string[];
    const exported = [2, 3, 4, 5, 6].map((r) => String(sheet?.getCell(`B${r}`).value));
    expect(exported).toEqual(shown);
  });
}
