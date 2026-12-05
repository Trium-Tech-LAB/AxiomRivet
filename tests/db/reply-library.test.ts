import { beforeAll, describe, expect, it } from "vitest";
import { copiedCitations } from "@/lib/library/copy.server";
import { addExternal, ok, piece } from "./access-setup";
import { type Db, newUser } from "./helpers";
import { importReturn, must } from "./register-setup";

// R47 (step 66 of docs/PLAN-v3.md): the validated replies to similar remarks, found without a
// model in the projects the caller reads. A remark similar to an earlier validated one shows that
// reply first; a reply of a project the caller does not read never shows; a design office reads
// none; a copied citation of another project is dropped.

type User = Awaited<ReturnType<typeof newUser>>;
let me: User;
let office: User;
let limited: User;
let removed: User;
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
  [limited, removed] = await Promise.all([newUser(), newUser()]);
  me = await newUser();
  office = await newUser();
  // P1, mine: an earlier remark answered and validated, a new similar one, a dissimilar one.
  const p1 = await setup(me.db, "Library P1", FRAGMENT.p1, [
    "Preciser le debit d'air neuf de la CTA en occupation.",
    "Preciser le debit d'air neuf de la CTA en occupation pour le batiment B.",
    "Fournir la notice du ventilateur de desenfumage.",
    "Preciser le debit d'air neuf de la CTA en occupation du batiment C.",
  ]);
  const [earlier, fresh, unrelated, withdrawn] = p1.comments as [string, string, string, string];
  await validate(me.db, earlier, "Le debit est fixe par le CCTP.", p1.fragmentId, FRAGMENT.p1);
  await validate(me.db, unrelated, "La notice sera transmise.", p1.fragmentId, FRAGMENT.p1);
  // Validated, then rejected by a later decision: no longer a validated reply.
  const first = await validate(me.db, withdrawn, "Reponse retiree.", p1.fragmentId, FRAGMENT.p1);
  await must(
    me.db.rpc("record_assessment", {
      p_comment_id: withdrawn,
      p_revises_id: first,
      p_technical_merit: "justified",
      p_contract_status: "in_scope",
      p_proposed_reply: "Reponse retiree.",
      p_origin: "human",
      p_status: "rejected",
      p_citations: [{ fragment_id: p1.fragmentId, passage: FRAGMENT.p1 }],
    }),
  );
  // P2, another owner's, which I read with every package: a similar remark, validated.
  const p2 = await setup(other.db, "Library P2", FRAGMENT.p2, [
    "Preciser le debit d'air neuf de la CTA du niveau 2.",
    "Preciser le debit d'air neuf de la CTA du lot B en occupation.",
  ]);
  // Two packages in P2: the first remark is of A, the second of B.
  const wp = (code: string) =>
    must(
      other.db.rpc("create_work_package", {
        p_project_id: p2.projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const [A, B] = [await wp("A"), await wp("B")];
  for (const [row, pkg] of [
    [p2.comments[0], A],
    [p2.comments[1], B],
  ] as const)
    await ok(
      other.db.rpc("set_work_package", {
        p_table: "comment",
        p_row_id: row as string,
        p_work_package_id: pkg,
      }),
    );
  await validate(
    other.db,
    p2.comments[1] as string,
    "Voir le CCTP, lot B.",
    p2.fragmentId,
    FRAGMENT.p2,
  );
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
  // A colleague reading P1 whole and P2 limited to package A; another removed from P2.
  const p1Internal = await must(
    me.db.from("party").select("id").eq("project_id", p1.projectId).eq("kind", "internal").single(),
  );
  for (const who of [limited, removed])
    await must(me.db.rpc("add_party_member", { p_party_id: p1Internal.id, p_email: who.email }));
  await must(
    other.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: limited.email,
      p_work_package_ids: [A],
    }),
  );
  await must(other.db.rpc("add_party_member", { p_party_id: internal.id, p_email: removed.email }));
  await ok(
    other.db.rpc("revoke_party_member", { p_project_id: p2.projectId, p_user_id: removed.userId }),
  );
  // P3, an outsider's: a similar remark, validated, that I may not read.
  const p3 = await setup(outsider.db, "Library P3", FRAGMENT.p3, [
    "Preciser le debit d'air neuf de la CTA en occupation.",
  ]);
  const p3Assessment = await validate(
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
    p2CommentB: p2.comments[1],
    withdrawn,
    p3Assessment: p3Assessment,
    p3Comment: p3.comments[0],
    p1Fragment: p1.fragmentId,
    p2Fragment: p2.fragmentId,
  });
}, 180_000);

describe("R47 library of validated replies", () => {
  it("shows the earlier validated reply first, then the other project's, never an unread one", async () => {
    const found = await similar(me.db, ids.fresh as string);
    const order = found.map((r) => r.comment_id);
    expect(order[0]).toBe(ids.earlier);
    expect(found[0]?.reply).toBe("Le debit est fixe par le CCTP.");
    expect([...order].sort()).toEqual([ids.earlier, ids.p2Comment, ids.p2CommentB].sort());
    expect(found.find((r) => r.comment_id === ids.p2Comment)?.project_name).toBe("Library P2");
    // Dissimilar, later rejected, of a project I do not read: never.
    for (const id of [ids.unrelated, ids.withdrawn, ids.p3Comment]) expect(order).not.toContain(id);
  });

  it("follows the package scope and the membership of each project", async () => {
    const limitedSees = (await similar(limited.db, ids.fresh as string)).map((r) => r.comment_id);
    expect(limitedSees).toContain(ids.p2Comment);
    expect(limitedSees).not.toContain(ids.p2CommentB);
    const removedSees = (await similar(removed.db, ids.fresh as string)).map((r) => r.comment_id);
    expect(removedSees).toEqual([ids.earlier]);
  });

  it("keeps no copied citation of another project, and reads them from the source", async () => {
    const found = await similar(me.db, ids.fresh as string);
    const source = (id: string) => found.find((r) => r.comment_id === id)?.assessment_id as string;
    // The other project's reply: its citation is of P2, so nothing is carried over.
    expect(
      await copiedCitations(me.db, ids.p1 as string, source(ids.p2Comment as string), []),
    ).toEqual([]);
    const kept = await copiedCitations(me.db, ids.p1 as string, source(ids.earlier as string), []);
    expect(kept).toEqual([{ fragment_id: ids.p1Fragment, passage: FRAGMENT.p1 }]);
    // Already cited: not repeated.
    expect(
      await copiedCitations(me.db, ids.p1 as string, source(ids.earlier as string), kept),
    ).toEqual([]);
  });

  it("refuses to copy a reply that is unread, rejected since, or not validated", async () => {
    // Of a project I do not read.
    await expect(
      copiedCitations(me.db, ids.p1 as string, ids.p3Assessment as string, []),
    ).rejects.toThrow();
    // An earlier validated row of a remark rejected since.
    const rows = await must(
      me.db
        .from("assessment")
        .select("id, status")
        .eq("comment_id", ids.withdrawn as string)
        .order("seq"),
    );
    expect(rows.map((r) => r.status)).toEqual(["validated", "rejected"]);
    for (const row of rows)
      await expect(copiedCitations(me.db, ids.p1 as string, row.id, [])).rejects.toThrow();
  });

  it("gives a design office and an outsider nothing", async () => {
    expect(await similar(office.db, ids.fresh as string)).toEqual([]);
    const stranger = await newUser();
    expect(await similar(stranger.db, ids.fresh as string)).toEqual([]);
  });
});
