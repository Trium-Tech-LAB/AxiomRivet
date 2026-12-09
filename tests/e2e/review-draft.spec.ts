import { expect, test } from "@playwright/test";
import { bannedVerdictWords, findBannedWords } from "../../src/i18n/banned-words";
import { en } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { piece } from "../db/access-setup";
import { newUser } from "../db/helpers";
import { importReturn, must } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// A reply being written on the review screen survives a reload of the screen's data (after an
// action, the model's batch still running, a change of language): only another assessment
// replaces it. Fabricated texts only.

test.skip(process.env.E2E_BASE_URL !== undefined, "seeds accounts and reads the local database");

const TEXT = "Le debit d'air neuf de la CTA est de 3000 m3/h en occupation.";
const REMARK = "Preciser le debit d'air neuf de la CTA en occupation.";
const TYPED = "Reponse en cours de saisie, pas encore validee.";
// The verdict word comes from the list itself: this file states none.
const VERDICT = `Le debit d'air neuf est ${bannedVerdictWords.fr[0]} au CCTP.`;
const REWORDED = "Le debit d'air neuf est celui de l'article cite : 3000 m3/h en occupation.";

test("a reply being written is kept when the screen reloads, and one stating a verdict is not validated", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const me = await newUser();
  const projectId = (
    await must(me.db.from("project").insert({ name: "Draft kept" }).select("id").single())
  ).id;
  const documentId = await piece(me.db, projectId, "cctp", [], TEXT);
  const fragment = await must(
    me.db.from("fragment").select("id").eq("document_id", documentId).limit(1).single(),
  );
  const returned = await importReturn(me.db, projectId, "DRAFT-NDC", "A", null, [REMARK]);
  const [comment] = await must(me.db.from("comment").select("id").eq("document_id", returned));
  await must(
    me.db.rpc("record_assessment", {
      p_comment_id: comment?.id as string,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Proposition du modele.",
      p_origin: "llm",
      p_model: "simulated",
      p_prompt_version: "e2e",
      p_status: "proposed",
      p_citations: [{ fragment_id: fragment.id, passage: TEXT }],
    }),
  );

  await page.goto("/login");
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page.getByLabel(en.auth.email).fill(me.email);
  await page.getByLabel(en.auth.password).fill(me.password);
  await page.getByRole("button", { name: en.auth.signIn, exact: true }).click();
  await passSecondFactor(page, "en", me.secret);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(en.projects.title);

  await page.goto(`/projects/${projectId}/review`);
  await expect(page.getByLabel(en.language.label)).toBeEnabled();
  await page
    .getByRole("navigation", { name: en.review.listLabel })
    .getByRole("listitem")
    .filter({ hasText: REMARK })
    .getByRole("button")
    .click();
  const reply = page
    .getByRole("complementary", { name: en.review.proposalLabel })
    .getByLabel(en.review.reply, { exact: true });
  await expect(reply).toHaveValue("Proposition du modele.");
  await reply.fill(TYPED);

  // Changing the language reads every screen's data again, as an action does.
  await page.getByLabel(en.language.label).selectOption("fr");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(
    page
      .getByRole("complementary", { name: fr.review.proposalLabel })
      .getByLabel(fr.review.reply, { exact: true }),
  ).toHaveValue(TYPED);

  // A reply that states a verdict is not validated: the words found are named, nothing is
  // recorded and the text stays for the person to reword (audit lot 4).
  const proposal = page.getByRole("complementary", { name: fr.review.proposalLabel });
  const replyFr = proposal.getByLabel(fr.review.reply, { exact: true });
  const validated = async () =>
    (
      await must(
        me.db
          .from("assessment")
          .select("id")
          .eq("comment_id", comment?.id as string)
          .eq("status", "validated"),
      )
    ).length;
  await replyFr.fill(VERDICT);
  await proposal.getByRole("button", { name: fr.review.correctAndValidate, exact: true }).click();
  await expect(page.getByTestId("verdict-words")).toContainText(findBannedWords(VERDICT)[0] ?? "");
  await expect(replyFr).toHaveValue(VERDICT);
  expect(await validated()).toBe(0);
  await replyFr.fill(REWORDED);
  await proposal.getByRole("button", { name: fr.review.correctAndValidate, exact: true }).click();
  await expect(page.getByTestId("verdict-words")).toHaveCount(0);
  await expect.poll(validated).toBe(1);
});
