import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { addExternal, piece } from "../db/access-setup";
import { type Db, newUser } from "../db/helpers";
import { newEntry } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";

// The simple interface's home of a design office (docs/UI-SIMPLE.md, part 5): what the
// contractor waits for first (an order, an index with its deposit date, a question), the deposit
// of the index from "Add", what the server read on arrival, and the addition of a document of its
// own. Accessibility is checked on a desktop and on a phone.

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

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

test("a design office answers what the contractor waits for, then adds a document (fr)", async ({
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
  // A piece of the contract to order from, imported before the office reads the project.
  const cctp = await piece(owner.db, projectId, "cctp", [wp], "Le lot CVC fixe les gaines.");
  await addExternal(owner.db, party, office.email, [wp]);
  const entryId = await newEntry(owner.db, projectId, "NDC-BE-SIMPLE", { work_package_id: wp });
  must(await owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: party }));
  // An order with the entry's deposit date, and a question the office has to answer.
  const dueOn = day(10);
  must(
    await owner.db.rpc("send_order", {
      p_party_id: party,
      p_entries: [{ entry_id: entryId, due_on: dueOn }],
      p_instructions: "Note de calcul des débits.",
      p_formats: ["pdf_text_layer"],
      p_document_ids: [cctp],
    }),
  );
  must(
    await owner.db.rpc("ask_question", {
      p_party_id: party,
      p_body: "Quel débit retenir ?",
      p_due_on: day(7),
      p_entry_id: entryId,
    }),
  );
  const { error } = await office.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);

  // The project opens on the office's To do, in the simple interface: an order to acknowledge, a
  // question to answer, an index to deposit with its date.
  await signIn(page, locale, office);
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/office$/);
  const home = page.getByTestId("simple-office");
  await expect(home).toBeVisible();
  await expect(page.getByTestId("simple-count")).toHaveText(
    t("simple.office.count.other", { count: 3 }),
  );
  await expect(page.getByTestId("simple-office-questions-due")).toContainText(
    t("simple.office.questionsDue.one"),
  );
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
    new Date(`${dueOn}T12:00:00`),
  );
  await expect(page.getByTestId("simple-office-due-on")).toHaveText(
    t("simple.office.dueOn", { date }),
  );
  await accessibleEverywhere(page);

  // It acknowledges the order.
  const orders = page.getByRole("region", { name: t("simple.office.orders") });
  await orders.getByRole("button", { name: t("office.acknowledge") }).click();
  await expect(page.getByTestId("simple-count")).toHaveText(
    t("simple.office.count.other", { count: 2 }),
  );

  // "Add" lists the index expected of it first; only "Add" is the current entry.
  const banner = page.getByRole("banner");
  await banner.getByRole("link", { name: t("simple.nav.addOne") }).click();
  await expect(page.getByTestId("simple-office-add")).toBeVisible();
  const nav = page.getByRole("navigation", { name: t("simple.nav.label") });
  await expect(nav.getByRole("link", { name: t("simple.nav.today") })).not.toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(banner.getByRole("link", { name: t("simple.nav.addOne") })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("heading", { name: t("simple.office.add.expected") })).toBeVisible();
  await expect(page.getByRole("form", { name: t("office.add.open") })).toBeVisible();
  await accessibleEverywhere(page);

  // It deposits index A there.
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
  await expect(
    page.getByRole("heading", { name: t("simple.office.add.expected") }),
  ).not.toBeVisible();
  await page.getByRole("link", { name: t("simple.office.add.back") }).click();
  await expect(home).toBeVisible();
  await expect(nav.getByRole("link", { name: t("simple.nav.today") })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Left: the question. The deposit is shown open while the server reads it, or with what its
  // reading found (the file's name does not carry the entry's code).
  await expect(page.getByTestId("simple-count")).toHaveText(
    t("simple.office.count.one", { count: 1 }),
  );
  const look = page.getByTestId("simple-office-look-entry");
  await expect(look).toContainText("NDC-BE-SIMPLE");
  await expect(look.getByTestId("file")).toContainText(NOTE_PDF.file);
  await accessibleEverywhere(page);

  // Its questions and calculation notes are one click away.
  await expect(page.getByTestId("simple-office-ask")).toHaveAttribute("href", /\/questions$/);
  await expect(page.getByTestId("simple-office-notes")).toHaveAttribute("href", /\/notes$/);
  await page
    .getByTestId("simple-office-questions-due")
    .getByRole("link", { name: t("simple.office.answer") })
    .click();
  await expect(page).toHaveURL(/\/questions\?state=open$/);
  await expect(page.getByText("Quel débit retenir ?")).toBeVisible();

  // On a phone, the bottom bar leads to the same three places.
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = page.getByRole("navigation", { name: t("simple.nav.phone") });
  await expect(phone.getByRole("link", { name: t("simple.nav.today") })).toHaveAttribute(
    "href",
    new RegExp(`/projects/${projectId}/office$`),
  );
  await expect(phone.getByRole("link", { name: t("simple.nav.addShort") })).toHaveAttribute(
    "href",
    new RegExp(`/projects/${projectId}/office\\?add=true$`),
  );
  // Its assistant stays in the complete interface: no entry for it.
  await expect(phone.getByRole("link", { name: t("simple.nav.assistant") })).toHaveCount(0);
  await phone.getByRole("link", { name: t("simple.nav.documents") }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByTestId("simple-find")).toBeVisible();
  await expect(page.getByTestId("simple-find-ask")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await accessibleEverywhere(page);
});
