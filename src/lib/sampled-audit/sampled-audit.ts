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
      periodStart: z.iso.datetime(),
      periodEnd: z.iso.datetime(),
      seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    }),
  )
  .handler(async ({ data }) => createAudit((await requireUser()).supabase, data));

export const recordVerdictFn = createServerFn({ method: "POST" })
  .validator(z.object({ itemId: z.uuid(), verdict: z.enum(AUDIT_VERDICTS) }))
  .handler(async ({ data }) =>
    recordVerdict((await requireUser()).supabase, data.itemId, data.verdict),
  );
