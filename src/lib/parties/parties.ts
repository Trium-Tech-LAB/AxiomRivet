import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { type Locale, locales } from "@/i18n";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";
import { PROJECT_ROLES } from "../workflow/workflow";
import { inviteAs, refusal, reissueAs } from "./invite.server";

export type PartyRefusal = ReturnType<typeof refusal> | "notPending" | "operatorOnly";
const outcome = (error: { code?: string } | null) =>
  error ? { ok: false as const, error: refusal(error.code) } : { ok: true as const };

const packages = z.array(z.uuid()).max(500);

/** The parties of a project, their accounts, and the work packages to choose from. */
export const getParties = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [parties, members, workPackages, roles, invitations] = await Promise.all([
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
      // Empty unless the caller administers the project.
      supabase.rpc("project_invitations", { p_project_id: data.projectId }),
    ]);
    for (const r of [parties, members, workPackages, roles, invitations])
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
        invitations: (invitations.data ?? []).filter((i) => i.party_id === p.id),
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

/** Invites an address to a party (R31): by e-mail, or a link to copy when the server sends none. */
export const inviteMemberFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      partyId: z.uuid(),
      email: z.email().max(320),
      // null: every work package of the project (the contractor's own accounts only).
      workPackageIds: packages.nullable(),
      confirmedIds: packages.nullable(),
      role: z.enum(PROJECT_ROLES).nullable(),
      locale: z.enum(locales as [Locale, ...Locale[]]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return inviteAs(supabase, serviceClient(), data);
  });

export const withdrawInvitationFn = createServerFn({ method: "POST" })
  .validator(z.object({ invitationId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("withdraw_invitation", {
      p_invitation_id: data.invitationId,
    });
    return outcome(error);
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
  .validator(
    z.object({
      projectId: z.uuid(),
      userId: z.uuid(),
      restore: z.boolean(),
      // Restoring an external account confirms what it will read again.
      confirmedIds: packages.nullable().default(null),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const ids = { p_project_id: data.projectId, p_user_id: data.userId };
    const { error } = data.restore
      ? await supabase.rpc("restore_party_member", {
          ...ids,
          p_confirmed_ids: data.confirmedIds ?? undefined,
        })
      : await supabase.rpc("revoke_party_member", ids);
    return outcome(error);
  });

export const reissueLinkFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), userId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return reissueAs(supabase, serviceClient(), data);
  });
