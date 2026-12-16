import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { addExternal } from "../db/access-setup";
import { type Db, newUser } from "../db/helpers";
import { newEntry } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";

// The simple interface's home of a design office (docs/UI-SIMPLE.md, part 5): what the company
// waits for first, the deposit of an index from it, then its documents folded below, and the
// addition of a document of its own. Accessibility is checked on a desktop and on a phone.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string; db: Db };

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on a desktop, then on a phone: no violation. */
async function accessibleEverywhere(page: Page) {
  const check = async () => {
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  };
  await check();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await check();
  if (size) await page.setViewportSize(size);
}

test("a design office deposits what the company waits for, then adds a document (fr)", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const [owner, office] = await Promise.all([newUser(), newUser()]);
  const name = `E2E ${randomUUID().slice(0, 8)}`;
  const projectId = must(await owner.db.from("project").insert({ name }).select("id").single()).id;
  const wp = must(
    await owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "CVC",
      p_name: "Lot CVC",
      p_trade: "hvac",
    }),
  );
  const party = must(
    await owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple" }),
  );
  await addExternal(owner.db, party, office.email, [wp]);
  const entryId = await newEntry(owner.db, projectId, "NDC-BE-SIMPLE", { work_package_id: wp });
  must(await owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: party }));
  const { error } = await office.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);

  // The project opens on the office's To do, in the simple interface.
  await signIn(page, locale, office);
  await page.getByRole("link", { name }).click();
  const home = page.getByTestId("simple-office");
  await expect(home).toBeVisible();
  await expect(page.getByTestId("simple-count")).toHaveText(
    t("simple.office.count.one", { count: 1 }),
  );
  await expect(page.getByRole("heading", { name: t("simple.office.due") })).toBeVisible();
  await accessibleEverywhere(page);

  // It deposits index A from the card.
  const card = page.getByRole("article", { name: "Note NDC-BE-SIMPLE" });
  await expect(card.getByLabel(t("office.file"))).toBeEnabled();
  await card.getByLabel(t("office.file")).setInputFiles({
    name: NOTE_PDF.file,
    mimeType: "application/pdf",
    buffer: readFileSync(
      fileURLToPath(new URL(`../fixtures/files/${NOTE_PDF.file}`, import.meta.url)),
    ),
  });
  await card.getByRole("button", { name: t("office.deposit", { index: "A" }) }).click();

  // Nothing left to do: the document is folded under "Your documents".
  await expect(page.getByTestId("simple-count")).toHaveText(t("simple.office.nothing"));
  const doc = page.getByTestId("simple-office-doc");
  await expect(doc).toContainText("NDC-BE-SIMPLE");
  await doc.locator("summary").click();
  await expect(doc.getByTestId("file")).toContainText(NOTE_PDF.file);
  await accessibleEverywhere(page);

  // "Add" opens the addition of a document of its own.
  await page
    .getByRole("banner")
    .getByRole("link", { name: t("simple.nav.add") })
    .click();
  await expect(page.getByTestId("simple-office-add")).toBeVisible();
  await expect(page.getByRole("form", { name: t("office.add.open") })).toBeVisible();
  await accessibleEverywhere(page);
  await page.getByRole("link", { name: t("simple.office.add.back") }).click();
  await expect(home).toBeVisible();

  // Documents is the contract it reads, behind one box.
  await page
    .getByRole("navigation", { name: t("simple.nav.label") })
    .getByRole("link", { name: t("simple.nav.documents") })
    .click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByTestId("simple-find")).toBeVisible();
});
