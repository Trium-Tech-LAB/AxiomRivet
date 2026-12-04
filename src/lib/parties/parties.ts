import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";

/** A database refusal, as a code the screen translates. */
function refusal(code: string | undefined) {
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
export type PartyRefusal = ReturnType<typeof refusal>;
const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: refusal(error.code) } : { ok: true as const };

const packages = z.array(z.uuid()).max(500);

/** The parties of a project, their accounts, and the work packages to choose from. */
export const getParties = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [parties, members, workPackages, roles] = await Promise.all([
      supabase
        .from("party")
        .select("id, name, kind")
        .eq("project_id", data.projectId)
        .order("created_at"),
      supabase.rpc("party_members", { p_project_id: data.projectId }),
      supabase
        .from("work_package")
        .select("id, code, name")
        .eq("project_id", data.projectId)
        .order("code"),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
    ]);
    for (const r of [parties, members, workPackages, roles])
      if (r.error) throw new Error(r.error.message);
    return {
      // The database decides; this only hides the forms from those it would refuse.
      canManage: (roles.data ?? []).includes("administrator"),
      workPackages: workPackages.data ?? [],
      parties: (parties.data ?? []).map((p) => ({
        ...p,
        members: (members.data ?? [])
          .filter((m) => m.party_id === p.id)
          .map((m) => ({
            userId: m.user_id,
            email: m.email,
            scopeAll: m.scope_all,
            revoked: m.revoked_at !== null,
            workPackageIds: m.work_package_ids ?? [],
          })),
      })),
    };
  });

export const createPartyFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), name: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_party", {
      p_project_id: data.projectId,
      p_name: data.name,
    });
    return outcome(error);
  });

/** What an account of an external party would read with these work packages (activation list). */
export const readListFn = createServerFn({ method: "POST" })
  .validator(z.object({ partyId: z.uuid(), workPackageIds: packages }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { data: items, error } = await supabase.rpc("party_read_list", {
      p_party_id: data.partyId,
      p_work_package_ids: data.workPackageIds,
    });
    if (error) return { ok: false as const, error: refusal(error.code) };
    return { ok: true as const, items: items ?? [] };
  });

/**
 * Adds an account to a party. A new e-mail gets an account and an invitation link, returned as a
 * path for the administrator to copy (no e-mail is sent); an account that has signed in already
 * just joins.
 */
export const inviteMemberFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      partyId: z.uuid(),
      email: z.email().max(320),
      // null: every work package of the project (the contractor's own accounts only).
      workPackageIds: packages.nullable(),
      confirmedIds: packages.nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const party = await supabase
      .from("party")
      .select("project_id")
      .eq("id", data.partyId)
      .maybeSingle();
    if (!party.data) return { ok: false as const, error: "forbidden" as const };
    const roles = await supabase.rpc("my_roles", { p_project_id: party.data.project_id });
    // Checked with the caller's session before the service role creates anything.
    if (!roles.data?.includes("administrator"))
      return { ok: false as const, error: "forbidden" as const };
    const add = () =>
      supabase.rpc("add_party_member", {
        p_party_id: data.partyId,
        p_email: data.email,
        p_work_package_ids: data.workPackageIds ?? undefined,
        p_confirmed_ids: data.confirmedIds ?? undefined,
      });
    const admin = serviceClient().auth.admin;
    const invite = async () => {
      const { data: link, error } = await admin.generateLink({ type: "invite", email: data.email });
      if (error) throw new Error(error.message);
      return link;
    };
    const first = await add();
    if (first.error?.code !== "P0002") {
      if (first.error) return { ok: false as const, error: refusal(first.error.code) };
      // An account invited earlier that never accepted gets a fresh link; others sign in as usual.
      const account = await admin.getUserById(first.data);
      const pending = account.data.user && !account.data.user.email_confirmed_at;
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
  });

export const setScopeFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      userId: z.uuid(),
      workPackageIds: packages.nullable(),
      confirmedIds: packages.nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_member_scope", {
      p_project_id: data.projectId,
      p_user_id: data.userId,
      // The generated types do not say that a null list means every work package.
      p_work_package_ids: data.workPackageIds as string[],
      p_confirmed_ids: data.confirmedIds ?? undefined,
    });
    return outcome(error);
  });

export const revokeMemberFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), userId: z.uuid(), restore: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc(
      data.restore ? "restore_party_member" : "revoke_party_member",
      { p_project_id: data.projectId, p_user_id: data.userId },
    );
    return outcome(error);
  });
