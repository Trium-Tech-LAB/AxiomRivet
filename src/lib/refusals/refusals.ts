import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { LOCALE_COOKIE, negotiateLocale, translate } from "@/i18n";
import { readReviewers } from "../reviewers/reviewers.server";
import { requireUser } from "../supabase.server";
import { outcome, type ProjectRole } from "../workflow/workflow";
import { CAUSES, filterRefusals, refusalFilterSchema } from "./list";
import { exportRefusals, readRefusals } from "./refusals.server";

/** The project's refusals in force, with the names their filters show. */
export const getRefusals = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [rows, packages, parties, roles, reviewers] = await Promise.all([
      readRefusals(supabase, data.projectId),
      supabase
        .from("work_package")
        .select("id, code")
        .eq("project_id", data.projectId)
        .order("code"),
      supabase
        .from("party")
        .select("id, kind, name")
        .eq("project_id", data.projectId)
        .order("created_at"),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
      readReviewers(supabase, data.projectId),
    ]);
    for (const r of [packages, parties, roles]) if (r.error) throw new Error(r.error.message);
    return {
      rows,
      // R99: our members read the reviewers; a design office reads none, and has no such filter.
      reviewers,
      workPackages: packages.data ?? [],
      // The contractor's party has no name: the screen shows a catalog label.
      parties: (parties.data ?? []).map((p) => ({
        id: p.id,
        name: p.kind === "internal" ? null : p.name,
      })),
      roles: (roles.data ?? []) as ProjectRole[],
    };
  });

/** The filtered list as one sheet, in the locale active now: exactly the rows the screen shows. */
export const exportRefusalSheet = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), filter: refusalFilterSchema }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const locale = negotiateLocale(getCookie(LOCALE_COOKIE), getRequestHeader("accept-language"));
    const [rows, packages, parties] = await Promise.all([
      readRefusals(supabase, data.projectId),
      supabase.from("work_package").select("id, code").eq("project_id", data.projectId),
      supabase.from("party").select("id, kind, name").eq("project_id", data.projectId),
    ]);
    for (const r of [packages, parties]) if (r.error) throw new Error(r.error.message);
    const bytes = await exportRefusals(
      filterRefusals(rows, data.filter),
      {
        packages: new Map((packages.data ?? []).map((p) => [p.id, p.code])),
        parties: new Map(
          (parties.data ?? []).map((p) => [
            p.id,
            p.kind === "internal" ? translate(locale, "parties.kinds.internal") : (p.name ?? ""),
          ]),
        ),
      },
      locale,
    );
    return {
      fileName: `${translate(locale, "refusals.export.fileName")}.xlsx`,
      base64: Buffer.from(bytes).toString("base64"),
    };
  });

/** We do not accept a remark of the project manager, sorted reply_only: its cause, a free text. */
export const refuseRemark = createServerFn({ method: "POST" })
  .validator(
    z.object({
      commentId: z.uuid(),
      cause: z.enum(CAUSES.remark_not_accepted),
      note: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("refuse_remark", {
      p_comment_id: data.commentId,
      p_cause: data.cause,
      p_note: data.note || undefined,
    });
    return outcome(error);
  });

/** A refusal recorded by mistake, withdrawn with its reason. */
export const withdrawRefusal = createServerFn({ method: "POST" })
  .validator(z.object({ refusalId: z.uuid(), reason: z.string().trim().min(1).max(2000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("withdraw_refusal", {
      p_refusal_id: data.refusalId,
      p_reason: data.reason,
    });
    return outcome(error);
  });
