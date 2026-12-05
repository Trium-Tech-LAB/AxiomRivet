import { createServerFn } from "@tanstack/react-start";
import { requireUser } from "../supabase.server";
import { readDeadlines } from "./deadlines.server";

/** R46: the caller's deadlines across every project they read. */
export const getDeadlines = createServerFn({ method: "GET" }).handler(async () => {
  const { supabase } = await requireUser();
  return { lines: await readDeadlines(supabase) };
});
