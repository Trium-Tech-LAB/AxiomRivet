import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { actOnAccountAs } from "./accounts.server";
import { isDeploymentAdmin } from "./model-settings/settings.server";
import { serviceClient } from "./service.server";
import { requireUser } from "./supabase.server";
import { all } from "./tags/tags.server";

/** The trade domains an account may be narrowed to, as the database names them. */
export const TRADE_DOMAINS = [
  "hvac_smoke_control",
  "electrical_power",
  "low_current",
  "sprinkler",
  "piping",
] as const;
export type TradeDomain = (typeof TRADE_DOMAINS)[number];

export type Account = {
  id: string;
  email: string;
  disabled: boolean;
  /**
   * Opened from an invitation link its inviter could copy (review M2): its address was never
   * proven by its mailbox, and it joins another project only by accepting an invitation.
   */
  openedFromCopiedLink: boolean;
  /** Belongs to an external party: its scope is its work packages, it takes no domain. */
  external: boolean;
  /** Empty: every trade. */
  domains: TradeDomain[];
};

/** Every account of the deployment, for a deployment administrator at `aal2`. */
export const listAccounts = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase, user } = await requireUser();
  // The database refuses the question below aal2: that is a refusal too.
  if (!(await isDeploymentAdmin(supabase).catch(() => false))) return { ok: false as const };
  // shortcut: one page of 1 000 accounts, a deployment serves one organisation; page beyond that.
  const { data, error } = await serviceClient().auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(error.message);
  // The administrator's own session reads every account's domains (policy of account_domain).
  // Every page, in a stable order: a domain left out would show unticked, and saving the row
  // would then withdraw it (PostgREST caps a response at its max rows).
  const [domains, external] = await Promise.all([
    all((from, to) =>
      supabase
        .from("account_domain")
        .select("user_id, domain")
        .order("user_id")
        .order("domain")
        .range(from, to),
    ),
    all((from, to) =>
      serviceClient()
        .from("party_member")
        .select("user_id, project_id, party!inner(kind)")
        .neq("party.kind", "internal")
        .order("user_id")
        .order("project_id")
        .range(from, to),
    ),
  ]);
  const externalIds = new Set(external.map((m) => m.user_id));
  const accounts: Account[] = data.users
    .map((u) => ({
      id: u.id,
      email: u.email ?? "",
      disabled: u.banned_until ? Date.parse(u.banned_until) > Date.now() : false,
      openedFromCopiedLink: u.app_metadata?.opened_from_copied_link === true,
      external: externalIds.has(u.id),
      domains: TRADE_DOMAINS.filter((d) =>
        domains.some((r) => r.user_id === u.id && r.domain === d),
      ),
    }))
    .sort((a, b) => a.email.localeCompare(b.email));
  return { ok: true as const, me: user.id, accounts };
});

/** Disables an account or resets its second factor (see actOnAccountAs). */
export const actOnAccount = createServerFn({ method: "POST" })
  .validator(z.object({ userId: z.uuid(), action: z.enum(["disable", "reset_factor"]) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return actOnAccountAs(supabase, serviceClient(), data.userId, data.action);
  });

/** Replaces an account's trade domains; the database checks the deployment right. */
export const setAccountDomains = createServerFn({ method: "POST" })
  .validator(z.object({ userId: z.uuid(), domains: z.array(z.enum(TRADE_DOMAINS)).max(5) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_account_domains", {
      p_user_id: data.userId,
      p_domains: data.domains,
    });
    return { ok: !error };
  });
