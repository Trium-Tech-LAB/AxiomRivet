import { createServerFn } from "@tanstack/react-start";
import { isDeploymentAdmin } from "./model-settings/settings.server";
import type { DeploymentStatus } from "./status.server";
import { deploymentStatus } from "./status.server";
import { requireUser } from "./supabase.server";

/** The status page's checks, for a deployment administrator only (R33). */
export const getDeploymentStatus = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ ok: true; status: DeploymentStatus } | { ok: false }> => {
    const { supabase } = await requireUser();
    if (!(await isDeploymentAdmin(supabase))) return { ok: false };
    return { ok: true, status: await deploymentStatus() };
  },
);
