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
/**
 * Adds an account to a party. A new e-mail gets an account and an invitation link, returned as a
 * path for the administrator to copy (no e-mail is sent); an account that has signed in already
 * just joins. The caller's own session decides; the service role only creates or deletes the
 * account and issues the link.
 */
export async function inviteAs(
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
  if (!party.data) return { ok: false as const, error: "forbidden" as const };
  const roles = await supabase.rpc("my_roles", { p_project_id: party.data.project_id });
  // Checked with the caller's session before the service role creates anything.
  if (!roles.data?.includes("administrator"))
    return { ok: false as const, error: "forbidden" as const };
  const add = () =>
    supabase.rpc("add_party_member", {
      p_party_id: input.partyId,
      p_email: input.email,
      p_work_package_ids: input.workPackageIds ?? undefined,
      p_confirmed_ids: input.confirmedIds ?? undefined,
    });
  const admin = service.auth.admin;
  const invite = async () => {
    const { data: link, error } = await admin.generateLink({ type: "invite", email: input.email });
    if (error) throw new Error(error.message);
    return link;
  };
  const first = await add();
  if (first.error?.code !== "P0002") {
    if (first.error) return { ok: false as const, error: refusal(first.error.code) };
    // An account invited earlier that never accepted gets a fresh link, unless another project
    // holds it: the link opens the account, so it would open that project to this
    // administrator. Others sign in as usual.
    const account = await admin.getUserById(first.data);
    const elsewhere = await service
      .from("party_member")
      .select("project_id")
      .eq("user_id", first.data)
      .neq("project_id", party.data.project_id)
      .limit(1);
    if (elsewhere.error) throw new Error(elsewhere.error.message);
    const pending =
      account.data.user && !account.data.user.email_confirmed_at && elsewhere.data.length === 0;
    return {
      ok: true as const,
      link: pending ? `/invite?token_hash=${(await invite()).properties.hashed_token}` : null,
    };
  }
  // No account with this e-mail: create it with its invitation, then add it.
  const created = await invite();
  const second = await add();
  if (second.error) {
    // The account did not exist a moment ago: never leave it behind with no party.
    await admin.deleteUser(created.user.id);
    return { ok: false as const, error: refusal(second.error.code) };
  }
  return { ok: true as const, link: `/invite?token_hash=${created.properties.hashed_token}` };
}
