import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Locale } from "@/i18n";
import type { Database } from "../database.types";
import { mailEnabled, sendFailure, sendInvitation, sha256 } from "../mail.server";

type ProjectRole = Database["public"]["Enums"]["project_role"];

type Db = SupabaseClient<Database>;

/** A database refusal, as a code the screen translates. */
export function refusal(code: string | undefined) {
  switch (code) {
    case "42501":
      return "forbidden" as const;
    case "AR030":
      return "partyRule" as const;
    case "AR031":
      return "notShareable" as const;
    case "AR032":
      return "staleList" as const;
    case "AR034":
      return "tooMany" as const;
    case "P0002":
      return "noAccount" as const;
    default:
      return "invalid" as const;
  }
}
// shortcut: serialises new links in this process only; a deployment runs one application
// process (docs/DEPLOY.md). Several processes would need a lock in the database instead.
let queue: Promise<unknown> = Promise.resolve();
function serialised<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

const linkOf = (hashedToken: string, type: "invite" | "recovery") =>
  `/invite?token_hash=${hashedToken}${type === "recovery" ? "&type=recovery" : ""}`;

/**
 * Invites an address to a party (R31): the invitation grants the party, its work packages and
 * the role only when the person accepts it, signed in under that address with the second factor.
 * The answer is the same whether the address has an account or not. The caller's own session
 * creates the invitation; the service role then stores the SHA-256 of a fresh random token, so
 * that session never reads it. With e-mail set up, only the mailbox receives the link; without
 * it, or if sending fails, the administrator gets the link to hand over, and the account it opens
 * is marked as opened from a copied link (review M2, openInvitationWith).
 */
export async function inviteAs(
  supabase: Db,
  service: Db,
  input: {
    partyId: string;
    email: string;
    workPackageIds: string[] | null;
    confirmedIds: string[] | null;
    role: ProjectRole | null;
    locale: Locale;
  },
): Promise<
  | { ok: true; link: string | null; mail: "sent" | "off" | "failed" }
  | { ok: false; error: ReturnType<typeof refusal> }
> {
  const created = await supabase.rpc("create_invitation", {
    p_party_id: input.partyId,
    p_email: input.email,
    p_work_package_ids: input.workPackageIds ?? undefined,
    p_confirmed_ids: input.confirmedIds ?? undefined,
    p_role: input.role ?? undefined,
    p_locale: input.locale,
  });
  if (created.error) return { ok: false, error: refusal(created.error.code) };
  const token = randomBytes(32).toString("base64url");
  const issued = await service
    .from("invitation")
    .update({ token_hash: sha256(token) })
    .eq("id", created.data)
    .is("token_hash", null)
    .select("email, expires_at")
    .single();
  if (issued.error) throw new Error(issued.error.message);
  const path = `/join?token=${token}`;
  if (!(await mailEnabled(service))) return { ok: true, link: path, mail: "off" };
  const { data: inviter } = await supabase.auth.getUser();
  try {
    await sendInvitation(input.locale, issued.data.email, {
      inviter: inviter.user?.email ?? "",
      path,
      expiresAt: issued.data.expires_at,
    });
    // The link went to the mailbox alone: the account it opens has its address proven (review
    // M2). Not recorded, the account is marked as opened from a copied link: the cautious side.
    const mailed = await service
      .from("invitation")
      .update({ link_mailed_at: new Date().toISOString() })
      .eq("id", created.data)
      .is("link_mailed_at", null);
    if (mailed.error) console.error("invitation not recorded as mailed:", mailed.error.code);
    return { ok: true, link: null, mail: "sent" };
  } catch (error) {
    console.error("invitation e-mail not sent:", sendFailure(error));
    return { ok: true, link: path, mail: "failed" };
  }
}

/**
 * A new link for an account of this project that has not finished opening, from the copied-link
 * invitations of R11 (before R31, an invitation created the account at once): one not yet
 * accepted (its link lasts an hour), or an invited account whose password may have been
 * refused before it set its second factor. Only for an account that came from an invitation and
 * holds nothing beyond it (can_reissue_link); any other account goes to the server's operator.
 * The account is marked `opened_from_copied_link`: the inviter receives the link.
 */
export function reissueAs(supabase: Db, service: Db, input: { projectId: string; userId: string }) {
  return serialised(async () => {
    const allowed = await supabase.rpc("can_reissue_link", {
      p_project_id: input.projectId,
      p_user_id: input.userId,
    });
    if (allowed.error) return { ok: false as const, error: "forbidden" as const };
    if (!allowed.data) return { ok: false as const, error: "operatorOnly" as const };
    const admin = service.auth.admin;
    const account = await admin.getUserById(input.userId);
    if (account.error) throw new Error(account.error.message);
    const factors = await admin.mfa.listFactors({ userId: input.userId });
    if (factors.error) throw new Error(factors.error.message);
    if (factors.data.factors.some((f) => f.status === "verified"))
      return { ok: false as const, error: "notPending" as const };
    // The link goes to the inviter, who could open the account with it: the account is marked as
    // opened from a copied link before the link exists (review M2), its other app metadata kept.
    const marked = await admin.updateUserById(input.userId, {
      app_metadata: { ...account.data.user.app_metadata, opened_from_copied_link: true },
    });
    if (marked.error) throw new Error(marked.error.message);
    const type = account.data.user.email_confirmed_at ? "recovery" : "invite";
    const link = await admin.generateLink({ type, email: account.data.user.email ?? "" });
    if (link.error) throw new Error(link.error.message);
    return { ok: true as const, link: linkOf(link.data.properties.hashed_token, type) };
  });
}
