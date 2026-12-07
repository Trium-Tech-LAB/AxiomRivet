import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { translatePlural } from "../../src/i18n";
import { en } from "../../src/i18n/en";
import { DRAWING_FIXTURE } from "../fixtures/drawing";
import { CCTP_NUMBERED } from "../fixtures/expected";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));
const fragmentCount = CCTP_NUMBERED.sections.reduce((n, s) => n + s.segments.length, 0);

async function project(page: Page) {
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.auth.email).fill(`e2e-${randomUUID()}@example.test`);
  await page.getByLabel(en.auth.password).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: en.auth.signUp }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.projects.title);
  await page.getByLabel(en.projects.name).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: en.projects.create }).click();
  await page.getByLabel(en.specification.file).setInputFiles(fixture(CCTP_NUMBERED.file));
  await page.getByRole("button", { name: en.specification.import, exact: true }).click();
  await expect(
    page.getByRole("status").filter({
      hasText: translatePlural("en", "specification.imported", fragmentCount),
    }),
  ).toBeVisible();
  await page.getByLabel(en.comments.file).setInputFiles(fixture(DRAWING_FIXTURE.file));
  await page.getByRole("button", { name: en.comments.import }).click();
  await expect(page.getByRole("heading", { level: 3, name: DRAWING_FIXTURE.file })).toBeVisible();
}

test("the review screen shows the drawing zone a callout points at, with the words read", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await project(page);
  await expandMenu(page, { name: en.review.open, exact: true });
  await page.getByRole("link", { name: en.review.open, exact: true }).click();
  const count = DRAWING_FIXTURE.remarks.length;
  await page
    .getByRole("button", { name: translatePlural("en", "review.assess", count), exact: true })
    .click();
  const list = page.getByRole("navigation", { name: en.review.listLabel });
  await expect(list.getByText(en.review.status.notAssessed)).toHaveCount(0, { timeout: 60_000 });
  const first = DRAWING_FIXTURE.remarks[0];
  if (!first) throw new Error("fixture has no remark");
  await list.getByRole("listitem").filter({ hasText: first.text }).click();
  const zone = page.getByTestId("drawing-zone");
  await expect(zone).toBeVisible();
  await expect(zone).toContainText(en.review.drawing.caption);
  for (const word of first.words)
    await expect(page.getByTestId("drawing-words")).toContainText(word);
  await expect(zone.locator("canvas")).toBeVisible();
});
