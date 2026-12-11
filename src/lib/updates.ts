import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isDeploymentAdmin } from "./model-settings/settings.server";
import { requireUser } from "./supabase.server";
import { checkForUpdate, type UpdateCheck } from "./updates.server";

/** The last request a deployment administrator made, and what the server's agent did with it. */
export type UpgradeRequestView = {
  tag: string;
  requestedAt: string;
  open: boolean;
  state: "started" | "succeeded" | "failed" | "refused" | null;
  detail: string | null;
  recordedAt: string | null;
};

const RequestRow = z
  .object({
    tag: z.string(),
    requested_at: z.string(),
    open: z.boolean(),
    state: z.enum(["started", "succeeded", "failed", "refused"]).nullable(),
    detail: z.string().nullable(),
    recorded_at: z.string().nullable(),
  })
  .nullable();

export type UpdateState =
  | { ok: false }
  | { ok: true; check: UpdateCheck; request: UpgradeRequestView | null };

/** The update section of the status page, for a deployment administrator only. */
export const getUpdateState = createServerFn({ method: "GET" }).handler(
  async (): Promise<UpdateState> => {
    const { supabase } = await requireUser();
    if (!(await isDeploymentAdmin(supabase))) return { ok: false };
    const [check, status] = await Promise.all([checkForUpdate(), supabase.rpc("upgrade_status")]);
    // The health table above must show even when this section cannot.
    const parsed = status.error ? null : RequestRow.safeParse(status.data ?? null);
    if (!parsed?.success) {
      console.error(`upgrade status unreadable: ${status.error?.message ?? "unexpected row"}`);
      return { ok: true, check, request: null };
    }
    const row = parsed.data;
    return {
      ok: true,
      check,
      request: row && {
        tag: row.tag,
        requestedAt: row.requested_at,
        open: row.open,
        state: row.state,
        detail: row.detail,
        recordedAt: row.recorded_at,
      },
    };
  },
);

export type RequestUpdateError = "forbidden" | "not_available" | "already_requested";

/**
 * Records a deployment administrator's request for the release the channel announces now. The
 * version comes from the channel, never from the browser; the server's agent then checks the
 * release's signature before it changes anything.
 */
export const requestUpdate = createServerFn({ method: "POST" })
  .validator(z.object({ version: z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/) }))
  .handler(async ({ data }): Promise<{ ok: true } | { ok: false; error: RequestUpdateError }> => {
    const { supabase } = await requireUser();
    if (!(await isDeploymentAdmin(supabase))) return { ok: false, error: "forbidden" };
    const check = await checkForUpdate();
    // The page showed one version: a newer one announced meanwhile is shown first, not installed.
    if (check.channel !== "on" || !check.available || check.latest !== data.version)
      return { ok: false, error: "not_available" };
    const { error } = await supabase.rpc("request_upgrade", { p_tag: `v${check.latest}` });
    if (error?.code === "23505") return { ok: false, error: "already_requested" };
    if (error?.code === "42501") return { ok: false, error: "forbidden" };
    if (error) throw new Error(error.message);
    return { ok: true };
  });
