import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { addExternal } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { newEntry } from "../db/register-setup";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R12: the design office deposits an index of its entry, our checker returns it with remarks, the
// office replies and deposits a new draft, which we read back.

type Account = Awaited<ReturnType<typeof newUser>>;

async function signIn(page: Page, locale: "en" | "fr", c: Messages, who: Account) {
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

const pdf = (text: string) => ({
  name: `${text}.pdf`,
  mimeType: "application/pdf",
  buffer: Buffer.from(`%PDF-1.4\n% ${text} ${randomUUID()}\n%%EOF\n`),
});

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`a design office deposits, answers our remarks and deposits again (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const [owner, checker, office] = await Promise.all([newUser(), newUser(), newUser()]);
    const projectName = `E2E ${randomUUID().slice(0, 8)}`;
    const { data: project } = await owner.db
      .from("project")
      .insert({ name: projectName })
      .select("id")
      .single();
    const projectId = project?.id ?? "";
    expect(
      (
        await owner.db.rpc("grant_role", {
          p_project_id: projectId,
          p_email: checker.email,
          p_role: "checker",
        })
      ).error,
    ).toBeNull();
    const wp = await owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "DES",
      p_name: "Smoke",
      p_trade: "smoke_control",
    });
    const officeName = `BE Exemple ${randomUUID().slice(0, 4)}`;
    const party = await owner.db.rpc("create_party", {
      p_project_id: projectId,
      p_name: officeName,
    });
    await addExternal(owner.db, party.data ?? "", office.email, [wp.data ?? ""]);
    const entryId = await newEntry(owner.db, projectId, "NDC-DES-01", {
      work_package_id: wp.data ?? "",
    });
    const entryUrl = `/projects/${projectId}/register?entry=${entryId}`;

    // We name the office as the producer of the entry: it is then with the design office.
    await signIn(page, locale, c, owner);
    await page.goto(entryUrl);
    // Typed before hydration, a controlled field would be emptied by it.
    await page.waitForLoadState("networkidle");
    await page.getByText(c.register.more, { exact: true }).click();
    await page.getByLabel(c.register.office.producedBy).selectOption({ label: officeName });
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: c.register.office.assign }).click();
    // The register filtered on what the design office holds, as Today's figure opens it.
    await page.goto(`/projects/${projectId}/register?holder=design_office`);
    await expect(page.getByTestId("entry-NDC-DES-01").getByTestId("holder")).toHaveText(
      c.register.holders.design_office,
    );

    // The office lands on its own view and deposits index A.
    await signIn(page, locale, c, office);
    await page.getByRole("link", { name: projectName }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.office.title);
    await expandMenu(page);
    // Its own short menu: no section of ours, so no tab of ours either.
    await expect(page.locator("a[data-section]")).toHaveCount(0);
    await expect(page.locator("[data-section-tabs]")).toHaveCount(0);
    const card = page.getByRole("article", { name: "Note NDC-DES-01" });
    await expect(card.getByTestId("office-holder")).toHaveText(c.office.holders.design_office);
    await card.getByLabel(c.office.file).setInputFiles(pdf("note-a"));
    await card.getByRole("button", { name: c.office.deposit.replace("{index}", "A") }).click();
    await expect(card.getByTestId("file")).toContainText("note-a.pdf");
    await expect(card.getByTestId("office-holder")).toHaveText(c.office.holders.us);

    // Our checker returns it with two remarks.
    await signIn(page, locale, c, checker);
    await page.goto(entryUrl);
    // Typed before hydration, a controlled field would be emptied by it.
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("index-file")).toContainText("note-a.pdf");
    // The deposit opens in the source viewer, not only as a download (audit of 1.2).
    const viewer = page.getByRole("complementary", { name: c.source.title });
    await page.getByTestId("index-file").getByRole("button", { name: c.source.open }).click();
    await expect(viewer).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await page
      .getByLabel(c.refusals.columns.cause)
      .selectOption({ label: c.refusals.causes.calculation_to_redo });
    await page.getByLabel(c.register.actions.reason).fill("Bilan des débits");
    await page
      .getByLabel(c.register.office.remarks)
      .fill("Le débit du local 104 manque.\nCiter les hypothèses.");
    await page.getByRole("button", { name: c.register.actions.returnIt }).click();
    await expect(page.getByTestId("our-remark")).toHaveCount(2);

    // The office reads the return, replies to one remark and deposits the next draft.
    await signIn(page, locale, c, office);
    await page.goto(`/projects/${projectId}`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.office.title);
    await expect(card.getByTestId("return")).toContainText("Bilan des débits");
    await expect(card.getByTestId("cause")).toHaveText(c.refusals.causes.calculation_to_redo);
    // R12b: the office reads its return, with its cause, in the register of refusals.
    await expandMenu(page, { name: c.refusals.open });
    await page.getByRole("link", { name: c.refusals.open }).click();
    await expect(page.getByTestId("refusal")).toHaveCount(1);
    await expect(page.getByTestId("refusal-cause")).toHaveText(
      c.refusals.causes.calculation_to_redo,
    );
    await page.getByRole("link", { name: c.refusals.show }).click();
    await page.waitForLoadState("networkidle");
    const remark = card.getByTestId("remark").first();
    await remark.getByLabel(c.office.reply).fill("Ajouté en page 4.");
    await remark.getByRole("button", { name: c.office.send }).click();
    await expect(remark.getByTestId("reply")).toHaveText("Ajouté en page 4.");
    await expect(card.getByTestId("office-holder")).toHaveText(c.office.holders.design_office);
    await card.getByLabel(c.office.file).setInputFiles(pdf("note-a2"));
    // The same index, returned by us: offered as a deposit again, not as a first one.
    await card.getByRole("button", { name: c.office.depositAgain.replace("{index}", "A") }).click();
    await expect(card.getByTestId("file")).toHaveCount(2);
    await expect(card.getByTestId("office-holder")).toHaveText(c.office.holders.us);

    // We read its reply beside our remark, and its new draft is ours to verify.
    await signIn(page, locale, c, checker);
    await page.goto(entryUrl);
    // Typed before hydration, a controlled field would be emptied by it.
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("office-reply")).toContainText("Ajouté en page 4.");
    await expect(page.getByTestId("index-file")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: c.register.actions.verify }).first(),
    ).toBeVisible();
  });
}
