import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale, translate } from "@/i18n";
import { requireUser } from "../supabase.server";
import { archiveAsBuilt, exportAsBuilt, readAsBuilt } from "./as-built.server";

const projectSchema = z.object({ projectId: z.uuid() });

async function packagesOf(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  projectId: string,
) {
  const { data, error } = await supabase
    .from("work_package")
    .select("id, code, name")
    .eq("project_id", projectId)
    .order("code");
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** R45: the as-built index of the project, as the caller reads its register. */
export const getAsBuilt = createServerFn({ method: "GET" })
  .validator(projectSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [index, packages] = await Promise.all([
      readAsBuilt(supabase, data.projectId),
      packagesOf(supabase, data.projectId),
    ]);
    return { ...index, packages };
  });

/** The index as one workbook, in the locale active now. */
export const exportAsBuiltSheet = createServerFn({ method: "POST" })
  .validator(projectSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const [index, packages] = await Promise.all([
      readAsBuilt(supabase, data.projectId),
      packagesOf(supabase, data.projectId),
    ]);
    const code = new Map(packages.map((p) => [p.id, p.code]));
    const bytes = await exportAsBuilt(
      index,
      (id) => (id ? (code.get(id) ?? "") : translate(locale, "asBuilt.common")),
      locale,
    );
    return {
      fileName: `${translate(locale, "asBuilt.export.fileName")}.xlsx`,
      base64: Buffer.from(bytes).toString("base64"),
    };
  });

/** On request: the files of the index as stored, each checked against its SHA-256. */
export const archiveAsBuiltFiles = createServerFn({ method: "POST" })
  .validator(projectSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const [index, packages] = await Promise.all([
      readAsBuilt(supabase, data.projectId),
      packagesOf(supabase, data.projectId),
    ]);
    const code = new Map(packages.map((p) => [p.id, p.code]));
    const result = await archiveAsBuilt(supabase, index.lines, (id) =>
      id ? (code.get(id) ?? "") : "",
    );
    if (!result.ok) return result;
    return {
      ok: true as const,
      fileName: `${translate(locale, "asBuilt.export.fileName")}.zip`,
      base64: Buffer.from(result.bytes).toString("base64"),
      included: result.included,
      mismatched: result.mismatched,
      missing: result.missing,
    };
  });
