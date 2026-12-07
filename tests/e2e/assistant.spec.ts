import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { importSpecificationFile } from "../../src/lib/specification/import.server";
import { newUser } from "../db/helpers";
import { expandMenu } from "./menu";
import { passSecondFactor } from "./second-factor";

// R43 (Done when, on screen): in both languages, a question answered with its citations and their
// labels, a verdict request answered with its sources and the fixed "no opinion" sentence, the
// preset question on a register entry, each with the indicative label and a feedback button.
// The model is the simulated one (LLM_PROVIDER=simulated): no call leaves the machine.

const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null || r.data === undefined)
    throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

const done = (r: { error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
};

const FLOW = "Le débit nominal de la CTA-01 est de 6 000 m³/h";

async function seed() {
  const { db, email, password, secret } = await newUser();
  const projectId = must(
    await db
      .from("project")
      .insert({ name: `E2E ${randomUUID().slice(0, 8)}` })
      .select()
      .single(),
  ).id;
  const cvc = must(
    await db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "CVC",
      p_name: "Ventilation",
      p_trade: "hvac",
    }),
  );
  const name = "assistant-cctp.docx";
  const bytes = new Uint8Array(readFileSync(join(import.meta.dirname, "../fixtures/files", name)));
  const imported = await importSpecificationFile(
    db,
    projectId,
    { name, type: "", bytes },
    { effectiveOn: "2025-01-06", workPackageIds: [cvc] },
  );
  if (!imported.ok) throw new Error(imported.error);
  must(
    await db.rpc("record_piece_reference", {
      p_document_id: imported.documentId,
      p_number: "CCTP CVC-DES",
      p_index_label: "A",
    }),
  );
  const fragment = must(
    await db
      .from("fragment")
      .select("id")
      .eq("document_id", imported.documentId)
      .like("text", `%${FLOW}%`)
      .single(),
  );
  const version = must(
    await db.rpc("propose_requirement", {
      p_fragment_id: fragment.id,
      p_text: FLOW,
      p_passage: FLOW,
      p_origin: "human",
    }),
  );
  const requirement = must(
    await db.from("current_requirement").select("requirement_id").eq("id", version).single(),
  ).requirement_id as string;
  must(
    await db.rpc("decide_requirement", {
      p_revises_id: version,
      p_status: "validated",
      p_text: FLOW,
      p_passage: FLOW,
    }),
  );
  done(
    await db.rpc("set_work_package", {
      p_table: "requirement",
      p_row_id: requirement,
      p_work_package_id: cvc,
    }),
  );
  must(
    await db.rpc("set_requirement_concern", {
      p_requirement_id: requirement,
      p_kinds: ["datasheet"],
    }),
  );
  done(
    await db.from("register_entry").insert({
      project_id: projectId,
      code: "FT-CTA-01",
      title: "Fiche technique CTA-01",
      kind: "datasheet",
      work_package_id: cvc,
    }),
  );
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
  test(`ask the assistant, a verdict request and the preset question (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
      translate(locale, key, vars);
    const { credentials, projectId } = await seed();
    await signIn(page, locale, credentials);

    await page.goto(`/projects/${projectId}`);
    await expandMenu(page, { name: t("assistant.open"), exact: true });
    await page.getByRole("link", { name: t("assistant.open"), exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("assistant.title"));
    const history = page.getByRole("list", { name: t("assistant.history") });
    const exchanges = page.getByTestId("assistant-exchange");

    // A question: the answer quotes passages, each labelled with its phase, number and index.
    const question = page.getByLabel(t("assistant.question"), { exact: true });
    await expect(page.getByRole("button", { name: t("assistant.ask") })).toBeEnabled();
    await question.fill("Quel est le débit nominal de la CTA-01 ?");
    await page.getByRole("button", { name: t("assistant.ask") }).click();
    await expect(exchanges).toHaveCount(1);
    const first = exchanges.first();
    await expect(first.getByTestId("assistant-indicative")).toHaveText(t("assistant.indicative"));
    const label = first.getByTestId("assistant-citation-label").first();
    await expect(label).toContainText(t("search.phases.contract"));
    await expect(label).toContainText("CCTP CVC-DES");
    await expect(label).toContainText(t("assistant.label.index", { index: "A" }));
    await expect(first.getByRole("button", { name: t("feedback.button") })).toBeVisible();

    // A verdict request: no opinion, the passages only.
    await question.fill("Le débit nominal de la CTA-01 est-il conforme ?");
    await page.getByRole("button", { name: t("assistant.ask") }).click();
    await expect(exchanges).toHaveCount(2);
    const verdict = exchanges.first();
    await expect(verdict.getByTestId("assistant-no-opinion")).toHaveText(t("assistant.noOpinion"));
    await expect(verdict.locator("q").first()).toContainText(FLOW);

    // The preset question on the register entry: the requirement, cited, under its piece.
    await page
      .getByLabel(t("assistant.preset.entry"))
      .selectOption({ label: "FT-CTA-01 · Fiche technique CTA-01" });
    await page.getByRole("button", { name: t("assistant.preset.ask") }).click();
    await expect(exchanges).toHaveCount(3);
    const preset = exchanges.first().getByTestId("assistant-preset");
    await expect(preset).toContainText(FLOW);
    await expect(preset).toContainText("CCTP CVC-DES");
    await expect(history).toBeVisible();
  });
}
