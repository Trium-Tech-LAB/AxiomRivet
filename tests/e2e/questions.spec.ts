import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { addExternal, piece } from "../db/access-setup";
import { newUser, ownerSql } from "../db/helpers";
import { must, newEntry, TODAY } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R14: we ask a design office a question from a passage found by the search → the office sees
// its counts, opens the list they count and answers → we close the question. The counts of open
// and overdue questions on each side equal the lists they link to.

async function signIn(
  page: Page,
  locale: Locale,
  who: { email: string; password: string; secret: string },
) {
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

const PASSAGE = "Le débit de soufflage du local technique est de 500 m3/h.";

for (const locale of ["en", "fr"] as const) {
  test(`a question raised from a passage is answered by the design office and closed by us (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const plural = (key: "questions.openCount" | "questions.overdueCount", count: number) =>
      t(`${key}.${count === 1 ? "one" : "other"}`, { count });

    // A project with package DES, its CCTP, a deliverable the office produces, and its account.
    const [owner, officer] = await Promise.all([newUser(), newUser()]);
    const projectName = `E2E ${randomUUID().slice(0, 8)}`;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: projectName }).select("id").single(),
    );
    const wp = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "DES",
        p_name: "Smoke",
        p_trade: "smoke_control",
      }),
    );
    await piece(owner.db, projectId, "cctp", [wp], `Article 1. ${PASSAGE} Fin.`);
    const office = `BE Exemple ${randomUUID().slice(0, 4)}`;
    const partyId = await must(
      owner.db.rpc("create_party", { p_project_id: projectId, p_name: office }),
    );
    const entryId = await newEntry(owner.db, projectId, "NDC-DES-01", { work_package_id: wp });
    await must(owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: partyId }));
    await addExternal(owner.db, partyId, officer.email, [wp]);
    // A question already past its due date (fabricated: the functions refuse a past due date).
    ownerSql(`insert into public.question (project_id, party_id, asked_by, body, entry_id, due_on,
      due_source, author_id) values ('${projectId}', '${partyId}', 'contractor',
      'Hypotheses de la note ?', '${entryId}', date '${TODAY}' - 2, 'manual', '${owner.userId}')`);

    // We find the passage and ask the office about it, due today.
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/search?q=soufflage`);
    await page.waitForLoadState("networkidle");
    await page
      .getByRole("link", { name: t("questions.fromSearch") })
      .first()
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("questions.title"));
    const form = page.getByRole("form", { name: t("questions.new") });
    await expect(form.getByLabel(t("questions.party"), { exact: true })).toHaveValue(partyId);
    // The cited passage is shortened to the sentence asked about: still an exact extract.
    await form.getByLabel(t("questions.passage")).fill(PASSAGE);
    await form.getByLabel(t("questions.body")).fill("Débit à confirmer pour la note ?");
    await form.getByLabel(t("questions.due")).fill(TODAY);
    await form.getByRole("button", { name: t("questions.ask") }).click();
    const asked = page.getByRole("article", {
      name: `${t("questions.number", { number: 2 })} · ${office}`,
    });
    await expect(asked.getByTestId("question-status")).toHaveText(t("questions.statuses.open"));
    await expect(asked.getByText(PASSAGE)).toBeVisible();
    // The cited passage opens the source viewer (audit of 1.2).
    const viewer = page.getByRole("complementary", { name: t("source.title") });
    await asked.getByRole("button", { name: t("source.open") }).click();
    await expect(viewer).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(page.getByTestId("question-overdue")).toHaveCount(1);

    // Our side: the party's counts equal the lists they open.
    await page.goto(`/projects/${projectId}/parties`);
    await page.waitForLoadState("networkidle");
    const card = page.getByRole("region", { name: office });
    await expect(card.getByTestId("count-open")).toHaveText(plural("questions.openCount", 2));
    await expect(card.getByTestId("count-overdue")).toHaveText(plural("questions.overdueCount", 1));
    await card.getByTestId("count-overdue").click();
    await expect(page.getByTestId("question")).toHaveCount(1);
    await expect(page.getByTestId("question-overdue")).toHaveCount(1);

    // The office sees the same counts on its screen, opens its open questions and answers ours.
    await signIn(page, locale, officer);
    await page.getByRole("link", { name: projectName }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("office.title"));
    await expect(page.getByTestId("count-open")).toHaveText(plural("questions.openCount", 2));
    await expect(page.getByTestId("count-overdue")).toHaveText(plural("questions.overdueCount", 1));
    await page.getByTestId("count-open").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("questions.title"));
    await expect(page.getByTestId("question")).toHaveCount(2);
    await page.waitForLoadState("networkidle");
    const theirs = page.getByRole("article", {
      name: `${t("questions.number", { number: 2 })} · ${office}`,
    });
    await theirs.getByLabel(t("questions.answerLabel")).fill("500 m3/h, hypothèse retenue.");
    await theirs.getByRole("button", { name: t("questions.answer") }).click();
    // Answered, it leaves the open list; the office does not close our question.
    await expect(page.getByTestId("question")).toHaveCount(1);
    await expect(theirs).toHaveCount(0);

    // We read the answer and close the question.
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/questions`);
    await page.waitForLoadState("networkidle");
    await expect(asked.getByTestId("question-status")).toHaveText(t("questions.statuses.answered"));
    await expect(asked.getByTestId("question-answer")).toContainText(
      "500 m3/h, hypothèse retenue.",
    );
    await asked.getByRole("button", { name: t("questions.close") }).click();
    await expect(asked.getByTestId("question-status")).toHaveText(t("questions.statuses.closed"));
    await expect(asked.getByRole("button", { name: t("questions.close") })).toHaveCount(0);
    await page.goto(`/projects/${projectId}/parties`);
    await expect(card.getByTestId("count-open")).toHaveText(plural("questions.openCount", 1));
    await card.getByTestId("count-open").click();
    await expect(page.getByTestId("question")).toHaveCount(1);
  });
}
