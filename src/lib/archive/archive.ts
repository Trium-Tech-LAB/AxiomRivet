// R103: the server functions of the archive of a whole project.
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale, translate } from "@/i18n";
import { requireUser } from "../supabase.server";
import { buildPart, listArchives, requestArchive } from "./archive.server";

export const getProjectArchives = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return listArchives(supabase, data.projectId);
  });

/** The owner or a deployment administrator asks for an archive: an audit event of the project. */
export const requestProjectArchive = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return requestArchive(supabase, data.projectId);
  });

/** One part of an archive, recorded as downloaded before it is built. */
export const downloadArchivePart = createServerFn({ method: "POST" })
  .validator(z.object({ archiveId: z.uuid(), part: z.number().int().min(0).max(10_000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const result = await buildPart(supabase, data.archiveId, data.part, locale);
    if (!result.ok) return result;
    return {
      ok: true as const,
      fileName: translate(locale, "archive.fileName", {
        id: data.archiveId.slice(0, 8),
        part: data.part,
      }),
      base64: Buffer.from(result.bytes).toString("base64"),
    };
  });
