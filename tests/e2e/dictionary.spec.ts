import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { importSpecificationFile } from "../../src/lib/specification/import.server";
import { file } from "../db/datasheet-setup";
import { newUser } from "../db/helpers";
import { passSecondFactor } from "./second-factor";

// R23 and R49 (Done when): a trade's dictionary templates are offered for a work package of that
// trade and for no other, fill no value, and are labelled in both languages.

async function seed() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const wp: Record<string, string> = {};
  for (const [code, trade] of [
    ["CVC", "hvac"],
    ["CFO", "electrical_power"],
    ["PLB", "piping"],
  ] as const) {
    const r = await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: code,
      p_name: code,
      p_trade: trade,
    });
    if (r.error) throw r.error;
    wp[code] = r.data;
  }
  // One requirement of the HVAC package, proposed by hand without a quantity.
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  const passage = "La pression disponible de la centrale CTA-04 est d'au moins 400 Pa.";
  const fragment = await db
    .from("fragment")
    .select("id")
    .eq("document_id", cctp.documentId)
    .like("text", `%${passage}%`)
    .single();
  if (fragment.error) throw fragment.error;
  const version = await db.rpc("propose_requirement", {
    p_fragment_id: fragment.data.id,
    p_text: passage,
    p_passage: passage,
    p_origin: "human",
  });
  if (version.error) throw version.error;
  const requirement = await db
    .from("requirement_version")
    .select("requirement_id")
    .eq("id", version.data)
    .single();
  if (requirement.error) throw requirement.error;
  const set = await db.rpc("set_work_package", {
    p_table: "requirement",
    p_row_id: requirement.data.requirement_id,
    p_work_package_id: wp.CVC ?? "",
  });
  if (set.error) throw set.error;
  return { credentials: { email, password, secret }, projectId };
}

async function signIn(
  page: Page,
  locale: Locale,
  credentials: { email: string; password: string; secret: string },
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled();
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(credentials.email);
  await page.getByLabel(t("auth.password")).fill(credentials.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, credentials.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

for (const locale of ["en", "fr"] as const) {
  test(`trade dictionary templates (${locale})`, async ({ page }) => {
    test.setTimeout(90_000);
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
    const { credentials, projectId } = await seed();
    await signIn(page, locale, credentials);

    // A requirement of the HVAC package: the template fills kind, direction and unit, no value.
    await page.goto(`/projects/${projectId}/requirements`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("requirements.title"));
    const template = page.getByLabel(t("dictionary.template"));
    await expect(template).toBeVisible();
    await template.selectOption({ label: t("dictionary.requirements.available_pressure") });
    await expect(page.locator("#req-kind")).toHaveValue("pressure");
    await expect(page.locator("#req-comparator")).toHaveValue("ge");
    await expect(page.locator("#req-unit")).toHaveValue("Pa");
    await expect(page.locator("#req-threshold")).toHaveValue("");
    // A value typed for a pressure does not carry over to a sound level.
    await page.locator("#req-threshold").fill("123");
    await template.selectOption({ label: t("dictionary.requirements.sound_level_max") });
    await expect(page.locator("#req-kind")).toHaveValue("sound_level");
    await expect(page.locator("#req-comparator")).toHaveValue("le");
    await expect(page.locator("#req-threshold")).toHaveValue("");

    // The register: each package's own deliverable templates.
    await page.goto(`/projects/${projectId}/register?panel=add`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("register.title"));
    // Hydrated once the form's button is enabled: a choice made before would be lost.
    await expect(page.getByRole("button", { name: t("register.add.submit") })).toBeEnabled();
    const pkg = page.getByLabel(t("register.columns.workPackage"), { exact: true });
    await expect(page.getByLabel(t("dictionary.template"))).toHaveCount(0);
    await pkg.selectOption({ label: "CVC" });
    await page
      .getByLabel(t("dictionary.template"))
      .selectOption({ label: t("dictionary.deliverables.air_flow_note") });
    await expect(page.getByLabel(t("register.columns.title"), { exact: true })).toHaveValue(
      t("dictionary.deliverables.air_flow_note"),
    );
    await expect(page.getByLabel(t("register.columns.kind"), { exact: true })).toHaveValue(
      "calculation_note",
    );
    // A title the person typed is kept when another template is chosen.
    const title = page.getByLabel(t("register.columns.title"), { exact: true });
    await title.fill("Fabricated typed title");
    await page
      .getByLabel(t("dictionary.template"))
      .selectOption({ label: t("dictionary.deliverables.acoustic_note") });
    await expect(title).toHaveValue("Fabricated typed title");
    await pkg.selectOption({ label: "CFO" });
    const cfo = page.getByLabel(t("dictionary.template"));
    await expect(
      cfo.locator("option", { hasText: t("dictionary.deliverables.air_flow_note") }),
    ).toHaveCount(0);
    await cfo.selectOption({ label: t("dictionary.deliverables.single_line_diagrams") });
    await expect(page.getByLabel(t("register.columns.kind"), { exact: true })).toHaveValue(
      "drawing",
    );
    await expect(title).toHaveValue("Fabricated typed title");
    // Since R71 every trade has its dictionary: the piping package offers its own templates only.
    await pkg.selectOption({ label: "PLB" });
    const plb = page.getByLabel(t("dictionary.template"));
    await expect(
      plb.locator("option", { hasText: t("dictionary.deliverables.single_line_diagrams") }),
    ).toHaveCount(0);
    await plb.selectOption({ label: t("dictionary.deliverables.hydraulic_note") });
    await expect(page.getByLabel(t("register.columns.kind"), { exact: true })).toHaveValue(
      "calculation_note",
    );
    await expect(title).toHaveValue("Fabricated typed title");
  });
}
