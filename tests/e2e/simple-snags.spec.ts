import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { importSnagList } from "../../src/lib/snags/import.server";
import { newUser } from "../db/helpers";
import { must } from "../db/register-setup";
import { mapping, workbook } from "../db/snag-setup";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// The handover snags in the simple interface (docs/UI-SIMPLE.md): the To do card opens them
// grouped in the order the work goes, by work package with the late one first; a snag recorded
// as cleared moves to the answers awaited, its acceptance folds it away; the write back and the
// complete screen stay one click away. Fabricated sheet only.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string };
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // Enabled once hydrated; the first run after a server start can take a while.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page, on a desktop and on a phone: no violation. */
async function expectAccessible(page: Page) {
  // Colours are checked as they settle, not mid-fade.
  await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important; animation: none !important; }",
  });
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  }
}

test("a person clears the handover snags grouped by work package (fr)", async ({ page }) => {
  test.setTimeout(240_000);
  const locale = "fr" as const;
  const t = (key: Key, values?: Record<string, string | number>) => translate(locale, key, values);
  const owner = await newUser();
  const { id: projectId } = await must(
    owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single(),
  );
  for (const [code, name, trade] of [
    ["CVC", "Chauffage ventilation", "hvac"],
    ["ELEC", "Electricite", "electrical_power"],
  ] as const)
    await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: name,
        p_trade: trade,
      }),
    );
  const imported = await importSnagList(
    owner.db,
    projectId,
    "opr.xlsx",
    await workbook([
      ["R-1", "Tableau non repere", "ELEC", "2099-01-31"],
      ["R-2", "Calorifuge dechire", "CVC", "2099-02-28"],
      ["R-3", "Grille de soufflage non fixee", "CVC", "2020-01-15"],
    ]),
    mapping,
  );
  if (!imported.ok) throw new Error(`import refused: ${imported.error}`);
  const pref = await owner.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (pref.error) throw new Error(pref.error.message);
  await signIn(page, locale, owner);

  // To do opens the snags: those on us by work package, the package with a late snag first.
  await page.goto(`/projects/${projectId}/today`);
  await page.waitForLoadState("networkidle");
  await page.getByTestId("simple-card-snags").getByRole("link").first().click();
  const screen = page.getByTestId("simple-snags");
  await expect(screen).toBeVisible();
  const toClear = screen.getByTestId("simple-snags-toClear");
  await expect(toClear.getByRole("heading", { level: 2 })).toHaveText(
    translatePlural(locale, "simple.snags.groups.toClear.title", 3),
  );
  const packages = toClear.getByTestId("simple-snags-package");
  await expect(packages).toHaveCount(2);
  await expect(packages.first().getByRole("heading", { level: 3 })).toContainText("CVC");
  await expect(packages.first().getByTestId("snag").first()).toContainText("R-3");
  await expect(packages.first().getByTestId("snag").first()).toContainText(t("snags.overdue"));
  await expect(packages.last().getByRole("heading", { level: 3 })).toContainText("ELEC");
  await expect(screen.getByTestId("simple-snags-awaitingAnswer")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);

  // R-3 recorded as cleared: it waits for the project manager's answer.
  const late = packages.first().getByTestId("snag").first();
  await late.getByRole("button", { name: t("snags.actions.cleared") }).click();
  expect(await unexplained(page)).toEqual([]);
  await late.getByRole("button", { name: t("snags.record"), exact: true }).click();
  const awaiting = screen.getByTestId("simple-snags-awaitingAnswer");
  await expect(awaiting.getByTestId("snag")).toContainText("R-3");
  await expect(toClear.getByRole("heading", { level: 2 })).toHaveText(
    translatePlural(locale, "simple.snags.groups.toClear.title", 2),
  );

  // Its acceptance folds it away with the other accepted ones.
  const answered = awaiting.getByTestId("snag").filter({ hasText: "R-3" });
  await answered.getByRole("button", { name: t("snags.actions.accepted") }).click();
  await answered.getByRole("button", { name: t("snags.record"), exact: true }).click();
  const accepted = screen.getByTestId("simple-snags-accepted");
  await expect(accepted).toContainText(
    translatePlural(locale, "simple.snags.groups.accepted.title", 1),
  );
  await expect(awaiting).toHaveCount(0);

  // The latest list and its write back close the page; the complete screen is one link away.
  await expect(screen.getByRole("region", { name: t("snags.list.title") })).toBeVisible();
  await expect(screen.getByRole("button", { name: t("snags.writeBack.button") })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);
  await screen.getByRole("link", { name: t("simple.snags.openFull") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("snags.title"));
  await expect(page.getByTestId("snags-shown")).toBeVisible();
});
