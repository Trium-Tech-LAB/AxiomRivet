import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale } from "@/i18n";
import { requireUser } from "../supabase.server";
import { exportLateReturns } from "./export.server";
import { readLateReturns } from "./late-returns.server";

// R95: the project manager's late review returns, counted in days, read by our accounts only.

export const getLateReturns = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readLateReturns(supabase, data.projectId);
  });

/** The overdue returns as a workbook, in the locale active now, as base64 for the browser. */
export const exportLateReturnsFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const read = await readLateReturns(supabase, data.projectId);
    if (!read) return { ok: false as const, error: "forbidden" as const };
    const file = await exportLateReturns(
      read,
      negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language")),
    );
    return {
      ok: true as const,
      fileName: file.fileName,
      base64: Buffer.from(file.bytes).toString("base64"),
    };
  });
