import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CallCapError, type ModelClient, NoProviderError } from "../llm";
import { resolveModel } from "../model-settings/settings.server";
import { requireUser } from "../supabase.server";
import { readInterfaces } from "./interfaces.server";
import { proposeInterfaces } from "./propose.server";

export type InterfaceError = "forbidden" | "refused" | "invalid" | "rule" | "stale";

const outcome = (error: { code?: string; message?: string } | null) =>
  !error
    ? { ok: true as const }
    : {
        ok: false as const,
        error: (error.code === "42501"
          ? "forbidden"
          : error.code === "23514"
            ? "refused"
            : error.code === "AR100" && /later version/.test(error.message ?? "")
              ? "stale"
              : error.code === "AR100" || error.code === "AR040"
                ? "rule"
                : "invalid") as InterfaceError,
      };

/** R38: the interface register of a project. An external account reads none of it. */
export const getInterfaces = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const level = await supabase.rpc("access_level", { p_project_id: data.projectId });
    if (level.error) throw new Error(level.error.message);
    if (level.data !== "full" && level.data !== "limited") return { readable: false as const };
    const roles = await supabase.rpc("my_roles", { p_project_id: data.projectId });
    if (roles.error) throw new Error(roles.error.message);
    const canWrite = roles.data.some((r) => r === "change_manager" || r === "approver");
    return {
      readable: true as const,
      canWrite,
      ...(await readInterfaces(supabase, data.projectId)),
    };
  });

export const runInterfaceProposal = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    let model: ModelClient;
    try {
      model = await resolveModel("default");
    } catch (error) {
      if (error instanceof NoProviderError)
        return { ok: false as const, error: "noProvider" as const };
      throw error;
    }
    try {
      return { ok: true as const, ...(await proposeInterfaces(supabase, model, data.projectId)) };
    } catch (error) {
      if (error instanceof CallCapError) return { ok: false as const, error: "callCap" as const };
      throw error;
    }
  });

const citations = z
  .array(
    z.object({
      fragmentId: z.uuid(),
      passage: z.string().min(1).max(4000),
      assigns: z.uuid().nullable(),
    }),
  )
  .max(20);

const content = {
  // A typed line break becomes a space: the stored subject and location are one line.
  subject: z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1).max(500)),
  location: z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().max(500)),
  sideA: z.uuid(),
  sideB: z.uuid(),
  providesA: z.string().trim().max(1000),
  providesB: z.string().trim().max(1000),
  citations,
};

const asCitations = (list: z.infer<typeof citations>) =>
  list.map((c) => ({ fragment_id: c.fragmentId, passage: c.passage, assigns: c.assigns ?? "" }));

export const decideInterfaceFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      versionId: z.uuid(),
      review: z.enum(["validated", "rejected"]),
      ...content,
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_interface_item", {
      p_revises_id: data.versionId,
      p_review: data.review,
      p_subject: data.subject,
      p_side_a: data.sideA,
      p_side_b: data.sideB,
      p_citations: asCitations(data.citations),
      p_location: (data.location || null) as string,
      p_provides_a: (data.providesA || null) as string,
      p_provides_b: (data.providesB || null) as string,
    });
    return outcome(error);
  });

export const createInterfaceFn = createServerFn({ method: "POST" })
  .validator(z.object({ projectId: z.uuid(), ...content }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("create_interface_item", {
      p_project_id: data.projectId,
      p_subject: data.subject,
      p_side_a: data.sideA,
      p_side_b: data.sideB,
      p_citations: asCitations(data.citations),
      p_location: (data.location || null) as string,
      p_provides_a: (data.providesA || null) as string,
      p_provides_b: (data.providesB || null) as string,
    });
    return outcome(error);
  });

export const setInterfaceStatusFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.uuid(),
      status: z.enum(["to_agree", "agreed", "done", "disputed"]),
      reason: z.string().trim().max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_interface_status", {
      p_item_id: data.itemId,
      p_status: data.status,
      p_reason: (data.reason || null) as string,
    });
    return outcome(error);
  });

export const setInterfaceDueFn = createServerFn({ method: "POST" })
  .validator(z.object({ itemId: z.uuid(), dueOn: z.iso.date().nullable() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("set_interface_due", {
      p_item_id: data.itemId,
      p_due_on: data.dueOn as string,
    });
    return outcome(error);
  });

export const linkInterfaceFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.uuid(),
      kind: z.enum(["comment", "register_entry", "change_order"]),
      targetId: z.uuid(),
      linked: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("link_interface_item", {
      p_item_id: data.itemId,
      p_target_kind: data.kind,
      p_target_id: data.targetId,
      p_linked: data.linked,
    });
    return outcome(error);
  });
