import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { translate } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { type DigestProject, digestProject } from "@/lib/digest/build";
import { digestFor, personClient, runDigest } from "@/lib/digest/run.server";
import { DIGEST_READS } from "@/lib/digest/token.server";
import { send } from "@/lib/mail.server";
import { parisToday } from "@/lib/register/rank";
import { FIGURES } from "@/lib/steering/build";
import { readSteering, readSteeringInput } from "@/lib/steering/steering.server";
import { mailEnv, waitForMessage } from "../mail";
import { type AccessProject, accessProject, ok } from "./access-setup";
import { anonClient, type Db, ownerSql, serviceClient } from "./helpers";
import { must, newEntry } from "./register-setup";

// R42 (step 51 item 3 of docs/PLAN-v3.md): the daily digest. Each person's numbers are read as
// that person, through their own policies: they equal what that person's steering view counts, a
// limited account gets only its packages, a design office gets nothing. The e-mail holds counts
// and links only; a person may turn it off; an account without a second factor is skipped; a
// day is sent once; the command's client cannot write.

const PUBLIC = "https://axiomrivet.example.test";
const day = parisToday();
let p: AccessProject;
let secret: string;
let projectName: string;
/** Every remark text and file name of the project: none may reach an e-mail. */
let sentinels: string[];
const codes = ["DG-LATE-A", "DG-LATE-B"];

/** The person's digest numbers, as the command reads them. */
const digestOf = async (userId: string) => digestFor(personClient(secret, userId), day);

/** What the person's own session counts, in the same shape. */
const viewOf = async (db: Db): Promise<DigestProject> => {
  const input = await readSteeringInput(db, p.projectId, day);
  if (!input) throw new Error("no steering");
  return digestProject(p.projectId, input);
};

beforeAll(async () => {
  p = await accessProject();
  secret = ownerSql("select current_setting('app.settings.jwt_secret')");
  for (const [code, wp] of [
    [codes[0], p.wp.A],
    [codes[1], p.wp.B],
  ] as const)
    await newEntry(p.owner.db, p.projectId, code as string, {
      planned_on: "2026-01-05",
      work_package_id: wp,
    });
  projectName = (
    await must(p.owner.db.from("project").select("name").eq("id", p.projectId).single())
  ).name;
  expect(projectName.length).toBeGreaterThan(0);
  const remarks = await must(
    p.owner.db.from("comment").select("original_text").eq("project_id", p.projectId),
  );
  const files = await must(
    p.owner.db.from("document").select("file_name").eq("project_id", p.projectId),
  );
  sentinels = [...remarks.map((r) => r.original_text), ...files.map((f) => f.file_name)].filter(
    (s) => s.length >= 6,
  );
  expect(remarks.length).toBeGreaterThan(0);
  expect(files.length).toBeGreaterThan(0);
}, 180_000);

describe("R42 daily digest", () => {
  it("reads each person's numbers as that person: equal to their own steering view", async () => {
    for (const account of [p.owner, p.limited]) {
      const [digest] = await digestOf(account.userId);
      expect(digest).toEqual(await viewOf(account.db));
    }
    const owner = (await digestOf(p.owner.userId))[0] as DigestProject;
    const limited = (await digestOf(p.limited.userId))[0] as DigestProject;
    // The owner sees both late documents; the limited account (package A) only its own.
    expect(owner.figures.documents_late).toBeGreaterThan(limited.figures.documents_late);
    expect(owner.alerts.late_document).toBeGreaterThan(0);
    const full = await readSteering(p.owner.db, p.projectId);
    for (const f of FIGURES) expect(owner.figures[f]).toBe(full?.lists[f].length);
    // A design office reads no steering view: nothing to send.
    expect(await digestOf(p.do1.userId)).toEqual([]);
  });

  it("cannot write as the person it reads for", async () => {
    const client = personClient(secret, p.owner.userId);
    const write = await client
      .from("person_preference")
      .upsert({ digest: false }, { onConflict: "user_id" });
    expect(write.error?.message).toMatch(/digest: refused POST/);
    const rpc = await client.rpc("set_steering_setting", {
      p_project_id: p.projectId,
      p_due_soon_days: 3,
      p_out_of_scope_days: 3,
    });
    expect(rpc.error?.message).toMatch(/digest: refused POST/);
    const pref = await p.owner.db.from("person_preference").select("digest").maybeSingle();
    expect(pref.data?.digest ?? true).toBe(true);
    // A token signed with another secret is refused by the database.
    const forged = await personClient("x".repeat(40), p.owner.userId).from("project").select("id");
    expect(forged.error).not.toBeNull();
  });

  it("sends once a day to each eligible person who has not turned it off", async () => {
    // The checker reads the project in full, but has turned the digest off.
    const optedOut = p.checker;
    await ok(
      optedOut.db.from("person_preference").upsert({ digest: false }, { onConflict: "user_id" }),
    );
    // An account without a verified second factor is never read for.
    const single = anonClient();
    const email = `test-single-${Date.now()}@example.test`;
    const signedUp = await single.auth.signUp({ email, password: `pw-${Date.now()}-x` });
    const singleId = signedUp.data.user?.id as string;
    // The owner's e-mails are in French.
    await ok(
      p.owner.db.from("person_preference").upsert({ locale: "fr" }, { onConflict: "user_id" }),
    );

    const sent: { to: string; subject: string; text: string }[] = [];
    const only = new Set([
      p.owner.userId,
      p.limited.userId,
      p.do1.userId,
      optedOut.userId,
      singleId,
    ]);
    const run = () =>
      runDigest({
        service: serviceClient(),
        secret,
        day,
        publicUrl: PUBLIC,
        only,
        send: async (to, subject, text) => {
          sent.push({ to, subject, text });
        },
      });
    expect(await run()).toEqual({
      accounts: 5,
      sent: 2,
      nothing: 1,
      optedOut: 1,
      notEligible: 1,
      alreadySent: 0,
      failed: {},
    });
    expect(sent.map((m) => m.to).sort()).toEqual([p.owner.email, p.limited.email].sort());
    const toOwner = sent.find((m) => m.to === p.owner.email);
    expect(
      toOwner?.subject.startsWith(translate("fr", "mail.digest.subject", { date: "" }).trim()),
    ).toBe(true);
    expect(sent.find((m) => m.to === p.limited.email)?.subject).toContain("AxiomRivet: ");

    // Only counts and links: no project name, no code, no verdict word, every link public.
    for (const m of sent) {
      const all = `${m.subject}\n${m.text}`;
      expect(all).not.toContain(projectName);
      for (const c of [...codes, ...sentinels]) expect(all).not.toContain(c);
      expect(findBannedWords(all)).toEqual([]);
      for (const link of all.match(/https?:\/\/\S+/g) ?? [])
        expect(link.startsWith(PUBLIC)).toBe(true);
      expect(all).toContain(`${PUBLIC}/projects/${p.projectId}/steering`);
      expect(all).toContain(`${PUBLIC}/settings/notifications`);
    }

    // A second run the same day sends nothing more.
    sent.length = 0;
    const again = await run();
    expect(again.alreadySent).toBe(2);
    expect(again.sent).toBe(0);
    expect(sent).toEqual([]);

    // A dry run claims no day: it counts what it would send, and a real run still sends.
    const other = "2030-01-02";
    const dry = await runDigest({
      service: serviceClient(),
      secret,
      day: other,
      publicUrl: PUBLIC,
      only,
      dryRun: true,
      send: async () => {},
    });
    expect(dry.sent).toBe(2);
    const claimed = ownerSql(
      `select count(*) from public.digest_sent where day = '${other}' and user_id in ('${p.owner.userId}', '${p.limited.userId}')`,
    );
    expect(claimed).toBe("0");
  });

  it("calls only read functions that cannot write", () => {
    // A function of the list redefined as volatile would turn an allowed call into a write path.
    const kinds = ownerSql(
      `select string_agg(distinct proname || ':' || provolatile::text, ',') from pg_proc where pronamespace = 'public'::regnamespace and proname in (${[...DIGEST_READS].map((n) => `'${n}'`).join(", ")})`,
    ).split(",");
    expect(new Set(kinds.map((k) => k.split(":")[0]))).toEqual(DIGEST_READS);
    expect(kinds.filter((k) => !k.endsWith(":s"))).toEqual([]);
  });

  it("is not readable by any account, and the service role cannot rewrite a sent day", async () => {
    const read = await p.owner.db.from("digest_sent").select("*");
    expect(read.error?.code).toBe("42501");
    const update = await serviceClient()
      .from("digest_sent")
      .update({ day: "2030-01-01" })
      .eq("user_id", p.owner.userId);
    expect(update.error).not.toBeNull();
  });

  it("delivers through the operator's SMTP server, as plain text", async () => {
    const env = mailEnv(PUBLIC);
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      await send(p.limited.email, "AxiomRivet: digest test", "line one\nline two");
      const message = await waitForMessage(p.limited.email);
      expect(message.Subject).toBe("AxiomRivet: digest test");
      expect(message.Text).toContain("line two");
    } finally {
      for (const key of Object.keys(env)) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });

  it("the command is off without e-mail or without the secret", () => {
    const base = { ...process.env, AXR_SMTP_URL: "", AXR_DIGEST_JWT_SECRET: secret };
    const run = (env: NodeJS.ProcessEnv) =>
      execFileSync("pnpm", ["-s", "exec", "tsx", "scripts/digest.ts"], { env, encoding: "utf8" });
    expect(run(base)).toContain("digest: off (e-mail is not configured)");
    expect(run({ ...base, ...mailEnv(PUBLIC), AXR_DIGEST_JWT_SECRET: "" })).toContain(
      "digest: off (AXR_DIGEST_JWT_SECRET is not set)",
    );
  }, 60_000);
});
