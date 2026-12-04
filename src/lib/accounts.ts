import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { actOnAccountAs } from "./accounts.server";
import { isDeploymentAdmin } from "./model-settings/settings.server";
import { serviceClient } from "./service.server";
import { requireUser } from "./supabase.server";

export type Account = { id: string; email: string; disabled: boolean };

/** Every account of the deployment, for a deployment administrator at `aal2`. */
export const listAccounts = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase, user } = await requireUser();
  // The database refuses the question below aal2: that is a refusal too.
  if (!(await isDeploymentAdmin(supabase).catch(() => false))) return { ok: false as const };
  // shortcut: one page of 1 000 accounts, a deployment serves one organisation; page beyond that.
  const { data, error } = await serviceClient().auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error(error.message);
  const accounts: Account[] = data.users
    .map((u) => ({
      id: u.id,
      email: u.email ?? "",
      disabled: u.banned_until ? Date.parse(u.banned_until) > Date.now() : false,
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
