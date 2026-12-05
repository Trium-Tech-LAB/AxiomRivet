import { beforeAll, describe, expect, it } from "vitest";
import { copiedCitations } from "@/lib/library/copy.server";
import { addExternal, piece } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { importReturn, must } from "./register-setup";

// R47 (step 66 of docs/PLAN-v3.md): the validated replies to similar remarks, found without a
// model in the projects the caller reads. A remark similar to an earlier validated one shows that
// reply first; a reply of a project the caller does not read never shows; a design office reads
// none; a copied citation of another project is dropped.

type User = Awaited<ReturnType<typeof newUser>>;
let me: User;
let office: User;
const ids: Record<string, string> = {};

const FRAGMENT = {
  p1: "Le debit d'air neuf de la CTA est de 3000 m3/h en occupation.",
  p2: "Le debit d'air neuf de la CTA du niveau 2 est de 1500 m3/h.",
  p3: "Le debit d'air neuf de la CTA est de 900 m3/h.",
};

async function setup(owner: Db, name: string, text: string, remarks: string[]) {
  const projectId = (await must(owner.from("project").insert({ name }).select("id").single())).id;
  const documentId = await piece(owner, projectId, "cctp", [], text);
  const fragment = await must(
    owner.from("fragment").select("id").eq("document_id", documentId).limit(1).single(),
  );
  const returned = await importReturn(owner, projectId, `${name}-NDC`, "A", null, remarks);
  const comments = await must(
    owner.from("comment").select("id, ordinal").eq("document_id", returned).order("ordinal"),
  );
  return { projectId, fragmentId: fragment.id, comments: comments.map((c) => c.id) };
}

const validate = (db: Db, commentId: string, reply: string, fragmentId: string, passage: string) =>
  must(
    db.rpc("record_assessment", {
      p_comment_id: commentId,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: reply,
      p_origin: "human",
      p_status: "validated",
      p_citations: [{ fragment_id: fragmentId, passage }],
    }),
  );

const similar = async (db: Db, commentId: string) => {
  const r = await db.rpc("similar_validated_replies", { p_comment_id: commentId });
  if (r.error) throw new Error(r.error.message);
  return r.data ?? [];
};

beforeAll(async () => {
  const [other, outsider] = await Promise.all([newUser(), newUser()]);
  me = await newUser();
  office = await newUser();
  // P1, mine: an earlier remark answered and validated, a new similar one, a dissimilar one.
  const p1 = await setup(me.db, "Library P1", FRAGMENT.p1, [
    "Preciser le debit d'air neuf de la CTA en occupation.",
    "Preciser le debit d'air neuf de la CTA en occupation pour le batiment B.",
    "Fournir la notice du ventilateur de desenfumage.",
  ]);
  const [earlier, fresh, unrelated] = p1.comments as [string, string, string];
  await validate(me.db, earlier, "Le debit est fixe par le CCTP.", p1.fragmentId, FRAGMENT.p1);
  await validate(me.db, unrelated, "La notice sera transmise.", p1.fragmentId, FRAGMENT.p1);
  // P2, another owner's, which I read with every package: a similar remark, validated.
  const p2 = await setup(other.db, "Library P2", FRAGMENT.p2, [
    "Preciser le debit d'air neuf de la CTA du niveau 2.",
  ]);
  await validate(
    other.db,
    p2.comments[0] as string,
    "Voir le CCTP, niveau 2.",
    p2.fragmentId,
    FRAGMENT.p2,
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
  // P3, an outsider's: a similar remark, validated, that I may not read.
  const p3 = await setup(outsider.db, "Library P3", FRAGMENT.p3, [
    "Preciser le debit d'air neuf de la CTA en occupation.",
  ]);
  await validate(
    outsider.db,
    p3.comments[0] as string,
    "Reponse de P3.",
    p3.fragmentId,
    FRAGMENT.p3,
  );
  // A design office of P1.
  const party = await must(me.db.rpc("create_party", { p_project_id: p1.projectId, p_name: "BE" }));
  await addExternal(me.db, party, office.email, []);
  Object.assign(ids, {
    p1: p1.projectId,
    p2: p2.projectId,
    p3: p3.projectId,
    earlier,
    fresh,
    unrelated,
    p2Comment: p2.comments[0],
    p3Comment: p3.comments[0],
    p1Fragment: p1.fragmentId,
    p2Fragment: p2.fragmentId,
  });
}, 180_000);

describe("R47 library of validated replies", () => {
  it("shows the earlier validated reply first, then the other project's, never an unread one", async () => {
    const found = await similar(me.db, ids.fresh as string);
    expect(found.map((r) => r.comment_id)).toEqual([ids.earlier, ids.p2Comment]);
    expect(found[0]?.reply).toBe("Le debit est fixe par le CCTP.");
    expect(found[1]?.project_name).toBe("Library P2");
    expect(found.map((r) => r.comment_id)).not.toContain(ids.unrelated);
    expect(found.map((r) => r.comment_id)).not.toContain(ids.p3Comment);
  });

  it("keeps no copied citation of another project", async () => {
    const kept = await copiedCitations(
      me.db,
      ids.p1 as string,
      [
        { fragmentId: ids.p2Fragment as string, passage: FRAGMENT.p2 },
        { fragmentId: ids.p1Fragment as string, passage: FRAGMENT.p1 },
      ],
      [],
    );
    expect(kept).toEqual([{ fragment_id: ids.p1Fragment, passage: FRAGMENT.p1 }]);
    // Already cited: not repeated.
    expect(
      await copiedCitations(
        me.db,
        ids.p1 as string,
        [{ fragmentId: ids.p1Fragment as string, passage: FRAGMENT.p1 }],
        kept,
      ),
    ).toEqual([]);
  });

  it("gives a design office and an outsider nothing", async () => {
    expect(await similar(office.db, ids.fresh as string)).toEqual([]);
    const stranger = await newUser();
    expect(await similar(stranger.db, ids.fresh as string)).toEqual([]);
  });
});
