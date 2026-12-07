import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { passedSecondFactor } from "../second-factor.server";
import { getSupabase, requireUser } from "../supabase.server";
import {
  isDeploymentAdmin,
  readModelSettings,
  saveModelSettings,
  testConnection,
} from "./settings.server";
import { MODEL_TASKS, OVERRIDE_TASKS, plainBaseUrl } from "./tasks";

const modelName = z.string().trim().min(1).max(200);

/** Whether the signed-in account is a deployment administrator (the link to the settings). */
export const getDeploymentAdmin = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = getSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return false;
  // Below the second factor the database refuses the question itself.
  return (await passedSecondFactor(supabase)) ? isDeploymentAdmin(supabase) : false;
});

export const getModelSettings = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  return readModelSettings(supabase);
});

export const updateModelSettings = createServerFn({ method: "POST" })
  .validator(
    z.object({
      provider: z
        .object({
          baseUrl: z
            .url({ protocol: /^https?$/ })
            .max(500)
            .refine(plainBaseUrl),
          defaultModel: modelName,
          taskModels: z.object(
            Object.fromEntries(
              OVERRIDE_TASKS.map((task) => [task, modelName.optional()]),
            ) as Record<(typeof OVERRIDE_TASKS)[number], z.ZodOptional<typeof modelName>>,
          ),
        })
        .nullable(),
      monthlyCallCap: z.int().min(1).max(100_000_000).nullable(),
      key: z.discriminatedUnion("action", [
        z.object({ action: z.literal("keep") }),
        z.object({ action: z.literal("remove") }),
        z.object({ action: z.literal("replace"), value: z.string().trim().min(1).max(1000) }),
      ]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return saveModelSettings(supabase, data);
  });

export const testModelConnection = createServerFn({ method: "POST" })
  .validator(z.object({ task: z.enum(MODEL_TASKS) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    // A call costs money: only an administrator may make one from this screen.
    if (!(await isDeploymentAdmin(supabase)))
      return { ok: false as const, error: "forbidden" as const };
    return testConnection(data.task);
  });
