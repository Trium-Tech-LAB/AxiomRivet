import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import type { Json } from "../../src/lib/database.types";
import { addExternal } from "../db/access-setup";
import { type Db, digest, newUser, noteStored, serviceClient } from "../db/helpers";
import { INTERFACE_TEXT, interfaceProject } from "../db/interfaces-setup";
import { must } from "../db/register-setup";
import { NOTE_PDF } from "../fixtures/calc-notes";
import { passSecondFactor } from "./second-factor";
import { unexplained } from "./tour-help";

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

type Who = { email: string; password: string; secret: string; db: Db };
type Key = Parameters<typeof translate>[1];

async function signIn(page: Page, locale: Locale, who: Who) {
  const t = (key: Key) => translate(locale, key);
  await page.context().clearCookies();
  await page.goto("/login");
  const language = page.getByLabel(translate("en", "language.label"));
  await expect(language).toBeEnabled({ timeout: 30_000 });
  await language.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await page.getByLabel(t("auth.email")).fill(who.email);
  await page.getByLabel(t("auth.password")).fill(who.password);
  await page.getByRole("button", { name: t("auth.signIn"), exact: true }).click();
  await passSecondFactor(page, locale, who.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

/** WCAG 2.1 A and AA rules on the whole page: no violation. */
async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
}

const MINUTES =
  "Il est decide que la CTA-02 sera deplacee en toiture terrasse, le lot 07 transmet le plan.";

/** Dated minutes of a site meeting on one work package: their passage's fragment. */
async function minutes(db: Db, projectId: string, workPackageId: string) {
  const sha = digest();
  const path = `${projectId}/${sha}`;
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(path, new Blob(["fabricated minutes"]), { contentType: "application/pdf" });
  if (upload.error) throw upload.error;
  const documentId = await must(
    db.rpc("import_site_minutes", {
      p_project_id: projectId,
      p_file_name: `minutes-${sha.slice(0, 6)}.pdf`,
      p_sha256: sha,
      p_storage_path: path,
      p_fragments: [{ ordinal: 0, section_path: [], article: null, page: 1, text: MINUTES }],
      p_meeting_number: "12",
      p_meeting_on: "2026-11-20",
      p_work_package_ids: [workPackageId],
    }),
  );
  const fragment = await must(
    db.from("fragment").select("id").eq("document_id", documentId).single(),
  );
  return fragment.id;
}

const fragmentOf = async (db: Db, projectId: string, text: string) =>
  (
    await must(
      db
        .from("fragment")
        .select("id, document!inner(project_id)")
        .eq("document.project_id", projectId)
        .eq("text", text)
        .single(),
    )
  ).id;

// The decisions taken one at a time (docs/UI-SIMPLE.md, part 6) explain themselves: the shared
// frame offers its tour once, and every control of each screen, at every stage, has its help
// sentence (docs/UI-SIMPLE.md, "Guided tours"), on a desktop and on a phone.

/** Every control seen on the screen has its sentence, on a desktop and on a phone. */
async function explainedEverywhere(page: Page) {
  expect(await unexplained(page)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await unexplained(page)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
}

test("the decisions one at a time explain themselves (fr)", async ({ page }) => {
  test.setTimeout(300_000);
  const locale = "fr";
  const t = (key: Key, values?: Record<string, string | number>) => translate(locale, key, values);

  const p = await interfaceProject();
  const db = p.owner.db;
  // The owner of a project is its administrator, change manager and producer.
  const own = await fragmentOf(db, p.projectId, INTERFACE_TEXT.own);
  await must(
    db.rpc("propose_requirement", {
      p_fragment_id: own,
      p_text: "Le lot 07 raccorde les ventilateurs de desenfumage.",
      p_passage: "raccordement electrique des ventilateurs de desenfumage",
      p_origin: "llm",
      p_model: "test-model",
      p_prompt_version: "requirements-1",
    }),
  );
  await must(
    db.rpc("propose_interface_item", {
      p_fragment_id: own,
      p_subject: "Raccordement electrique des ventilateurs de desenfumage",
      p_side_a: p.cvc,
      p_side_b: p.elec,
      p_passage: "raccordement electrique des ventilateurs de desenfumage",
      p_model: "test-model",
      p_prompt_version: "interfaces-1",
      p_assigns: p.cvc,
    }),
  );
  const minute = await minutes(db, p.projectId, p.cvc);
  await must(
    db.rpc("propose_site_decision", {
      p_fragment_id: minute,
      p_kind: "decision",
      p_text: "Deplacer la CTA-02 en toiture terrasse.",
      p_passage: "la CTA-02 sera deplacee en toiture terrasse",
      p_model: "test-model",
      p_prompt_version: "sitedecision-1",
    }),
  );
  // A design office adds a document of its own on the package it works on.
  const office = await newUser();
  const party = await must(db.rpc("create_party", { p_project_id: p.projectId, p_name: "BE" }));
  await addExternal(db, party, office.email, [p.cvc]);
  const bytes = new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${NOTE_PDF.file}`, import.meta.url))),
  );
  const sha = createHash("sha256").update(bytes).digest("hex");
  const stored = await serviceClient()
    .storage.from("documents")
    .upload(`${p.projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  if (stored.error && !/exists/i.test(stored.error.message)) throw stored.error;
  await noteStored(office.db, p.projectId, sha);
  await must(
    office.db
      .rpc("add_design_office_entry", {
        p_project_id: p.projectId,
        p_work_package_id: p.cvc,
        p_code: "BE-SIMPLE-01",
        p_title: "Note de dimensionnement",
        p_kind: "calculation_note",
        p_index: "A",
        p_file_name: "BE-SIMPLE-01.pdf",
        p_sha256: sha,
        p_byte_size: bytes.byteLength,
      })
      .single(),
  );
  // The welcome was seen: only the screens' own tours are offered.
  const pref = await db.from("person_preference").upsert(
    {
      ui_mode: "simple",
      tours_off: false,
      tours_seen: ["welcome:lead", "welcome:contributor", "welcome:approver"],
    },
    { onConflict: "user_id" },
  );
  if (pref.error) throw new Error(pref.error.message);

  await signIn(page, locale, p.owner);
  const today = `/projects/${p.projectId}/today`;
  await page.goto(today);
  await expect(page.getByTestId("simple-card-requirements")).toBeVisible();
  await expect(page.getByTestId("tour-offer")).toHaveCount(0);
  await explainedEverywhere(page);

  let first = true;
  for (const [queue, testId, validate] of [
    ["requirements", "simple-requirements", "requirements.validate"],
    ["interfaces", "simple-interfaces", "interfaces.decide.validate"],
    ["siteDecisions", "simple-site-decisions", "siteDecisions.decide.validate"],
  ] as const) {
    await page.getByTestId(`simple-card-${queue}`).getByRole("link").click();
    const screen = page.getByTestId(testId);
    await expect(screen).toBeVisible();
    await expect(page.getByLabel(t("language.label"))).toBeEnabled();
    if (first) {
      // The frame's tour, once for every list.
      await expect(page.getByTestId("tour-offer")).toContainText(t("tour.offer.screenTitle"));
      await page.getByTestId("tour-start").click();
      const bubble = page.getByTestId("tour-bubble");
      await expect(bubble).toContainText(t("tour.screens.queue.document"));
      for (let step = 1; step <= 3; step++) {
        await expect(bubble).toContainText(`${step} / 3`);
        await page.getByTestId("tour-next").click();
      }
      await expect(bubble).toHaveCount(0);
      await expectAccessible(page);
      first = false;
    } else await expect(page.getByTestId("tour-offer")).toHaveCount(0);
    await explainedEverywhere(page);
    await screen.getByRole("button", { name: t(validate), exact: true }).click();
    await expect(page.getByTestId("simple-queue-done")).toBeVisible();
    await explainedEverywhere(page);
    await page.getByRole("link", { name: t("simple.decision.backToToday") }).click();
  }

  await page.getByTestId("simple-card-additions").getByRole("link").click();
  const additions = page.getByTestId("simple-additions");
  await expect(additions).toBeVisible();
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await explainedEverywhere(page);
  await additions.getByRole("button", { name: t("register.additions.refuse") }).click();
  await explainedEverywhere(page);
  await additions.getByLabel(t("register.additions.reason")).fill("Hors du lot du BE.");
  await additions.getByRole("button", { name: t("register.additions.refuse") }).click();
  await expect(page.getByTestId("simple-queue-done")).toBeVisible();

  // A finding of the baseline review: a CCTP article with no row in the DPGF.
  const pieces: { file: string; kind: "cctp" | "dpgf"; fragment: Record<string, unknown> }[] = [
    {
      file: "CCTP-12-B.pdf",
      kind: "cctp",
      fragment: { section_path: ["4.1 Registres"], article: "4.1", page: 1, text: "4.1 Cables." },
    },
    {
      file: "DPGF-12.xlsx",
      kind: "dpgf",
      fragment: {
        section_path: [],
        article: "9.9",
        page: null,
        sheet: "DPGF",
        row_number: 5,
        text: "9.9 Divers",
      },
    },
  ];
  for (const { file, kind, fragment } of pieces) {
    const pieceSha = digest();
    await must(
      db.rpc("import_specification", {
        p_project_id: p.projectId,
        p_file_name: file,
        p_sha256: pieceSha,
        p_storage_path: `${p.projectId}/${pieceSha}`,
        p_piece_kind: kind,
        p_work_package_ids: [p.elec],
        p_fragments: [{ ordinal: 0, ...fragment }] as Json,
      }),
    );
  }
  await page.goto(`/projects/${p.projectId}/baseline-review?full=true`);
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await page.getByRole("button", { name: t("baselineReview.start.submit") }).click();
  await expect(page.getByTestId("review-state")).toHaveText(t("baselineReview.progress.finished"), {
    timeout: 90_000,
  });
  await page.goto(today);
  await expect(page.getByTestId("simple-card-findings")).toBeVisible();
  await page.getByTestId("simple-card-findings").getByRole("link").click();
  const sorting = page.getByTestId("simple-findings");
  await expect(sorting).toBeVisible();
  await expect(page.getByLabel(t("language.label"))).toBeEnabled();
  await explainedEverywhere(page);
  await sorting.getByRole("button", { name: t("simple.queue.findings.dismissOpen") }).click();
  await explainedEverywhere(page);
  await expectAccessible(page);
});
