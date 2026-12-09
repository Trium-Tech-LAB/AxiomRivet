import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R42: each person turns their own daily e-mail off and on, and the language they choose on
// their screens is kept for the e-mails written to them. R97: each person turns off the event
// e-mails of a kind.

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);
const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
/** The person's stored preference, read as the database owner (the address is generated here). */
const stored = (email: string) =>
  execFileSync(
    "psql",
    [
      DB_URL,
      "-Atc",
      `select coalesce(p.digest::text, 'none') || ' ' || coalesce(p.locale, 'none') || ' ' || coalesce(p.mail_opt_out::text, 'none') from auth.users u left join public.person_preference p on p.user_id = u.id where u.email = '${email}'`,
    ],
    { encoding: "utf8" },
  ).trim();

test("the daily e-mail is each person's own choice, in their language", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `e2e-${randomUUID()}@example.test`;
  await page.goto("/login");
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp"), exact: true }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));

  await expandMenu(page, { name: t("nav.notifications") });
  await page.getByRole("link", { name: t("nav.notifications") }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("notifications.title"));
  const box = page.getByRole("checkbox", { name: t("notifications.digest") });
  await expect(box).toBeEnabled();
  // On by default, in the language of the screens.
  await expect(box).toBeChecked();
  await expect.poll(() => stored(email)).toBe("true en {}");

  await box.uncheck();
  await expect.poll(() => stored(email)).toBe("false en {}");
  await page.reload();
  await expect(page.getByRole("checkbox", { name: t("notifications.digest") })).not.toBeChecked();

  // R97: one kind of event turned off, the others kept.
  const orders = page.getByRole("checkbox", { name: t("mail.events.kinds.order_sent") });
  await expect(orders).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: t("mail.events.kinds.index_deposited") }),
  ).toBeChecked();
  await orders.uncheck();
  await expect.poll(() => stored(email)).toBe("false en {order_sent}");
  await page.reload();
  await expect(
    page.getByRole("checkbox", { name: t("mail.events.kinds.order_sent") }),
  ).not.toBeChecked();

  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("language.label")).selectOption("fr");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    translate("fr", "notifications.title"),
  );
  await expect.poll(() => stored(email)).toBe("false fr {order_sent}");
});
