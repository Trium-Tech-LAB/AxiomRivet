import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { newUser } from "../db/helpers";
import { must, newEntry } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R39: the project's delays, a needed-by date and a prerequisite, entered on the screen, place
// the documents by criteria 2 and 3 of the ranking. Fabricated codes only.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type User = Awaited<ReturnType<typeof newUser>>;

async function signIn(page: Page, locale: Locale, c: Messages, who: User) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.language.label).selectOption(locale);
  await expect(page.getByLabel(c.language.label)).toBeEnabled();
  await page.getByLabel(c.auth.email).fill(who.email);
  await page.getByLabel(c.auth.password).fill(who.password);
  await page.getByRole("button", { name: c.auth.signIn, exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.projects.title);
}

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`ranking: delays, needed-by date and a prerequisite (${locale})`, async ({ page }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);
    const owner = await newUser();
    const projectId = (
      await must(owner.db.from("project").insert({ name: "Ranking" }).select("id").single())
    ).id;
    const create = (code: string, trade: "hvac" | "electrical_power") =>
      must(
        owner.db.rpc("create_work_package", {
          p_project_id: projectId,
          p_code: code,
          p_name: code,
          p_trade: trade,
        }),
      );
    const cvc = await create("07", "hvac");
    const elec = await create("12", "electrical_power");
    const a = await newEntry(owner.db, projectId, "07-PLN-A", { work_package_id: cvc });
    const b = await newEntry(owner.db, projectId, "12-PLN-B", { work_package_id: elec });
    await newEntry(owner.db, projectId, "07-PLN-C", { work_package_id: cvc });
    await signIn(page, locale, c, owner);

    // The project's delays.
    await page.goto(`/projects/${projectId}/register`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    const calibration = page.getByTestId("calibration");
    await calibration.locator("summary").click();
    await expect(calibration.locator("summary")).toContainText(c.register.calibration.indicative);
    const durations = page.getByTestId("durations");
    await durations.getByLabel(c.register.durations_.client_review).fill("14");
    await durations.getByLabel(c.register.durations_.resubmission_margin).fill("7");
    await durations.getByRole("button", { name: c.register.durations_.save }).click();
    await expect(durations.getByTestId("entered")).toContainText(
      `${c.register.durations.client_review}: ${t("register.calibration.days", { value: 14 })}`,
    );

    // C is needed on site on 2027-03-22: its latest date to send is three weeks before.
    const c7 = page.getByTestId("entry-07-PLN-C");
    await c7.getByRole("link").first().click();
    const steering = page.getByTestId("steering");
    await steering.getByLabel(c.register.steering.neededBy, { exact: true }).fill("2027-03-22");
    await steering.getByRole("button", { name: c.register.steering.save }).click();
    await expect(steering.getByTestId("latest-submit")).toHaveText(
      t("register.steering.latest", { date: "2027-03-01" }),
    );

    // B (package 12) waits on A.
    await page.goto(`/projects/${projectId}/register?entry=${b}`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await steering.getByLabel(c.register.steering.add).selectOption(a);
    await steering.getByRole("button", { name: c.register.steering.addButton }).click();
    await expect(steering.getByTestId("waits-on")).toContainText("07-PLN-A");

    // The ranking: A blocks B, then C by its latest date, then B by its code.
    const placed = (code: string) => page.getByTestId(`entry-${code}`).getByTestId("placed-by");
    await expect(placed("07-PLN-A")).toHaveText(t("register.criteria.c2", { value: 1 }));
    await expect(placed("07-PLN-C")).toHaveText(
      t("register.criteria.c3", {
        value: "2027-03-01",
        needed: "2027-03-22",
        review: 14,
        reviewLevel: c.register.calibration.levels.entered,
        margin: 7,
        marginLevel: c.register.calibration.levels.entered,
      }),
    );
    await expect(placed("12-PLN-B")).toHaveText(t("register.criteria.c5", { value: "12-PLN-B" }));
    const order = await page
      .locator('[data-testid^="entry-"]')
      .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-testid")));
    expect(order.slice(0, 3)).toEqual(["entry-07-PLN-A", "entry-07-PLN-C", "entry-12-PLN-B"]);

    // No history yet: the calculation notes of package 07 take the value entered, which a
    // person overrides for them, with a reason; C's latest date to send follows.
    await calibration.locator("summary").click();
    await calibration.getByLabel(c.register.calibration.workPackage).selectOption({ label: "07" });
    await calibration
      .getByRole("button", {
        name: `${c.register.kinds.calculation_note}, ${c.register.durations.client_review}`,
      })
      .click();
    const basis = calibration.getByTestId("basis");
    await expect(basis).toContainText(t("register.calibration.basis.entered", { m: 5, scope: 0 }));
    await basis.getByLabel(c.register.calibration.overrideDays).fill("20");
    await basis.getByLabel(c.register.calibration.reason).fill("Client review board monthly");
    await basis.getByRole("button", { name: c.register.calibration.override }).click();
    await expect(basis).toContainText("Client review board monthly");
    await expect(placed("07-PLN-C")).toHaveText(
      t("register.criteria.c3", {
        value: "2027-02-23",
        needed: "2027-03-22",
        review: 20,
        reviewLevel: c.register.calibration.levels.override,
        margin: 7,
        marginLevel: c.register.calibration.levels.entered,
      }),
    );

    // A shows what waits on it.
    await page.goto(`/projects/${projectId}/register?entry=${a}`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await expect(steering.getByTestId("waited-by")).toContainText("12-PLN-B");
    await expect(steering.getByTestId("waiting-counts")).toHaveText(
      t("register.steering.counts", { open: 1, recorded: 1 }),
    );
  });
}
