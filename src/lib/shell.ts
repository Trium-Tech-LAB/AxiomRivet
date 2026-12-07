import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readShell } from "./shell.server";
import { getSupabase } from "./supabase.server";

/** The context of every screen (shell.server.ts), in one round trip. */
export const getShell = createServerFn({ method: "GET" })
  // The project id as the address holds it: a malformed one reads no guide, it does not fail.
  .validator(
    z.object({
      projectId: z
        .string()
        .regex(/^[0-9a-f-]{36}$/)
        .optional(),
    }),
  )
  .handler(({ data }) => readShell(getSupabase(), data.projectId));

export type Shell = Awaited<ReturnType<typeof getShell>>;
