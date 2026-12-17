import { beforeAll, describe, expect, it } from "vitest";
import { digestProject } from "@/lib/digest/build";
import { readPmQuestions } from "@/lib/pm-questions/pm-questions.server";
import { countPmQuestions, inPmFilter, isWaiting } from "@/lib/pm-questions/state";
import { steeringLists } from "@/lib/steering/build";
import { readSteeringInput } from "@/lib/steering/steering.server";
import { addExternal, ok, piece } from "./access-setup";
import { type Db, newUser, ownerSql, serviceClient, storedAt } from "./helpers";
import { importReturn, must, newEntry, registerTeam, TODAY } from "./register-setup";

// R94: questions to the project manager. A passage must be an exact substring; each state is an
// inserted row; the steering figures and the digest count their lists; a relayed question shows
// the design office two dates and nothing else; an answer is never citable; an answer changing
// the contract without a change order is counted until one is linked; R11 matrix.

const PERMISSION_DENIED = "42501";
const INVALID = "22023";
const NOT_SUBSTRING = "23514";
const SOURCE = "AR200";
const PACKAGES = "AR201";
const STATE = "AR202";
const RELAYED = "AR203";
const NO_ANSWER = "AR204";
const TEXT = "Le débit de soufflage du local technique est de 500 m3/h.";

const inDays = (days: number, from = TODAY) => {
  const d = new Date(`${from}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const code = (r: { error: { code?: string } | null }) => r.error?.code;

type Account = Awaited<ReturnType<typeof newUser>>;
let t: Awaited<ReturnType<typeof registerTeam>> & {
  limitedA: Account;
  manager: Account;
  do1: Account;
  A: string;
  B: string;
  X: string;
  entryA: string;
  fragmentA: string;
  fragmentB: string;
  remarkB: string;
  remarkFragmentB: string | null;
  officeQuestion: string;
  ourQuestion: string;
  changeOrder: string;
};

type Source = {
  fragment?: string;
  passage?: string;
  comment?: string;
  entry?: string;
  finding?: string;
  relay?: string;
};
const raise = (db: Db, source: Source, packages: string[], due = inDays(7), body = "Débit ?") =>
  db.rpc("raise_pm_question", {
    p_project_id: t.projectId,
    p_body: body,
    p_due_on: due,
    p_work_package_ids: packages,
    p_fragment_id: source.fragment,
    p_passage: source.passage,
    p_comment_id: source.comment,
    p_entry_id: source.entry,
    p_finding_id: source.finding,
    p_relayed_question_id: source.relay,
  });

const state = (
  db: Db,
  id: string,
  status: "open" | "sent" | "answered" | "closed",
  extra: { on?: string; body?: string; fragment?: string; passage?: string; due?: string } = {},
) =>
  db.rpc("record_pm_question_state", {
    p_question_id: id,
    p_status: status,
    p_stated_on: extra.on,
    p_body: extra.body,
    p_fragment_id: extra.fragment,
    p_passage: extra.passage,
    p_due_on: extra.due,
  });

const visible = async (db: Db, table: "pm_question" | "pm_question_event" | "register_entry") =>
  (await must(db.from(table).select("id").eq("project_id", t.projectId))).map((r) => r.id);

beforeAll(async () => {
  const team = await registerTeam();
  const [limitedA, manager, do1] = await Promise.all([newUser(), newUser(), newUser()]);
  const { owner, projectId } = team;
  const wp = (c: string) =>
    must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: c,
        p_name: `Lot ${c}`,
        p_trade: "hvac",
      }),
    );
  const A = await wp("A");
  const B = await wp("B");
  const docA = await piece(owner.db, projectId, "cctp", [A], TEXT);
  const docB = await piece(owner.db, projectId, "cctp", [B], "Pompes du lot B.");
  const fragmentOf = async (document: string) =>
    (await must(owner.db.from("fragment").select("id").eq("document_id", document).single())).id;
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
  await must(
    owner.db.rpc("add_party_member", {
      p_party_id: internal,
      p_email: limitedA.email,
      p_work_package_ids: [A],
    }),
  );
  await must(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: limitedA.email,
      p_role: "producer",
    }),
  );
  // A reader: a member of the contractor's party who reads every work package and holds no role.
  await must(owner.db.rpc("add_party_member", { p_party_id: internal, p_email: manager.email }));
  const X = await must(owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE X" }));
  const entryA = await newEntry(owner.db, projectId, "NDC-PM-A", { work_package_id: A });
  await must(owner.db.rpc("assign_register_entry", { p_entry_id: entryA, p_party_id: X }));
  await addExternal(owner.db, X, do1.email, [A]);
  // The design office asks us a question about its entry; we ask it one too.
  const ask = (db: Db, body: string) =>
    must(
      db.rpc("ask_question", {
        p_party_id: X,
        p_body: body,
        p_due_on: inDays(7),
        p_entry_id: entryA,
      }),
    );
  const officeQuestion = await ask(do1.db, "Faut-il un clapet ?");
  const ourQuestion = await ask(owner.db, "Note à jour ?");
  // A review return with two remarks; the second one is sorted into package B.
  await importReturn(owner.db, projectId, "NDC-PM-A", "A", "B", [
    "Remarque du lot A.",
    "Remarque du lot B.",
  ]);
  const remarks = await must(
    owner.db.from("comment").select("id, ordinal").eq("project_id", projectId).order("ordinal"),
  );
  const remarkB = remarks[1]?.id as string;
  await ok(
    owner.db.rpc("set_work_package", {
      p_table: "comment",
      p_row_id: remarkB,
      p_work_package_id: B,
    }),
  );
  const remarkFragment = await owner.db
    .from("fragment")
    .select("id")
    .eq("comment_id", remarkB)
    .maybeSingle();
  const changeOrder = must(
    owner.db.rpc("import_change_order", {
      p_project_id: projectId,
      p_file_name: "FM-01.pdf",
      ...storedAt(projectId),
      p_fragments: [{ ordinal: 0, article: "2", page: 1, text: "Débit porté à 600 m3/h." }],
      p_number: "FM-01",
    }),
  );
  t = {
    ...team,
    limitedA,
    manager,
    do1,
    A,
    B,
    X,
    entryA,
    fragmentA: await fragmentOf(docA),
    fragmentB: await fragmentOf(docB),
    remarkB,
    remarkFragmentB: remarkFragment.data?.id ?? null,
    officeQuestion,
    ourQuestion,
    changeOrder: await changeOrder,
  };
});

describe("R94 raising a question", () => {
  it("refuses a passage that is not an exact substring of its fragment, or blank", async () => {
    const db = t.owner.db;
    expect(code(await raise(db, { fragment: t.fragmentA, passage: "500 m3/s" }, [t.A]))).toBe(
      NOT_SUBSTRING,
    );
    expect(code(await raise(db, { fragment: t.fragmentA, passage: " " }, [t.A]))).toBe(
      NOT_SUBSTRING,
    );
    expect(code(await raise(db, { fragment: t.fragmentA, passage: "500 m3/h" }, [t.A]))).toBe(
      undefined,
    );
  });

  it("asks for exactly one source, a due date today or later and work packages", async () => {
    const db = t.owner.db;
    expect(code(await raise(db, { entry: t.entryA, comment: t.remarkB }, [t.A]))).toBe(INVALID);
    expect(code(await raise(db, { entry: t.entryA }, [t.A], inDays(-1)))).toBe(INVALID);
    expect(code(await raise(db, { entry: t.entryA }, []))).toBe(PACKAGES);
    // A limited account names its own packages only.
    expect(code(await raise(t.limitedA.db, { entry: t.entryA }, [t.B]))).toBe(PACKAGES);
    expect(code(await raise(t.limitedA.db, { entry: t.entryA }, [t.A, t.B]))).toBe(PACKAGES);
    expect(code(await raise(t.limitedA.db, { entry: t.entryA }, [t.A]))).toBe(undefined);
  });

  it("refuses a source the account does not read, also a remark's own fragment", async () => {
    expect(code(await raise(t.limitedA.db, { comment: t.remarkB }, [t.A]))).toBe(SOURCE);
    expect(
      code(await raise(t.limitedA.db, { fragment: t.fragmentB, passage: "Pompes" }, [t.A])),
    ).toBe(SOURCE);
    // Probing the hidden text of a remark through its fragment answers the same, whatever the
    // guess.
    expect(t.remarkFragmentB).not.toBeNull();
    for (const guess of ["Remarque", "zzz"])
      expect(
        code(
          await raise(t.limitedA.db, { fragment: t.remarkFragmentB as string, passage: guess }, [
            t.A,
          ]),
        ),
      ).toBe(SOURCE);
  });

  it("refuses accounts without a role that deals with a design office, and outsiders", async () => {
    expect(code(await raise(t.manager.db, { entry: t.entryA }, [t.A]))).toBe(PERMISSION_DENIED);
    expect(code(await raise(t.outsider.db, { entry: t.entryA }, [t.A]))).toBe(PERMISSION_DENIED);
    expect(code(await raise(t.do1.db, { entry: t.entryA }, [t.A]))).toBe(PERMISSION_DENIED);
  });
});

describe("R94 states, as inserted rows", () => {
  let id: string;
  beforeAll(async () => {
    id = await must(raise(t.owner.db, { entry: t.entryA }, [t.A], inDays(3), "Cote de la gaine ?"));
  });

  it("writes each state as a row, keeps the history, and refuses an update or a delete", async () => {
    const db = t.owner.db;
    expect(code(await state(db, id, "answered", { on: TODAY }))).toBe(INVALID); // no text
    expect(code(await state(db, id, "sent", { on: inDays(1) }))).toBe(INVALID); // future
    expect(code(await state(db, id, "sent", { on: inDays(-10) }))).toBe(INVALID); // before raised
    expect(code(await state(db, id, "open", { due: inDays(5) }))).toBe(STATE); // already open
    expect(code(await state(db, id, "sent", { on: TODAY }))).toBe(undefined);
    expect(code(await state(db, id, "sent", { on: TODAY }))).toBe(STATE);
    expect(
      code(
        await state(db, id, "answered", {
          on: TODAY,
          body: "Cote 300 mm.",
          fragment: t.fragmentA,
          passage: "500 m3/s",
        }),
      ),
    ).toBe(NOT_SUBSTRING);
    expect(
      code(
        await state(db, id, "answered", {
          on: TODAY,
          body: "Cote 300 mm.",
          fragment: t.fragmentA,
          passage: "500 m3/h",
        }),
      ),
    ).toBe(undefined);
    expect(code(await state(db, id, "open"))).toBe(INVALID); // reopening needs a due date
    expect(code(await state(db, id, "closed"))).toBe(undefined);
    expect(code(await state(db, id, "open", { due: inDays(10) }))).toBe(undefined);

    const rows = await must(
      db.from("pm_question_event").select("status, due_on").eq("question_id", id).order("seq"),
    );
    expect(rows.map((r) => r.status)).toEqual(["open", "sent", "answered", "closed", "open"]);
    const [question] = (await readPmQuestions(db, t.projectId)).filter((q) => q.id === id);
    expect(question?.status).toBe("open");
    expect(question?.dueOn).toBe(inDays(10));
    expect(question?.answer?.passage?.passage).toBe("500 m3/h");

    const service = serviceClient();
    expect(
      (await service.from("pm_question_event").update({ body: "x" }).eq("question_id", id)).error,
    ).not.toBeNull();
    expect(
      (await service.from("pm_question_event").delete().eq("question_id", id)).error,
    ).not.toBeNull();
    expect(
      (await service.from("pm_question").update({ body: "x" }).eq("id", id)).error,
    ).not.toBeNull();
  });

  it("never lets an answer be cited: no foreign key reaches a question's rows from elsewhere", () => {
    const referencing = ownerSql(`
      select string_agg(distinct conrelid::regclass::text, ',' order by conrelid::regclass::text)
      from pg_constraint
      where contype = 'f'
        and confrelid in ('public.pm_question'::regclass, 'public.pm_question_event'::regclass,
          'public.pm_answer_source'::regclass)`);
    expect(referencing.split(",").every((table) => table.startsWith("pm_"))).toBe(true);
    // Citations, check inputs and requirements cite fragments, never a question's row.
    const cited = ownerSql(`
      select string_agg(distinct confrelid::regclass::text, ',')
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f' and a.attname = 'fragment_id'
        and c.conrelid in ('public.citation'::regclass, 'public.check_input'::regclass,
          'public.requirement'::regclass)`);
    expect(cited).toBe("fragment");
  });
});

describe("R94 an answer that changes the contract", () => {
  it("is counted until a change order is linked, the same for every reader", async () => {
    const db = t.owner.db;
    const id = await must(raise(db, { entry: t.entryA }, [t.A], inDays(3), "Débit modifié ?"));
    expect(
      code(
        await db.rpc("mark_pm_answer_contract", { p_question_id: id, p_changes_contract: true }),
      ),
    ).toBe(NO_ANSWER);
    // A null link is a link, and needs the mark too (review finding).
    expect(
      code(
        await db.rpc("link_pm_question_change_order", {
          p_question_id: id,
          p_document_id: t.changeOrder,
          p_linked: undefined,
        }),
      ),
    ).toBe(NO_ANSWER);
    await must(state(db, id, "answered", { on: TODAY, body: "Oui, 600 m3/h." }));
    await must(db.rpc("mark_pm_answer_contract", { p_question_id: id, p_changes_contract: true }));
    const counted = async (reader: Db) =>
      (await readPmQuestions(reader, t.projectId))
        .filter((q) => inPmFilter(q, "contract"))
        .map((q) => q.id);
    expect(await counted(db)).toContain(id);
    expect(await counted(t.limitedA.db)).toContain(id);
    await must(
      db.rpc("link_pm_question_change_order", {
        p_question_id: id,
        p_document_id: t.changeOrder,
        p_linked: true,
      }),
    );
    expect(await counted(db)).not.toContain(id);
    // The limited account does not read the change order (no package), and counts the same.
    expect(await counted(t.limitedA.db)).not.toContain(id);
    await must(
      db.rpc("link_pm_question_change_order", {
        p_question_id: id,
        p_document_id: t.changeOrder,
        p_linked: false,
      }),
    );
    expect(await counted(db)).toContain(id);
  });
});

describe("R94 steering and digest", () => {
  it("counts in each figure the list it opens, and the digest the same numbers", async () => {
    const later = inDays(30);
    const input = await readSteeringInput(t.owner.db, t.projectId, later);
    if (!input) throw new Error("no steering");
    const lists = steeringLists(input);
    const questions = await readPmQuestions(t.owner.db, t.projectId, later);
    const waiting = questions.filter((q) => isWaiting(q.status)).map((q) => q.id);
    expect(lists.pm_questions_waiting.map((i) => i.id).sort()).toEqual([...waiting].sort());
    expect(lists.pm_questions_overdue.map((i) => i.id).sort()).toEqual(
      questions
        .filter((q) => q.overdue)
        .map((q) => q.id)
        .sort(),
    );
    expect(lists.pm_questions_overdue.length).toBeGreaterThan(0);
    const counts = countPmQuestions(questions);
    expect(lists.pm_questions_waiting).toHaveLength(counts.waiting);
    expect(lists.pm_questions_overdue).toHaveLength(counts.overdue);
    expect(lists.answers_changing_contract_without_change_order).toHaveLength(counts.contract);
    const digest = digestProject(t.projectId, input);
    expect(digest.figures.pm_questions_waiting).toBe(counts.waiting);
    expect(digest.figures.pm_questions_overdue).toBe(counts.overdue);
  });

  it("shows waiting for an answer on an entry with an open question, derived from the rows", async () => {
    const waiting = await must(t.owner.db.rpc("pm_waiting_entries", { p_project_id: t.projectId }));
    expect(waiting).toContain(t.entryA);
    expect(await must(t.do1.db.rpc("pm_waiting_entries", { p_project_id: t.projectId }))).toEqual(
      [],
    );
  });
});

describe("R94 the relay of a design office's question", () => {
  let relayId: string;
  beforeAll(async () => {
    relayId = await must(
      raise(t.owner.db, { relay: t.officeQuestion }, [t.A], inDays(4), "Le BE demande un clapet."),
    );
  });

  it("relays only a question the office asked, once", async () => {
    expect(code(await raise(t.owner.db, { relay: t.officeQuestion }, [t.A]))).toBe(RELAYED);
    expect(code(await raise(t.owner.db, { relay: t.ourQuestion }, [t.A]))).toBe(SOURCE);
    // A limited account reads no R14 question: it relays none.
    expect(code(await raise(t.limitedA.db, { relay: t.officeQuestion }, [t.A]))).toBe(SOURCE);
  });

  it("shows the office the two dates and nothing else", async () => {
    expect(await visible(t.do1.db, "pm_question")).toEqual([]);
    expect(await visible(t.do1.db, "pm_question_event")).toEqual([]);
    const before = await must(t.do1.db.rpc("pm_relay_states", { p_project_id: t.projectId }));
    expect(before).toEqual([
      { question_id: t.officeQuestion, relayed_on: TODAY, answer_received_on: null },
    ]);
    await must(state(t.owner.db, relayId, "sent", { on: TODAY }));
    await must(state(t.owner.db, relayId, "answered", { on: TODAY, body: "Oui, un clapet CF." }));
    const after = await must(t.do1.db.rpc("pm_relay_states", { p_project_id: t.projectId }));
    expect(after).toEqual([
      { question_id: t.officeQuestion, relayed_on: TODAY, answer_received_on: TODAY },
    ]);
    // Only these three keys: no text, no state, no package.
    expect(Object.keys(after[0] ?? {}).sort()).toEqual([
      "answer_received_on",
      "question_id",
      "relayed_on",
    ]);
    // Closed, reopened, closed again with no new answer: this round has no answer received.
    await must(state(t.owner.db, relayId, "closed"));
    await must(state(t.owner.db, relayId, "open", { due: inDays(5) }));
    await must(state(t.owner.db, relayId, "closed"));
    expect(await must(t.do1.db.rpc("pm_relay_states", { p_project_id: t.projectId }))).toEqual([
      { question_id: t.officeQuestion, relayed_on: TODAY, answer_received_on: null },
    ]);
  });

  it("dates a round's answer not before its reopening", async () => {
    const id = await must(raise(t.owner.db, { entry: t.entryA }, [t.A], inDays(4), "Hauteur ?"));
    // Raised ten days ago, sent eight days ago, answered five days ago, reopened today.
    ownerSql(`set session_replication_role = replica;
      update public.pm_question set created_at = now() - interval '10 days' where id = '${id}';
      update public.pm_question_event set created_at = now() - interval '10 days'
        where question_id = '${id}';`);
    await must(state(t.owner.db, id, "sent", { on: inDays(-8) }));
    await must(state(t.owner.db, id, "answered", { on: inDays(-5), body: "Non." }));
    await must(state(t.owner.db, id, "open", { due: inDays(5) }));
    expect(code(await state(t.owner.db, id, "answered", { on: inDays(-3), body: "Oui." }))).toBe(
      INVALID,
    );
    expect(code(await state(t.owner.db, id, "sent", { on: inDays(-3) }))).toBe(INVALID);
    await must(state(t.owner.db, id, "answered", { on: TODAY, body: "Oui." }));
  });

  it("never shows a limited account a waiting badge from a relay it cannot read", async () => {
    // An entry of package A with only a relayed question: the limited account reads the entry,
    // not the relay (full accounts only), so the badge must not tell it the relay exists.
    const entry = await newEntry(t.owner.db, t.projectId, "NDC-PM-A2", { work_package_id: t.A });
    await must(t.owner.db.rpc("assign_register_entry", { p_entry_id: entry, p_party_id: t.X }));
    const asked = await must(
      t.do1.db.rpc("ask_question", {
        p_party_id: t.X,
        p_body: "Quel débit ?",
        p_due_on: inDays(7),
        p_entry_id: entry,
      }),
    );
    await must(raise(t.owner.db, { relay: asked }, [t.A], inDays(4), "Quel débit retenir ?"));
    const args = { p_project_id: t.projectId };
    expect(await must(t.owner.db.rpc("pm_waiting_entries", args))).toContain(entry);
    // It reads the entry itself, so only the relay's own reading can hide the badge.
    expect(await visible(t.limitedA.db, "register_entry")).toContain(entry);
    expect(await must(t.limitedA.db.rpc("pm_waiting_entries", args))).not.toContain(entry);
  });
});

describe("R94 who reads (R11 matrix)", () => {
  it("lets a limited account read only questions whose every package is its own", async () => {
    const onA = await must(raise(t.owner.db, { entry: t.entryA }, [t.A]));
    const onAB = await must(raise(t.owner.db, { entry: t.entryA }, [t.A, t.B]));
    const onB = await must(raise(t.owner.db, { fragment: t.fragmentB, passage: "Pompes" }, [t.B]));
    const limited = await visible(t.limitedA.db, "pm_question");
    expect(limited).toContain(onA);
    expect(limited).not.toContain(onAB);
    expect(limited).not.toContain(onB);
    const full = await visible(t.checker.db, "pm_question");
    expect(full).toEqual(expect.arrayContaining([onA, onAB, onB]));
    // A finding or a relay is read with full access only.
    const relayed = (await readPmQuestions(t.limitedA.db, t.projectId)).filter(
      (q) => q.source.kind === "relay",
    );
    expect(relayed).toEqual([]);
    expect(await visible(t.manager.db, "pm_question")).toEqual([]);
    expect(await visible(t.outsider.db, "pm_question")).toEqual([]);
    expect(await visible(t.do1.db, "pm_question")).toEqual([]);
    for (const reader of [t.manager, t.outsider, t.do1])
      expect(
        (
          await must(
            reader.db.from("pm_answer_source").select("event_id").eq("project_id", t.projectId),
          )
        ).length,
      ).toBe(0);
  });
});
