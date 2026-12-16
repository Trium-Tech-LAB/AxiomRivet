// R143: the documents a design office adds to the register itself, with their first index, and
// our confirmation or refusal of them. The design office's file is read by the server on arrival
// (arrival.server.ts); nothing goes to the project manager before we confirm the entry.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { serviceClient } from "../service.server";
import { readUpload, sha256 } from "../specification/import.server";
import { requireUser } from "../supabase.server";
import { cleanText } from "../text";
import { outcome } from "../workflow/workflow";
import { readDepositOnArrival } from "./arrival.server";

/** The kinds a design office adds: never a control points list, which is ours (R100). */
export const ADDED_KINDS = [
  "drawing",
  "calculation_note",
  "datasheet",
  "method_statement",
  "other",
] as const;

/**
 * A design office adds a document with the file of its first index. The bytes are stored at their
 * digest by the server, as for any deposit; the database then checks the work package, the code
 * and the day's limit under the project's lock, and records the entry and the deposit together.
 */
export const addDesignOfficeEntry = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error("Expected form data");
    return data;
  })
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const fields = z
      .object({
        workPackageId: z.uuid(),
        code: z.string().trim().min(1).max(200),
        title: z.string().trim().min(1).max(500),
        kind: z.enum(ADDED_KINDS),
        index: z.string().trim().min(1).max(50),
      })
      .safeParse(
        Object.fromEntries(
          ["workPackageId", "code", "title", "kind", "index"].map((k) => [k, data.get(k)]),
        ),
      );
    if (!fields.success) return { ok: false as const, error: "invalid" as const };
    const upload = await readUpload(data);
    if (upload.error !== null) return { ok: false as const, error: upload.error };
    const digest = sha256(upload.bytes);
    // The service role writes the bytes only, at the digest the server computed: the office has
    // no Storage write of its own, and no object can be planted under another name.
    const stored = await serviceClient()
      .storage.from("documents")
      .upload(`${upload.projectId}/${digest}`, upload.bytes, {
        contentType: upload.file.type || "application/octet-stream",
      });
    if (stored.error && !/exists/i.test(stored.error.message))
      throw new Error(stored.error.message);
    const index = fields.data.index.normalize("NFC");
    const added = await supabase
      .rpc("add_design_office_entry", {
        p_project_id: upload.projectId,
        p_work_package_id: fields.data.workPackageId,
        p_code: fields.data.code.normalize("NFC"),
        p_title: fields.data.title.normalize("NFC"),
        p_kind: fields.data.kind,
        p_index: index,
        p_file_name: cleanText(upload.file.name).trim().slice(0, 255) || "index",
        p_sha256: digest,
        p_byte_size: upload.bytes.length,
      })
      .single();
    if (added.error) return outcome(added.error);
    await readDepositOnArrival(added.data.entry_id, index);
    return { ok: true as const };
  });

/** The entries design offices added on a project we read, awaiting our decision or refused. */
export const getAddedEntries = createServerFn({ method: "GET" })
  .validator(z.object({ projectId: z.uuid() }))
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const [added, decisions, owner, roles] = await Promise.all([
      supabase
        .from("register_entry_addition")
        .select(
          "entry_id, created_at, register_entry!inner(code, title, kind, work_package_id), party(name)",
        )
        .eq("project_id", data.projectId)
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("register_entry_decision")
        .select("entry_id, decision, reason, created_at, seq")
        .eq("project_id", data.projectId)
        .order("seq", { ascending: false })
        .limit(2000),
      supabase.rpc("owns_project", { p_project_id: data.projectId }),
      supabase.rpc("my_roles", { p_project_id: data.projectId }),
    ]);
    if (added.error) throw new Error(added.error.message);
    if (decisions.error) throw new Error(decisions.error.message);
    const latest = new Map<string, { decision: string; reason: string | null }>();
    for (const d of decisions.data) if (!latest.has(d.entry_id)) latest.set(d.entry_id, d);
    const entries = added.data
      .map((a) => ({
        entryId: a.entry_id,
        code: a.register_entry.code,
        title: a.register_entry.title,
        kind: a.register_entry.kind,
        party: a.party?.name ?? "",
        addedAt: a.created_at,
        decision: (latest.get(a.entry_id)?.decision ?? null) as "confirmed" | "refused" | null,
        reason: latest.get(a.entry_id)?.reason ?? null,
      }))
      .filter((e) => e.decision !== "confirmed");
    const canDecide =
      owner.data === true || ((roles.data ?? []) as string[]).includes("change_manager");
    return { entries, canDecide };
  });

export const decideAddedEntryFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      entryId: z.uuid(),
      decision: z.enum(["confirmed", "refused"]),
      reason: z.string().trim().max(2000).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { supabase } = await requireUser();
    const { error } = await supabase.rpc("decide_added_entry", {
      p_entry_id: data.entryId,
      p_decision: data.decision,
      p_reason: data.reason ?? "",
    });
    return outcome(error);
  });
