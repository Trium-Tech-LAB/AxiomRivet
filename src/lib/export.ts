import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale, translate } from "@/i18n";
import { buildResponseExport } from "./export.server";
import { repliesToRecord } from "./follow-up/follow-up.server";
import { requireUser } from "./supabase.server";

/** The response sheet of a project, in the locale active now, as base64 for the browser. */
export const exportResponseSheet = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const { bytes, withheld } = await buildResponseExport(supabase, data.projectId, locale);
    const open = await repliesToRecord(supabase, data.projectId);
    return {
      fileName: `${translate(locale, "export.fileNameStem")}.xlsx`,
      base64: Buffer.from(bytes).toString("base64"),
      // The validated replies this export wrote, still open in the follow-up: one it withheld
      // was not sent, and is not proposed as answered.
      toRecord: open.filter((id) => !withheld.includes(id)),
      withheld: withheld.length,
    };
  });
