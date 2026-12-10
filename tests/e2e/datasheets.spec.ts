import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { importSpecificationFile } from "../../src/lib/specification/import.server";
import { datasheet, file, writeRequirement } from "../db/datasheet-setup";
import { newUser } from "../db/helpers";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R22 (Done when): in both languages, a datasheet compared with the contract on its screen:
// labelled not validated, a planted gap flagged, feedback on the row, and the pair made a check.

async function seed() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const package_ = async (code: string, trade: "hvac" | "smoke_control") => {
    const r = await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: code,
      p_name: code,
      p_trade: trade,
    });
    if (r.error) throw r.error;
    return r.data;
  };
  const wp = { CVC: await package_("CVC", "hvac"), DES: await package_("DES", "smoke_control") };
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  for (const key of ["R01", "R03", "R05", "R08"])
    await writeRequirement(db, cctp.documentId, key, wp);
  await datasheet(db, projectId, "FT-CVC-CTA-01", wp.CVC, "datasheet-cta-01.docx");
  const deliverable = await db.rpc("create_deliverable", {
    p_project_id: projectId,
    p_title: "Note CTA",
  });
  if (deliverable.error) throw deliverable.error;
  const set = await db.rpc("set_work_package", {
    p_table: "deliverable",
    p_row_id: deliverable.data,
    p_work_package_id: wp.CVC,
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
  test(`datasheet compared with the contract (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seed();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("datasheets.open") });
    await page.getByRole("link", { name: t("datasheets.open") }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("datasheets.title"));
    await expect(page.getByText(t("datasheets.notCompared"))).toBeVisible();

    await page.getByRole("button", { name: t("datasheets.run") }).click();
    const comparison = page.getByTestId("datasheet-comparison");
    await expect(comparison.getByTestId("datasheet-indicative")).toContainText(
      t("validation.featureIndicative"),
    );
    // The planted gap of the flow: 3 000 m³/h stated against at least 3 200 m³/h.
    const flow = comparison
      .getByTestId("datasheet-row")
      .filter({ hasText: "Débit d'air soufflé nominal de la centrale : 3 000 m³/h." });
    await expect(flow.getByText(t("datasheets.flags.gap"), { exact: true })).toBeVisible();
    await expect(
      flow.getByText(
        "Le débit d'air neuf soufflé par la centrale CTA-01 est d'au moins 3 200 m³/h.",
      ),
    ).toBeVisible();
    // Each side of the pair opens the source viewer (audit of 1.2: plain text before).
    const viewer = page.getByRole("complementary", { name: t("source.title") });
    await flow
      .getByRole("button", { name: t("source.open") })
      .first()
      .click();
    await expect(viewer).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(
      comparison.getByRole("region", { name: t("datasheets.noRequirement") }),
    ).toBeVisible();

    await flow.getByRole("button", { name: t("datasheets.check.open") }).click();
    await flow.getByRole("button", { name: t("datasheets.check.submit") }).click();
    await expect(flow.getByText(t("datasheets.check.done"))).toBeVisible();

    await flow.getByRole("button", { name: t("feedback.button") }).click();
    await flow.getByLabel(t("feedback.categories.wrong")).check();
    await flow.getByRole("button", { name: t("feedback.send") }).click();
    await expect(flow.getByText(t("feedback.sent"))).toBeVisible();
  });
}

// R28 (Done when): a smoke damper of the smoke control package shows possible gaps only; its value
// within its requirement is counted as not shown, never displayed (fire safety exception).
async function seedSmokeDamper(packageOfDamper: "CVC" | "DES" = "DES") {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const wp: { CVC: string; DES: string } = { CVC: "", DES: "" };
  for (const [code, trade] of [
    ["CVC", "hvac"],
    ["DES", "smoke_control"],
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
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  // In the HVAC package, the damper's requirements are written in that package too.
  const into = packageOfDamper === "CVC" ? { CVC: wp.CVC, DES: wp.CVC } : wp;
  for (const key of ["R31", "R32", "R33", "R34"])
    await writeRequirement(db, cctp.documentId, key, into);
  await datasheet(
    db,
    projectId,
    `FT-${packageOfDamper}-VDS-01`,
    wp[packageOfDamper],
    "datasheet-vds-01.docx",
  );
  return { credentials: { email, password, secret }, projectId };
}

for (const locale of ["en", "fr"] as const) {
  test(`smoke damper datasheet shows possible gaps only (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seedSmokeDamper();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}/datasheets`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("datasheets.title"));
    // R27: the one-line fire safety statement, the full statement one action away.
    const statement = page.getByTestId("fire-safety");
    await expect(statement).toContainText(t("checks.fireSafetyLine"));
    await expect(statement.getByText(t("validation.fireSafety"))).toBeHidden();
    await statement.getByText(t("checks.fireSafetyMore")).click();
    await expect(statement.getByText(t("validation.fireSafety"))).toBeVisible();
    await page.getByRole("button", { name: t("datasheets.run") }).click();
    const comparison = page.getByTestId("datasheet-comparison");
    await expect(comparison.getByTestId("datasheet-indicative")).toContainText(
      t("validation.featureIndicative"),
    );
    // The planted gap: 0,36 m² stated against at least 0,40 m².
    const area = comparison
      .getByTestId("datasheet-row")
      .filter({ hasText: "Section libre de passage du volet : 0,36 m²." });
    await expect(area.getByText(t("datasheets.flags.gap"), { exact: true })).toBeVisible();
    // The actuator's 10 W, within its 15 W, is counted and never displayed.
    await expect(comparison.getByRole("note")).toHaveText(t("datasheets.hidden", { count: 1 }));
    await expect(comparison.getByText("Puissance du servomoteur")).toHaveCount(0);
    await expect(comparison.getByText(t("datasheets.flags.within"), { exact: true })).toHaveCount(
      0,
    );
  });
}

// R28, maintainer's decision (2026-12-05): a fire or smoke damper in an HVAC package follows the
// fire safety exception too, read from its terms; a person may mark it otherwise, and back.
for (const locale of ["en", "fr"] as const) {
  test(`damper datasheet of an HVAC package shows possible gaps only, unless marked otherwise (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seedSmokeDamper("CVC");
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}/datasheets`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("datasheets.title"));
    await expect(page.getByRole("button", { name: t("datasheets.run") })).toBeEnabled();
    await expect(page.getByTestId("fire-safety-reason")).toHaveText(
      t("datasheets.fireSafety.reasons.term"),
    );
    await expect(page.getByTestId("fire-safety")).toContainText(t("checks.fireSafetyLine"));
    await page.getByRole("button", { name: t("datasheets.run") }).click();
    const comparison = page.getByTestId("datasheet-comparison");
    await expect(comparison.getByRole("note")).toHaveText(t("datasheets.hidden", { count: 1 }));
    await expect(comparison.getByText(t("datasheets.flags.within"), { exact: true })).toHaveCount(
      0,
    );

    // A person marks it as no damper: the value within its bound is shown, labelled to confirm.
    const marking = page.getByLabel(t("datasheets.fireSafety.marking"));
    await marking.selectOption({ label: t("datasheets.fireSafety.choices.no") });
    await expect(page.getByTestId("fire-safety-reason")).toHaveText(
      t("datasheets.fireSafety.reasons.none"),
    );
    await expect(page.getByTestId("fire-safety")).toHaveCount(0);
    await expect(comparison.getByRole("note")).toHaveCount(0);
    await expect(comparison.getByText(t("datasheets.flags.within"), { exact: true })).toHaveCount(
      1,
    );

    // Given back to the reading of its terms: possible gaps only again.
    await marking.selectOption({ label: t("datasheets.fireSafety.choices.auto") });
    await expect(page.getByTestId("fire-safety-reason")).toHaveText(
      t("datasheets.fireSafety.reasons.term"),
    );
    await expect(comparison.getByRole("note")).toHaveText(t("datasheets.hidden", { count: 1 }));
  });
}

// R55: a switchboard datasheet of the electrical power package, compared on its screen: the
// breaking capacity in kA flagged against the contract's minimum, the delivery time "3 a 4
// semaines" and the upstream power in MVA never read as values.
async function seedSwitchboard() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const r = await db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "CFO",
    p_name: "CFO",
    p_trade: "electrical_power",
  });
  if (r.error) throw r.error;
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp-cfo.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  for (const key of ["R37", "R38", "R39", "R40"])
    await writeRequirement(db, cctp.documentId, key, { CFO: r.data });
  await datasheet(db, projectId, "FT-CFO-TGBT-01", r.data, "datasheet-tgbt-01.docx");
  return { credentials: { email, password, secret }, projectId };
}

for (const locale of ["en", "fr"] as const) {
  test(`switchboard datasheet compared in kA and kVA (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
    const { credentials, projectId } = await seedSwitchboard();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("datasheets.open") });
    await page.getByRole("link", { name: t("datasheets.open") }).click();
    await page.getByRole("button", { name: t("datasheets.run") }).click();
    const comparison = page.getByTestId("datasheet-comparison");
    await expect(comparison.getByTestId("datasheet-indicative")).toContainText(
      t("validation.featureIndicative"),
    );
    const rows = comparison.getByTestId("datasheet-row");
    const breaking = rows.filter({
      hasText: "Pouvoir de coupure des disjoncteurs de tête du tableau : 15 kA.",
    });
    await expect(breaking.getByText(t("datasheets.flags.gap"), { exact: true })).toBeVisible();
    const power = rows.filter({ hasText: "Puissance apparente admissible du tableau : 400 kVA." });
    await expect(power.getByText(t("datasheets.flags.within"), { exact: true })).toBeVisible();
    await expect(rows.filter({ hasText: "3 a 4 semaines" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "MVA" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "2 A 3 JOURS" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "2 MW" })).toHaveCount(0);
  });
}

// R62: a fire alarm control panel's datasheet of the low-current package, compared on its screen:
// the battery in Ah, the autonomy written "48h" and the alarm module's battery in mAh flagged
// against the contract's minimums, the alarm autonomy within its bound (0,5 h against 30 min)
// counted and not shown (fire alarm equipment is fire safety), and no decoy read as a value.
async function seedPanel() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const r = await db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "CFA",
    p_name: "CFA",
    p_trade: "low_current",
  });
  if (r.error) throw r.error;
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp-cfa.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  for (const key of ["R44", "R45", "R46", "R47", "R48", "R49"])
    await writeRequirement(db, cctp.documentId, key, { CFA: r.data });
  await datasheet(db, projectId, "FT-CFA-ECS-01", r.data, "datasheet-ecs-01.docx");
  return { credentials: { email, password, secret }, projectId };
}

for (const locale of ["en", "fr"] as const) {
  test(`fire alarm panel datasheet compared in Ah, mAh, h and min (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seedPanel();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("datasheets.open") });
    await page.getByRole("link", { name: t("datasheets.open") }).click();
    await expect(page.getByTestId("fire-safety-reason")).toHaveText(
      t("datasheets.fireSafety.reasons.term"),
    );
    await page.getByRole("button", { name: t("datasheets.run") }).click();
    const comparison = page.getByTestId("datasheet-comparison");
    await expect(comparison.getByTestId("datasheet-indicative")).toContainText(
      t("validation.featureIndicative"),
    );
    const rows = comparison.getByTestId("datasheet-row");
    const gap = (text: string) =>
      expect(
        rows.filter({ hasText: text }).getByText(t("datasheets.flags.gap"), { exact: true }),
      ).toBeVisible();
    await gap("Capacité nominale de la batterie de l'équipement : 12 Ah.");
    await gap("Autonomie en veille sur batterie : 48h.");
    await gap("Capacité de la batterie du module de report d'alarme : 1800 mAh.");
    // The alarm autonomy within its bound, 0,5 h against at least 30 min, is counted, not shown.
    await expect(comparison.getByRole("note")).toHaveText(t("datasheets.hidden", { count: 1 }));
    await expect(rows.filter({ hasText: "Autonomie en alarme" })).toHaveCount(0);
    await expect(comparison.getByText(t("datasheets.flags.within"), { exact: true })).toHaveCount(
      0,
    );
    // The decoys are never read as values.
    for (const decoy of ["2 x 17 Ah", "2 x 12 V 17 Ah", "min. 24 h", "14 h 30", "1 h 30 min"])
      await expect(rows.filter({ hasText: decoy })).toHaveCount(0);
  });
}

// R69: a sprinkler head's datasheet of the sprinkler package, compared on its screen: the K factor
// and the maximum service pressure in millibars flagged against the contract's minimums, the
// minimum operating pressure within its bound (500 mbar against at most 0,5 bar) counted and not
// shown (a sprinkler package is fire safety), and no decoy read as a value.
async function seedSprinkler() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const r = await db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "SPK",
    p_name: "SPK",
    p_trade: "sprinkler",
  });
  if (r.error) throw r.error;
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp-spk.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  for (const key of ["R54", "R55", "R56", "R57"])
    await writeRequirement(db, cctp.documentId, key, { SPK: r.data });
  await datasheet(db, projectId, "FT-SPK-SPK-01", r.data, "datasheet-spk-01.docx");
  return { credentials: { email, password, secret }, projectId };
}

for (const locale of ["en", "fr"] as const) {
  test(`sprinkler head datasheet compared in l/min/bar0.5 and mbar (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seedSprinkler();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("datasheets.open") });
    await page.getByRole("link", { name: t("datasheets.open") }).click();
    await expect(page.getByTestId("fire-safety-reason")).toHaveText(
      t("datasheets.fireSafety.reasons.package"),
    );
    await page.getByRole("button", { name: t("datasheets.run") }).click();
    const comparison = page.getByTestId("datasheet-comparison");
    await expect(comparison.getByTestId("datasheet-indicative")).toContainText(
      t("validation.featureIndicative"),
    );
    const rows = comparison.getByTestId("datasheet-row");
    const gap = (text: string) =>
      expect(
        rows.filter({ hasText: text }).getByText(t("datasheets.flags.gap"), { exact: true }),
      ).toBeVisible();
    await gap("Facteur K nominal du sprinkler : 80 l/min/bar0.5.");
    await gap("Pression de service maximale du sprinkler : 10 000 mbar.");
    // The minimum operating pressure within its bound, 500 mbar against at most 0,5 bar, is
    // counted, not shown.
    await expect(comparison.getByRole("note")).toBeVisible();
    await expect(rows.filter({ hasText: "Pression minimale de fonctionnement" })).toHaveCount(0);
    await expect(comparison.getByText(t("datasheets.flags.within"), { exact: true })).toHaveCount(
      0,
    );
    // The decoys are never read as values.
    for (const decoy of ["gpm/psi^0.5", "barrettes", "min. 0,35 bar"])
      await expect(rows.filter({ hasText: decoy })).toHaveCount(0);
  });
}

// R78: a circulating pump's datasheet of the piping package, compared on its screen: the absorbed
// power in watts flagged against the contract's maximum in kilowatts, the head in kPa flagged
// against its minimum in metres of water column, the flow in l/s within its bound against m3/h and
// shown (piping is not fire safety, nothing is counted as hidden), the head "12 m CE" beside a pump
// speed read as a head, and no decoy read as a value.
async function seedPiping() {
  const { db, email, password, secret } = await newUser();
  const project = await db
    .from("project")
    .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
    .select()
    .single();
  if (project.error) throw project.error;
  const projectId = project.data.id;
  const r = await db.rpc("create_work_package", {
    p_project_id: projectId,
    p_code: "PIP",
    p_name: "PIP",
    p_trade: "piping",
  });
  if (r.error) throw r.error;
  const cctp = await importSpecificationFile(db, projectId, file("datasheet-cctp-pip.docx"));
  if (!cctp.ok) throw new Error(cctp.error);
  for (const key of ["R64", "R65", "R66"])
    await writeRequirement(db, cctp.documentId, key, { PIP: r.data });
  await datasheet(db, projectId, "FT-PIP-CIR-01", r.data, "datasheet-cir-01.docx");
  return { credentials: { email, password, secret }, projectId };
}

for (const locale of ["en", "fr"] as const) {
  test(`circulating pump datasheet compared in kPa, mCE, W and l/s (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seedPiping();
    await signIn(page, locale, credentials);
    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("datasheets.open") });
    await page.getByRole("link", { name: t("datasheets.open") }).click();
    // Piping is not fire safety: the screen says that no fire safety term was found.
    await expect(page.getByTestId("fire-safety-reason")).toHaveText(
      t("datasheets.fireSafety.reasons.none"),
    );
    await page.getByRole("button", { name: t("datasheets.run") }).click();
    const comparison = page.getByTestId("datasheet-comparison");
    await expect(comparison.getByTestId("datasheet-indicative")).toContainText(
      t("validation.featureIndicative"),
    );
    const rows = comparison.getByTestId("datasheet-row");
    const flagged = (text: string, flag: "gap" | "within") =>
      expect(
        rows.filter({ hasText: text }).getByText(t(`datasheets.flags.${flag}`), { exact: true }),
      ).toBeVisible();
    // 85 kPa against at least 9 mCE (88.26 kPa) and 900 W against at most 0,75 kW: gaps across
    // units.
    await flagged("Hauteur manométrique au point de fonctionnement : 85 kPa.", "gap");
    await flagged("Puissance électrique absorbée : 900 W.", "gap");
    // 4 l/s (14.4 m3/h) against at least 12 m3/h is within its bound: shown, not counted as hidden.
    await flagged("Débit nominal du circulateur : 4 l/s.", "within");
    await expect(comparison.getByRole("note")).toHaveCount(0);
    // The head beside a pump speed is listed with its own unit; the speed is not a value.
    await expect(rows.filter({ hasText: "12 m CE à 1 450 min-1" })).toBeVisible();
    // The decoys are never read as values: a mega prefix, a multiplier, a unit inside a word.
    for (const decoy of ["14 MCE", "2 x 4 l/s", "6 barres"])
      await expect(rows.filter({ hasText: decoy })).toHaveCount(0);
  });
}
