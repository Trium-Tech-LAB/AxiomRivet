import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { createAudit, readAudits, recordVerdict } from "./sampled-audit.server";

export const AUDIT_VERDICTS = ["agreed", "wrong", "missed"] as const;

export const getAudits = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), auditId: z.uuid().optional() }))
  .handler(async ({ data }) =>
    readAudits((await requireUser()).supabase, data.projectId, data.auditId),
  );

export const createAuditFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      projectId: z.uuid(),
      // Absent: from the end of the project's previous campaign. The seed is never the caller's.
      periodStart: z.iso.datetime().optional(),
      periodEnd: z.iso.datetime(),
    }),
  )
  .handler(async ({ data }) => createAudit((await requireUser()).supabase, data));

export const recordVerdictFn = createServerFn({ method: "POST" })
  .validator(z.object({ itemId: z.uuid(), verdict: z.enum(AUDIT_VERDICTS) }))
  .handler(async ({ data }) =>
    recordVerdict((await requireUser()).supabase, data.itemId, data.verdict),
  );
