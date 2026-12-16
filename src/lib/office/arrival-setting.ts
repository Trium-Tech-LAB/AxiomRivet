// R143: the deployment's switch of the analyses with a model on the design office's deposits
// (on by default), read and set by a deployment administrator on the model settings screen. The
// reading, the form check and the analyses without a model cannot be turned off.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { serviceClient } from "../service.server";
import { requireUser } from "../supabase.server";

/** The switch, for a deployment administrator; null for anyone else. */
export const getArrivalSetting = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  const admin = await supabase.rpc("is_deployment_admin");
  if (admin.error || admin.data !== true) return null;
  const on = await serviceClient().rpc("arrival_model_on");
  if (on.error) throw new Error(on.error.message);
  return { enabled: on.data === true };
});

export const setArrivalSettingFn = createServerFn({ method: "POST" })
  .validator(z.object({ enabled: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_arrival_model_analyses", { p_on: data.enabled });
    if (!error) return { ok: true as const };
    if (error.code === "42501") return { ok: false as const, error: "forbidden" as const };
    throw new Error(error.message);
  });
