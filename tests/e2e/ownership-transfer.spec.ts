import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { newUser, ownerSql } from "../db/helpers";
import { passSecondFactor } from "./second-factor";

// Audit of 1.7, lot 2b: the owner of a project passes it to another account from the project
// page, and a deployment administrator who is no member of it passes it on from the accounts
// screen. Both languages.

type Account = Awaited<ReturnType<typeof newUser>>;
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Account) {
  const t = (key: Key) => translate(locale, key);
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

const ownerOf = (projectId: string) =>
  ownerSql(`select owner_id from public.project where id = '${projectId}'`).trim();

for (const locale of ["en", "fr"] as const) {
  test(`the owner passes its project on, then a deployment administrator does (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Key, vars?: Record<string, string | number>) => translate(locale, key, vars);
    const [owner, heir, approver, admin] = await Promise.all([
      newUser(),
      newUser(),
      newUser(),
      newUser(),
    ]);
    const name = `E2E ${randomUUID().slice(0, 8)}`;
    const created = await owner.db.from("project").insert({ name }).select("id").single();
    if (created.error) throw new Error(created.error.message);
    const projectId = created.data.id;
    for (const [who, role] of [
      [heir, "change_manager"],
      [approver, "approver"],
    ] as const) {
      const granted = await owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: who.email,
        p_role: role,
      });
      if (granted.error) throw new Error(granted.error.message);
    }
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', 'grant', 'Admin', 'Operator')`);
    page.on("dialog", (dialog) => void dialog.accept());

    const open = async (url: string, timeout = 5_000) => {
      await page.goto(url);
      // A click before hydration would be lost: the language select is enabled once hydrated.
      await expect(page.getByLabel(t("language.label")).first()).toBeEnabled({ timeout });
    };
    const section = () => page.getByRole("region", { name: t("ownership.title") });

    // 1. The owner: every account that reads every work package is offered, whatever its roles,
    // in the order of the e-mail addresses.
    await signIn(page, locale, owner);
    await open(`/projects/${projectId}/settings`);
    const form = section().getByRole("form", { name: t("ownership.formLabel", { name }) });
    await expect(form.getByTestId("ownership-owner")).toHaveText(
      t("ownership.owner", { email: owner.email }),
    );
    const choice = form.getByLabel(t("ownership.newOwner"));
    await expect(choice.locator("option")).toHaveText([
      t("ownership.choose"),
      ...[heir.email, approver.email].sort(),
    ]);
    await choice.selectOption({ label: heir.email });
    await form.getByLabel(t("ownership.reason")).fill("Hand-over of the job");
    await form.getByRole("button", { name: t("ownership.transfer"), exact: true }).click();
    // No longer the owner: the form leaves its page, the change stays listed with its reason.
    await expect(section().getByTestId("owner-change")).toContainText("Hand-over of the job");
    await expect(section().getByTestId("ownership-transfer")).toHaveCount(0);
    expect(ownerOf(projectId)).toBe(heir.userId);
    const heirAdministrator = page
      .getByRole("region", { name: t("workflow.members") })
      .getByRole("listitem")
      .filter({ hasText: heir.email })
      .filter({ hasText: t("workflow.roles.administrator") });
    // Named as the owner, and no button offers to remove the owner's administrator role.
    await expect(heirAdministrator.getByTestId("member-owner")).toHaveText(t("workflow.owner"));
    await expect(heirAdministrator.getByRole("button")).toHaveCount(0);

    // 2. The new owner reads itself as the owner.
    await signIn(page, locale, heir);
    await open(`/projects/${projectId}/settings`);
    await expect(section().getByTestId("ownership-owner")).toHaveText(
      t("ownership.owner", { email: heir.email }),
    );

    // The change is listed with its reason, as the audit trail keeps it.
    await expect(section().getByTestId("owner-change")).toHaveCount(1);
    await expect(section().getByTestId("owner-change")).toContainText("Hand-over of the job");
    await expect(section().getByTestId("owner-change")).toContainText(owner.email);

    // 3. A deployment administrator, no member of the project, passes it back.
    await signIn(page, locale, admin);
    // Every account of the shared test database is listed: hydration takes longer than a page.
    await open("/settings/accounts", 60_000);
    const owners = page.getByRole("region", { name: t("ownership.adminTitle") });
    await owners
      .getByLabel(t("ownership.project"))
      .selectOption({ label: t("ownership.projectOption", { name, email: heir.email }) });
    const adminForm = owners.getByRole("form", { name: t("ownership.formLabel", { name }) });
    await expect(adminForm.getByTestId("ownership-owner")).toHaveText(
      t("ownership.owner", { email: heir.email }),
    );
    await adminForm.getByLabel(t("ownership.newOwner")).selectOption({ label: owner.email });
    await adminForm.getByLabel(t("ownership.reason")).fill("Owner left");
    await adminForm.getByRole("button", { name: t("ownership.transfer"), exact: true }).click();
    await expect(adminForm.getByTestId("ownership-owner")).toHaveText(
      t("ownership.owner", { email: owner.email }),
    );
    expect(ownerOf(projectId)).toBe(owner.userId);
    const recorded = ownerSql(`select string_agg(by_deployment_admin::text, ',' order by seq)
      from public.project_owner_change where project_id = '${projectId}'`).trim();
    expect(recorded).toBe("false,true");
    // The administrator still reads nothing of the project.
    await page.goto(`/projects/${projectId}`);
    await expect(page.getByRole("heading", { level: 1, name })).toHaveCount(0);
  });
}
