import { beforeAll, describe, expect, it } from "vitest";
import { readQuestions } from "@/lib/questions/questions.server";
import { countQuestions, filterQuestions, QUESTION_FILTERS } from "@/lib/questions/state";
import { addExternal, piece } from "./access-setup";
import { type Db, newUser, ownerSql } from "./helpers";
import { must, newEntry, registerTeam, TODAY } from "./register-setup";

// R14: a traced question between us and a design office, linked to an order, an entry or a cited
// passage, with a due date entered by a person; answered by the other side and closed by the side
// that asked, each an inserted row; read only by the two parties; counts equal their lists.

const PERMISSION_DENIED = "42501";
const INVALID = "22023";
const NOT_SUBSTRING = "23514";
const PARTY_RULE = "AR030";
const SHARE_RULE = "AR031";
const QUESTION_RULE = "AR060";
const TEXT = "Le débit de soufflage du local technique est de 500 m3/h.";

const inDays = (days: number) => {
  const d = new Date(`${TODAY}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

type Account = Awaited<ReturnType<typeof newUser>>;
let t: Awaited<ReturnType<typeof registerTeam>> & {
  limited: Account;
  manager: Account;
  do1b: Account;
  do1: Account;
  do2: Account;
  X: string;
  Y: string;
  internal: string;
  orderX: string;
  entries: Record<"a" | "b", string>;
  fragments: Record<"cctpA" | "ccapA" | "cctpB", string>;
};

type Link = { order?: string; entry?: string; fragment?: string; passage?: string };
const ask = (db: Db, party: string, link: Link, due = inDays(7), body = "Quel débit retenir ?") =>
  db.rpc("ask_question", {
    p_party_id: party,
    p_body: body,
    p_due_on: due,
    p_order_id: link.order,
    p_entry_id: link.entry,
    p_fragment_id: link.fragment,
    p_passage: link.passage,
  });

async function ids(db: Db, table: "question" | "question_event") {
  return (await must(db.from(table).select("id"))).map((r) => r.id).sort();
}

beforeAll(async () => {
  const team = await registerTeam();
  const [limited, manager, do1, do1b, do2] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  const { owner, projectId } = team;
  const wp = (code: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: "hvac",
      }),
    );
  const A = await wp("A");
  const B = await wp("B");
  const docs = {
    cctpA: await piece(owner.db, projectId, "cctp", [A], TEXT),
    ccapA: await piece(owner.db, projectId, "ccap", [A], "Pénalités de retard."),
    cctpB: await piece(owner.db, projectId, "cctp", [B], "Pompes du lot B."),
  };
  const fragmentOf = async (document: string) =>
    (await must(owner.db.from("fragment").select("id").eq("document_id", document).single())).id;
  const fragments = {
    cctpA: await fragmentOf(docs.cctpA),
    ccapA: await fragmentOf(docs.ccapA),
    cctpB: await fragmentOf(docs.cctpB),
  };
  const party = (name: string) =>
    must(owner.db.rpc("create_party", { p_project_id: projectId, p_name: name }));
  const X = await party("BE Exemple A");
  const Y = await party("BE Exemple B");
  const internal = (
    await must(
      owner.db
        .from("party")
        .select("id")
        .eq("project_id", projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  // One of ours limited to package A, with a role: it reads no question.
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limited.email,
      p_work_package_ids: [A],
    }),
  );
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: limited.email,
      p_role: "checker",
    }),
  );
  const entries = {
    a: await newEntry(owner.db, projectId, "NDC-QU-A", { work_package_id: A }),
    b: await newEntry(owner.db, projectId, "NDC-QU-B", { work_package_id: B }),
  };
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entries.a, p_party_id: X }));
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entries.b, p_party_id: Y }));
  await addExternal(owner.db, X, do1.email, [A]);
  await addExternal(owner.db, Y, do2.email, [B]);
  // A second account of X, on package B only: it never reads what X is asked about package A.
  await addExternal(owner.db, X, do1b.email, [B]);
  // A role that does not deal with a design office.
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: manager.email,
      p_role: "management",
    }),
  );
  const orderX = await must(
    owner.db.rpc("send_order", {
      p_party_id: X,
      p_entries: [{ entry_id: entries.a, due_on: inDays(14) }],
      p_instructions: "Note de calcul des débits.",
      p_formats: ["pdf_text_layer"],
      p_document_ids: [docs.cctpA],
    }),
  );
  t = { ...team, limited, manager, do1, do1b, do2, X, Y, internal, orderX, entries, fragments };
}, 300_000);

describe("asking a question", () => {
  it("is refused outside its rules, with the code of each refusal", async () => {
    const order = { order: t.orderX };
    // Not a side of it: an outsider, another party, one of ours limited to a package, our party.
    expect((await ask(t.outsider.db, t.X, order)).error?.code).toBe(PERMISSION_DENIED);
    expect((await ask(t.do2.db, t.X, order)).error?.code).toBe(PERMISSION_DENIED);
    expect((await ask(t.limited.db, t.X, order)).error?.code).toBe(PERMISSION_DENIED);
    expect((await ask(t.manager.db, t.X, order)).error?.code).toBe(PERMISSION_DENIED);
    expect((await ask(t.owner.db, t.internal, order)).error?.code).toBe(PERMISSION_DENIED);
    expect((await ask(t.do1.db, t.internal, order)).error?.code).toBe(PERMISSION_DENIED);
    // An order or an entry that is not the party's.
    expect((await ask(t.owner.db, t.Y, order)).error?.code).toBe(PARTY_RULE);
    expect((await ask(t.owner.db, t.X, { entry: t.entries.b })).error?.code).toBe(PARTY_RULE);
    expect((await ask(t.do1.db, t.X, { entry: t.entries.b })).error?.code).toBe(PARTY_RULE);
    // A passage of a piece the party does not read: the CCAP, another package's CCTP.
    const passage = (fragment: string, text: string) => ({ fragment, passage: text });
    expect((await ask(t.owner.db, t.X, passage(t.fragments.ccapA, "Pénalités"))).error?.code).toBe(
      SHARE_RULE,
    );
    expect((await ask(t.do1.db, t.X, passage(t.fragments.cctpB, "Pompes"))).error?.code).toBe(
      SHARE_RULE,
    );
    // Invariant 2: a citation that is not an exact substring is refused.
    for (const text of ["débit de soufflage est", "le débit de soufflage", `${TEXT} `])
      expect((await ask(t.owner.db, t.X, passage(t.fragments.cctpA, text))).error?.code).toBe(
        NOT_SUBSTRING,
      );
    // A past due date, no link, two links, a fragment without its passage, no text.
    expect((await ask(t.owner.db, t.X, order, inDays(-1))).error?.code).toBe(INVALID);
    expect((await ask(t.owner.db, t.X, {})).error?.code).toBe(INVALID);
    expect((await ask(t.owner.db, t.X, { ...order, entry: t.entries.a })).error?.code).toBe(
      INVALID,
    );
    expect((await ask(t.owner.db, t.X, { fragment: t.fragments.cctpA })).error?.code).toBe(INVALID);
    expect((await ask(t.owner.db, t.X, order, inDays(1), "  ")).error?.code).toBe(INVALID);
    expect(await ids(t.owner.db, "question")).toEqual([]);
  });

  it("stores a question from either side, with its due date entered by a person", async () => {
    const ours = await must(ask(t.owner.db, t.X, { order: t.orderX }, TODAY));
    const theirs = await must(
      ask(t.do1.db, t.X, { fragment: t.fragments.cctpA, passage: "débit de soufflage" }),
    );
    const onEntry = await must(ask(t.checker.db, t.X, { entry: t.entries.a }, inDays(3)));
    const rows = await must(
      t.owner.db
        .from("question")
        .select("id, party_id, asked_by, due_on, due_source, author_id, passage")
        .order("seq"),
    );
    expect(rows).toEqual([
      {
        id: ours,
        party_id: t.X,
        asked_by: "contractor",
        due_on: TODAY,
        due_source: "manual",
        author_id: t.owner.userId,
        passage: null,
      },
      {
        id: theirs,
        party_id: t.X,
        asked_by: "party",
        due_on: inDays(7),
        due_source: "manual",
        author_id: t.do1.userId,
        passage: "débit de soufflage",
      },
      {
        id: onEntry,
        party_id: t.X,
        asked_by: "contractor",
        due_on: inDays(3),
        due_source: "manual",
        author_id: t.checker.userId,
        passage: null,
      },
    ]);
    // A question with the other office.
    await must(ask(t.owner.db, t.Y, { entry: t.entries.b }));
  });
});

describe("answering and closing", () => {
  it("is done by the other side, then by the side that asked, each a new row", async () => {
    const [ours, theirs] = (
      await must(
        t.owner.db.from("question").select("id, party_id").eq("party_id", t.X).order("seq"),
      )
    ).map((q) => q.id) as [string, string];
    const answer = (db: Db, id = ours) =>
      db.rpc("answer_question", { p_question_id: id, p_body: "500 m3/h, voir l'article 1." });
    const close = (db: Db, id = ours) => db.rpc("close_question", { p_question_id: id });

    // The side that asked does not answer; another party, a limited account, an outsider neither.
    for (const db of [t.owner.db, t.checker.db, t.do2.db, t.limited.db, t.outsider.db])
      expect((await answer(db)).error?.code).toBe(PERMISSION_DENIED);
    expect(
      (await t.do1.db.rpc("answer_question", { p_question_id: ours, p_body: " " })).error?.code,
    ).toBe(INVALID);
    const answered = await must(answer(t.do1.db));
    expect((await answer(t.do1.db)).error?.code).toBe(QUESTION_RULE);
    // The answering side does not close; the asking side does, once; nothing after.
    expect((await close(t.do1.db)).error?.code).toBe(PERMISSION_DENIED);
    expect((await close(t.do2.db)).error?.code).toBe(PERMISSION_DENIED);
    const closed = await must(close(t.checker.db));
    expect((await close(t.owner.db)).error?.code).toBe(QUESTION_RULE);
    expect((await answer(t.do1.db)).error?.code).toBe(QUESTION_RULE);
    // The office closes its own question unanswered; it cannot be answered after.
    await must(close(t.do1.db, theirs));
    expect((await answer(t.owner.db, theirs)).error?.code).toBe(QUESTION_RULE);

    const events = await must(
      t.owner.db
        .from("question_event")
        .select("id, question_id, status, body, author_id")
        .order("seq"),
    );
    expect(events.slice(0, 2)).toEqual([
      {
        id: answered,
        question_id: ours,
        status: "answered",
        body: "500 m3/h, voir l'article 1.",
        author_id: t.do1.userId,
      },
      { id: closed, question_id: ours, status: "closed", body: null, author_id: t.checker.userId },
    ]);
    // Insert-only for everyone, and in the audit trail.
    const direct = await t.owner.db.from("question_event").insert({
      project_id: t.projectId,
      party_id: t.X,
      question_id: ours,
      status: "closed",
      author_id: t.owner.userId,
    });
    expect(direct.error?.code).toBe(PERMISSION_DENIED);
    expect(() =>
      ownerSql(`update public.question set due_on = due_on + 1 where id = '${ours}'`),
    ).toThrow();
    expect(() =>
      ownerSql(`update public.question_event set body = 'x' where id = '${answered}'`),
    ).toThrow();
    expect(() => ownerSql(`delete from public.question_event where id = '${closed}'`)).toThrow();
    const audited = ownerSql(`select count(*) from public.audit_event
      where table_name in ('question', 'question_event') and project_id = '${t.projectId}'`);
    expect(Number(audited)).toBe(4 + 3);
  });
});

describe("reading", () => {
  it("is for the two parties only: another party, a limited account or an outsider read nothing", async () => {
    const all = await ids(t.owner.db, "question");
    expect(all).toHaveLength(4);
    expect(await ids(t.checker.db, "question")).toEqual(all);
    const withX = (await must(t.owner.db.from("question").select("id").eq("party_id", t.X))).map(
      (q) => q.id,
    );
    expect(await ids(t.do1.db, "question")).toEqual(withX.sort());
    expect((await ids(t.do1.db, "question_event")).length).toBe(3);
    for (const db of [t.do2.db, t.limited.db, t.outsider.db]) {
      const theirs = await ids(db, "question");
      expect(theirs.filter((id) => withX.includes(id))).toEqual([]);
      expect(await ids(db, "question_event")).toEqual([]);
    }
    expect((await ids(t.do2.db, "question")).length).toBe(1);
    expect(await ids(t.limited.db, "question")).toEqual([]);
    expect(await ids(t.outsider.db, "question")).toEqual([]);
  });

  it("counts open and overdue questions per party exactly as their lists hold them", async () => {
    // Today and five days on: the open question due in three days becomes overdue.
    for (const [db, today] of [
      [t.owner.db, TODAY],
      [t.owner.db, inDays(5)],
      [t.do1.db, inDays(5)],
    ] as const) {
      const questions = await readQuestions(db, t.projectId, today);
      const counts = countQuestions(questions);
      for (const party of [t.X, t.Y])
        for (const filter of QUESTION_FILTERS)
          expect(counts[party]?.[filter] ?? 0).toBe(
            filterQuestions(questions, party, filter).length,
          );
    }
    const later = countQuestions(await readQuestions(t.owner.db, t.projectId, inDays(5)));
    // X: one closed, one closed unanswered, one open due in 3 days; Y: one open due in 7 days.
    expect(later).toEqual({ [t.X]: { open: 1, overdue: 1 }, [t.Y]: { open: 1, overdue: 0 } });
    expect(countQuestions(await readQuestions(t.do1.db, t.projectId, inDays(5)))).toEqual({
      [t.X]: { open: 1, overdue: 1 },
    });
    expect(countQuestions(await readQuestions(t.owner.db, t.projectId, TODAY))).toEqual({
      [t.X]: { open: 1, overdue: 0 },
      [t.Y]: { open: 1, overdue: 0 },
    });
  });
});

describe("within the scope of each account of the party (expert review M1, M2)", () => {
  it("is read, answered and closed only by an account that reads its cited piece or entry", async () => {
    const before = await ids(t.do1b.db, "question");
    const onPassage = await must(
      ask(t.do1.db, t.X, { fragment: t.fragments.cctpA, passage: "local technique" }),
    );
    const onEntry = await must(ask(t.owner.db, t.X, { entry: t.entries.a }));
    const onOrder = await must(ask(t.owner.db, t.X, { order: t.orderX }));
    // The contractor cites a piece only do1b's package holds: do1 does not read it.
    const onB = await must(
      ask(t.owner.db, t.X, { fragment: t.fragments.cctpB, passage: "Pompes du lot B." }),
    );
    const b = await ids(t.do1b.db, "question");
    expect(b.filter((id) => !before.includes(id))).toEqual([onOrder, onB].sort());
    const a = await ids(t.do1.db, "question");
    expect(a).toContain(onPassage);
    expect(a).toContain(onEntry);
    expect(a).not.toContain(onB);
    // Nor its passage: the row itself is not read.
    expect(
      await must(t.do1b.db.from("question").select("passage").in("id", [onPassage, onEntry])),
    ).toEqual([]);
    // It neither answers nor closes what it does not read; the account that reads it does.
    expect(
      (await t.do1b.db.rpc("answer_question", { p_question_id: onEntry, p_body: "Vu." })).error
        ?.code,
    ).toBe(PERMISSION_DENIED);
    expect((await t.do1b.db.rpc("close_question", { p_question_id: onPassage })).error?.code).toBe(
      PERMISSION_DENIED,
    );
    expect(
      (await t.do1.db.rpc("answer_question", { p_question_id: onB, p_body: "Vu." })).error?.code,
    ).toBe(PERMISSION_DENIED);
    await must(t.do1b.db.rpc("answer_question", { p_question_id: onB, p_body: "Débit relevé." }));
    await must(t.do1.db.rpc("answer_question", { p_question_id: onEntry, p_body: "Vu." }));
    // The events follow their question.
    const events = await must(t.do1b.db.from("question_event").select("question_id"));
    expect(events.map((e) => e.question_id)).not.toContain(onEntry);
    expect(events.map((e) => e.question_id)).toContain(onB);
    // Each account's counts still equal its lists.
    for (const db of [t.do1.db, t.do1b.db, t.owner.db]) {
      const questions = await readQuestions(db, t.projectId, inDays(10));
      const counts = countQuestions(questions);
      for (const filter of QUESTION_FILTERS)
        expect(counts[t.X]?.[filter] ?? 0).toBe(filterQuestions(questions, t.X, filter).length);
    }
  });

  it("never cites a reference text (R17's phase), whatever the party reads", async () => {
    const phases = ownerSql("select enum_range(null::public.fragment_phase)::text");
    // Before R17 the phase does not exist: nothing to cite.
    if (!phases.includes("reference")) return;
    const document = ownerSql(
      `select document_id from public.fragment where id = '${t.fragments.cctpA}'`,
    );
    // A fragment of phase `reference` on a piece the party reads, written as the owner with
    // triggers and foreign keys off: the function alone must refuse it.
    const fragment = ownerSql(`set session_replication_role = replica;
      insert into public.fragment (project_id, document_id, ordinal, text, phase)
      values ('${t.projectId}', '${document}', 1, 'Texte de norme FAB-STD-1.', 'reference')
      returning id;`).match(/[0-9a-f-]{36}/)?.[0];
    for (const db of [t.owner.db, t.do1.db])
      expect((await ask(db, t.X, { fragment, passage: "FAB-STD" })).error?.code).toBe(SHARE_RULE);
  });
});
