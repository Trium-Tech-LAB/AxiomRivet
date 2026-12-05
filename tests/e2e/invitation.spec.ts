import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { newUser } from "../db/helpers";
import { must } from "../db/register-setup";
import { waitForMessage } from "../mail";
import { join } from "./join";
import { freshCode, passSecondFactor } from "./second-factor";

// R31: invitation → account → access to the project, then a password reset. With the server's
// e-mail on (AXR_SMTP_URL towards the local mail catcher), both links arrive by e-mail; with it
// off, the invitation gives a link to copy and the reset page sends the person to the operator.

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/, "");

/**
 * Opens a page without a session in a locale: the language select is enabled once the page is
 * hydrated, and a value typed before that would be lost; the locale cookie goes with the others.
 */
async function openIn(page: Page, locale: Locale, path: string) {
  await page.goto(path);
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
}

for (const locale of ["en", "fr"] as const) {
  test(`an invited address joins the project, then resets its password (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const owner = await newUser();
    const projectName = `E2E ${randomUUID().slice(0, 8)}`;
    const projectId = (
      await must(owner.db.from("project").insert({ name: projectName }).select("id").single())
    ).id;

    // The administrator invites a new address to our company, as a producer.
    await openIn(page, locale, "/login");
    await page.getByLabel(t("auth.email")).fill(owner.email);
    await page.getByLabel(t("auth.password")).fill(owner.password);
    await page.getByRole("button", { name: t("auth.signIn") }).click();
    await passSecondFactor(page, locale, owner.secret);
    await page.goto(`/projects/${projectId}/parties`);
    // Enabled once the page is hydrated; a value typed before that would be lost.
    await expect(
      page.getByRole("combobox", { name: t("language.label"), exact: true }),
    ).toBeEnabled();
    const card = page.getByRole("region", { name: t("parties.kinds.internal") });
    const email = `e2e-${randomUUID()}@example.test`;
    await card.getByLabel(t("parties.email")).fill(email);
    await card.getByLabel(t("parties.role")).selectOption({ label: t("workflow.roles.producer") });
    await card.getByLabel(t("parties.mailLanguage")).selectOption(locale);
    await card.getByRole("button", { name: t("parties.add") }).click();
    const sent = card.getByText(t("parties.link.sent", { email }));
    const copied = card.getByLabel(t("parties.link.title"));
    await expect(sent.or(copied)).toBeVisible();
    const mail = await sent.isVisible();
    // Pending, not a member yet.
    const pending = card.getByRole("region", { name: t("parties.pending.title") });
    await expect(pending.getByRole("listitem").filter({ hasText: email })).toContainText(
      t("workflow.roles.producer"),
    );

    let link: string;
    if (mail) {
      const message = await waitForMessage(email);
      expect(message.Subject).toBe(t("mail.invitation.subject"));
      expect(message.Text).not.toContain(projectName);
      link = pathOf(message.Text.match(/https?:\/\/\S+\/join\?token=[A-Za-z0-9_-]{43}/)?.[0] ?? "");
    } else link = pathOf(await copied.inputValue());
    expect(link).toMatch(/^\/join\?token=/);

    // The invited person opens an account, passes the second factor and accepts.
    const { secret } = await join(page, locale, link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(projectName);
    expect(await must(owner.db.rpc("party_members", { p_project_id: projectId }))).toContainEqual(
      expect.objectContaining({ email, scope_all: true }),
    );
    // The link is used once.
    await page.goto(link);
    await expect(
      page.getByRole("combobox", { name: t("language.label"), exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: t("auth.join.accept") }).click();
    await expect(page.getByText(t("auth.errors.joinInvalid"))).toBeVisible();

    // A password reset, from the sign-in page.
    await page.context().clearCookies();
    await openIn(page, locale, "/login");
    await page.getByRole("link", { name: t("auth.forgot") }).click();
    // The sign-in page has an e-mail field too: wait for the reset page before typing.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("auth.reset.title"));
    await page.getByLabel(t("auth.email")).fill(email);
    await page.getByRole("button", { name: t("auth.reset.send") }).click();
    if (!mail) {
      await expect(page.getByRole("status")).toHaveText(t("auth.reset.off"));
      return;
    }
    await expect(page.getByRole("status")).toHaveText(t("auth.reset.sent"));
    const reset = await waitForMessage(email, 2);
    expect(reset.Subject).toBe(t("mail.reset.subject"));
    await page.goto(pathOf(reset.Text.match(/https?:\/\/\S+\/reset\?token_hash=\S+/)?.[0] ?? ""));
    await expect(
      page.getByRole("combobox", { name: t("language.label"), exact: true }),
    ).toBeEnabled();
    const password = `pw-${randomUUID()}`;
    await page.getByLabel(t("auth.reset.password")).fill(password);
    // Without the code, the password does not change.
    await page.getByRole("button", { name: t("auth.reset.save") }).click();
    await expect(page.getByText(t("auth.errors.codeRequired"))).toBeVisible();
    await page.getByLabel(t("auth.reset.code")).fill(await freshCode(page, secret));
    await page.getByRole("button", { name: t("auth.reset.save") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));

    // The new password signs in, and the second factor is asked again.
    await page.context().clearCookies();
    await openIn(page, locale, "/login");
    await page.getByLabel(t("auth.email")).fill(email);
    await page.getByLabel(t("auth.password")).fill(password);
    await page.getByRole("button", { name: t("auth.signIn") }).click();
    await passSecondFactor(page, locale, secret);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  });
}
