import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { type CheckOutcome, runCheck } from "@/lib/checks/run.server";
import { inviteAs } from "@/lib/parties/invite.server";
import { addExternal } from "./access-setup";
import { done, ductCheck, ok, projectWithAirVelocity } from "./checks-setup";
import { type Db, newUser, ownerSql, serviceClient } from "./helpers";
import { event, importReturn, must, newEntry } from "./register-setup";

// Fewer roles (maintainer, 2026-12-16): rows of project_member come in bundles written and removed
// by the database whichever function writes them (project lead = administrator + change manager,
// contributor = producer + checker, approver), the retired roles are granted to nobody, the lead
// role cannot be removed from oneself or from the owner, one four-eyes rule of two persons holds
// on revisions and on register indexes, and every member who reads the whole project reads its
// dashboard.

type Account = Awaited<ReturnType<typeof newUser>>;

const PERMISSION_DENIED = "42501";
const SEPARATION = "AR002";
const PARTY_RULE = "AR030";
const WRONG_STAGE = "AR005";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The roles an account holds in a project, sorted, as the database holds them. */
const rolesOf = (projectId: string, who: Account) =>
  ownerSql(`select coalesce(string_agg(role::text, ',' order by role::text), '')
    from public.project_member where project_id = '${projectId}' and user_id = '${who.userId}'`);

/** The SQLSTATE of the error a statement raises as the database owner, or "" when it succeeds. */
const sqlState = (statement: string) => {
  try {
    ownerSql(`do $$ begin ${statement}; exception when others then
      raise exception 'SQLSTATE:%', sqlstate; end $$`);
    return "";
  } catch (error) {
    return /SQLSTATE:(\w+)/.exec(String(error))?.[1] ?? String(error);
  }
};

const grant = (admin: Db, projectId: string, who: Account, role: string) =>
  admin.rpc("grant_role", { p_project_id: projectId, p_email: who.email, p_role: role as never });

const revoke = (admin: Db, projectId: string, who: Account, role: string) =>
  admin.rpc("revoke_role", {
    p_project_id: projectId,
    p_user_id: who.userId,
    p_role: role as never,
  });

let owner: Account;
let projectId: string;
let internal: string;
let wpA: string;

beforeAll(async () => {
  owner = await newUser();
  projectId = (
    await must(owner.db.from("project").insert({ name: "Role bundles" }).select("id").single())
  ).id;
  internal = (
    await must(
      owner.db
        .from("party")
        .select("id")
        .eq("project_id", projectId)
        .eq("kind", "internal")
        .single(),
    )
  ).id;
  wpA = await must(
    owner.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "A",
      p_name: "Lot A",
      p_trade: "hvac",
    }),
  );
}, 120_000);

describe("bundles of roles", () => {
  it("gives the owner of a new project five rows: both lead roles, both contributor roles, approver", () => {
    expect(rolesOf(projectId, owner)).toBe(
      "administrator,approver,change_manager,checker,producer",
    );
  });

  it("writes the whole bundle of the role grant_role is given, whichever role of it is named", async () => {
    const cases = [
      ["administrator", "administrator,change_manager"],
      ["change_manager", "administrator,change_manager"],
      ["producer", "checker,producer"],
      ["checker", "checker,producer"],
      ["approver", "approver"],
    ] as const;
    for (const [role, expected] of cases) {
      const who = await newUser();
      done(await grant(owner.db, projectId, who, role));
      expect(rolesOf(projectId, who), role).toBe(expected);
    }
    // Two bundles side by side, and the same role granted again: nothing doubles.
    const both = await newUser();
    done(await grant(owner.db, projectId, both, "checker"));
    done(await grant(owner.db, projectId, both, "approver"));
    done(await grant(owner.db, projectId, both, "producer"));
    expect(rolesOf(projectId, both)).toBe("approver,checker,producer");
  });

  it("writes the bundle for a row inserted by any path, and removes it with a row deleted by any path", async () => {
    const [lead, contributor] = await Promise.all([newUser(), newUser()]);
    for (const [who, role] of [
      [lead, "change_manager"],
      [contributor, "producer"],
    ] as const)
      expect(
        sqlState(`insert into public.project_member (project_id, user_id, role)
          values ('${projectId}', '${who.userId}', '${role}')`),
      ).toBe("");
    expect(rolesOf(projectId, lead)).toBe("administrator,change_manager");
    expect(rolesOf(projectId, contributor)).toBe("checker,producer");
    expect(
      sqlState(`delete from public.project_member where project_id = '${projectId}'
        and user_id = '${contributor.userId}' and role = 'checker'`),
    ).toBe("");
    expect(rolesOf(projectId, contributor)).toBe("");
  });

  it("writes the bundle when an invitation is accepted, and writes nothing before", async () => {
    const created: { who: Account; role: "administrator" | "producer" | "approver" }[] = [
      { who: await newUser(), role: "administrator" },
      { who: await newUser(), role: "producer" },
      { who: await newUser(), role: "approver" },
    ];
    const expected = {
      administrator: "administrator,change_manager",
      producer: "checker,producer",
      approver: "approver",
    } as const;
    for (const { who, role } of created) {
      const sent = await inviteAs(owner.db, serviceClient(), {
        partyId: internal,
        email: who.email,
        workPackageIds: null,
        confirmedIds: null,
        role,
        locale: "en",
      });
      if (!sent.ok || !sent.link) throw new Error("the invitation was not created");
      const token = new URLSearchParams(sent.link.split("?")[1]).get("token") ?? "";
      expect(rolesOf(projectId, who), `${role} before`).toBe("");
      expect(await must(who.db.rpc("accept_invitation", { p_token: token }))).toBe(projectId);
      expect(rolesOf(projectId, who), role).toBe(expected[role]);
    }
  });
});

describe("retired roles", () => {
  it("are granted to nobody, by grant_role or by a row inserted by hand (AR002)", async () => {
    for (const role of ["compliance_officer", "management"]) {
      const who = await newUser();
      expect((await grant(owner.db, projectId, who, role)).error?.code, role).toBe(SEPARATION);
      expect(
        sqlState(`insert into public.project_member (project_id, user_id, role)
          values ('${projectId}', '${who.userId}', '${role}')`),
        role,
      ).toBe(SEPARATION);
      // Nothing was written, not even the membership the refused row would have brought.
      expect(rolesOf(projectId, who)).toBe("");
      expect(
        ownerSql(`select count(*) from public.party_member where project_id = '${projectId}'
          and user_id = '${who.userId}'`),
      ).toBe("0");
    }
  });

  it("are refused by create_invitation, with or without a list of work packages (AR002)", async () => {
    for (const role of ["compliance_officer", "management"] as const)
      for (const list of [undefined, [wpA]]) {
        const email = `retired-${randomUUID()}@example.test`;
        const refused = await owner.db.rpc("create_invitation", {
          p_party_id: internal,
          p_email: email,
          p_work_package_ids: list,
          p_role: role,
          p_locale: "en",
        });
        expect(refused.error?.code, `${role} ${list ? "with" : "without"} a list`).toBe(SEPARATION);
        expect(ownerSql(`select count(*) from public.invitation where email = '${email}'`)).toBe(
          "0",
        );
      }
  });

  it("are mapped when an invitation written before them is accepted", async () => {
    const old = async (role: string, list: string[] | null) => {
      const who = await newUser();
      const token = randomBytes(32).toString("base64url");
      // Written as the database owner, past create_invitation, as an old row stands in the table.
      ownerSql(`insert into public.invitation (project_id, party_id, email, locale, token_hash,
        expires_at, created_by, role, work_package_ids)
        values ('${projectId}', '${internal}', '${who.email}', 'en', '${sha256(token)}',
          now() + interval '1 day', '${owner.userId}', '${role}',
          ${list ? `'{${list.join(",")}}'` : "null"})`);
      expect(await must(who.db.rpc("accept_invitation", { p_token: token }))).toBe(projectId);
      return who;
    };
    // A compliance officer approves.
    const officer = await old("compliance_officer", null);
    expect(rolesOf(projectId, officer)).toBe("approver");
    // Management reads: a member of the party with no role.
    const management = await old("management", null);
    expect(rolesOf(projectId, management)).toBe("");
    expect(
      ownerSql(`select count(*) from public.party_member where project_id = '${projectId}'
        and user_id = '${management.userId}' and revoked_at is null`),
    ).toBe("1");
    // A change manager limited to work packages contributes, never leads.
    const limitedLead = await old("change_manager", [wpA]);
    expect(rolesOf(projectId, limitedLead)).toBe("checker,producer");
    expect(
      ownerSql(`select scope_all from public.party_member where project_id = '${projectId}'
        and user_id = '${limitedLead.userId}'`),
    ).toBe("f");
    // One for every work package contributes too: nobody becomes a lead by an old invitation
    // (a lead reads the tender file and names members).
    const changeManager = await old("change_manager", null);
    expect(rolesOf(projectId, changeManager)).toBe("checker,producer");
  });
});

describe("revoking a role", () => {
  it("removes the whole bundle, whichever role of it is named, and the account leaves with its last role", async () => {
    const [contributor, lead, approving] = await Promise.all([newUser(), newUser(), newUser()]);
    done(await grant(owner.db, projectId, contributor, "producer"));
    done(await revoke(owner.db, projectId, contributor, "checker"));
    expect(rolesOf(projectId, contributor)).toBe("");
    expect(
      ownerSql(`select count(*) from public.party_member where project_id = '${projectId}'
        and user_id = '${contributor.userId}' and revoked_at is null`),
    ).toBe("0");
    // A bundle taken away leaves the other bundles of the account.
    for (const role of ["administrator", "approver"])
      done(await grant(owner.db, projectId, lead, role));
    done(await revoke(owner.db, projectId, lead, "change_manager"));
    expect(rolesOf(projectId, lead)).toBe("approver");
    done(await grant(owner.db, projectId, approving, "approver"));
    done(await grant(owner.db, projectId, approving, "producer"));
    done(await revoke(owner.db, projectId, approving, "producer"));
    expect(rolesOf(projectId, approving)).toBe("approver");
  });

  it("refuses to remove a lead role from the owner, whichever role of the bundle is named, and keeps the rows (42501)", async () => {
    const lead = await newUser();
    done(await grant(owner.db, projectId, lead, "administrator"));
    const before = rolesOf(projectId, owner);
    for (const role of ["administrator", "change_manager"]) {
      // By the owner itself, and by another lead.
      for (const by of [owner, lead]) {
        const refused = await revoke(by.db, projectId, owner, role);
        expect(refused.error?.code, `${role} by ${by === owner ? "the owner" : "a lead"}`).toBe(
          PERMISSION_DENIED,
        );
        expect(refused.error?.message).toMatch(/this administrator role cannot be removed/);
      }
    }
    expect(rolesOf(projectId, owner)).toBe(before);
    expect(rolesOf(projectId, owner)).toContain("administrator");
  });

  it("refuses to remove a lead role from oneself, whichever role of the bundle is named, and keeps the rows (42501)", async () => {
    const lead = await newUser();
    done(await grant(owner.db, projectId, lead, "administrator"));
    for (const role of ["administrator", "change_manager"]) {
      const refused = await revoke(lead.db, projectId, lead, role);
      expect(refused.error?.code, role).toBe(PERMISSION_DENIED);
      expect(refused.error?.message).toMatch(/this administrator role cannot be removed/);
    }
    expect(rolesOf(projectId, lead)).toBe("administrator,change_manager");
    // Another lead may take it away (the owner is not the account concerned).
    done(await revoke(owner.db, projectId, lead, "change_manager"));
    expect(rolesOf(projectId, lead)).toBe("");
  });

  it("still lets a lead remove the contributor bundle from itself", async () => {
    const lead = await newUser();
    for (const role of ["administrator", "producer"])
      done(await grant(owner.db, projectId, lead, role));
    done(await revoke(lead.db, projectId, lead, "checker"));
    expect(rolesOf(projectId, lead)).toBe("administrator,change_manager");
  });

  it("refuses a grant to oneself and a grant by an account that is no lead (42501)", async () => {
    expect((await grant(owner.db, projectId, owner, "approver")).error?.code).toBe(
      PERMISSION_DENIED,
    );
    const contributor = await newUser();
    done(await grant(owner.db, projectId, contributor, "producer"));
    const other = await newUser();
    expect((await grant(contributor.db, projectId, other, "approver")).error?.code).toBe(
      PERMISSION_DENIED,
    );
  });
});

describe("invitations to the internal party", () => {
  it("refuses a lead with a list of work packages, and keeps the list for a contributor (AR030)", async () => {
    for (const role of ["administrator", "change_manager"] as const) {
      const email = `lead-${randomUUID()}@example.test`;
      const refused = await owner.db.rpc("create_invitation", {
        p_party_id: internal,
        p_email: email,
        p_work_package_ids: [wpA],
        p_role: role,
        p_locale: "en",
      });
      expect(refused.error?.code, role).toBe(PARTY_RULE);
      expect(ownerSql(`select count(*) from public.invitation where email = '${email}'`)).toBe("0");
    }
    // A lead for every work package, and a contributor for a list, are created.
    const lead = await owner.db.rpc("create_invitation", {
      p_party_id: internal,
      p_email: `lead-${randomUUID()}@example.test`,
      p_role: "administrator",
      p_locale: "en",
    });
    expect(lead.error).toBeNull();
    const contributor = await owner.db.rpc("create_invitation", {
      p_party_id: internal,
      p_email: `contributor-${randomUUID()}@example.test`,
      p_work_package_ids: [wpA],
      p_role: "producer",
      p_locale: "en",
    });
    expect(contributor.error).toBeNull();
  });
});

describe("the two-person rule on a revision", () => {
  /**
   * The server's own evaluation, without the engine: a result that finds the check satisfied, at
   * the rule version the application runs now, so that nothing marks it superseded.
   */
  const satisfied = async (): Promise<CheckOutcome> => ({
    state: "satisfied",
    reason: null,
    assurance: "calculation",
    engine: {
      rule: "duct_air_velocity_max",
      rule_version: Number(
        ownerSql(`select max(version) from public.validation_subject
          where kind = 'rule' and rule = 'duct_air_velocity_max' and enabled`),
      ),
      state: "satisfied",
      reason: null,
      value: { num: "25", den: "9", decimal: "2.778", unit: "m/s" },
      bound: { num: "3", den: "1", decimal: "3.000", unit: "m/s" },
      interval: null,
      pi_bound: null,
      certificate: { comparator: "le", lhs: "25", rhs: "27" },
    } as unknown as CheckOutcome["engine"],
    proof: null,
  });

  let author: Account;
  let contributor: Account;
  let approver: Account;
  let project: Awaited<ReturnType<typeof projectWithAirVelocity>>;

  beforeAll(async () => {
    [author, contributor, approver] = await Promise.all([newUser(), newUser(), newUser()]);
    project = await projectWithAirVelocity(author.db);
    // The contributor also holds the approver role: only the two-person rule stops it approving
    // what it checked. The approver holds nothing else.
    for (const [who, role] of [
      [contributor, "checker"],
      [contributor, "approver"],
      [approver, "approver"],
    ] as const)
      done(await grant(author.db, project.projectId, who, role));
  }, 120_000);

  /** A revision the author submits, on a check the evaluation found satisfied. */
  async function submitted() {
    const { deliverableId, checkId } = await ductCheck(
      author.db,
      project.projectId,
      project.requirementId,
    );
    const run = await runCheck(author.db, serviceClient(), author.userId, checkId, satisfied);
    if (!run.ok) throw new Error(`${run.code}: ${run.message}`);
    const revisionId = ok(
      await author.db.rpc("submit_revision", { p_deliverable_id: deliverableId, p_label: "A" }),
    );
    const row = ok(
      await author.db.from("revision").select("content_digest").eq("id", revisionId).single(),
    );
    return { revisionId, digest: row.content_digest };
  }

  const decide = (
    db: Db,
    fn: "check_revision" | "approve_revision",
    revisionId: string,
    action: string,
    digest: string,
  ) =>
    db.rpc(fn, {
      p_revision_id: revisionId,
      p_action: action,
      p_reason: "Reviewed",
      p_content_digest: digest,
    });

  it("lets the author approve what another person checked, and refuses the checker the approval (AR002)", async () => {
    const { revisionId, digest } = await submitted();
    // The author holds the checker role too, and produced the revision: it does not check it.
    expect(
      (await decide(author.db, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe(SEPARATION);
    // Nobody approves a revision nobody checked.
    expect(
      (await decide(author.db, "approve_revision", revisionId, "approve", digest)).error?.code,
    ).toBe(WRONG_STAGE);
    done(await decide(contributor.db, "check_revision", revisionId, "validate", digest));
    // The checker holds the approver role too: it does not approve what it checked.
    for (const action of ["approve", "return"])
      expect(
        (await decide(contributor.db, "approve_revision", revisionId, action, digest)).error?.code,
        action,
      ).toBe(SEPARATION);
    // The author, who is not the checker, approves its own revision once another person checked.
    done(await decide(author.db, "approve_revision", revisionId, "approve", digest));
    const transitions = ok(
      await author.db
        .from("revision_transition")
        .select("action, author_id")
        .eq("revision_id", revisionId)
        .order("seq"),
    );
    expect(transitions.map((t) => [t.action, t.author_id])).toEqual([
      ["submit", author.userId],
      ["validate", contributor.userId],
      ["approve", author.userId],
    ]);
  });

  it("lets a third person approve what a contributor checked", async () => {
    const { revisionId, digest } = await submitted();
    done(await decide(contributor.db, "check_revision", revisionId, "validate", digest));
    done(await decide(approver.db, "approve_revision", revisionId, "approve", digest));
  });

  it("refuses the check and the approval to an account that lacks the role (42501)", async () => {
    const { revisionId, digest } = await submitted();
    // An approver is no checker.
    expect(
      (await decide(approver.db, "check_revision", revisionId, "validate", digest)).error?.code,
    ).toBe(PERMISSION_DENIED);
    done(await decide(contributor.db, "check_revision", revisionId, "validate", digest));
    // A reader and a stranger approve nothing.
    const reader = await newUser();
    await must(
      author.db.rpc("add_party_member", {
        p_party_id: ownerSql(
          `select id from public.party where project_id = '${project.projectId}'
           and kind = 'internal'`,
        ),
        p_email: reader.email,
      }),
    );
    for (const who of [reader, await newUser()])
      expect(
        (await decide(who.db, "approve_revision", revisionId, "approve", digest)).error?.code,
      ).toBe(PERMISSION_DENIED);
  });
});

describe("the two-person rule on a register index", () => {
  let owner2: Account;
  let drafter: Account;
  let third: Account;
  let approver: Account;
  let project: string;

  beforeAll(async () => {
    [owner2, drafter, third, approver] = await Promise.all([
      newUser(),
      newUser(),
      newUser(),
      newUser(),
    ]);
    project = (
      await must(owner2.db.from("project").insert({ name: "Index rule" }).select("id").single())
    ).id;
    for (const [who, role] of [
      [drafter, "producer"],
      [third, "checker"],
      [approver, "approver"],
    ] as const)
      done(await grant(owner2.db, project, who, role));
  }, 120_000);

  it("refuses the drafter the verification, its return and the checklist, and the verifier the approval (AR002)", async () => {
    const entry = await newEntry(owner2.db, project, "NDC-RB-1", { kind: "drawing" });
    // A checklist item that applies to the entry, written by the way the checklist is: a theme of
    // remarks a person confirmed.
    const returned = await importReturn(owner2.db, project, "NDC-RB-0", "A", null, [
      "Calorifuge des gaines a indiquer.",
    ]);
    const remark = await must(
      owner2.db.from("comment").select("id").eq("document_id", returned).single(),
    );
    const theme = await must(
      owner2.db.rpc("assign_remark_theme", {
        p_theme_id: null as unknown as string,
        p_name: "Calorifuge",
        p_comment_ids: [remark.id],
      }),
    );
    const item = await must(
      owner2.db.rpc("create_checklist_item", { p_theme_id: theme, p_text: "Calorifuge indique" }),
    );
    const tick = (db: Db) =>
      db.rpc("mark_checklist_item", { p_entry_id: entry, p_item_id: item, p_mark: "handled" });

    done(await event(drafter.db, entry, "drafted", { index: "A" }));
    // The drafter holds the checker role too (a contributor): it neither verifies, nor returns at
    // verification, nor ticks the checklist of what it drafted.
    expect((await event(drafter.db, entry, "verified")).error?.code).toBe(SEPARATION);
    expect(
      (await event(drafter.db, entry, "verification_returned", { reason: "Reprendre" })).error
        ?.code,
    ).toBe(SEPARATION);
    expect((await tick(drafter.db)).error?.code).toBe(SEPARATION);
    // An approver, who is no checker, is refused for its role, not for the rule.
    expect((await event(approver.db, entry, "verified")).error?.code).toBe(PERMISSION_DENIED);
    expect((await tick(approver.db)).error?.code).toBe(PERMISSION_DENIED);

    // Another contributor ticks and verifies.
    done(await tick(third.db));
    done(await event(third.db, entry, "verified"));
    // The verifier holds no approver role here; an account that holds both would be refused.
    done(await grant(owner2.db, project, third, "approver"));
    expect((await event(third.db, entry, "approved")).error?.code).toBe(SEPARATION);
    expect(
      (await event(third.db, entry, "approval_returned", { reason: "Reprendre" })).error?.code,
    ).toBe(SEPARATION);
    // Another approver approves.
    done(await event(approver.db, entry, "approved"));
    await revoke(owner2.db, project, third, "approver");
  });

  it("holds the drafter of a label, whenever it drafted it, and only for that label", async () => {
    const entry = await newEntry(owner2.db, project, "NDC-RB-2", { kind: "drawing" });
    // Drafted by the owner, returned at verification by another contributor, drafted again under
    // the same name by the drafter: the owner drafted this label, so it does not verify it.
    done(await event(owner2.db, entry, "drafted", { index: "A" }));
    done(await event(third.db, entry, "verification_returned", { reason: "Reprendre" }));
    done(await event(drafter.db, entry, "drafted", { index: "A" }));
    for (const who of [owner2, drafter])
      expect((await event(who.db, entry, "verified")).error?.code).toBe(SEPARATION);
    done(await event(third.db, entry, "verified"));
  });

  it("does not hold the drafter of another entry", async () => {
    const [mine, theirs] = await Promise.all([
      newEntry(owner2.db, project, "NDC-RB-3", { kind: "drawing" }),
      newEntry(owner2.db, project, "NDC-RB-4", { kind: "drawing" }),
    ]);
    done(await event(drafter.db, mine, "drafted", { index: "A" }));
    done(await event(third.db, theirs, "drafted", { index: "A" }));
    // The drafter of one entry verifies the other's; the drafter of the other does not.
    expect((await event(third.db, theirs, "verified")).error?.code).toBe(SEPARATION);
    done(await event(drafter.db, theirs, "verified"));
  });
});

describe("the dashboard", () => {
  let reader: Account;
  let limited: Account;
  let office: Account;
  let stranger: Account;
  let lead: Account;
  let approver: Account;

  beforeAll(async () => {
    [reader, limited, office, stranger, lead, approver] = await Promise.all([
      newUser(),
      newUser(),
      newUser(),
      newUser(),
      newUser(),
      newUser(),
    ]);
    // A reader: a member of the party that reads every work package, with no role.
    await must(owner.db.rpc("add_party_member", { p_party_id: internal, p_email: reader.email }));
    await must(
      owner.db.rpc("add_party_member", {
        p_party_id: internal,
        p_email: limited.email,
        p_work_package_ids: [wpA],
      }),
    );
    done(await grant(owner.db, projectId, limited, "producer"));
    done(await grant(owner.db, projectId, lead, "administrator"));
    done(await grant(owner.db, projectId, approver, "approver"));
    const party = await must(
      owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Tableau" }),
    );
    await addExternal(owner.db, party, office.email, [wpA]);
  }, 120_000);

  const counts = (who: Account) => who.db.rpc("dashboard_counts", { p_project_id: projectId });
  const items = (who: Account) => who.db.rpc("dashboard_items", { p_project_id: projectId });

  it("is read by every account that reads the whole project, a member with no role included", async () => {
    const expected = ok(await counts(owner));
    for (const who of [reader, lead, approver]) {
      const read = await counts(who);
      expect(read.error, who.email).toBeNull();
      expect(read.data).toEqual(expected);
      expect((await items(who)).error).toBeNull();
    }
  });

  it("is refused to an account limited to some work packages, an external office and a stranger (42501)", async () => {
    for (const who of [limited, office, stranger]) {
      expect((await counts(who)).error?.code, who.email).toBe(PERMISSION_DENIED);
      expect((await items(who)).error?.code, who.email).toBe(PERMISSION_DENIED);
    }
  });

  it("is refused to an account of another project, even a lead there (42501)", async () => {
    const other = await newUser();
    await must(other.db.from("project").insert({ name: "Another" }).select("id").single());
    expect((await counts(other)).error?.code).toBe(PERMISSION_DENIED);
    expect((await items(other)).error?.code).toBe(PERMISSION_DENIED);
  });
});

describe("the migration of rows written before the bundles", () => {
  it("maps every old role, completes the bundles, makes nobody an administrator and brings no revoked member back", async () => {
    // Section 2 of the migration, replayed on rows written as before it: the triggers are off
    // while the old rows go in (session_replication_role), as no trigger checked them then.
    const migration = readFileSync(
      new URL("../../supabase/migrations/20270211107000_role_bundles.sql", import.meta.url),
      "utf8",
    );
    const section = migration.slice(
      migration.indexOf("-- 2. The rows already written"),
      migration.indexOf("-- 3. Bundles kept by the database"),
    );
    expect(section).toContain("insert into public.project_member");
    const [oldOwner, officer, management, adminOnly, fullManager, limitedManager] =
      await Promise.all([newUser(), newUser(), newUser(), newUser(), newUser(), newUser()]);
    const [producerOnly, checkerOnly, revoked] = await Promise.all([
      newUser(),
      newUser(),
      newUser(),
    ]);
    const old = (
      await must(oldOwner.db.from("project").insert({ name: "Old roles" }).select("id").single())
    ).id;
    const party = ownerSql(
      `select id from public.party where project_id = '${old}' and kind = 'internal'`,
    );
    const members: [Account, boolean, string | null, string[]][] = [
      [officer, true, null, ["compliance_officer"]],
      [management, true, null, ["management"]],
      [adminOnly, true, null, ["administrator"]],
      [fullManager, true, null, ["change_manager"]],
      [limitedManager, false, null, ["change_manager"]],
      [producerOnly, true, null, ["producer"]],
      [checkerOnly, true, null, ["checker"]],
      [revoked, true, "now()", ["producer"]],
    ];
    ownerSql(`begin;
      set local session_replication_role = replica;
      delete from public.project_member where project_id = '${old}'
        and user_id = '${oldOwner.userId}' and role in ('checker', 'approver');
      ${members
        .map(
          ([who, all, revokedAt, roles]) => `
      insert into public.party_member (project_id, user_id, party_id, scope_all, revoked_at)
        values ('${old}', '${who.userId}', '${party}', ${all}, ${revokedAt ?? "null"});
      ${roles
        .map(
          (role) => `insert into public.project_member (project_id, user_id, role, granted_by)
        values ('${old}', '${who.userId}', '${role}', '${oldOwner.userId}');`,
        )
        .join("\n")}`,
        )
        .join("\n")}
      commit;`);
    expect(rolesOf(old, oldOwner)).toBe("administrator,change_manager,producer");
    ownerSql(`begin;\n${section}\ncommit;`);
    expect(rolesOf(old, oldOwner)).toBe("administrator,approver,change_manager,checker,producer");
    expect(rolesOf(old, officer)).toBe("approver");
    expect(rolesOf(old, management)).toBe("");
    expect(rolesOf(old, adminOnly)).toBe("administrator,change_manager");
    expect(rolesOf(old, fullManager)).toBe("checker,producer");
    expect(rolesOf(old, limitedManager)).toBe("checker,producer");
    expect(rolesOf(old, producerOnly)).toBe("checker,producer");
    expect(rolesOf(old, checkerOnly)).toBe("checker,producer");
    // A revoked member keeps its leftover row and stays out of the project.
    expect(rolesOf(old, revoked)).toBe("producer");
    expect(
      ownerSql(`select count(*) from public.party_member where project_id = '${old}'
        and user_id = '${revoked.userId}' and revoked_at is null`),
    ).toBe("0");
    // Management reads on as a member with no role.
    expect(
      ownerSql(`select count(*) from public.party_member where project_id = '${old}'
        and user_id = '${management.userId}' and revoked_at is null`),
    ).toBe("1");
    // Administrators are exactly the owner and the one that already was.
    expect(
      ownerSql(`select string_agg(user_id::text, ',' order by user_id::text)
        from public.project_member where project_id = '${old}' and role = 'administrator'`),
    ).toBe([oldOwner.userId, adminOnly.userId].sort().join(","));
    // The rows the migration removed or added name no grantor: nobody acted.
    expect(
      ownerSql(`select count(*) from public.project_member where project_id = '${old}'
        and user_id in ('${officer.userId}', '${fullManager.userId}')
        and granted_by is not null`),
    ).toBe("0");
    // Run again, it changes nothing.
    ownerSql(`begin;\n${section}\ncommit;`);
    expect(rolesOf(old, fullManager)).toBe("checker,producer");
    expect(rolesOf(old, revoked)).toBe("producer");
  }, 120_000);
});
