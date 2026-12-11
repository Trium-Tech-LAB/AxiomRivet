import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { mailCatcher, waitForMessage } from "../mail";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);

const psql = (statement: string) =>
  execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", statement], { encoding: "utf8" });

/** The operator names a deployment administrator, as the database owner (R1a). */
function grantAdmin(email: string) {
  if (!/^e2e-[0-9a-f-]{36}@example\.test$/.test(email)) throw new Error("unexpected e-mail");
  psql(`insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
     select id, 'grant', 'E2E Admin', 'E2E operator' from auth.users where email = '${email}'`);
}

// Whatever happens, the other tests' e-mails go back to the environment's server.
test.afterAll(() => {
  psql("insert into public.mail_settings (note) values ('e2e mail-settings')");
});

test("mail server: administrators only, test e-mail, checked save, history, back to the file", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const email = `e2e-${randomUUID()}@example.test`;
  const sender = `noreply-${randomUUID()}@example.test`;
  const catcherPort = new URL(mailCatcher().smtp).port;
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));

  // Not an administrator: no link, and the screen refuses.
  await expandMenu(page);
  await expect(page.getByRole("link", { name: t("nav.mailSettings") })).toHaveCount(0);
  await page.goto("/settings/mail");
  await expect(page.getByText(t("mailSettings.forbidden"))).toBeVisible();
  await expect(page.getByLabel(t("mailSettings.host"))).toHaveCount(0);

  grantAdmin(email);
  await page.goto("/projects");
  await expandMenu(page, { name: t("nav.mailSettings") });
  await page.getByRole("link", { name: t("nav.mailSettings") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("mailSettings.title"));
  // A value typed before hydration is lost: wait for the page to be interactive.
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await expect(page.getByText(t("mailSettings.recovery"))).toBeVisible();

  await page.getByLabel(t("mailSettings.modeScreen")).check();
  await page.getByLabel(t("mailSettings.host")).fill("127.0.0.1");
  await page.getByLabel(t("mailSettings.security")).selectOption("none");
  await page.getByLabel(t("mailSettings.port"), { exact: true }).fill(catcherPort);
  await page.getByLabel(t("mailSettings.fromAddress")).fill(sender);
  await page.getByLabel(t("mailSettings.fromName")).fill("AxiomRivet E2E");

  // The test e-mail goes to the administrator's own address, before anything is saved.
  await page.getByRole("button", { name: t("mailSettings.test") }).click();
  await expect(page.getByTestId("mail-outcome")).toHaveText(
    t("mailSettings.testOk", { to: email }),
  );
  expect((await waitForMessage(email)).Subject).toBe(t("mail.test.subject"));

  // A server that cannot be reached is not saved.
  await page.getByLabel(t("mailSettings.port"), { exact: true }).fill("1");
  await page.getByRole("button", { name: t("mailSettings.save") }).click();
  await expect(page.getByTestId("mail-outcome")).toContainText(
    t("mailSettings.failures.connection"),
  );

  await page.getByLabel(t("mailSettings.port"), { exact: true }).fill(catcherPort);
  await page.getByRole("button", { name: t("mailSettings.save") }).click();
  await expect(page.getByTestId("mail-outcome")).toHaveText(t("mailSettings.saved"));
  await expect(page.getByTestId("mail-source")).toHaveText(
    t("mailSettings.source.screen", { host: "127.0.0.1" }),
  );
  const history = page.getByTestId("mail-history");
  await expect(history.getByRole("row").nth(1)).toContainText(email);
  await expect(history.getByRole("row").nth(1)).toContainText(`127.0.0.1:${catcherPort}`);
  await expect(history.getByRole("row").nth(1)).toContainText(sender);

  // Back to the server's file: the saved server no longer applies.
  await page.getByLabel(t("mailSettings.modeEnvironment")).check();
  await expect(page.getByLabel(t("mailSettings.host"))).toBeHidden();
  // What was typed stays while the choice goes back and forth.
  await page.getByLabel(t("mailSettings.modeScreen")).check();
  await expect(page.getByLabel(t("mailSettings.fromAddress"))).toHaveValue(sender);
  await page.getByLabel(t("mailSettings.modeEnvironment")).check();
  await page.getByRole("button", { name: t("mailSettings.save") }).click();
  await expect(page.getByTestId("mail-outcome")).toHaveText(t("mailSettings.saved"));
  await expect(page.getByTestId("mail-source")).not.toHaveText(
    t("mailSettings.source.screen", { host: "127.0.0.1" }),
  );
  await expect(history.getByRole("row").nth(1)).toContainText(
    t("mailSettings.history.environment"),
  );
});
