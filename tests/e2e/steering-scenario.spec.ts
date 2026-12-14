import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { type Locale, translate } from "../../src/i18n";
import { findBannedWords } from "../../src/i18n/banned-words";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { runCheck } from "../../src/lib/checks/run.server";
import { runDigest } from "../../src/lib/digest/run.server";
import { send } from "../../src/lib/mail.server";
import { parisToday } from "../../src/lib/register/rank";
import { piece } from "../db/access-setup";
import { ductCheck, projectWithAirVelocity } from "../db/checks-setup";
import { newUser, ownerSql, serviceClient } from "../db/helpers";
import { INTERFACE_TEXT } from "../db/interfaces-setup";
import { importReturn, must } from "../db/register-setup";
import { CHANGE_ORDER_DOCX } from "../fixtures/baseline";
import { mailEnv, waitForMessage } from "../mail";
import { passSecondFactor } from "./second-factor";

// R48 of docs/ROADMAP.md, the second half of step 54 of docs/PLAN-v3.md: the steering half of the
// demonstrator, on fabricated documents, in one project. A remark flagged possibly outside the
// contract, linked to a change order; the change order accepted with an earlier effective date;
// the requirement amended, its check to revalidate, the contract read before and after; an
// interface item proposed, validated, then overdue; the steering view and its alerts showing
// each of them; the assistant answering one question with checked citations and another "not
// found"; the daily digest caught by the local mail catcher; the audit chain verified. The
// first half (baseline, document list, codes, replies written into the project manager's sheet)
// is R34's scenario. What this shows and does not: docs/MEASUREMENT-v3.md, section R48.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url));

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const REMARK = "Prevoir les registres coupe-feu sur les gaines du parking.";
const REPLY = "Les registres coupe-feu du parking ne figurent pas au CCTP : demande a examiner.";
const PUBLIC = "https://axiomrivet.example.test";

type User = Awaited<ReturnType<typeof newUser>>;

/** Loads a page and waits for hydration, so that no input is lost. */
async function go(page: Page, path: string) {
  await page.goto(path);
  await expect(
    page.getByLabel(en.language.label).or(page.getByLabel(fr.language.label)).first(),
  ).toBeEnabled();
}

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
  test(`steering scenario of version 1.2 (${locale})`, async ({ page }) => {
    test.setTimeout(300_000);
    const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
      translate(locale, key, values);

    // Seeded from the owner's account, as R34's scenario leaves a project: a CCTP whose air
    // velocity requirement is validated and checked, two work packages whose CCTPs share an
    // interface, and a project manager's remark with the model's proposal.
    const owner = await newUser();
    const s = await projectWithAirVelocity(owner.db);
    const { checkId } = await ductCheck(owner.db, s.projectId, s.requirementId);
    await runCheck(owner.db, serviceClient(), owner.userId, checkId);
    const wp = (code: string, name: string, trade: "hvac" | "electrical_power") =>
      must(
        owner.db.rpc("create_work_package", {
          p_project_id: s.projectId,
          p_code: code,
          p_name: name,
          p_trade: trade,
        }),
      );
    const cvc = await wp("07", "Ventilation desenfumage", "hvac");
    const elec = await wp("12", "Electricite courants forts", "electrical_power");
    await piece(owner.db, s.projectId, "cctp", [cvc], INTERFACE_TEXT.own);
    await piece(owner.db, s.projectId, "cctp", [elec], INTERFACE_TEXT.other);
    const returned = await importReturn(owner.db, s.projectId, "07-PLN-010", "A", null, [REMARK]);
    const remark = await must(
      owner.db.from("comment").select("id").eq("document_id", returned).single(),
    );
    const fragment = await must(
      owner.db.from("current_requirement").select("fragment_id").eq("id", s.validatedVersionId),
    );
    await must(
      owner.db.rpc("record_assessment", {
        p_comment_id: remark.id,
        p_technical_merit: "justified",
        p_contract_status: "in_scope",
        p_proposed_reply: "Voir le CCTP.",
        p_origin: "llm",
        p_model: "simulated",
        p_prompt_version: "e2e",
        p_status: "proposed",
        p_citations: [
          { fragment_id: fragment[0]?.fragment_id as string, passage: s.air.passage as string },
        ],
      }),
    );
    const project = `/projects/${s.projectId}`;
    await signIn(page, locale, c, owner);

    const steering = async () => {
      await go(page, `${project}/steering`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.steering.title);
    };
    const alertCount = (kind: string) => page.getByTestId(`alert-count-${kind}-all`);
    const figure = (name: string) => page.getByTestId(`figure-${name}-all`);

    // 1. A person flags the remark as possibly outside the contract.
    await go(page, `${project}/review`);
    const list = page.getByRole("navigation", { name: c.review.listLabel });
    await list.getByRole("listitem").filter({ hasText: REMARK }).getByRole("button").click();
    const proposal = page.getByRole("complementary", { name: c.review.proposalLabel });
    await proposal
      .getByRole("combobox", { name: c.review.contractStatus })
      .selectOption("potentially_out_of_scope");
    await proposal.getByLabel(c.review.reply, { exact: true }).fill(REPLY);
    await proposal.getByRole("button", { name: c.review.correctAndValidate, exact: true }).click();
    await expect(list.getByRole("listitem").filter({ hasText: REMARK })).toContainText(
      c.review.status.validated,
    );
    await steering();
    // Counted at once; its alert waits for the project's window (R41), not reached today.
    await expect(figure("out_of_scope_without_change_order")).toHaveText("1");

    // 2. The change order it led to: imported, the remark linked, submitted, accepted from ten
    // days ago.
    await go(page, `${project}/change-orders`);
    const importForm = page.getByRole("form", { name: c.changeOrders.importTitle });
    await importForm.getByLabel(c.changeOrders.file).setInputFiles(fixture(CHANGE_ORDER_DOCX.file));
    await importForm.getByLabel(c.changeOrders.number).fill(CHANGE_ORDER_DOCX.number);
    await importForm.getByRole("button", { name: c.changeOrders.importSubmit }).click();
    const title = t("changeOrders.numbered", { number: CHANGE_ORDER_DOCX.number });
    const card = page.getByRole("article", { name: title });
    await expect(card).toBeVisible();
    const flagged = page.getByRole("listitem").filter({ hasText: REMARK });
    await flagged.getByRole("combobox").selectOption({ label: title });
    await flagged.getByRole("button", { name: c.changeOrders.linkTo }).click();
    await expect(flagged.getByText(title, { exact: true })).toBeVisible();
    const record = async (status: "submitted" | "accepted", effectiveOn?: string) => {
      const form = card.getByRole("form", {
        name: t("changeOrders.recordTitle", { number: CHANGE_ORDER_DOCX.number }),
      });
      await form.getByLabel(c.changeOrders.newStatus).selectOption(status);
      if (effectiveOn) await form.getByLabel(c.changeOrders.effectiveOn).fill(effectiveOn);
      await form.getByLabel(c.changeOrders.reason).fill(`Recorded ${status}`);
      await form.getByRole("button", { name: c.changeOrders.recordSubmit }).click();
      await expect(card.getByRole("cell", { name: `Recorded ${status}` })).toBeVisible();
    };
    await record("submitted");
    const beforeAcceptance = new Date().toISOString();
    await page.waitForTimeout(1100);
    await record("accepted", day(-10));

    // 3. The requirement amended from its passage; the check that used 3 m/s is to revalidate.
    const amend = card.getByRole("form", {
      name: t("changeOrders.amendTitle", { number: CHANGE_ORDER_DOCX.number }),
    });
    await amend.getByLabel(c.changeOrders.requirement).selectOption({ index: 1 });
    const fragmentSelect = amend.getByLabel(c.changeOrders.fragment);
    const option = fragmentSelect.locator("option").filter({ hasText: "2.1" });
    await fragmentSelect.selectOption((await option.first().getAttribute("value")) ?? "");
    await amend.getByLabel(c.changeOrders.passage).fill(CHANGE_ORDER_DOCX.passage);
    await amend.getByLabel(new RegExp(`^${c.changeOrders.threshold}`)).fill("2,5");
    await amend.getByRole("button", { name: c.changeOrders.amendSubmit }).click();
    await expect(
      page.getByRole("status").filter({ hasText: c.changeOrders.amended }),
    ).toBeVisible();
    await go(page, `${project}/checks`);
    await expect(page.getByTestId("check-revalidate")).toContainText(CHANGE_ORDER_DOCX.number);

    // 4. The contract read at a date before and after the effective date, and as recorded
    // before the acceptance.
    const inForce = async (search: string) => {
      await go(page, `${project}/contract?${search}`);
      const row = page.getByRole("row").filter({ hasText: CHANGE_ORDER_DOCX.file });
      // Columns: file, kind, reference, language, effective date, in force.
      return (await row.getByRole("cell").nth(5).textContent())?.trim();
    };
    expect(await inForce(`on=${day(0)}`)).toBe(c.contract.yes);
    expect(await inForce(`on=${day(-11)}`)).toBe(c.contract.no);
    expect(await inForce(`on=${day(0)}&at=${encodeURIComponent(beforeAcceptance)}`)).toBe(
      c.contract.no,
    );

    // 5. An interface item proposed by the model, validated by a person, then overdue.
    await go(page, `${project}/interfaces`);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: c.interfaces.run.button }).click();
    await expect(page.getByTestId("interfaces-run")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("interfaces-cell-07-12").click();
    const bySubject = (text: string) =>
      page
        .getByTestId("interface-item")
        .filter({ has: page.getByTestId("interface-subject").getByText(text, { exact: true }) });
    const own = bySubject(INTERFACE_TEXT.own);
    await own.getByRole("button", { name: c.interfaces.decide.validate }).click();
    await expect(own.getByTestId("interface-status")).toHaveText(c.interfaces.states.to_agree);
    await own.getByLabel(c.interfaces.item.due).fill(day(-3));
    await own.getByRole("button", { name: c.interfaces.follow.setDue }).click();
    await expect(own.getByText(day(-3))).toBeVisible();

    // 6. The steering view and its alerts show each of them; an alert opens its item.
    await steering();
    // A line that counts nothing is left out of the table.
    await expect(figure("out_of_scope_without_change_order")).toHaveCount(0);
    await expect(figure("change_orders_accepted")).toHaveText("1");
    await expect(figure("checks_to_revalidate")).toHaveText("1");
    await expect(figure("interfaces_overdue")).toHaveText("1");
    await expect(alertCount("retroactive_change_order")).toHaveText("1");
    await expect(alertCount("change_order_amends_validated")).toHaveText("1");
    await expect(alertCount("overdue_interface")).toHaveText("1");
    const text = (await page.getByRole("main").textContent()) ?? "";
    expect(findBannedWords(text)).toEqual([]);
    await alertCount("overdue_interface").click();
    const alert = page.locator('[data-testid="alert"][data-alert="overdue_interface"]');
    await expect(alert).toHaveCount(1);
    await alert.getByRole("link").click();
    await expect(page).toHaveURL(/\/interfaces/);

    // 7. The assistant: one question answered with checked citations, one "not found".
    await go(page, `${project}/assistant`);
    const exchanges = page.getByTestId("assistant-exchange");
    const question = page.getByLabel(c.assistant.question, { exact: true });
    await question.fill("Quelle est la vitesse maximale de l'air dans les gaines principales ?");
    await page.getByRole("button", { name: c.assistant.ask }).click();
    await expect(exchanges).toHaveCount(1);
    // Among its citations, the change order's passage, labelled with its phase and number.
    await expect(
      exchanges
        .first()
        .getByTestId("assistant-citation-label")
        .filter({ hasText: CHANGE_ORDER_DOCX.number }),
    ).toContainText(t("search.phases.change_order"));
    await expect(exchanges.first().getByTestId("assistant-indicative")).toHaveText(
      c.assistant.indicative,
    );
    await question.fill("Quelle est la couleur du carrelage ?");
    await page.getByRole("button", { name: c.assistant.ask }).click();
    await expect(exchanges).toHaveCount(2);
    await expect(exchanges.first().getByTestId("assistant-not-found")).toBeVisible();
    // It says why: no passage held a word of the question, or the passages read gave no answer.
    await expect(exchanges.first().getByTestId("assistant-not-found-why")).toBeVisible();

    // 8. The daily digest, sent to the local mail catcher: counts and a link, no project name,
    // no remark.
    const env = mailEnv(PUBLIC);
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      const report = await runDigest({
        service: serviceClient(),
        secret: ownerSql("select current_setting('app.settings.jwt_secret')"),
        day: parisToday(),
        publicUrl: PUBLIC,
        only: new Set([owner.userId]),
        send,
      });
      expect(report.sent).toBe(1);
      const message = await waitForMessage(owner.email);
      expect(message.Text).toContain(PUBLIC);
      expect(message.Text).not.toContain(REMARK);
    } finally {
      for (const key of Object.keys(env)) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }

    // 9. The audit chain verifies, recomputed from the local database.
    const stdout = execFileSync("pnpm", ["-s", "audit:verify"], {
      env: { ...process.env },
      encoding: "utf8",
    });
    expect(stdout).toContain("audit chain verified");
  });
}
