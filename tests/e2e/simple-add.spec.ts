import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { projectWithAirVelocity } from "../db/checks-setup";
import { type Db, newUser } from "../db/helpers";
import { CHANGE_ORDER_DOCX } from "../fixtures/baseline";
import { METHOD_STATEMENT_DOCX } from "../fixtures/phases";
import { passSecondFactor } from "./second-factor";

// The simple interface's "Add documents" and "Documents" (docs/UI-SIMPLE.md, part 4): the origin
// is asked first and leads to the import screens of that origin; a change order is added with the
// status it has today; Documents holds one box, whose search runs without a model and whose
// assistant button only writes the question in the assistant's box. Accessibility is checked on a
// desktop and on a phone.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string; db: Db };

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  // Disabled until the page hydrates, which can take longer on the first visit of a run.
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page: no violation. */
async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
}

/** On a desktop, then on a phone, then back. */
async function accessibleEverywhere(page: Page) {
  await expectAccessible(page);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectAccessible(page);
  if (size) await page.setViewportSize(size);
}

async function simple(who: Who) {
  const { error } = await who.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (error) throw new Error(error.message);
}

test("documents added under their origin, a change order with its status (fr)", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const locale = "fr";
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const owner = await newUser();
  const { projectId } = await projectWithAirVelocity(owner.db);
  await simple(owner);
  // An entry of the register, for the execution document added under the design office.
  const entry = await owner.db
    .from("register_entry")
    .insert({
      project_id: projectId,
      code: "EXE-MO-001",
      title: "Mode opératoire réseaux",
      kind: "method_statement",
    })
    .select()
    .single();
  if (entry.error) throw entry.error;
  const drafted = await owner.db.rpc("record_index_event", {
    p_entry_id: entry.data.id,
    p_kind: "drafted",
    p_index: "A",
  });
  if (drafted.error) throw drafted.error;
  await signIn(page, locale, owner);

  // The "Add" entry of the bar opens the origin question.
  await page.goto(`/projects/${projectId}/today`);
  await page
    .getByRole("navigation", { name: t("simple.nav.label") })
    .locator("xpath=..")
    .getByRole("link", { name: t("simple.nav.add") })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("simple.add.title"));
  await expect(page.getByRole("heading", { name: t("simple.add.question") })).toBeVisible();
  await accessibleEverywhere(page);

  // Contract pieces and standards: the pieces' import, a change order, the standards' screen.
  await page.getByTestId("simple-origin-contract").click();
  await expect(page).toHaveURL(/origin=contract/);
  await expect(page.getByRole("heading", { name: t("specification.title") })).toBeVisible();
  await expect(page.getByRole("link", { name: t("simple.add.standards.open") })).toHaveAttribute(
    "href",
    `/projects/${projectId}/references`,
  );
  const order = page.getByTestId("simple-change-order");
  await order.getByLabel(t("changeOrders.file")).setInputFiles(fixture(CHANGE_ORDER_DOCX.file));
  await order.getByLabel(t("changeOrders.number")).fill(CHANGE_ORDER_DOCX.number);
  const accepted = order.getByRole("button", { name: t("simple.add.changeOrder.status.accepted") });
  await accepted.click();
  await expect(accepted).toHaveAttribute("aria-pressed", "true");
  // The effective date is a contractual date: never filled in for the person.
  const effective = order.getByLabel(t("simple.add.changeOrder.effectiveOn"));
  await expect(effective).toHaveValue("");
  await effective.fill("2026-12-12");
  await order.getByLabel(t("simple.add.changeOrder.reason")).fill("Envoyée le 2 décembre");
  await order
    .getByLabel(t("simple.add.changeOrder.decisionReason.accepted"))
    .fill("Courrier du 12 décembre");
  await accessibleEverywhere(page);
  await order.getByRole("button", { name: t("simple.add.changeOrder.submit") }).click();
  await expect(
    order.getByText(
      t("simple.add.changeOrder.done.accepted", { number: CHANGE_ORDER_DOCX.number }),
    ),
  ).toBeVisible();

  // The change orders screen shows it accepted, both statuses recorded with the reason.
  await order.getByRole("link", { name: t("simple.add.changeOrder.open") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("changeOrders.title"));
  await expect(page.getByText(t("changeOrders.statuses.accepted")).first()).toBeVisible();
  const { data: statuses, error } = await owner.db
    .from("change_order_status_entry")
    .select("status, reason, effective_on")
    .eq("project_id", projectId)
    .order("seq");
  if (error) throw new Error(error.message);
  expect(statuses.map((s) => [s.status, s.reason])).toEqual([
    ["submitted", "Envoyée le 2 décembre"],
    ["accepted", "Courrier du 12 décembre"],
  ]);

  // The project manager: review sheets and annotated drawings, visa returns, site minutes.
  await page.goto(`/projects/${projectId}?origin=manager`);
  await expect(page.getByRole("heading", { name: t("comments.title") })).toBeVisible();
  await expect(page.getByRole("form", { name: t("phaseSources.minutes") })).toBeVisible();
  await expect(page.getByRole("form", { name: t("phaseSources.execution") })).toHaveCount(0);
  await accessibleEverywhere(page);

  // The design office: its indices go through Documents, its execution documents here, on
  // the entries the person may write.
  await page.getByRole("link", { name: t("simple.add.change") }).click();
  await page.getByTestId("simple-origin-office").click();
  await expect(page.getByTestId("simple-add-index")).toBeVisible();
  await expect(page.getByRole("form", { name: t("phaseSources.execution") })).toBeVisible();
  await expect(page.getByRole("form", { name: t("phaseSources.minutes") })).toHaveCount(0);
  await accessibleEverywhere(page);
  // An execution document imported here is listed under it.
  const execution = page.getByRole("form", { name: t("phaseSources.execution") });
  // A choice made before the page is hydrated is lost: choose again until its indices show.
  await expect(async () => {
    await execution.getByLabel(t("phaseSources.entry")).selectOption("");
    await execution
      .getByLabel(t("phaseSources.entry"))
      .selectOption({ label: "Mode opératoire réseaux · EXE-MO-001" });
    await expect(execution.getByRole("option", { name: "A", exact: true })).toHaveCount(1, {
      timeout: 2_000,
    });
  }).toPass();
  await execution.getByLabel(t("phaseSources.index")).selectOption("A");
  await execution
    .getByLabel(t("phaseSources.file"))
    .setInputFiles(fixture(METHOD_STATEMENT_DOCX.file));
  await execution.getByRole("button", { name: t("phaseSources.import") }).click();
  await expect(
    page.getByText(`Mode opératoire réseaux · ${t("search.index", { index: "A" })}`),
  ).toBeVisible();

  // Not sure: examples of each origin, nothing guessed by the tool.
  await page.getByRole("link", { name: t("simple.add.change") }).click();
  await page.getByTestId("simple-origin-unknown").click();
  await expect(page.getByTestId("simple-add-unknown")).toBeVisible();
  await accessibleEverywhere(page);

  // The same file added again: nothing is recorded twice.
  await page.goto(`/projects/${projectId}?origin=contract`);
  const again = page.getByTestId("simple-change-order");
  await again.getByLabel(t("changeOrders.file")).setInputFiles(fixture(CHANGE_ORDER_DOCX.file));
  await again.getByLabel(t("changeOrders.number")).fill(CHANGE_ORDER_DOCX.number);
  await again.getByLabel(t("simple.add.changeOrder.reason")).fill("Envoyée le 2 décembre");
  await again.getByRole("button", { name: t("simple.add.changeOrder.submit") }).click();
  await expect(again.getByRole("alert")).toBeVisible();
  // The same file under another number: nothing is recorded on the order it was imported as.
  await page.reload();
  await again.getByLabel(t("changeOrders.file")).setInputFiles(fixture(CHANGE_ORDER_DOCX.file));
  await again.getByLabel(t("changeOrders.number")).fill("FM-999");
  await again.getByLabel(t("simple.add.changeOrder.reason")).fill("Envoyée le 3 décembre");
  await again.getByRole("button", { name: t("simple.add.changeOrder.submit") }).click();
  await expect(again.getByRole("alert")).toContainText(CHANGE_ORDER_DOCX.number);
  const { count } = await owner.db
    .from("change_order_status_entry")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId);
  expect(count).toBe(2);

  // The complete screen stays one link away.
  await page.getByRole("link", { name: t("simple.add.openFull") }).click();
  await expect(page.getByTestId("simple-add")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: t("specification.title") })).toBeVisible();
});

test("documents: one box, the search, the assistant on its button (en)", async ({ page }) => {
  test.setTimeout(180_000);
  const locale = "en";
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const owner = await newUser();
  const { projectId } = await projectWithAirVelocity(owner.db);
  await simple(owner);
  await signIn(page, locale, owner);

  await page.goto(`/projects/${projectId}/register`);
  const box = page.getByTestId("simple-find");
  await expect(box.getByRole("button", { name: t("simple.find.search") })).toBeEnabled();
  await box.getByLabel(t("simple.find.label")).fill("gaines");
  await accessibleEverywhere(page);
  await box.getByRole("button", { name: t("simple.find.search") }).click();
  await expect(page).toHaveURL(/\/search\?q=gaines/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("simple.nav.documents"));
  await expect(page.getByRole("status").first()).toBeVisible();
  // The filters are folded away under "Refine".
  await expect(page.getByText(t("simple.find.refine"))).toBeVisible();
  await expect(page.getByLabel(t("search.query"))).toBeHidden();
  await accessibleEverywhere(page);

  // The assistant opens with the question written, not asked.
  await page.getByTestId("simple-find-ask").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("assistant.title"));
  await expect(page.getByLabel(t("assistant.question"))).toHaveValue("gaines");
});

test("a person without import rights is told who adds the files, before choosing one (en)", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const locale = "en";
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  // An approver imports nothing: granting "checker" would also grant "producer", who imports.
  const [owner, approver] = await Promise.all([newUser(), newUser()]);
  const { projectId } = await projectWithAirVelocity(owner.db);
  const granted = await owner.db.rpc("grant_role", {
    p_project_id: projectId,
    p_email: approver.email,
    p_role: "approver",
  });
  if (granted.error) throw new Error(granted.error.message);
  await simple(approver);
  await signIn(page, locale, approver);

  await page.goto(`/projects/${projectId}?origin=contract`);
  await expect(page.getByTestId("simple-add-no-right")).toHaveText(
    t("simple.add.noRight.contract"),
  );
  await expect(page.getByTestId("simple-change-order")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: t("specification.title") })).toHaveCount(0);
  await accessibleEverywhere(page);

  await page.goto(`/projects/${projectId}?origin=manager`);
  await expect(page.getByTestId("simple-add-no-right")).toHaveText(t("simple.add.noRight.returns"));
  await expect(page.getByRole("heading", { name: t("comments.title") })).toHaveCount(0);
  await expect(page.getByRole("form", { name: t("phaseSources.minutes") })).toHaveCount(0);
  await accessibleEverywhere(page);
  // Nor an execution document, even on an entry of the project: no upload form, the reason.
  const entry = await owner.db.from("register_entry").insert({
    project_id: projectId,
    code: "EXE-MO-002",
    title: "Mode opératoire",
    kind: "method_statement",
  });
  if (entry.error) throw entry.error;
  await page.goto(`/projects/${projectId}?origin=office`);
  await expect(page.getByTestId("simple-add-no-right")).toHaveText(
    t("simple.add.noRight.execution"),
  );
  await expect(page.getByRole("form", { name: t("phaseSources.execution") })).toHaveCount(0);
});
