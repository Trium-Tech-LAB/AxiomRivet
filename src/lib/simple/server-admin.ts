// The simple interface's home for the server's administrator (docs/UI-SIMPLE.md, part 7): what the
// server waits for from them, then a tile per server setting with one line of its state. Every
// figure comes from the settings screens' own server functions, each refusing a person who is not
// the server's administrator; a reading that fails shows no figure, never a zero. The status
// screen's health check (engine, Lean, model digests) is too heavy for a home: its tile opens it.

import { createServerFn } from "@tanstack/react-start";
import { listAccounts } from "../accounts";
import { getApiSettings } from "../api/tokens";
import { getClassificationSettings } from "../intake/classification";
import { getMailSettings } from "../mail-settings/settings";
import { getModelSettings } from "../model-settings/settings";
import { getSearchSettings } from "../search/settings";
import { getUpdateState, type UpgradeRequestView } from "../updates";
import type { UpdateCheck } from "../updates.server";
import { environmentModelReady } from "./server-admin.server";

const quietly = <T>(read: Promise<T>) => read.catch(() => null);

/**
 * A newer release to install, unless its installation is under way; `failed` when the last request
 * for that release failed or was refused. A request names the release by its tag (`v1.15.0`), the
 * update channel by its version (`1.15.0`).
 */
export function pendingUpdate(
  check: UpdateCheck,
  request: UpgradeRequestView | null,
): ServerAdminHome["update"] {
  if (check.channel !== "on" || !check.available || request?.open === true) return null;
  return {
    latest: check.latest,
    failed:
      request?.tag === `v${check.latest}` &&
      (request.state === "failed" || request.state === "refused"),
  };
}

export type ServerAdminHome = {
  /** The release this server runs, when the update channel answered. */
  current: string | null;
  /** A newer release, unless its installation is under way; `failed` when the last one failed. */
  update: { latest: string; failed: boolean } | null;
  /** Naming patterns proposed from corrections, waiting for the administrator (R133). */
  patterns: number | null;
  model: { configured: boolean; calls: number; cap: number | null } | null;
  mail: { state: "screen" | "environment" | "none" | "problem" } | null;
  accounts: { count: number; disabled: number } | null;
  api: { enabled: boolean } | null;
  search: { arms: number } | null;
};

/** The pending actions, in the order they matter: what stops work first, an update last. */
export const serverActions = (home: ServerAdminHome) =>
  [
    home.model && !home.model.configured ? ("model" as const) : null,
    home.model?.configured && home.model.cap !== null && home.model.calls >= home.model.cap
      ? ("cap" as const)
      : null,
    home.mail && (home.mail.state === "none" || home.mail.state === "problem")
      ? ("mail" as const)
      : null,
    home.patterns ? ("patterns" as const) : null,
    home.update ? ("update" as const) : null,
  ].filter((a) => a !== null);

export const getServerAdminHome = createServerFn({ method: "GET" }).handler(
  async (): Promise<ServerAdminHome> => {
    const [update, classification, model, mail, accounts, api, search] = await Promise.all([
      quietly(getUpdateState()),
      quietly(getClassificationSettings()),
      quietly(getModelSettings()),
      quietly(getMailSettings()),
      quietly(listAccounts()),
      quietly(getApiSettings()),
      quietly(getSearchSettings()),
    ]);
    const check = update?.ok ? update.check : null;
    const request = update?.ok ? update.request : null;
    const settings = model?.ok ? model.settings : null;
    return {
      current: check?.channel === "on" ? check.current : null,
      update: check ? pendingUpdate(check, request) : null,
      patterns: classification?.ok ? classification.proposals.length : null,
      model: settings
        ? {
            // As the model is chosen at each call: the saved provider, else the environment's. A
            // saved row may name no provider ("use the environment"), as the settings screen reads it.
            configured: (settings.saved && settings.baseUrl !== null) || environmentModelReady(),
            calls: Object.values(settings.calls).reduce((a, b) => a + b, 0),
            cap: settings.monthlyCallCap,
          }
        : null,
      mail: mail?.ok
        ? {
            state: mail.settings.problem
              ? "problem"
              : // Without the public address, no e-mail leaves whatever the settings.
                mail.settings.publicUrlSet
                ? mail.settings.source
                : "none",
          }
        : null,
      accounts: accounts?.ok
        ? {
            count: accounts.accounts.length,
            disabled: accounts.accounts.filter((a) => a.disabled).length,
          }
        : null,
      api: api?.admin ? { enabled: Boolean(api.enabled) } : null,
      search: search?.ok ? { arms: search.arms.filter((a) => a.enabled).length } : null,
    };
  },
);
