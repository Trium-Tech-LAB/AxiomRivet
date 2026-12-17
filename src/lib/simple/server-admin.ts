// The simple interface's home for the server's administrator (docs/UI-SIMPLE.md, part 7): what the
// server waits for from them, then a tile per server setting with one line of its state. Every
// figure comes from the settings screens' own server functions, each refusing a person who is not
// the server's administrator; a reading that fails shows no figure, never a zero.

import { listAccounts } from "../accounts";
import { getApiSettings } from "../api/tokens";
import { getClassificationSettings } from "../intake/classification";
import { getMailSettings } from "../mail-settings/settings";
import { getModelSettings } from "../model-settings/settings";
import { getSearchSettings } from "../search/settings";
import { getDeploymentStatus } from "../status";
import type { StatusPart } from "../status.server";
import { getUpdateState } from "../updates";

const quietly = <T>(read: Promise<T>) => read.catch(() => null);

export type ServerAdminHome = {
  /** The release this server runs, when the update channel answered. */
  current: string | null;
  /** A newer release, unless its installation was already asked for. */
  update: { latest: string } | null;
  /** The parts that do not answer, as the status screen lists them; null when not read. */
  partsDown: StatusPart[] | null;
  /** Naming patterns proposed from corrections, waiting for the administrator (R133). */
  patterns: number | null;
  model: { configured: boolean; calls: number; cap: number | null } | null;
  mail: { state: "screen" | "environment" | "none" | "problem" } | null;
  accounts: { count: number; disabled: number } | null;
  api: { enabled: boolean } | null;
  search: { arms: number } | null;
};

/** The pending actions, in the order they matter: a part down first, an update last. */
export const serverActions = (home: ServerAdminHome) =>
  [
    home.partsDown && home.partsDown.length > 0 ? ("partsDown" as const) : null,
    home.model && !home.model.configured ? ("model" as const) : null,
    home.mail && (home.mail.state === "none" || home.mail.state === "problem")
      ? ("mail" as const)
      : null,
    home.patterns ? ("patterns" as const) : null,
    home.update ? ("update" as const) : null,
  ].filter((a) => a !== null);

export async function readServerAdmin(): Promise<ServerAdminHome> {
  const [update, status, classification, model, mail, accounts, api, search] = await Promise.all([
    quietly(getUpdateState()),
    quietly(getDeploymentStatus()),
    quietly(getClassificationSettings()),
    quietly(getModelSettings()),
    quietly(getMailSettings()),
    quietly(listAccounts()),
    quietly(getApiSettings()),
    quietly(getSearchSettings()),
  ]);
  const check = update?.ok ? update.check : null;
  const requested = update?.ok && update.request?.open === true;
  return {
    current: check?.channel === "on" ? check.current : null,
    update:
      check?.channel === "on" && check.available && !requested ? { latest: check.latest } : null,
    partsDown: status?.ok ? status.status.parts.filter((p) => !p.ok).map((p) => p.part) : null,
    patterns: classification?.ok ? classification.proposals.length : null,
    model: model?.ok
      ? {
          configured: model.settings.saved && model.settings.keySet,
          calls: Object.values(model.settings.calls).reduce((a, b) => a + b, 0),
          cap: model.settings.monthlyCallCap,
        }
      : null,
    mail: mail?.ok ? { state: mail.settings.problem ? "problem" : mail.settings.source } : null,
    accounts: accounts?.ok
      ? {
          count: accounts.accounts.length,
          disabled: accounts.accounts.filter((a) => a.disabled).length,
        }
      : null,
    api: api?.admin ? { enabled: Boolean(api.enabled) } : null,
    search: search?.ok ? { arms: search.arms.filter((a) => a.enabled).length } : null,
  };
}
