import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { translate } from "../../src/i18n";
import { passSecondFactor } from "./second-factor";

const DB_URL =
  process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
  translate("en", key, vars);

function sql(statement: string) {
  return execFileSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-Atc", statement]).toString();
}

/** The operator names a deployment administrator, or withdraws one, as the database owner. */
function admin(email: string, action: "grant" | "revoke") {
  if (!/^e2e-[0-9a-f-]{36}@example\.test$/.test(email)) throw new Error("unexpected e-mail");
  sql(`insert into public.deployment_admin_grant (user_id, action, display_name, granted_by_name)
     select id, '${action}', 'E2E Admin', 'E2E operator' from auth.users where email = '${email}'`);
}

// R123: a deployment administrator sets the API's limits on the API screen, and reads the call
// log there: counts and times, never what a call asked.
test("API screen: limits set by an administrator, the call log shown without content", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = `e2e-${randomUUID()}@example.test`;
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));

  // A person who is not an administrator sees their calls, and no limits.
  await page.goto("/settings/api");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("apiSettings.title"));
  await expect(
    page.getByRole("heading", { name: t("apiSettings.calls.mine.title") }),
  ).toBeVisible();
  await expect(page.getByText(t("apiSettings.calls.mine.none"))).toBeVisible();
  await expect(page.getByRole("heading", { name: t("apiSettings.limits.title") })).toHaveCount(0);

  admin(email, "grant");
  try {
    await page.reload();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const limits = page.getByRole("form", { name: t("apiSettings.limits.title") });
    await limits.getByLabel(t("apiSettings.limits.perMinute")).fill("90");
    await limits.getByLabel(t("apiSettings.limits.perDay")).fill("40");
    await limits.getByLabel(t("apiSettings.switch.operatorName")).fill("E2E Admin");
    await limits.getByRole("button", { name: t("apiSettings.limits.save") }).click();
    await expect(limits.getByText(t("apiSettings.limits.saved"))).toBeVisible();
    await page.reload();
    await expect(
      page
        .getByRole("form", { name: t("apiSettings.limits.title") })
        .getByLabel(t("apiSettings.limits.perMinute")),
    ).toHaveValue("90");
    await expect(
      page.getByRole("heading", { name: t("apiSettings.calls.all.title") }),
    ).toBeVisible();
  } finally {
    // Back to the defaults, under the same administrator.
    sql(`insert into public.api_limit (calls_per_minute, analyses_per_day, operator_name,
      created_by) select 120, 100, 'E2E operator', id from auth.users where email = '${email}'`);
    admin(email, "revoke");
  }
});

// R127: uploads through the API have their own switch; a token that uploads names its projects.
test("API screen: the uploads switch, and the upload right on a new token", async ({ page }) => {
  test.setTimeout(120_000);
  const email = `e2e-${randomUUID()}@example.test`;
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(email);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
  admin(email, "grant");
  const restore = () =>
    sql(`insert into public.upload_setting (enabled, operator_name, created_by)
      select false, 'E2E operator', id from auth.users where email = '${email}';
      insert into public.tender_upload_setting (enabled, operator_name, created_by)
      select false, 'E2E operator', id from auth.users where email = '${email}';
      insert into public.api_setting (enabled, operator_name, created_by)
      select false, 'E2E operator', id from auth.users where email = '${email}';
      insert into public.upload_person_limit (files_per_day, bytes_per_day, parts_in_flight,
        operator_name, created_by)
      select 5000, 21474836480, 8, 'E2E operator', id from auth.users where email = '${email}'`);
  try {
    await page.goto("/settings/api");
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    for (const [title, enabled] of [
      ["apiSettings.switch.title", "apiSettings.switch.enabled"],
      ["apiSettings.uploadSwitch.title", "apiSettings.uploadSwitch.enabled"],
    ] as const) {
      const form = page.getByRole("form", { name: t(title) });
      await form.getByLabel(t(enabled)).check();
      await form.getByLabel(t("apiSettings.switch.operatorName")).fill("E2E Admin");
      await form.getByRole("button", { name: t("apiSettings.switch.save") }).click();
      await expect(form.getByText(t("apiSettings.switch.saved"))).toBeVisible();
    }
    await page.reload();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    // R137: tender pieces have a switch of their own, shown once uploads are on, off until then.
    const tender = page.getByRole("form", { name: t("apiSettings.tenderUploadSwitch.title") });
    await expect(page.getByLabel(t("apiSettings.create.tenderUpload"))).toHaveCount(0);
    await expect(tender.getByLabel(t("apiSettings.tenderUploadSwitch.enabled"))).not.toBeChecked();
    await tender.getByLabel(t("apiSettings.tenderUploadSwitch.enabled")).check();
    await tender.getByLabel(t("apiSettings.switch.operatorName")).fill("E2E Admin");
    await tender.getByRole("button", { name: t("apiSettings.switch.save") }).click();
    await expect(tender.getByText(t("apiSettings.switch.saved"))).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    await expect(page.getByLabel(t("apiSettings.create.tenderUpload"))).toBeVisible();
    // The API stays reserved to the administrators until one opens it to the members: a member
    // is told so and offered no token.
    await expect(
      page
        .getByRole("form", { name: t("apiSettings.membersSwitch.title") })
        .getByLabel(t("apiSettings.membersSwitch.enabled")),
    ).not.toBeChecked();
    admin(email, "revoke");
    await page.reload();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    await expect(page.getByText(t("apiSettings.adminsOnly"))).toBeVisible();
    await expect(page.getByLabel(t("apiSettings.create.upload"))).toHaveCount(0);
    admin(email, "grant");
    await page.reload();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    const upload = page.getByLabel(t("apiSettings.create.upload"));
    await expect(upload).toBeVisible();
    await upload.check();
    // Every project is no longer a choice, and the days stop at 30.
    await expect(page.getByLabel(t("apiSettings.create.allProjects"))).toBeDisabled();
    await expect(page.getByLabel(t("apiSettings.create.onlyThese"))).toBeChecked();
    await expect(page.getByLabel(t("apiSettings.create.days"))).toHaveAttribute("max", "30");

    // R129: the upload limits, shown while uploads are on, saved under a name, read back.
    const limits = page.getByRole("form", { name: t("apiSettings.uploadLimits.title") });
    await expect(limits.getByLabel(t("apiSettings.uploadLimits.filesPerBatch"))).toHaveValue(
      "3000",
    );
    await expect(limits.getByLabel(t("apiSettings.uploadLimits.gibPerDay"))).toHaveValue("20");
    await limits.getByLabel(t("apiSettings.uploadLimits.filesPerDay")).fill("4000");
    await limits.getByLabel(t("apiSettings.switch.operatorName")).fill("E2E Admin");
    await limits.getByRole("button", { name: t("apiSettings.uploadLimits.save") }).click();
    await expect(limits.getByText(t("apiSettings.uploadLimits.saved"))).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    await expect(
      page
        .getByRole("form", { name: t("apiSettings.uploadLimits.title") })
        .getByLabel(t("apiSettings.uploadLimits.filesPerDay")),
    ).toHaveValue("4000");
  } finally {
    restore();
    admin(email, "revoke");
  }
});
