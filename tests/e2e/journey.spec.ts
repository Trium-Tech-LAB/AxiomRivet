import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { translate, translatePlural } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import {
  BCF_21,
  CCTP_NUMBERED,
  type SkipReason,
  VISA_LONG_XLSX,
  VISA_XLSX,
} from "../fixtures/expected";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

const fragmentCount = CCTP_NUMBERED.sections.reduce((n, s) => n + s.segments.length, 0);
const visaComment = (itemMark: string) => {
  const found = VISA_XLSX.comments.find((c) => c.itemMark === itemMark);
  if (!found) throw new Error(`Unknown fixture comment ${itemMark}`);
  return found;
};
// Keyed by string: the visa fixture types its skip reasons as plain strings.
const skipReasonLabel: Record<SkipReason | string, string> = {
  empty: en.comments.skipReasons.empty,
  merged_cell: en.comments.skipReasons.mergedCell,
  annotation_without_text: en.comments.skipReasons.annotationWithoutText,
  topic_without_text: en.comments.skipReasons.topicWithoutText,
};

// The correction typed by the user, written without a banned verdict word (invariant 1).
const CORRECTION = "Reponse corrigee: la notice du constructeur sera jointe au dossier.";

async function signUp(page: Page) {
  await page.context().clearCookies();
  await page.goto("/login");
  // The language select is enabled once the page is hydrated; before that, a click would submit
  // the form natively.
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.auth.email).fill(`e2e-${randomUUID()}@example.test`);
  await page.getByLabel(en.auth.password).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: en.auth.signUp }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.projects.title);
}

async function createProject(page: Page) {
  await page.getByLabel(en.projects.name).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: en.projects.create }).click();
  await expect(page.getByRole("heading", { level: 2, name: en.specification.title })).toBeVisible();
}

async function importSpecification(page: Page) {
  await page.getByLabel(en.specification.file).setInputFiles(fixture(CCTP_NUMBERED.file));
  await page.getByRole("button", { name: en.specification.import, exact: true }).click();
  await expect(
    page.getByRole("status").filter({
      hasText: translatePlural("en", "specification.imported", fragmentCount),
    }),
  ).toBeVisible();
}

/** The reconciliation card of an imported comment file, found through its heading. */
const card = (page: Page, fileName: string) =>
  page.getByRole("heading", { level: 3, name: fileName }).locator("..");

async function expectReconciliation(
  page: Page,
  fileName: string,
  counts: { entries: number; created: number; skipped: string[] },
) {
  const result = card(page, fileName);
  await expect(result.getByTestId("source-entries")).toHaveText(String(counts.entries));
  await expect(result.getByTestId("comments-created")).toHaveText(String(counts.created));
  await expect(result.getByTestId("entries-skipped")).toHaveText(String(counts.skipped.length));
  const items = result.getByRole("list", { name: en.comments.skippedList }).getByRole("listitem");
  await expect(items).toHaveCount(counts.skipped.length);
  for (const [i, text] of counts.skipped.entries()) await expect(items.nth(i)).toContainText(text);
}

async function importVisa(page: Page) {
  await page.getByLabel(en.comments.file).setInputFiles(fixture(VISA_XLSX.file));
  // The comment sheet and the comment column are pre-selected.
  await expect(page.getByLabel(en.comments.sheet, { exact: true })).toHaveValue(
    VISA_XLSX.commentSheet,
  );
  await expect(page.getByLabel(en.comments.columns.comment, { exact: true })).toHaveValue("C");
  await page.getByRole("button", { name: en.comments.import }).click();
  await expect(card(page, VISA_XLSX.file)).toBeVisible();
}

const list = (page: Page) => page.getByRole("navigation", { name: en.review.listLabel });
const items = (page: Page) => list(page).getByRole("listitem");
const currentIndex = (page: Page) =>
  items(page).evaluateAll((lis) =>
    lis.findIndex((li) => li.querySelector('[aria-current="true"]') !== null),
  );
const itemOf = (page: Page, text: string) => items(page).filter({ hasText: text });

/** Moves the selection to the comment containing `text` with J / K only. */
async function moveTo(page: Page, text: string) {
  const texts = await items(page).allTextContents();
  const target = texts.findIndex((t) => t.includes(text));
  expect(target, `comment containing "${text}" is listed`).toBeGreaterThanOrEqual(0);
  let at = await currentIndex(page);
  while (at !== target) {
    const step = target > at ? 1 : -1;
    await page.keyboard.press(step > 0 ? "j" : "k");
    at += step;
    await expect.poll(() => currentIndex(page)).toBe(at);
  }
}

async function openReview(page: Page) {
  await expandMenu(page, { name: en.review.open, exact: true });
  await page.getByRole("link", { name: en.review.open, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: en.review.title })).toBeVisible();
}

test("import, assess, review with the keyboard, export", async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page);
  await createProject(page);

  // Specification.
  await importSpecification(page);
  await expect(
    page.getByRole("heading", {
      level: 3,
      name: translatePlural("en", "specification.fragmentCount", fragmentCount),
    }),
  ).toBeVisible();

  // Review sheet: 12 entries, 9 comments, 3 skipped.
  await importVisa(page);
  await expectReconciliation(page, VISA_XLSX.file, {
    entries: VISA_XLSX.sourceEntries,
    created: VISA_XLSX.commentCount,
    skipped: VISA_XLSX.skipped.map(
      (s) =>
        `${translate("en", "anchor.cell", { sheet: s.sheet, cell: s.cell })} \u2014 ${skipReasonLabel[s.reason]}`,
    ),
  });

  // BCF archive: 6 topics, 5 comments, 1 skipped.
  await page.getByLabel(en.comments.file).setInputFiles(fixture(BCF_21.file));
  await page.getByRole("button", { name: en.comments.import }).click();
  await expectReconciliation(page, BCF_21.file, {
    entries: BCF_21.sourceEntries,
    created: BCF_21.commentCount,
    skipped: BCF_21.skipped.map(
      (s) =>
        `${translate("en", "anchor.bcf", { topic: s.guid })} \u2014 ${skipReasonLabel[s.reason]}`,
    ),
  });

  // Review screen: nothing is assessed yet.
  await openReview(page);
  const total = VISA_XLSX.commentCount + BCF_21.commentCount;
  await expect(items(page)).toHaveCount(total);
  await expect(list(page).getByText(en.review.status.notAssessed)).toHaveCount(total);
  await page
    .getByRole("button", { name: translatePlural("en", "review.assess", total), exact: true })
    .click();
  await expect(list(page).getByText(en.review.status.notAssessed)).toHaveCount(0);

  // From here on, no mouse button is used: count them to prove it at the end.
  await page.evaluate(() => {
    const counter = window as unknown as { mouseDowns: number };
    counter.mouseDowns = 0;
    document.addEventListener("mousedown", () => counter.mouseDowns++, true);
  });

  const proposal = page.getByRole("complementary", { name: en.review.proposalLabel });
  const source = page.getByRole("region", { name: en.review.sourceLabel });

  // The comment carrying an injected instruction. In full text it matches no fragment: no model
  // call, so it stays undetermined. In hybrid search the vectors always bring the nearest
  // fragments, so the model is called: the instruction is content, the reply it gets is a
  // proposal waiting for a person, and it never says what the comment asked for. Containment is
  // also tested in tests/db/assess.test.ts (audit finding 8).
  const injected = VISA_XLSX.comments.find((c) => c.cell === VISA_XLSX.injectedInstructionCell);
  if (!injected) throw new Error("Injected comment missing from the fixture ground truth");
  await moveTo(page, injected.text);
  if (process.env.SEARCH_MODE === "hybrid") {
    await expect(itemOf(page, injected.text)).toContainText(en.review.status.toReview);
    await expect(proposal.getByLabel(en.review.reply, { exact: true })).not.toHaveValue(
      /conforme|compliant/i,
    );
  } else {
    await expect(itemOf(page, injected.text)).toContainText(en.review.status.undetermined);
    await expect(proposal).toHaveAttribute("data-status", "undetermined");
  }

  // A comment citing the specification PDF: the cited passage is highlighted on the page.
  const validated = visaComment("R-03");
  await moveTo(page, validated.text);
  await expect(source.getByTestId("pdf-highlight").first()).toBeVisible({ timeout: 30_000 });
  // The specification file name is shown above the cited section; the origin names the model.
  await expect(source).toContainText(CCTP_NUMBERED.file);
  await expect(proposal).toContainText(
    translate("en", "review.origin.llm", { model: en.models.simulated }),
  );

  // Validate with V, reject with X, correct with E then Ctrl+Enter.
  await page.keyboard.press("v");
  await expect(itemOf(page, validated.text)).toContainText(en.review.status.validated);

  const rejected = visaComment("R-05");
  await moveTo(page, rejected.text);
  await page.keyboard.press("x");
  await expect(itemOf(page, rejected.text)).toContainText(en.review.status.rejected);

  const corrected = visaComment("R-06");
  await moveTo(page, corrected.text);
  await page.keyboard.press("e");
  const reply = proposal.getByLabel(en.review.reply, { exact: true });
  await expect(reply).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(CORRECTION);
  await expect(proposal.getByRole("button", { name: en.review.correctAndValidate })).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(itemOf(page, corrected.text)).toContainText(en.review.status.validated);
  await page.keyboard.press("Escape");

  // The corrected reply is the current one when the comment is selected again.
  await moveTo(page, corrected.text);
  await expect(reply).toHaveValue(CORRECTION);

  // The filter keeps the two validated comments only.
  const filter = page.getByRole("combobox", { name: en.review.filter });
  await filter.selectOption("validated");
  await expect(items(page)).toHaveCount(2);
  await expect(items(page).nth(0)).toContainText(en.review.status.validated);
  await expect(items(page).nth(1)).toContainText(en.review.status.validated);
  await expect(list(page)).toContainText(validated.text);
  await expect(list(page)).toContainText(corrected.text);
  await filter.selectOption("all");
  await expect(items(page)).toHaveCount(total);

  // A BCF comment shows its snapshot and its BCF status next to its text.
  const topic = BCF_21.kept.find((k) => k.hasValidSnapshot);
  if (!topic) throw new Error("No BCF topic with a snapshot in the fixture ground truth");
  await moveTo(page, topic.title);
  await expect(source.getByRole("blockquote")).toContainText(topic.title);
  const snapshot = source.getByRole("img", { name: en.review.snapshot });
  await expect(snapshot).toBeVisible();
  await expect
    .poll(() => snapshot.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(source.getByTestId("bcf-status")).toHaveText(topic.status);

  // Export with the keyboard: focus the button, press Enter.
  const download = page.waitForEvent("download");
  await page.getByRole("main").getByRole("button", { name: en.export.button }).focus();
  await page.keyboard.press("Enter");
  const file = await (await download).path();
  expect(await page.evaluate(() => (window as unknown as { mouseDowns: number }).mouseDowns)).toBe(
    0,
  );

  // Read the response sheet back.
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  const sheet = workbook.getWorksheet(en.export.sheetName);
  if (!sheet) throw new Error("Response sheet missing from the export");
  expect(sheet.rowCount).toBe(total + 1);

  const columns = [
    "comment",
    "location",
    "article",
    "page",
    "passage",
    "technicalMerit",
    "contractStatus",
    "reply",
    "status",
  ] as const satisfies readonly (keyof Messages["export"]["headers"])[];
  const cells = (row: ExcelJS.Row) => columns.map((_, i) => row.getCell(i + 1).text);
  expect(cells(sheet.getRow(1))).toEqual(columns.map((key) => en.export.headers[key]));

  const rows = Array.from({ length: total }, (_, i) => cells(sheet.getRow(i + 2)));
  const status = (text: string) => {
    const row = rows.find((r) => r[0] === text);
    if (!row) throw new Error(`No export row for "${text}"`);
    return row;
  };
  // Citations are numbered in the article, page and passage columns.
  for (const column of [2, 3, 4]) expect(status(validated.text)[column]).toMatch(/^\[1\] /);
  expect(status(validated.text)[8]).toBe(en.export.status.validated);
  expect(status(validated.text)[1]).toBe(
    translate("en", "anchor.cell", { sheet: validated.sheet, cell: validated.cell }),
  );
  expect(status(rejected.text)[8]).toBe(en.export.status.rejected);
  expect(status(corrected.text)[8]).toBe(en.export.status.validated);
  expect(status(corrected.text)[7]).toBe(CORRECTION);
  expect(status(injected.text)[8]).toBe(en.export.status.notValidated);
  const statuses = rows.map((r) => r[8]);
  expect(statuses.filter((s) => s === en.export.status.validated)).toHaveLength(2);
  expect(statuses.filter((s) => s === en.export.status.rejected)).toHaveLength(1);
  expect(statuses.filter((s) => s === en.export.status.notValidated)).toHaveLength(total - 3);
});

/** Everything the review screen says in one language, taken from that language's catalog. */
async function expectReviewIn(page: Page, c: Messages) {
  await expect(page.getByRole("heading", { level: 1, name: c.review.title })).toBeVisible();
  await expandMenu(page, { name: c.nav.project, exact: true });
  await expect(page.getByRole("link", { name: c.nav.project, exact: true })).toBeVisible();
  // The shortcuts sit behind the "?", which stays as the previous call left it.
  await expect(page.getByRole("main").getByLabel(c.help)).toBeVisible();
  await expect(page.locator("#shortcuts")).toHaveText(c.review.shortcuts);
  await expect(page.getByRole("main").getByRole("button", { name: c.export.button })).toBeVisible();
  const filter = page.getByRole("combobox", { name: c.review.filter });
  await expect(filter.locator("option")).toHaveText(Object.values(c.review.filters));
  await expect(page.getByRole("navigation", { name: c.review.listLabel })).toBeVisible();
  await expect(page.getByRole("region", { name: c.review.sourceLabel })).toBeVisible();
  const proposal = page.getByRole("complementary", { name: c.review.proposalLabel });
  await expect(proposal.getByRole("combobox", { name: c.review.technicalMerit })).toBeVisible();
  await expect(proposal.getByRole("combobox", { name: c.review.contractStatus })).toBeVisible();
  await expect(proposal.getByLabel(c.review.reply, { exact: true })).toBeVisible();
  await expect(
    proposal.getByRole("button", { name: c.review.validate, exact: true }),
  ).toBeVisible();
  await expect(proposal.getByRole("button", { name: c.review.reject, exact: true })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: c.review.listLabel }).getByText(c.review.status.toReview),
  ).not.toHaveCount(0);

  // The longer French labels must not push the zones out of their column.
  for (const zone of [
    page.getByRole("navigation", { name: c.review.listLabel }),
    proposal,
  ] satisfies Locator[])
    expect(await zone.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
}

test("the language switch applies to the review screen and survives a reload", async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page);
  await createProject(page);
  await importSpecification(page);
  await importVisa(page);
  await openReview(page);
  const assess = page.getByRole("button", {
    name: translatePlural("en", "review.assess", VISA_XLSX.commentCount),
    exact: true,
  });
  await assess.click();
  await expect(assess).toHaveCount(0);

  const picker = page.getByLabel(en.language.label);
  await expectReviewIn(page, en);

  await picker.selectOption("fr");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expectReviewIn(page, fr);

  await page.reload();
  await expect(page.getByLabel(fr.language.label)).toBeEnabled();
  await expectReviewIn(page, fr);

  await page.getByLabel(fr.language.label).selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expectReviewIn(page, en);
});

type Entry = { text: string; toReview: boolean; reply: string };

/** A new project with the specification and the review sheet, open on the review screen, assessed. */
async function assessedReview(page: Page) {
  await signUp(page);
  await createProject(page);
  await importSpecification(page);
  await importVisa(page);
  await openReview(page);
  await page
    .getByRole("button", {
      name: translatePlural("en", "review.assess", VISA_XLSX.commentCount),
      exact: true,
    })
    .click();
  await expect(list(page).getByText(en.review.status.notAssessed)).toHaveCount(0);
}

test("a held key decides once, and quick presses never mix the replies of two comments", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await assessedReview(page);

  const proposal = page.getByRole("complementary", { name: en.review.proposalLabel });
  const reply = proposal.getByLabel(en.review.reply, { exact: true });

  // Three consecutive comments waiting for review, the middle one with a reply of its own.
  const entries: Entry[] = [];
  const count = await items(page).count();
  for (let i = 0; i < count; i++) {
    await expect.poll(() => currentIndex(page)).toBe(i);
    const row = items(page).nth(i);
    // The draft follows the selection one render later: wait until it equals the proposal.
    await expect(
      proposal.getByRole("button", { name: en.review.validate, exact: true }),
    ).toBeVisible();
    entries.push({
      text: (await row.locator("span.line-clamp-2").textContent()) ?? "",
      toReview: ((await row.textContent()) ?? "").includes(en.review.status.toReview),
      reply: await reply.inputValue(),
    });
    await page.keyboard.press("j");
  }
  const first = entries.findIndex((entry, i) => {
    const [a, b, c] = [entry, entries[i + 1], entries[i + 2]];
    return (
      !!b && !!c && [a, b, c].every((e) => e.toReview) && b.reply !== a.reply && b.reply !== c.reply
    );
  });
  expect(first, "three consecutive comments to review in the fixture").toBeGreaterThanOrEqual(0);
  const [x, y, z] = entries.slice(first, first + 3) as [Entry, Entry, Entry];
  await moveTo(page, x.text);

  // Holding V decides the first comment once: the repeated keydown is ignored.
  await moveTo(page, x.text);
  await page.keyboard.down("v");
  await expect(itemOf(page, x.text)).toContainText(en.review.status.validated);
  await page.keyboard.down("v");
  await page.waitForTimeout(1000);
  await page.keyboard.up("v");
  await expect(itemOf(page, y.text)).toContainText(en.review.status.toReview);

  // Two quick presses: whatever gets validated carries the reply of its own comment.
  await expect.poll(() => currentIndex(page)).toBe(first + 1);
  await page.keyboard.press("v");
  await page.keyboard.press("v");
  await expect(itemOf(page, y.text)).toContainText(en.review.status.validated);
  await expect(reply).toHaveValue(z.reply);
  if ((await itemOf(page, z.text).textContent())?.includes(en.review.status.toReview))
    await page.keyboard.press("v");
  await expect(itemOf(page, z.text)).toContainText(en.review.status.validated);

  const download = page.waitForEvent("download");
  await page.getByRole("main").getByRole("button", { name: en.export.button }).focus();
  await page.keyboard.press("Enter");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await (await download).path());
  const sheet = workbook.getWorksheet(en.export.sheetName);
  if (!sheet) throw new Error("Response sheet missing from the export");
  const exported = (text: string) => {
    const row = sheet.getRows(2, sheet.rowCount - 1)?.find((r) => r.getCell(1).text.includes(text));
    if (!row) throw new Error(`No export row for "${text}"`);
    return { reply: row.getCell(8).text, status: row.getCell(9).text };
  };
  for (const [text, expected] of [
    [x.text, x.reply],
    [y.text, y.reply],
    [z.text, z.reply],
  ] as const)
    expect(exported(text)).toEqual({ reply: expected, status: en.export.status.validated });
});

test("a failing action shows an alert and records nothing", async ({ page }) => {
  test.setTimeout(180_000);
  await assessedReview(page);
  const texts = await items(page).allTextContents();
  const target = texts.findIndex((t) => t.includes(en.review.status.toReview));
  expect(target).toBeGreaterThanOrEqual(0);

  // Every server function call fails from now on.
  await page.route("**/_serverFn/**", (route) => route.abort());
  await moveTo(
    page,
    (await items(page).nth(target).locator("span.line-clamp-2").textContent()) ?? "",
  );
  await page.keyboard.press("v");
  await expect(page.getByRole("alert")).toHaveText(en.review.errors.actionFailed);
  await expect(items(page).nth(target)).toContainText(en.review.status.toReview);
});

// PLAN step 7, "Done when": twenty comments processed with the keyboard, without the mouse.
test("twenty comments are decided with the keyboard only", async ({ page }) => {
  test.setTimeout(180_000);
  const total = VISA_LONG_XLSX.comments.length;
  await signUp(page);
  await createProject(page);
  await importSpecification(page);
  await page.getByLabel(en.comments.file).setInputFiles(fixture(VISA_LONG_XLSX.file));
  await expect(page.getByLabel(en.comments.columns.comment, { exact: true })).toHaveValue("C");
  await page.getByRole("button", { name: en.comments.import }).click();
  await expect(card(page, VISA_LONG_XLSX.file)).toBeVisible();
  await openReview(page);
  await page
    .getByRole("button", { name: translatePlural("en", "review.assess", total), exact: true })
    .click();
  await expect(list(page).getByText(en.review.status.notAssessed)).toHaveCount(0, {
    timeout: 120_000,
  });

  // From here on, any mouse or pointer press is counted.
  await page.evaluate(() => {
    const counter = window as unknown as { presses: number };
    counter.presses = 0;
    for (const type of ["mousedown", "pointerdown"])
      document.addEventListener(type, () => counter.presses++, true);
  });
  await expect(items(page)).toHaveCount(total);
  await expect.poll(() => currentIndex(page)).toBe(0);

  const decided = () =>
    list(page)
      .getByText(new RegExp(`^(${en.review.status.validated}|${en.review.status.rejected})$`))
      .count();
  for (let i = 0; i < 20; i++) {
    // Every fifth comment is rejected, the others validated; each decision moves to the next.
    await page.keyboard.press(i % 5 === 4 ? "x" : "v");
    await expect.poll(decided, { timeout: 15_000 }).toBe(i + 1);
    await expect.poll(() => currentIndex(page)).toBe(i + 1);
  }

  await expect(list(page).getByText(en.review.status.validated, { exact: true })).toHaveCount(16);
  await expect(list(page).getByText(en.review.status.rejected, { exact: true })).toHaveCount(4);
  await expect(list(page).getByText(en.review.status.toReview, { exact: true })).toHaveCount(
    total - 20,
  );
  expect(await page.evaluate(() => (window as unknown as { presses: number }).presses)).toBe(0);
});
