import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "../supabase.server";
import { outcome, type ProjectRole } from "../workflow/workflow";
import { readEntryLinks } from "./links.server";
import { readSuggestions } from "./suggest.server";
import { LINK_KINDS } from "./templates";

export type { EntryLinks } from "./links.server";
export type { EntrySuggestions } from "./suggest.server";

/** A database refusal; AR061 is a link rule (duplicate, withdrawn, already cleared). */
const result = (error: { code?: string } | null) =>
  error?.code === "AR061" ? { ok: false as const, error: "linkRule" as const } : outcome(error);

export const getEntryLinks = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), entryId: z.uuid().optional() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [links, roles] = await Promise.all([
      readEntryLinks(supabase, data.projectId, data.entryId),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
    ]);
    if (roles.error) throw new Error(roles.error.message);
    return { ...links, roles: (roles.data ?? []) as ProjectRole[] };
  });

export const createLink = createServerFn({ method: "POST" })
  .validator(
    z.object({
      fromId: z.uuid(),
      toId: z.uuid(),
      kind: z.enum(LINK_KINDS),
      origin: z.enum(["manual", "template", "suggestion"]),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_entry_link", {
      p_from_entry_id: data.fromId,
      p_to_entry_id: data.toId,
      p_kind: data.kind,
      p_origin: data.origin,
    });
    return result(error);
  });

export const withdrawLink = createServerFn({ method: "POST" })
  .validator(z.object({ linkId: z.uuid(), reason: z.string().trim().min(1).max(2000) }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("withdraw_entry_link", {
      p_link_id: data.linkId,
      p_reason: data.reason,
    });
    return result(error);
  });

export const clearFlag = createServerFn({ method: "POST" })
  .validator(
    z.object({
      flagId: z.uuid(),
      outcome: z.enum(["checked", "new_index_started"]),
      note: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("clear_entry_flag", {
      p_flag_id: data.flagId,
      p_outcome: data.outcome,
      p_note: data.note || undefined,
    });
    return result(error);
  });

/** At the sort of a remark, a person keeps or drops one of its possible impacts. */
export const decideImpact = createServerFn({ method: "POST" })
  .validator(z.object({ commentId: z.uuid(), linkId: z.uuid(), kept: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_remark_impact", {
      p_comment_id: data.commentId,
      p_link_id: data.linkId,
      p_kept: data.kept,
    });
    return result(error);
  });

/** R22a: the suggested links of an entry, with their evidence; null for an external party. */
export const getLinkSuggestions = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid(), entryId: z.uuid(), tags: z.boolean() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    return readSuggestions(supabase, data.projectId, data.entryId, data.tags);
  });

/** R22a: a person rejects a suggestion with the evidence shown; no link is written. */
export const rejectSuggestion = createServerFn({ method: "POST" })
  .validator(
    z.object({
      fromId: z.uuid(),
      toId: z.uuid(),
      evidence: z.array(z.string().min(1).max(600)).min(1).max(50),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("reject_link_suggestion", {
      p_from_entry_id: data.fromId,
      p_to_entry_id: data.toId,
      p_evidence: data.evidence,
    });
    return result(error);
  });
