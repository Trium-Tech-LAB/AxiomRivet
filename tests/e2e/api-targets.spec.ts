import { createHash, randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate, translatePlural } from "../../src/i18n";
import { handleApi } from "../../src/lib/api/router.server";
import { addExternal } from "../db/access-setup";
import { deps } from "../db/api-setup";
import { anonClient, newUser, ownerSql } from "../db/helpers";
import { pdf } from "../db/intake-fixtures";
import { newEntry } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R137 and R138: files sent through the API reach a screen and nothing more. A tender piece sent
// with a `tender_upload` token waits on the tender screen of the person who sent it, who examines
// and confirms it there; a design office's index file sent with an `upload` token waits on its
// office screen, where the office deposits it. The deployment's switches are turned on for the
// test and put back as they were.

type Account = Awaited<ReturnType<typeof newUser>>;
type Switch =
  | "api_enabled"
  | "api_members_allowed"
  | "upload_api_enabled"
  | "tender_upload_api_enabled";
const SETTERS: Record<Switch, string> = {
  api_enabled: "set_api_enabled",
  api_members_allowed: "set_api_members_allowed",
  upload_api_enabled: "set_upload_api_enabled",
  tender_upload_api_enabled: "set_tender_upload_api_enabled",
};

async function signIn(page: Page, who: Account, locale: Locale) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

const enabled = async (name: Switch) => (await anonClient().rpc(name)).data === true;

/**
 * Sends one file through the API as the push client does: open, one part, close. The calls go to
 * the API's router in this process, with the tests' signer of sessions (the development server
 * runs no signer); what they write is the same database and storage the screens read.
 */
async function send(
  token: string,
  segment: "tender-uploads" | "deposits",
  projectId: string,
  file: { path: string; bytes: Uint8Array; deposit?: Record<string, unknown> },
) {
  const root = `http://app/api/v1/projects/${projectId}/${segment}`;
  const auth = { authorization: `Bearer ${token}` };
  const call = async (method: string, url: string, body: BodyInit, type: string) => {
    const r = await handleApi(
      new Request(url, { method, headers: { ...auth, "content-type": type }, body }),
      {
        ...deps,
        uploadsEnabled: () => enabled("upload_api_enabled"),
        tenderUploadsEnabled: () => enabled("tender_upload_api_enabled"),
      },
    );
    expect(r.status, `${method} ${url}: ${await r.clone().text()}`).toBe(200);
    return (await r.json()) as Record<string, unknown>;
  };
  const opened = (await call(
    "POST",
    root,
    JSON.stringify({
      files: [
        {
          path: file.path,
          size: file.bytes.length,
          sha256: createHash("sha256").update(file.bytes).digest("hex"),
          ...(file.deposit ? { deposit: file.deposit } : {}),
        },
      ],
    }),
    "application/json",
  )) as { batch_id: string };
  const batch = `${root}/${opened.batch_id}/files/0`;
  await call("PUT", `${batch}/parts/0`, file.bytes as BodyInit, "application/octet-stream");
  await call("POST", `${batch}/close`, "{}", "application/json");
}

test("files sent through the API wait on the tender and office screens for their sender", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const [admin, owner, office] = await Promise.all([newUser(), newUser(), newUser()]);
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${admin.userId}', 'grant', 'Targets Admin', 'Targets e2e')`);
  const before = {} as Record<Switch, boolean>;
  for (const name of Object.keys(SETTERS) as Switch[]) {
    const { data } = await anonClient().rpc(name);
    before[name] = data === true;
  }
  const set = async (name: Switch, on: boolean) => {
    const param = name === "api_members_allowed" ? "p_allowed" : "p_enabled";
    // biome-ignore lint/suspicious/noExplicitAny: the four setters share their two parameters.
    const { error } = await (admin.db.rpc as any)(SETTERS[name], {
      [param]: on,
      p_operator_name: "Targets e2e",
    });
    if (error) throw new Error(`${name}: ${error.message}`);
  };
  try {
    for (const name of Object.keys(SETTERS) as Switch[]) await set(name, true);

    const created = await owner.db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select("id")
      .single();
    if (created.error) throw new Error(created.error.message);
    const projectId = created.data.id;
    const wp = await owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "CVC",
      p_name: "HVAC",
      p_trade: "hvac",
    });
    const party = await owner.db.rpc("create_party", {
      p_project_id: projectId,
      p_name: `BE Exemple ${randomUUID().slice(0, 4)}`,
    });
    await addExternal(owner.db, party.data ?? "", office.email, [wp.data ?? ""]);
    const entryId = await newEntry(owner.db, projectId, "NDC-API-01", {
      work_package_id: wp.data ?? "",
    });
    const assigned = await owner.db.rpc("assign_register_entry", {
      p_entry_id: entryId,
      p_party_id: party.data ?? "",
    });
    if (assigned.error) throw new Error(assigned.error.message);

    const token = async (who: Account, scope: "upload" | "tender_upload") => {
      const { data, error } = await who.db.rpc("create_api_token", {
        p_name: `E2E ${scope}`,
        p_scopes: ["read", scope],
        p_project_ids: [projectId],
        p_days: 7,
      });
      if (error) throw new Error(error.message);
      return data[0]?.token ?? "";
    };
    const memo = "Mémoire technique.pdf";
    await send(await token(owner, "tender_upload"), "tender-uploads", projectId, {
      path: memo,
      bytes: await pdf(["Memoire technique (fixture)"]),
    });
    const note = "Note de calcul indice A.pdf";
    await send(await token(office, "upload"), "deposits", projectId, {
      path: note,
      bytes: await pdf(["Note de calcul indice A (fixture)"]),
      deposit: { entry_id: entryId, index: "A" },
    });
    const indexFiles = () =>
      Number(ownerSql(`select count(*) from public.index_file where entry_id = '${entryId}'`));
    const pieces = () =>
      Number(
        ownerSql(`select count(*) from public.tender_piece where project_id = '${projectId}'`),
      );
    expect(pieces()).toBe(0);
    expect(indexFiles()).toBe(0);

    // The owner examines the sent file on the tender screen and confirms it as a piece (en).
    {
      const locale = "en";
      const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
        translate(locale, key, values);
      await signIn(page, owner, locale);
      await page.goto(`/projects/${projectId}/tender`);
      const sent = page.getByTestId("tender-uploads");
      await expect(sent).toContainText(memo);
      await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();
      await sent
        .getByRole("button", { name: translatePlural(locale, "tender.uploads.examine", 1) })
        .click();
      await page.getByLabel(t("tender.drop.standingOf", { file: memo })).selectOption("submitted");
      await page
        .getByRole("button", { name: translatePlural(locale, "tender.drop.confirm", 1) })
        .click();
      await expect(page.getByText(t("tender.drop.result", { imported: 1, failed: 0 }))).toBeVisible(
        { timeout: 90_000 },
      );
      await expect(page.getByTestId("tender-uploads")).toHaveCount(0);
      expect(pieces()).toBe(1);
    }

    // The design office deposits the sent file on its office screen (fr).
    {
      const locale = "fr";
      const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
        translate(locale, key, values);
      await signIn(page, office, locale);
      await page.goto(`/projects/${projectId}/office`);
      const sent = page.getByTestId("office-sent-file");
      await expect(sent).toContainText(note);
      await expect(page.getByLabel(t("language.label")).first()).toBeEnabled();
      await sent.getByRole("button", { name: t("office.sent.deposit", { index: "A" }) }).click();
      await expect(page.getByTestId("office-sent")).toHaveCount(0);
      expect(indexFiles()).toBe(1);
    }
  } finally {
    for (const name of Object.keys(SETTERS).reverse() as Switch[]) await set(name, before[name]);
    ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
      granted_by_name) values ('${admin.userId}', 'revoke', 'Targets Admin', 'Targets e2e')`);
  }
});
