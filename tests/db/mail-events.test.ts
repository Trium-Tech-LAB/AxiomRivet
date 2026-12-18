import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { translate, translatePlural } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { MAIL_EVENT_KINDS, type MailEventKind, OUR_KINDS } from "@/lib/mail-events/build";
import { MAIL_EVENT_MAX_AGE_MS, runMailEvents } from "@/lib/mail-events/run.server";
import { type AccessProject, accessProject, addExternal, ok } from "./access-setup";
import { acrossProject } from "./across-setup";
import { type Db, newUser, noteStored, ownerSql, serviceClient } from "./helpers";
import { event, must, newEntry } from "./register-setup";

// R97: event e-mails without content. Each event goes to the accounts that read its object, under
// their own policies at the sending, and to no other; one e-mail per person for the events of a
// window; nothing for a kind a person turned off, for an account withdrawn, for the person who
// acted, or without a mail server; no title, code, passage or file name in any e-mail.

const PUBLIC = "https://axiomrivet.example.test";
const WINDOW = 15;
const later = () => Date.now() + 2 * WINDOW * 60_000;
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

type Mail = { to: string; subject: string; text: string };
type Account = Awaited<ReturnType<typeof newUser>>;
let p: AccessProject;
let secret: string;
let do1b: Account;
let late: Account;
/** Words of the project that no e-mail may hold. */
const canaries = [
  "CANARY-ENTRY-M",
  "CANARY-ENTRY-N",
  "Canary instructions for the office",
  "Canary question body",
  "Canary answer body",
  "canary-note-M.pdf",
];
const mails: Mail[] = [];
let report: Awaited<ReturnType<typeof runMailEvents>>;

const run = (extra: { mailOn?: boolean; now?: () => number } = {}) =>
  runMailEvents({
    service: serviceClient(),
    secret,
    publicUrl: PUBLIC,
    mailOn: extra.mailOn ?? true,
    windowMinutes: WINDOW,
    now: extra.now ?? later,
    projectId: p.projectId,
    send: async (to, subject, text) => {
      mails.push({ to, subject, text });
    },
  });

/** The events of the project and, for each, who was mailed. */
async function deliveries() {
  const events = await must(
    serviceClient()
      .from("mail_event")
      .select("id, kind, party_id, object_table, object_id, actor_id")
      .eq("project_id", p.projectId)
      .order("seq"),
  );
  const rows = await must(
    serviceClient()
      .from("mail_delivery")
      .select("event_id, user_id, outcome")
      .in(
        "event_id",
        events.map((e) => e.id),
      ),
  );
  return events.map((e) => ({
    ...e,
    mailed: rows.filter((r) => r.event_id === e.id && r.outcome === "mailed").map((r) => r.user_id),
    rows: rows.filter((r) => r.event_id === e.id),
  }));
}

async function deposit(db: Db, entryId: string, fileName: string) {
  const bytes = new TextEncoder().encode(randomUUID());
  const sha = createHash("sha256").update(bytes).digest("hex");
  await serviceClient()
    .storage.from("documents")
    .upload(`${p.projectId}/${sha}`, bytes, { contentType: "application/pdf" });
  await noteStored(db, p.projectId, sha);
  return must(
    db.rpc("deposit_index_file", {
      p_entry_id: entryId,
      p_index: "A",
      p_file_name: fileName,
      p_sha256: sha,
      p_byte_size: bytes.length,
    }),
  );
}

const order = (db: Db, party: string, entry: string) =>
  must(
    db.rpc("send_order", {
      p_party_id: party,
      p_entries: [{ entry_id: entry, due_on: inDays(14) }],
      p_instructions: canaries[2] as string,
      p_formats: ["pdf_text_layer"],
      p_document_ids: [party === p.parties.Y ? p.docs.cctpB : p.docs.cctpA],
    }),
  );

beforeAll(async () => {
  p = await accessProject();
  secret = ownerSql("select current_setting('app.settings.jwt_secret')");
  [do1b, late] = await Promise.all([newUser(), newUser()]);
  // A second account of office X, on package B only; an account of ours withdrawn later.
  await addExternal(p.owner.db, p.parties.X, do1b.email, [p.wp.B]);
  await ok(
    p.owner.db.rpc("add_party_member", { p_party_id: p.parties.internal, p_email: late.email }),
  );
  // The French locale for one office account.
  await ok(p.do1.db.from("person_preference").upsert({ locale: "fr" }, { onConflict: "user_id" }));

  // Entry M, package A, office X: an order, its acknowledgement, a deposit, a return.
  const m = await newEntry(p.owner.db, p.projectId, canaries[0] as string, {
    work_package_id: p.wp.A,
  });
  await must(p.owner.db.rpc("assign_register_entry", { p_entry_id: m, p_party_id: p.parties.X }));
  const orderM = await order(p.owner.db, p.parties.X, m);
  await must(p.do1.db.rpc("acknowledge_order", { p_order_id: orderM }));
  await deposit(p.do1.db, m, canaries[5] as string);
  await must(event(p.checker.db, m, "verification_returned", { reason: "Revoir le débit" }));
  // Entry N, package B, office Y: a deposit our limited account (package A) does not read.
  const n = await newEntry(p.owner.db, p.projectId, canaries[1] as string, {
    work_package_id: p.wp.B,
  });
  await must(p.owner.db.rpc("assign_register_entry", { p_entry_id: n, p_party_id: p.parties.Y }));
  await order(p.owner.db, p.parties.Y, n);
  await deposit(p.do2.db, n, "note-N.pdf");
  // A question of ours to X, answered by X then closed by us; one of X's, answered by us.
  const ask = (db: Db) =>
    must(
      db.rpc("ask_question", {
        p_party_id: p.parties.X,
        p_body: canaries[3] as string,
        p_due_on: inDays(7),
        p_order_id: orderM,
      }),
    );
  const ours = await ask(p.owner.db);
  await must(
    p.do1.db.rpc("answer_question", { p_question_id: ours, p_body: canaries[4] as string }),
  );
  await must(p.owner.db.rpc("close_question", { p_question_id: ours }));
  const theirs = await ask(p.do1.db);
  await must(
    p.owner.db.rpc("answer_question", { p_question_id: theirs, p_body: canaries[4] as string }),
  );
  // Withdrawn before the sending.
  await ok(
    p.owner.db.rpc("revoke_party_member", { p_project_id: p.projectId, p_user_id: late.userId }),
  );
}, 300_000);

describe("R97 event e-mails", () => {
  it("records each event, ids only, and sends nothing before its window has ended", async () => {
    const events = await deliveries();
    const kinds = events.map((e) => e.kind);
    for (const kind of [
      "order_sent",
      "order_acknowledged",
      "index_deposited",
      "index_returned",
      "question_asked",
      "party_question_answered",
      "question_closed",
      "party_question_asked",
      "question_answered",
    ] satisfies MailEventKind[])
      expect(kinds).toContain(kind);
    // Nothing is taken yet: every event is younger than the window that ends after it.
    expect((await run({ now: () => Date.now() })).events).toBe(0);
    expect(mails).toEqual([]);
    // Nobody reads the outbox through the API.
    for (const db of [p.owner.db, p.do1.db])
      expect((await db.from("mail_event").select("id")).error?.code).toBe("42501");
  });

  it("sends each event to the accounts that read its object, and to no other", async () => {
    report = await run();
    expect(report.failed).toEqual({});
    const events = await deliveries();
    const office = [p.do1.userId, p.do2.userId, do1b.userId];
    const members: Record<string, string[]> = {
      [p.parties.X]: [p.do1.userId, do1b.userId],
      [p.parties.Y]: [p.do2.userId],
    };
    for (const e of events) {
      // Never the actor, never an account withdrawn, never an outsider of the side.
      expect(e.mailed).not.toContain(e.actor_id);
      expect(e.mailed).not.toContain(p.revoked.userId);
      expect(e.mailed).not.toContain(late.userId);
      if (OUR_KINDS.includes(e.kind)) for (const id of office) expect(e.mailed).not.toContain(id);
      // An office's event goes to that office's members only.
      else for (const id of e.mailed) expect(members[e.party_id as string], e.kind).toContain(id);
      // Each person mailed reads the object through their own session, and each person not
      // mailed as a reader does not.
      for (const row of e.rows) {
        const account = [p.owner, p.checker, p.limited, p.do1, p.do2, do1b].find(
          (a) => a.userId === row.user_id,
        );
        if (!account || row.outcome === "opted_out") continue;
        const { data } = await account.db
          .from(e.object_table as "party_order")
          .select("id")
          .eq("id", e.object_id)
          .maybeSingle();
        expect(row.outcome, `${e.kind} for ${row.user_id}`).toBe(data ? "mailed" : "not_reader");
      }
    }
    const of = (kind: MailEventKind) => events.filter((e) => e.kind === kind);
    expect(of("order_sent").some((e) => e.mailed.includes(p.do1.userId))).toBe(true);
    expect(of("order_sent").some((e) => e.mailed.includes(p.do2.userId))).toBe(true);
    // The second account of X reads the order, not entry M of package A: no return for it.
    expect(of("index_returned")[0]?.mailed).toEqual([p.do1.userId]);
    // Our side learns of both deposits, but the limited account (package A) of M's only.
    const [depositM, depositN] = of("index_deposited");
    expect(depositM?.mailed).toEqual(expect.arrayContaining([p.owner.userId, p.limited.userId]));
    expect(depositN?.mailed).toContain(p.owner.userId);
    expect(depositN?.mailed).not.toContain(p.limited.userId);
    expect(of("party_question_asked")[0]?.mailed).toContain(p.owner.userId);
    expect(of("question_answered")[0]?.mailed).toContain(p.do1.userId);
  });

  it("sends one e-mail per person for the window, in their language, with no content", async () => {
    const to = (account: { email: string }) => mails.filter((m) => m.to === account.email);
    expect(to(p.owner)).toHaveLength(1);
    expect(to(p.do1)).toHaveLength(1);
    expect(to(late)).toEqual([]);
    expect(to(p.revoked)).toEqual([]);
    const [french] = to(p.do1);
    expect(french?.text).toContain(translate("fr", "mail.events.kinds.order_sent"));
    expect(french?.subject).toBe(
      translatePlural("fr", "mail.events.subject", Number(french?.subject.match(/\d+/)?.[0])),
    );
    const [english] = to(p.owner);
    expect(english?.text).toContain(translate("en", "mail.events.kinds.index_deposited"));
    expect(english?.text).toContain(`${PUBLIC}/projects/${p.projectId}/register`);
    const name = (
      await must(p.owner.db.from("project").select("name").eq("id", p.projectId).single())
    ).name;
    for (const mail of mails) {
      for (const canary of [...canaries, name]) expect(mail.text).not.toContain(canary);
      expect(findBannedWords(mail.text)).toEqual([]);
      expect(mail.subject).not.toContain(name);
    }
    expect(report.mails).toBe(new Set(mails.map((m) => m.to)).size);
  });

  it("sends no event twice", async () => {
    const before = mails.length;
    expect((await run()).events).toBe(0);
    expect(mails.length).toBe(before);
  });

  it("sends nothing of a kind a person turned off", async () => {
    await ok(
      p.owner.db
        .from("person_preference")
        .upsert({ mail_opt_out: ["index_deposited"] }, { onConflict: "user_id" }),
    );
    const n = await newEntry(p.owner.db, p.projectId, "MAIL-OPT", { work_package_id: p.wp.B });
    await must(p.owner.db.rpc("assign_register_entry", { p_entry_id: n, p_party_id: p.parties.Y }));
    await order(p.owner.db, p.parties.Y, n);
    await deposit(p.do2.db, n, "note-O.pdf");
    const before = mails.length;
    await run();
    const deposited = (await deliveries()).filter((e) => e.kind === "index_deposited").at(-1);
    expect(deposited?.rows.find((r) => r.user_id === p.owner.userId)?.outcome).toBe("opted_out");
    expect(deposited?.mailed).toContain(p.checker.userId);
    expect(mails.slice(before).map((m) => m.to)).not.toContain(p.owner.email);
    // The person's own row only: another account cannot set it.
    const { error } = await p.do1.db
      .from("person_preference")
      .update({ mail_opt_out: ["order_sent"] })
      .eq("user_id", p.owner.userId)
      .select();
    expect(error === null ? "updated nothing" : error.code).toBeTruthy();
    expect(
      ownerSql(
        `select mail_opt_out from public.person_preference where user_id = '${p.owner.userId}'`,
      ),
    ).toBe("{index_deposited}");
  });

  it("tells the office of a return, never our side when the entry is taken back in-house", async () => {
    const own = await newEntry(p.owner.db, p.projectId, "MAIL-OWN", { work_package_id: p.wp.A });
    await must(
      p.owner.db.rpc("assign_register_entry", { p_entry_id: own, p_party_id: p.parties.internal }),
    );
    await must(event(p.owner.db, own, "drafted", { index: "A" }));
    const returned = await must(
      event(p.checker.db, own, "verification_returned", { reason: "Revoir" }),
    );
    const events = await must(
      serviceClient()
        .from("mail_event")
        .select("id")
        .eq("object_id", returned as string),
    );
    expect(events).toEqual([]);
  });

  it("sends nothing to a person whose scope was narrowed before the sending", async () => {
    const narrow = await newUser();
    await ok(
      p.owner.db.rpc("add_party_member", {
        p_party_id: p.parties.internal,
        p_email: narrow.email,
        p_work_package_ids: [p.wp.A],
      }),
    );
    const q = await newEntry(p.owner.db, p.projectId, "MAIL-NARROW", { work_package_id: p.wp.A });
    await must(p.owner.db.rpc("assign_register_entry", { p_entry_id: q, p_party_id: p.parties.X }));
    await order(p.owner.db, p.parties.X, q);
    await deposit(p.do1.db, q, "note-Q.pdf");
    const [deposited] = await must(
      serviceClient()
        .from("mail_event")
        .select("id, object_id")
        .eq("project_id", p.projectId)
        .eq("kind", "index_deposited")
        .order("seq", { ascending: false })
        .limit(1),
    );
    // The person reads the deposit, until their scope moves to package B.
    const readsIt = async () =>
      (
        await narrow.db
          .from("index_file")
          .select("id")
          .eq("id", deposited?.object_id as string)
      ).data?.length;
    expect(await readsIt()).toBe(1);
    await ok(
      p.owner.db.rpc("set_member_scope", {
        p_project_id: p.projectId,
        p_user_id: narrow.userId,
        p_work_package_ids: [p.wp.B],
      }),
    );
    expect(await readsIt()).toBe(0);
    await run();
    const rows = await must(
      serviceClient()
        .from("mail_delivery")
        .select("user_id, outcome")
        .eq("event_id", deposited?.id as string),
    );
    expect(rows.find((r) => r.user_id === narrow.userId)?.outcome).toBe("not_reader");
    expect(mails.map((m) => m.to)).not.toContain(narrow.email);
  });

  it("records nobody as not eligible when the Auth read fails: the next run sends", async () => {
    const r = await newEntry(p.owner.db, p.projectId, "MAIL-AUTH", { work_package_id: p.wp.A });
    await must(p.owner.db.rpc("assign_register_entry", { p_entry_id: r, p_party_id: p.parties.X }));
    const sent = await order(p.owner.db, p.parties.X, r);
    const before = mails.length;
    // Auth down while the database answers: every account read fails.
    const down = serviceClient();
    down.auth.admin.getUserById = async () =>
      ({ data: { user: null }, error: new Error("auth down") }) as never;
    await expect(
      runMailEvents({
        service: down,
        secret,
        publicUrl: PUBLIC,
        mailOn: true,
        windowMinutes: WINDOW,
        now: later,
        projectId: p.projectId,
        send: async (to, subject, text) => {
          mails.push({ to, subject, text });
        },
      }),
    ).rejects.toMatchObject({ code: "read_user" });
    expect(mails.length).toBe(before);
    const [e] = await must(
      serviceClient()
        .from("mail_event")
        .select("id")
        .eq("object_id", sent as string),
    );
    const id = e?.id as string;
    const outcomes = async () =>
      (await must(serviceClient().from("mail_delivery").select("outcome").eq("event_id", id))).map(
        (x) => x.outcome,
      );
    // Only an opt-out, read from the database, may be recorded before the read fails.
    expect((await outcomes()).filter((o) => o !== "opted_out")).toEqual([]);
    expect(
      await must(serviceClient().from("mail_event_handled").select("event_id").eq("event_id", id)),
    ).toEqual([]);
    await run();
    expect(await outcomes()).toContain("mailed");
  });

  it("stops the run, handling nothing, when the reads are refused", async () => {
    const r = await newEntry(p.owner.db, p.projectId, "MAIL-SECRET", { work_package_id: p.wp.A });
    await must(p.owner.db.rpc("assign_register_entry", { p_entry_id: r, p_party_id: p.parties.X }));
    const sent = await order(p.owner.db, p.parties.X, r);
    const before = mails.length;
    await expect(
      runMailEvents({
        service: serviceClient(),
        secret: "a-signing-secret-the-database-does-not-know-00",
        publicUrl: PUBLIC,
        mailOn: true,
        windowMinutes: WINDOW,
        now: later,
        projectId: p.projectId,
        send: async (to, subject, text) => {
          mails.push({ to, subject, text });
        },
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^read/) });
    expect(mails.length).toBe(before);
    const [e] = await must(
      serviceClient()
        .from("mail_event")
        .select("id")
        .eq("object_id", sent as string),
    );
    const id = e?.id as string;
    expect(
      await must(serviceClient().from("mail_delivery").select("id").eq("event_id", id)),
    ).toEqual([]);
    expect(
      await must(serviceClient().from("mail_event_handled").select("event_id").eq("event_id", id)),
    ).toEqual([]);
    // The next run, with the right secret, sends it.
    await run();
    expect(
      (await must(serviceClient().from("mail_delivery").select("outcome").eq("event_id", id))).map(
        (x) => x.outcome,
      ),
    ).toContain("mailed");
  });

  it("sends nothing without a mail server, and nothing for an event taken too late", async () => {
    const fresh = async (code: string) => {
      const id = await newEntry(p.owner.db, p.projectId, code, { work_package_id: p.wp.A });
      await must(
        p.owner.db.rpc("assign_register_entry", { p_entry_id: id, p_party_id: p.parties.X }),
      );
      return id;
    };
    await order(p.owner.db, p.parties.X, await fresh("MAIL-OFF"));
    const before = mails.length;
    const off = await run({ mailOn: false });
    expect(off.noServer).toBeGreaterThan(0);
    expect(mails.length).toBe(before);
    await order(p.owner.db, p.parties.X, await fresh("MAIL-OLD"));
    const old = await run({ now: () => Date.now() + MAIL_EVENT_MAX_AGE_MS + 3_600_000 });
    expect(old.expired).toBeGreaterThan(0);
    expect(mails.length).toBe(before);
  });

  it("names every kind in both languages", () => {
    for (const locale of ["en", "fr"] as const)
      for (const kind of MAIL_EVENT_KINDS) {
        const label = translate(locale, `mail.events.kinds.${kind}`);
        expect(label).not.toContain("mail.events");
        expect(findBannedWords(label)).toEqual([]);
      }
  });
});

describe("R97 a rework package", () => {
  it("tells the office's member, and nobody of ours", async () => {
    const t = await acrossProject();
    const sent: Mail[] = [];
    const out = await runMailEvents({
      service: serviceClient(),
      secret,
      publicUrl: PUBLIC,
      mailOn: true,
      windowMinutes: WINDOW,
      now: later,
      projectId: t.projectId,
      send: async (to, subject, text) => {
        sent.push({ to, subject, text });
      },
    });
    expect(out.failed).toEqual({});
    const events = await must(
      serviceClient().from("mail_event").select("id, kind").eq("project_id", t.projectId),
    );
    const rework = events.filter((e) => e.kind === "rework_sent");
    expect(rework.length).toBeGreaterThan(0);
    const rows = await must(
      serviceClient()
        .from("mail_delivery")
        .select("user_id, outcome")
        .in(
          "event_id",
          rework.map((e) => e.id),
        ),
    );
    expect(rows.filter((r) => r.outcome === "mailed").map((r) => r.user_id)).toEqual(
      rework.map(() => t.office.userId),
    );
    const mail = sent.find((m) => m.to === t.office.email);
    expect(mail?.text).toContain(translate("en", "mail.events.kinds.rework_sent"));
    expect(mail?.text).toContain(`${PUBLIC}/projects/${t.projectId}/office`);
  }, 300_000);
});
