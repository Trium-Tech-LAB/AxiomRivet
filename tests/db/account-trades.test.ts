import { beforeAll, describe, expect, it } from "vitest";
import { addExternal, ok, piece } from "./access-setup";
import { type Db, newUser, ownerSql } from "./helpers";
import { must, newEntry } from "./register-setup";

// Trades per account (maintainer, 2026-12-07): a deployment administrator gives an account its
// trade domains; on a project where it reads every work package, it then reads only those of its
// domains (later ones included) and the common rows. The owner, an account holding a role that
// needs the full view (a lead), an account with an explicit list and an external account are
// unchanged.

type Account = Awaited<ReturnType<typeof newUser>>;

const PERMISSION_DENIED = "42501";
const PARTY_RULE = "AR030";
const CONFIRM_READERS = "AR121";

let admin: Account;
let owner: Account;
let cvcd: Account;
let listed: Account;
let manager: Account;
let plain: Account;
let office: Account;
let projectId: string;
const wp: Record<string, string> = {};
const entries: Record<string, string> = {};
const docs: Record<string, string> = {};

const grantAdmin = (userId: string) =>
  ownerSql(`insert into public.deployment_admin_grant (user_id, action, display_name,
    granted_by_name) values ('${userId}', 'grant', 'Admin', 'Operator')`);

async function addInternal(email: string, packages: string[] | null) {
  const internal = await must(
    owner.db.from("party").select("id").eq("project_id", projectId).eq("kind", "internal").single(),
  );
  await ok(
    owner.db.rpc("add_party_member", {
      p_party_id: internal.id,
      p_email: email,
      ...(packages ? { p_work_package_ids: packages } : {}),
    }),
  );
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
const readEntries = async (db: Db) =>
  ids(await must(db.from("register_entry").select("id").eq("project_id", projectId)));
const readDocuments = async (db: Db) =>
  ids(await must(db.from("document").select("id").eq("project_id", projectId)));

beforeAll(async () => {
  [admin, owner, cvcd, listed, manager, plain, office] = await Promise.all([
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
    newUser(),
  ]);
  grantAdmin(admin.userId);
  ({ id: projectId } = await must(
    owner.db.from("project").insert({ name: "Trades" }).select("id").single(),
  ));
  for (const [code, trade] of [
    ["CVC", "hvac"],
    ["DSF", "smoke_control"],
    ["CFO", "electrical_power"],
    ["AUT", "other"],
  ] as const)
    wp[code] = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: code,
        p_name: `Lot ${code}`,
        p_trade: trade,
      }),
    );
  for (const code of ["CVC", "DSF", "CFO", "AUT"])
    entries[code] = await newEntry(owner.db, projectId, `N-${code}`, {
      work_package_id: wp[code],
    });
  entries.common = await newEntry(owner.db, projectId, "N-COMMON");
  docs.CVC = await piece(owner.db, projectId, "cctp", [wp.CVC as string], "Ventilation");
  docs.CFO = await piece(owner.db, projectId, "cctp", [wp.CFO as string], "Courants forts");
  docs.common = await piece(owner.db, projectId, "ccap", [], "Clauses");

  await addInternal(cvcd.email, null);
  await addInternal(listed.email, [wp.CFO as string]);
  await addInternal(manager.email, null);
  await addInternal(plain.email, null);
  await ok(
    owner.db.rpc("grant_role", {
      p_project_id: projectId,
      p_email: manager.email,
      p_role: "administrator",
    }),
  );
  const be = await must(
    owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple T" }),
  );
  await addExternal(owner.db, be, office.email, [wp.CVC as string]);

  for (const account of [owner, cvcd, listed, manager])
    await ok(
      admin.db.rpc("set_account_domains", {
        p_user_id: account.userId,
        p_domains: ["hvac_smoke_control"],
      }),
    );
}, 300_000);

describe("account trade domains", () => {
  it("narrow an account that reads every work package to its domains and the common rows", async () => {
    expect(await readEntries(cvcd.db)).toEqual(
      [entries.CVC, entries.DSF, entries.common].map(String).sort(),
    );
    expect(await readDocuments(cvcd.db)).toEqual([docs.CVC, docs.common].map(String).sort());
    const access = await must(cvcd.db.rpc("my_access", { p_project_id: projectId }));
    expect(access[0]?.scope_all).toBe(false);
    expect([...(access[0]?.work_package_ids ?? [])].sort()).toEqual(
      [wp.CVC, wp.DSF].map(String).sort(),
    );
  });

  it("follow work packages created later", async () => {
    const later = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CVC2",
        p_name: "Lot CVC2",
        p_trade: "hvac",
      }),
    );
    const entry = await newEntry(owner.db, projectId, "N-CVC2", { work_package_id: later });
    expect(await readEntries(cvcd.db)).toContain(entry);
    const access = await must(cvcd.db.rpc("my_access", { p_project_id: projectId }));
    expect(access[0]?.work_package_ids).toContain(later);
  });

  it("leave the owner, a full-view role, an account without domain and an explicit list unchanged", async () => {
    const all = await readEntries(owner.db);
    expect(all).toHaveLength(6);
    expect(await readEntries(manager.db)).toEqual(all);
    expect(await readEntries(plain.db)).toEqual(all);
    // The explicit list of the project wins over the account's domains.
    expect(await readEntries(listed.db)).toEqual([entries.CFO, entries.common].map(String).sort());
  });

  it("refuse the full-view functions to a narrowed account", async () => {
    const refused = await cvcd.db.rpc("create_work_package", {
      p_project_id: projectId,
      p_code: "X",
      p_name: "Lot X",
      p_trade: "hvac",
    });
    expect(refused.error?.code).toBe(PERMISSION_DENIED);
  });

  it("are set by a deployment administrator only, on our own accounts", async () => {
    const self = await cvcd.db.rpc("set_account_domains", {
      p_user_id: cvcd.userId,
      p_domains: [],
    });
    expect(self.error?.code).toBe(PERMISSION_DENIED);
    const external = await admin.db.rpc("set_account_domains", {
      p_user_id: office.userId,
      p_domains: ["hvac_smoke_control"],
    });
    expect(external.error?.code).toBe(PARTY_RULE);
    // An account reads its own domains, not another's.
    expect(await must(cvcd.db.from("account_domain").select("user_id"))).toEqual([
      { user_id: cvcd.userId },
    ]);
    expect(
      (await must(admin.db.from("account_domain").select("user_id"))).length,
    ).toBeGreaterThanOrEqual(4);
    // Insert-only: no client writes a change row.
    const forged = await cvcd.db
      .from("account_domain_change")
      .insert({ user_id: cvcd.userId, domain: "piping", action: "grant" });
    expect(forged.error).not.toBeNull();
    // The helpers that take an account are not callable by a client.
    const probe = await cvcd.db.rpc("member_packages", {
      p_project_id: projectId,
      p_user_id: owner.userId,
    });
    expect(probe.error?.code).toBe(PERMISSION_DENIED);
  });

  it("are audited, and an empty list gives every trade back", async () => {
    const audited = ownerSql(
      `select count(*) from public.audit_event where table_name = 'account_domain_change'
        and actor_id = '${admin.userId}'`,
    );
    expect(Number(audited.trim())).toBeGreaterThanOrEqual(1);
    await ok(admin.db.rpc("set_account_domains", { p_user_id: cvcd.userId, p_domains: [] }));
    expect(await readEntries(cvcd.db)).toHaveLength(6);
    await ok(
      admin.db.rpc("set_account_domains", {
        p_user_id: cvcd.userId,
        p_domains: ["hvac_smoke_control"],
      }),
    );
  });

  it("keep a narrowed contributor's writes within its domains", async () => {
    // A lead (administrator, change manager) reads every work package and is never narrowed; a
    // contributor is, and writes only inside its domains.
    await ok(
      owner.db.rpc("grant_role", {
        p_project_id: projectId,
        p_email: cvcd.email,
        p_role: "producer",
      }),
    );
    const outside = await cvcd.db.from("register_entry").insert({
      project_id: projectId,
      code: "N-OUT",
      title: "Out",
      kind: "calculation_note",
      work_package_id: wp.CFO,
    });

    expect(outside.error).not.toBeNull();
    const inside = await cvcd.db.from("register_entry").insert({
      project_id: projectId,
      code: "N-IN",
      title: "In",
      kind: "calculation_note",
      work_package_id: wp.DSF,
    });

    // Without RETURNING: a limited account's insert is checked against the insert policy alone.
    expect(inside.error?.message ?? null).toBeNull();
  });

  it("never sit on an external account (D9)", async () => {
    const drifter = await newUser();
    await ok(
      admin.db.rpc("set_account_domains", {
        p_user_id: drifter.userId,
        p_domains: ["electrical_power"],
      }),
    );
    const be = await must(
      owner.db.rpc("create_party", { p_project_id: projectId, p_name: "BE Exemple U" }),
    );
    await expect(addExternal(owner.db, be, drifter.email, [wp.CFO as string])).rejects.toThrow();
    await ok(admin.db.rpc("set_account_domains", { p_user_id: drifter.userId, p_domains: [] }));
    await addExternal(owner.db, be, drifter.email, [wp.CFO as string]);
    const again = await admin.db.rpc("set_account_domains", {
      p_user_id: drifter.userId,
      p_domains: ["electrical_power"],
    });
    expect(again.error?.code).toBe(PARTY_RULE);
    // Withdrawing nothing stays possible.
    await ok(admin.db.rpc("set_account_domains", { p_user_id: drifter.userId, p_domains: [] }));
  });

  it("are told before the trade of a work package is corrected into one of them", async () => {
    // A work package entered as electrical power, with its piece: not read by the narrowed
    // account, whose domain is ventilation and smoke control.
    const packageId = await must(
      owner.db.rpc("create_work_package", {
        p_project_id: projectId,
        p_code: "CFO9",
        p_name: "Lot CFO9",
        p_trade: "electrical_power",
      }),
    );
    const document = await piece(owner.db, projectId, "cctp", [packageId], "Lot mal saisi");
    const correct = (trade: "hvac" | "piping", confirm?: boolean) =>
      owner.db.rpc("correct_work_package_trade", {
        p_work_package_id: packageId,
        p_trade: trade,
        p_reason: "Erreur de saisie",
        ...(confirm !== undefined && { p_confirm_readers: confirm }),
      });
    expect(await readDocuments(cvcd.db)).not.toContain(document);
    // Into the domain of a narrowed account: it would read the work package. Confirmed first.
    expect((await correct("hvac")).error?.code).toBe(CONFIRM_READERS);
    expect(await readDocuments(cvcd.db)).not.toContain(document);
    await ok(correct("hvac", true));
    expect(await readDocuments(cvcd.db)).toContain(document);
    // Out of it, no account gains a reading: nothing to confirm.
    await ok(correct("piping"));
    expect(await readDocuments(cvcd.db)).not.toContain(document);
  });

  it("show the project's administrators each member's domains", async () => {
    const rows = await must(owner.db.rpc("member_domains", { p_project_id: projectId }));
    const row = rows.find((r) => r.user_id === cvcd.userId);
    expect(row?.domains).toEqual(["hvac_smoke_control"]);
    expect(row?.narrowed).toBe(true);
    expect(rows.find((r) => r.user_id === manager.userId)?.narrowed).toBe(false);
    // A narrowed account does not read the list.
    expect(await must(cvcd.db.rpc("member_domains", { p_project_id: projectId }))).toEqual([]);
  });
});
