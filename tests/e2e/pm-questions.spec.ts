import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { addExternal, piece } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { must, newEntry, TODAY } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R94: a question to the project manager raised from a passage found by the search → exported
// for sending → recorded as sent and answered by a person → closed; a design office's question
// relayed in one action shows the office two dates only. In English and French.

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
  test(`a question to the project manager goes from a passage to closed, and a relay shows two dates (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);

    const [owner, officer] = await Promise.all([newUser(), newUser()]);
    const projectName = `E2E ${randomUUID().slice(0, 8)}`;
    const { id: projectId } = await must(
      owner.db.from("project").insert({ name: projectName }).select("id").single(),
    );
    const wp = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CVC",
        p_name: "HVAC",
        p_trade: "hvac",
      }),
    );
    await piece(owner.db, projectId, "cctp", [wp], `Article 1. ${PASSAGE} Fin.`);
    const office = `BE Exemple ${randomUUID().slice(0, 4)}`;
    const partyId = await must(
      owner.db.rpc("create_party", { p_project_id: projectId, p_name: office }),
    );
    const entryId = await newEntry(owner.db, projectId, "NDC-CVC-01", { work_package_id: wp });
    await must(owner.db.rpc("assign_register_entry", { p_entry_id: entryId, p_party_id: partyId }));
    await addExternal(owner.db, partyId, officer.email, [wp]);
    // The design office asks us a question that needs the project manager's answer.
    await must(
      officer.db.rpc("ask_question", {
        p_party_id: partyId,
        p_body: "Le clapet coupe-feu est-il à notre charge ?",
        p_due_on: TODAY,
        p_entry_id: entryId,
      }),
    );

    // We find the passage and raise a question to the project manager about it.
    await signIn(page, locale, owner);
    await page.goto(`/projects/${projectId}/search?q=soufflage`);
    await page.waitForLoadState("networkidle");
    await page
      .getByRole("link", { name: t("pmQuestions.fromSearch") })
      .first()
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("pmQuestions.title"));
    await page.waitForLoadState("networkidle");
    const form = page.getByRole("form", { name: t("pmQuestions.raiseTitle") });
    await form.getByLabel(t("pmQuestions.passage")).fill(PASSAGE);
    await form.getByLabel(t("pmQuestions.body")).fill("Débit à confirmer ?");
    await form.getByLabel(t("pmQuestions.due")).fill(TODAY);
    await form.getByRole("button", { name: t("pmQuestions.raise") }).click();
    const card = page.getByRole("article", { name: t("pmQuestions.reference", { number: 1 }) });
    await expect(card.getByTestId("pm-question-status")).toHaveText(t("pmQuestions.statuses.open"));
    await expect(card.getByText(PASSAGE)).toBeVisible();

    // Exported for sending: the tool sends nothing.
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: t("pmQuestions.export.button") }).click();
    expect((await download).suggestedFilename()).toBe(`${t("pmQuestions.export.fileName")}.xlsx`);

    // A person records it sent, then the answer, then closes it.
    await card.getByLabel(t("pmQuestions.sentDay")).fill(TODAY);
    await card.getByRole("button", { name: t("pmQuestions.markSent") }).click();
    await expect(card.getByTestId("pm-question-status")).toHaveText(t("pmQuestions.statuses.sent"));
    await card.getByLabel(t("pmQuestions.answerText")).fill("500 m3/h confirmé.");
    await card.getByLabel(t("pmQuestions.answerDay")).fill(TODAY);
    await card.getByRole("button", { name: t("pmQuestions.recordAnswer") }).click();
    await expect(card.getByTestId("pm-question-status")).toHaveText(
      t("pmQuestions.statuses.answered"),
    );
    await expect(card.getByTestId("pm-question-answer")).toContainText("500 m3/h confirmé.");
    await expect(card.getByTestId("pm-question-answer")).toContainText(t("pmQuestions.notSource"));
    await card.getByRole("button", { name: t("pmQuestions.close") }).click();
    await expect(card.getByTestId("pm-question-status")).toHaveText(
      t("pmQuestions.statuses.closed"),
    );

    // The design office's question is relayed in one action.
    await page.goto(`/projects/${projectId}/questions`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("link", { name: t("pmQuestions.relay") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("pmQuestions.title"));
    await page.waitForLoadState("networkidle");
    const relay = page.getByRole("form", { name: t("pmQuestions.raiseTitle") });
    // The office's text is shown for reference; what goes up is our own question.
    await expect(relay.getByText("Le clapet coupe-feu est-il à notre charge ?")).toBeVisible();
    await expect(relay.getByLabel(t("pmQuestions.body"))).toHaveValue("");
    await relay.getByLabel(t("pmQuestions.body")).fill("Le clapet coupe-feu est-il au lot CVC ?");
    await relay.getByLabel(t("pmQuestions.due")).fill(TODAY);
    await relay.getByRole("button", { name: t("pmQuestions.raise") }).click();
    await expect(page.getByTestId("pm-question")).toHaveCount(2);
    // The entry waits for an answer in the register.
    await page.goto(`/projects/${projectId}/register`);
    await expect(page.getByTestId("waiting-for-answer")).toHaveText(t("pmQuestions.waiting"));

    // The office reads the relay's date and nothing else of it.
    await signIn(page, locale, officer);
    await page.goto(`/projects/${projectId}/questions`);
    await page.waitForLoadState("networkidle");
    const day = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "UTC" }).format(
      new Date(`${TODAY}T00:00:00Z`),
    );
    await expect(page.getByTestId("question-relay")).toHaveText(
      t("pmQuestions.relayed", { date: day }),
    );
    await expect(page.getByRole("link", { name: t("pmQuestions.relay") })).toHaveCount(0);
    await page.goto(`/projects/${projectId}/pm-questions`);
    await expect(page.getByTestId("pm-question")).toHaveCount(0);
  });
}
