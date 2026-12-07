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
    const [parties, members, workPackages, roles, invitations, pieces, shares, domains] =
      await Promise.all([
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
        // The pieces a piece-by-piece share may open (public.shareable_kind), standards excepted:
        // their texts follow the deployment's licence switches (R17), not a share.
        supabase
          .from("document")
          .select("id, file_name, piece_kind")
          .eq("project_id", data.projectId)
          .eq("type", "specification")
          .not("piece_kind", "in", `(${UNSHARED_KINDS.join(",")})`)
          .order("file_name"),
        supabase
          .from("document_share")
          .select("document_id, party_id, action")
          .eq("project_id", data.projectId)
          .order("seq"),
        // Empty unless the caller reads the project in full.
        supabase.rpc("member_domains", { p_project_id: data.projectId }),
      ]);
    for (const r of [parties, members, workPackages, roles, invitations, pieces, shares, domains])
      if (r.error) throw new Error(r.error.message);
    return {
      // The database decides; this only hides the forms from those it would refuse.
      canManage: (roles.data ?? []).includes("administrator"),
      canShare: (roles.data ?? []).some((r) => r === "administrator" || r === "change_manager"),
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
            // Its account's trades narrow "every work package" to theirs (deployment setting).
            narrowedTo: (domains.data ?? []).find((d) => d.user_id === m.user_id && d.narrowed)
              ?.domains,
          })),
        invitations: (invitations.data ?? []).filter((i) => i.party_id === p.id),
        // The latest decision per piece wins (insert-only rows, in order).
        sharedIds: [
          ...(shares.data ?? [])
            .filter((x) => x.party_id === p.id)
            .reduce(
              (m, x) => m.set(x.document_id, x.action === "share"),
              new Map<string, boolean>(),
            ),
        ]
          .filter(([, shared]) => shared)
          .map(([id]) => id),
      })),
      shareable: (pieces.data ?? []).map((d) => ({
        id: d.id,
        fileName: d.file_name,
        pieceKind: d.piece_kind,
      })),
    };
  });

/** Never shared piece by piece: the database refuses the first two, R17 governs the others. */
const UNSHARED_KINDS = [
  "ccap",
  "dpgf",
  "regulation",
  "mandatory_standard",
  "voluntary_standard",
] as const;

export const renamePartyFn = createServerFn({ method: "POST" })
  .validator(z.object({ partyId: z.uuid(), name: z.string().trim().min(1).max(200) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("rename_party", {
      p_party_id: data.partyId,
      p_name: data.name,
    });
    return outcome(error);
  });

/** Shares one piece with an external party beyond its work packages, or withdraws the share. */
export const shareDocumentFn = createServerFn({ method: "POST" })
  .validator(
    z.object({ documentId: z.uuid(), partyId: z.uuid(), action: z.enum(["share", "withdraw"]) }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("share_document", {
      p_document_id: data.documentId,
      p_party_id: data.partyId,
      p_action: data.action,
    });
    return outcome(error);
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
