import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { CCTP_QUANTIFIED_DOCX } from "../fixtures/requirements";
import { issuedLink, join } from "./join";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R11: an external design office gets access through the parties screen, after the administrator
// has seen what it will read; it opens its account from the invitation link (R31: and accepts).

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

async function signUp(page: Page, locale: Locale) {
  const email = `e2e-${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;
  await page.context().clearCookies();
  await page.goto("/login");
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(password);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  const secret = await passSecondFactor(page, locale);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  return { email, password, secret };
}

for (const locale of ["en", "fr"] as const) {
  test(`a design office is given access after its read list (${locale})`, async ({ page }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const admin = await signUp(page, locale);
    const projectName = `E2E ${randomUUID().slice(0, 8)}`;
    await page.getByLabel(t("projects.name")).fill(projectName);
    await page.getByRole("button", { name: t("projects.create") }).click();
    await page
      .getByLabel(t("specification.file"))
      .setInputFiles(fixture(CCTP_QUANTIFIED_DOCX.file));
    await page.getByRole("button", { name: t("specification.import"), exact: true }).click();
    await expect(page.getByRole("status")).toBeVisible();

    await expandMenu(page, { name: t("contract.open") });
    await page.getByRole("link", { name: t("contract.open") }).click();
    await page.getByLabel(t("contract.code")).fill("DES");
    await page.getByLabel(t("contract.name"), { exact: true }).fill("Smoke");
    await page.getByLabel(t("contract.trade")).selectOption("smoke_control");
    await page.getByRole("button", { name: t("contract.add") }).click();
    await expect(page.getByRole("cell", { name: "Smoke", exact: true })).toBeVisible();

    // A design office on DES: nothing of DES is a piece yet, so its list is empty.
    await expandMenu(page, { name: t("parties.open") });
    await page.getByRole("link", { name: t("parties.open") }).click();
    await expect(page.getByRole("heading", { level: 1, name: t("parties.title") })).toBeVisible();
    const office = `BE Exemple ${randomUUID().slice(0, 4)}`;
    await page.getByLabel(t("parties.newParty")).fill(office);
    await page.getByRole("button", { name: t("parties.create") }).click();
    const card = page.getByRole("region", { name: office });
    const email = `e2e-${randomUUID()}@example.test`;
    await card.getByLabel(t("parties.email")).fill(email);
    await card.getByLabel("DES Smoke").check();
    await card.getByRole("button", { name: t("parties.review") }).click();
    const list = card.getByRole("region", { name: t("parties.activation.title") });
    await expect(list.getByText(t("parties.activation.empty"))).toBeVisible();
    await list.getByRole("button", { name: t("parties.activation.confirm") }).click();
    const { link } = await issuedLink(card, locale, email);
    await expect(card.getByRole("listitem").filter({ hasText: email })).toContainText("DES");

    // Linking the CCTP to DES names the office that will read it, and waits for a confirmation.
    await expandMenu(page, { name: t("contract.open") });
    await page.getByRole("link", { name: t("contract.open") }).click();
    const piece = page.getByRole("row", { name: new RegExp(CCTP_QUANTIFIED_DOCX.file) });
    await piece
      .getByRole("combobox", { name: `${t("contract.link")} ${CCTP_QUANTIFIED_DOCX.file}` })
      .selectOption({ label: "DES" });
    await piece.getByRole("button", { name: t("contract.linkConfirm") }).click();
    await expect(piece.getByText(t("contract.exposure", { parties: office }))).toBeVisible();
    await piece.getByRole("button", { name: t("contract.exposureConfirm") }).click();
    await expect(piece.getByText("DES", { exact: true })).toBeVisible();

    // The invitation opens the account and, once accepted, it reads the project.
    await join(page, locale, link);
    // A design office lands on its own view of the project.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("office.title"));
    await expandMenu(page, { name: t("contract.open") });
    await page.getByRole("link", { name: t("contract.open") }).click();
    await expect(
      page.getByRole("row", { name: new RegExp(CCTP_QUANTIFIED_DOCX.file) }),
    ).toBeVisible();
    // A design office has no project to create and no one to add.
    await expandMenu(page, { name: t("parties.open") });
    await page.getByRole("link", { name: t("parties.open") }).click();
    await expect(page.getByLabel(t("parties.newParty"))).toHaveCount(0);

    // Back as the administrator: the account's list now names the CCTP, by kind.
    await page.context().clearCookies();
    await page.goto("/login");
    const language = page.getByLabel(translate("en", "language.label"));
    await expect(language).toBeEnabled();
    await language.selectOption(locale);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await page.getByLabel(t("auth.email")).fill(admin.email);
    await page.getByLabel(t("auth.password")).fill(admin.password);
    await page.getByRole("button", { name: t("auth.signIn") }).click();
    await passSecondFactor(page, locale, admin.secret);
    await page.getByRole("link", { name: projectName }).click();
    await expandMenu(page, { name: t("parties.open") });
    await page.getByRole("link", { name: t("parties.open") }).click();
    const member = page.getByRole("region", { name: office }).getByRole("listitem").filter({
      hasText: email,
    });
    await member.getByRole("button", { name: t("parties.changePackages") }).click();
    await member.getByRole("button", { name: t("parties.review") }).click();
    const again = member.getByRole("region", { name: t("parties.activation.title") });
    await expect(again.getByRole("heading", { name: `${t("pieceKinds.cctp")} (1)` })).toBeVisible();
    await expect(again.getByText(CCTP_QUANTIFIED_DOCX.file)).toBeVisible();
    await again.getByRole("button", { name: t("parties.activation.cancel") }).click();
  });
}
