import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";

type Db = SupabaseClient<Database>;

/** A database refusal, as a code the screen translates. */
export function refusal(code: string | undefined) {
  switch (code) {
    case "42501":
      return "forbidden" as const;
    case "AR030":
      return "partyRule" as const;
    case "AR032":
      return "staleList" as const;
    case "P0002":
      return "noAccount" as const;
    default:
      return "invalid" as const;
  }
}
// shortcut: serialises invitations in this process only; a deployment runs one application
// process (docs/DEPLOY.md). Several processes would need a lock in the database instead.
let queue: Promise<unknown> = Promise.resolve();
function serialised<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

const linkOf = (hashedToken: string, type: "invite" | "recovery") =>
  `/invite?token_hash=${hashedToken}${type === "recovery" ? "&type=recovery" : ""}`;

/** Whether the caller is an administrator of the project; checked before the service role acts. */
async function isAdministrator(supabase: Db, projectId: string) {
  const roles = await supabase.rpc("my_roles", { p_project_id: projectId });
  return roles.data?.includes("administrator") ?? false;
}

/**
 * Adds an account to a party. A new e-mail gets an account and an invitation link, returned as a
 * path for the administrator to copy (no e-mail is sent); an account that exists just joins (the
 * database refuses one that has not opened another project's invitation yet). The caller's own
 * session decides; the service role only creates or deletes the account and issues the link.
 */
export function inviteAs(
  supabase: Db,
  service: Db,
  input: {
    partyId: string;
    email: string;
    workPackageIds: string[] | null;
    confirmedIds: string[] | null;
  },
) {
  return serialised(() => invite(supabase, service, input));
}

async function invite(
  supabase: Db,
  service: Db,
  input: {
    partyId: string;
    email: string;
    workPackageIds: string[] | null;
    confirmedIds: string[] | null;
  },
) {
  const party = await supabase
    .from("party")
    .select("project_id")
    .eq("id", input.partyId)
    .maybeSingle();
  if (!party.data || !(await isAdministrator(supabase, party.data.project_id)))
    return { ok: false as const, error: "forbidden" as const };
  const add = () =>
    supabase.rpc("add_party_member", {
      p_party_id: input.partyId,
      p_email: input.email,
      p_work_package_ids: input.workPackageIds ?? undefined,
      p_confirmed_ids: input.confirmedIds ?? undefined,
    });
  const admin = service.auth.admin;
  const first = await add();
  if (first.error?.code !== "P0002") {
    if (first.error) return { ok: false as const, error: refusal(first.error.code) };
    // Not yet opened: this project is its only one (the database checked), so a fresh link
    // opens nothing else. An account that has signed in already signs in as usual.
    const account = await admin.getUserById(first.data);
    if (account.error) throw new Error(account.error.message);
    if (account.data.user.email_confirmed_at) return { ok: true as const, link: null };
    const link = await admin.generateLink({ type: "invite", email: input.email });
    if (link.error) throw new Error(link.error.message);
    return { ok: true as const, link: linkOf(link.data.properties.hashed_token, "invite") };
  }
  // No account with this e-mail: create it with its invitation, then add it.
  const start = Date.now();
  const created = await admin.generateLink({ type: "invite", email: input.email });
  if (created.error) throw new Error(created.error.message);
  const second = await add();
  if (second.error) {
    // Delete only an account this call created, never one another process created meanwhile.
    if (Date.parse(created.data.user.created_at) >= start - 1_000)
      await admin.deleteUser(created.data.user.id);
    return { ok: false as const, error: refusal(second.error.code) };
  }
  return { ok: true as const, link: linkOf(created.data.properties.hashed_token, "invite") };
}

/**
 * A new link for an account of this project that has not finished opening: an invitation not
 * yet accepted (its link lasts an hour), or an account confirmed that never set its second
 * factor, whose password may have been refused. Refused for an account another project holds.
 */
export function reissueAs(supabase: Db, service: Db, input: { projectId: string; userId: string }) {
  return serialised(async () => {
    if (!(await isAdministrator(supabase, input.projectId)))
      return { ok: false as const, error: "forbidden" as const };
    const members = await supabase.rpc("party_members", { p_project_id: input.projectId });
    const member = members.data?.find((m) => m.user_id === input.userId);
    if (!member || member.revoked_at) return { ok: false as const, error: "forbidden" as const };
    const elsewhere = await service
      .from("party_member")
      .select("project_id")
      .eq("user_id", input.userId)
      .neq("project_id", input.projectId)
      .limit(1);
    if (elsewhere.error) throw new Error(elsewhere.error.message);
    if (elsewhere.data.length > 0) return { ok: false as const, error: "forbidden" as const };
    const admin = service.auth.admin;
    const account = await admin.getUserById(input.userId);
    if (account.error) throw new Error(account.error.message);
    const factors = await admin.mfa.listFactors({ userId: input.userId });
    if (factors.error) throw new Error(factors.error.message);
    if (factors.data.factors.some((f) => f.status === "verified"))
      return { ok: false as const, error: "notPending" as const };
    const type = account.data.user.email_confirmed_at ? "recovery" : "invite";
    const link = await admin.generateLink({ type, email: member.email });
    if (link.error) throw new Error(link.error.message);
    return { ok: true as const, link: linkOf(link.data.properties.hashed_token, type) };
  });
}
