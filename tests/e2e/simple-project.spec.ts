import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { piece } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { must, newEntry, TODAY } from "../db/register-setup";
import { issuedLink, join } from "./join";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

// The simple interface's project screens (docs/UI-SIMPLE.md): a lead alone on a new project is
// asked to invite the team, invites a colleague with a role, adds a work package and a design
// office and invites its person; hands it a document of the register and orders it; then raises
// a question to the project manager and records it sent. Fabricated texts only.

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
  // Colours are checked as they settle: a button just enabled fades in from half opacity, and a
  // check that lands mid-fade reads a contrast nobody sees.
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

const inDays = (days: number) => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

test("a lead invites the team, orders from a design office and follows a question (fr)", async ({
  page,
}) => {
  test.setTimeout(420_000);
  const locale = "fr" as const;
  const t = (key: Key, values?: Record<string, string | number>) => translate(locale, key, values);
  const owner = await newUser();
  const projectName = `E2E ${randomUUID().slice(0, 8)}`;
  const { id: projectId } = await must(
    owner.db.from("project").insert({ name: projectName }).select("id").single(),
  );
  const pref = await owner.db
    .from("person_preference")
    .upsert({ ui_mode: "simple" }, { onConflict: "user_id" });
  if (pref.error) throw new Error(pref.error.message);
  await signIn(page, locale, owner);

  // Alone on the project: To do asks to invite the team first.
  await page.goto(`/projects/${projectId}/today`);
  const card = page.getByTestId("simple-card-team");
  await expect(card).toBeVisible();
  await card.getByRole("link", { name: t("simple.today.queues.team.action") }).click();
  const team = page.getByTestId("simple-team");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("simple.team.title"));
  await expect(team.getByTestId("simple-team-members")).toContainText(owner.email);
  await expect(team.getByTestId("simple-team-members")).toContainText(t("simple.team.you"));
  await page.waitForLoadState("networkidle");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);

  // A colleague, invited as a contributor: the link is copied or the e-mail sent.
  const invite = team.getByTestId("simple-team-invite");
  const colleague = `e2e-${randomUUID()}@example.test`;
  await invite.getByLabel(t("parties.email")).fill(colleague);
  await invite.getByRole("radio", { name: t("workflow.roles.producer") }).check();
  await invite.getByRole("button", { name: t("simple.team.send") }).click();
  await issuedLink(invite, locale, colleague);
  await expect(team.getByText(t("parties.pending.title"))).toBeVisible();

  // A work package, then a design office and its person on that package.
  await expect(team.getByText(t("simple.team.noPackage"))).toBeVisible();
  const packages = team.getByRole("form", { name: t("contract.addWorkPackage") });
  await packages.getByLabel(t("contract.code")).fill("DES");
  await packages.getByLabel(t("contract.name")).fill("Désenfumage");
  await packages.getByRole("button", { name: t("contract.addWorkPackage") }).click();
  await expect(team.getByTestId("simple-team-packages")).toContainText("DES");
  const officeName = `BE Exemple ${randomUUID().slice(0, 4)}`;
  await team.getByLabel(t("simple.team.newOffice")).fill(officeName);
  await team.getByRole("button", { name: t("simple.team.addOffice") }).click();
  const office = team.getByRole("region", { name: officeName });
  await expect(office).toBeVisible();

  // A piece of DES and a deliverable of the register, before the office's person joins.
  const wp = await must(
    owner.db.from("work_package").select("id").eq("project_id", projectId).single(),
  );
  const cctp = await piece(owner.db, projectId, "cctp", [wp.id], "Objet du lot.");
  const cctpName = (
    await must(owner.db.from("document").select("file_name").eq("id", cctp).single())
  ).file_name;
  await newEntry(owner.db, projectId, "NDC-DES-01", { work_package_id: wp.id });

  const officeEmail = `e2e-${randomUUID()}@example.test`;
  await office.getByLabel(t("parties.email")).fill(officeEmail);
  await office.getByLabel("DES Désenfumage").check();
  await office.getByRole("button", { name: t("parties.review") }).click();
  const list = office.getByRole("region", { name: t("parties.activation.title") });
  await expect(list.getByText(cctpName)).toBeVisible();
  await list.getByRole("button", { name: t("parties.activation.confirm") }).click();
  const { link } = await issuedLink(office, locale, officeEmail);
  // Until its person joins, the office can be handed a document but not ordered from.
  await page.goto(`/projects/${projectId}/orders`);
  await expect(page.getByTestId("simple-orders-not-joined")).toHaveText(
    t("simple.orders.notJoined", { office: officeName }),
  );
  await expect(page.getByRole("form", { name: t("orders.new") })).toHaveCount(0);
  await join(page, locale, link);

  // The order: the project's links at the foot of To do open it.
  await signIn(page, locale, owner);
  await page.goto(`/projects/${projectId}/today`);
  await expect(page.getByTestId("simple-card-team")).toHaveCount(0);
  const links = page.getByTestId("simple-project-links");
  await links.getByRole("link", { name: t("simple.today.project.orders") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("simple.orders.title"));
  await page.waitForLoadState("networkidle");
  // Nothing is the office's yet: the register's deliverable is handed to it first.
  const entrust = page.getByText(t("simple.orders.entrust.title"));
  await entrust.click();
  await page.getByLabel(t("simple.orders.entrust.entry")).selectOption({
    label: "NDC-DES-01 Note NDC-DES-01",
  });
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: t("simple.orders.entrust.action") }).click();
  const form = page.getByRole("form", { name: t("orders.new") });
  const entryLabel = "NDC-DES-01 Note NDC-DES-01";
  await form.getByLabel(entryLabel, { exact: true }).check();
  await form.getByLabel(t("orders.due", { code: entryLabel })).fill(inDays(21));
  await form.getByLabel(cctpName).check();
  await form.getByLabel(t("orders.instructions")).fill("Note de désenfumage, hypothèses citées.");
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);
  await form.getByRole("button", { name: t("orders.send") }).click();
  await expect(page.getByText(t("simple.orders.sent"))).toBeVisible();
  const ours = page.getByRole("article", {
    name: `${t("orders.number", { number: 1 })} · ${officeName}`,
  });
  await expect(ours.getByTestId("order-piece")).toContainText(cctpName);

  // A question to the project manager about the deliverable, then recorded as sent.
  const entry = await must(
    owner.db.from("register_entry").select("id").eq("project_id", projectId).single(),
  );
  await page.goto(`/projects/${projectId}/pm-questions?entry=${entry.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("pmQuestions.title"));
  await page.waitForLoadState("networkidle");
  const raise = page.getByRole("form", { name: t("pmQuestions.raiseTitle") });
  await raise.getByLabel(t("pmQuestions.body")).fill("Quel débit retenir pour la zone 2 ?");
  await raise.getByLabel(t("pmQuestions.due")).fill(inDays(14));
  await raise.getByRole("button", { name: t("pmQuestions.raise") }).click();
  const toSend = page.getByTestId("simple-pm-toSend");
  await expect(toSend.getByTestId("pm-question")).toHaveCount(1);
  await expect(page).not.toHaveURL(/entry=/);
  expect(await unexplained(page)).toEqual([]);
  await expectAccessible(page);
  await toSend.getByLabel(t("pmQuestions.sentDay")).fill(TODAY);
  await toSend.getByRole("button", { name: t("pmQuestions.markSent") }).click();
  const waiting = page.getByTestId("simple-pm-waiting");
  await expect(waiting.getByTestId("pm-question")).toHaveCount(1);
  await expect(page.getByTestId("simple-pm-toSend")).toHaveCount(0);

  // Each screen still opens its complete version.
  await page.getByRole("link", { name: t("simple.pmQuestions.openFull") }).click();
  await expect(page).toHaveURL(/full=true/);
  await expect(page.getByTestId("simple-pm-questions")).toHaveCount(0);
});
