import type { SupabaseClient } from "@supabase/supabase-js";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import type { Database } from "./database.types";
import { guideProgress } from "./guide.server";
import { isDeploymentAdmin } from "./model-settings/settings.server";
import { navTrades } from "./nav.server";
import { readPreferences } from "./preferences.server";
import { secondFactorRequired } from "./second-factor.server";

type Db = SupabaseClient<Database>;

/**
 * The signed-in user and where they stand with the second factor: `secondFactorPassed` once it is
 * verified in this session (`aal2`), or at once where the operator turned it off;
 * `enrolled` when the account has a verified factor to verify against.
 */
export async function currentUser(supabase: Db) {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return {
    id: data.user.id,
    email: data.user.email ?? "",
    secondFactorPassed: aal?.currentLevel === "aal2" || !(await secondFactorRequired()),
    enrolled: aal?.nextLevel === "aal2",
  };
}

/**
 * What every screen needs before it loads, in one request to the server instead of one per
 * question (each of which verified the session again): the locale, the person, whether they
 * administer the deployment or work for an external design office, their preferences, and, on a
 * project, its first review cycle guide, the trades the side menu shows and whether it shows the tender file. Every read goes through the person's own
 * session and row-level security, as before; nothing here decides access, which the database does.
 */
export async function readShell(supabase: Db, projectId: string | undefined) {
  const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
  const [user, preferences] = await Promise.all([currentUser(supabase), readPreferences(supabase)]);
  // Below the second factor the database refuses these questions themselves.
  const past = user?.secondFactorPassed === true;
  const [deploymentAdmin, external] = past
    ? await Promise.all([isDeploymentAdmin(supabase), isExternalAccount(supabase)])
    : [false, false];
  const ours = past && projectId && !external ? projectId : undefined;
  const [guide, trades, tender] = await Promise.all([
    // R32: the first review cycle guide, on our side, for a person who has not hidden it.
    ours && !preferences.guideHidden ? guideProgress(supabase, ours).catch(() => null) : null,
    // The menu only: a failure shows every trade screen, each of which reads under RLS.
    ours ? navTrades(supabase, ours).catch(() => null) : null,
    // R86: the tender file's line exists only for an account that reads it; a failure hides it.
    ours ? readsTender(supabase, ours).catch(() => false) : false,
  ]);
  return {
    locale,
    user,
    deploymentAdmin,
    external,
    preferences,
    guide,
    navTrades: trades,
    navTender: tender,
  };
}

/** R86: whether the signed-in account reads the tender file of the project. */
async function readsTender(supabase: Db, projectId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("reads_tender", { p_project_id: projectId });
  if (error) throw new Error(error.code);
  return data === true;
}

/** R12: whether the signed-in account works for an external design office. */
export async function isExternalAccount(supabase: Db): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_external_account");
  if (error) throw new Error(error.message);
  return data === true;
}
