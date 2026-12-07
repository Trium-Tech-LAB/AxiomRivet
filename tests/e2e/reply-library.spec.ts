import { expect, type Page, test } from "@playwright/test";
import type { Locale } from "../../src/i18n";
import { en, type Messages } from "../../src/i18n/en";
import { fr } from "../../src/i18n/fr";
import { piece } from "../db/access-setup";
import { type Db, newUser } from "../db/helpers";
import { importReturn, must } from "../db/register-setup";
import { passSecondFactor } from "./second-factor";

// R47: on the review screen, the validated replies to similar remarks of the projects I read; a
// copied reply keeps the citations of this project only, says how many it left out, and is
// validated as a correction. Fabricated texts only.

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

const TEXT = {
  p1: "Le debit d'air neuf de la CTA est de 3000 m3/h en occupation.",
  p2: "Le debit d'air neuf de la CTA du niveau 2 est de 1500 m3/h.",
};

async function setup(owner: Db, name: string, text: string, remarks: string[]) {
  const projectId = (await must(owner.from("project").insert({ name }).select("id").single())).id;
  const documentId = await piece(owner, projectId, "cctp", [], text);
  const fragment = await must(
    owner.from("fragment").select("id").eq("document_id", documentId).limit(1).single(),
  );
  const returned = await importReturn(owner, projectId, `${name}-NDC`, "A", null, remarks);
  const comments = await must(
    owner.from("comment").select("id").eq("document_id", returned).order("ordinal"),
  );
  return { projectId, fragmentId: fragment.id, comments: comments.map((c) => c.id) };
}

const assess = (
  db: Db,
  commentId: string,
  reply: string,
  fragmentId: string,
  passage: string,
  status: "proposed" | "validated",
) =>
  must(
    db.rpc("record_assessment", {
      p_comment_id: commentId,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: reply,
      p_origin: status === "validated" ? "human" : "llm",
      p_model: status === "validated" ? undefined : "simulated",
      p_prompt_version: status === "validated" ? undefined : "e2e",
      p_status: status,
      p_citations: [{ fragment_id: fragmentId, passage }],
    }),
  );

for (const [locale, c] of [
  ["en", en],
  ["fr", fr],
] as const) {
  test(`a validated reply to a similar remark is copied as a starting point (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const [me, other] = await Promise.all([newUser(), newUser()]);
    const fresh = "Preciser le debit d'air neuf de la CTA en occupation pour le batiment B.";
    const p1 = await setup(me.db, "Library one", TEXT.p1, [
      "Preciser le debit d'air neuf de la CTA en occupation.",
      fresh,
    ]);
    const [earlier, current] = p1.comments as [string, string];
    await assess(
      me.db,
      earlier,
      "Le debit est fixe par le CCTP.",
      p1.fragmentId,
      TEXT.p1,
      "validated",
    );
    await assess(
      me.db,
      current,
      "Proposition du modele.",
      p1.fragmentId,
      "Le debit d'air neuf de la CTA",
      "proposed",
    );
    // The earlier remark belongs to a confirmed theme (R37b): its reply shows it.
    await must(
      me.db.rpc("assign_remark_theme", {
        p_theme_id: null as unknown as string,
        p_name: "Air neuf en occupation",
        p_comment_ids: [earlier],
      }),
    );
    // Another owner's project, which I read with every package.
    const p2 = await setup(other.db, "Library two", TEXT.p2, [
      "Preciser le debit d'air neuf de la CTA du niveau 2.",
    ]);
    await assess(
      other.db,
      p2.comments[0] as string,
      "Voir le CCTP, niveau 2.",
      p2.fragmentId,
      TEXT.p2,
      "validated",
    );
    const internal = await must(
      other.db
        .from("party")
        .select("id")
        .eq("project_id", p2.projectId)
        .eq("kind", "internal")
        .single(),
    );
    await must(other.db.rpc("add_party_member", { p_party_id: internal.id, p_email: me.email }));

    await signIn(page, locale, c, me);
    await page.goto(`/projects/${p1.projectId}/review`);
    await expect(page.getByLabel(c.language.label)).toBeEnabled();
    await expect(page.getByRole("heading", { level: 1, name: c.review.title })).toBeVisible();
    await page
      .getByRole("navigation", { name: c.review.listLabel })
      .getByRole("listitem")
      .filter({ hasText: fresh })
      .getByRole("button")
      .click();
    const proposal = page.getByRole("complementary", { name: c.review.proposalLabel });
    const reply = proposal.getByLabel(c.review.reply, { exact: true });
    await expect(reply).toHaveValue("Proposition du modele.");
    const library = proposal.getByTestId("library-reply");
    await expect(library).toHaveCount(2);
    await expect(library.nth(0)).toContainText(c.library.thisProject);
    await expect(library.nth(0)).toContainText("Air neuf en occupation");
    await expect(library.nth(1)).toContainText("Library two");

    // The other project's reply: its citation is not carried over, and that is said.
    await library.nth(1).getByRole("button", { name: c.library.use }).click();
    await expect(reply).toHaveValue("Voir le CCTP, niveau 2.");
    await expect(proposal.getByTestId("library-dropped")).toBeVisible();

    // This project's reply: its citation is carried over.
    await library.nth(0).getByRole("button", { name: c.library.use }).click();
    await expect(reply).toHaveValue("Le debit est fixe par le CCTP.");
    await expect(proposal.getByTestId("library-dropped")).toHaveCount(0);
    await expect(proposal.getByTestId("library-copied")).toContainText(TEXT.p1);
    await proposal.getByRole("button", { name: c.review.correctAndValidate }).click();

    await expect(async () => {
      const latest = await must(
        me.db
          .from("assessment")
          .select("status, origin, proposed_reply, citation(fragment_id, passage)")
          .eq("comment_id", current)
          .order("created_at", { ascending: false })
          .limit(1)
          .single(),
      );
      expect(latest.status).toBe("validated");
      expect(latest.origin).toBe("human");
      expect(latest.proposed_reply).toBe("Le debit est fixe par le CCTP.");
      expect(latest.citation.map((x) => x.passage).sort()).toEqual(
        ["Le debit d'air neuf de la CTA", TEXT.p1].sort(),
      );
      expect(latest.citation.every((x) => x.fragment_id === p1.fragmentId)).toBe(true);
    }).toPass({ timeout: 15_000 });
  });
}
