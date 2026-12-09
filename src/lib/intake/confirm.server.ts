import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { PIECE_KINDS } from "../contract/kinds";
import type { Database } from "../database.types";
import {
  importSpecificationFile,
  type PendingLink,
  pieceSchema,
  sha256,
  type UploadErrorCode,
} from "../specification/import.server";
import { INTAKE_TTL_HOURS } from "./stage.server";

type Client = SupabaseClient<Database>;

/** What a person confirmed for one staged file, as corrected on the screen. */
export const confirmSchema = z.object({
  projectId: z.uuid(),
  effectiveOn: z.iso.date().nullish(),
  items: z
    .array(
      z
        .object({
          id: z.uuid(),
          kind: z.enum(PIECE_KINDS),
          kindLabel: z.string().trim().min(1).max(200).nullish(),
          workPackageIds: z.array(z.uuid()).max(50).default([]),
          supersededBy: z.uuid().nullish(),
          dpgf: pieceSchema.shape.dpgf,
        })
        .refine((i) => (i.kind === "other") === Boolean(i.kindLabel)),
    )
    .min(1)
    .max(300),
});
export type ConfirmInput = z.input<typeof confirmSchema>;

export type ConfirmOutcome = {
  id: string;
  ok: boolean;
  duplicate?: boolean;
  /** Received without being read: the PDF has no text layer. */
  unread?: boolean;
  documentId?: string;
  /** Packages left unlinked until a person confirms what an external party will read (R11). */
  pendingLinks?: PendingLink[];
  error?: UploadErrorCode | "expired" | "laterIndexMissing" | "interrupted";
  /** The file's name, for an interrupted file: it may have left the list once stored. */
  fileName?: string;
};

/**
 * Imports the confirmed files through the per-piece import, the in-force indices first, then the
 * earlier indices out of the baseline. Each file is its own transaction: a refused file is
 * reported and stays staged, the others are imported.
 */
export async function confirmIntake(
  supabase: Client,
  input: ConfirmInput,
): Promise<ConfirmOutcome[]> {
  const { projectId, effectiveOn, items } = confirmSchema.parse(input);
  const rows = await supabase
    .from("intake_file")
    .select("id, project_id, file_name, sha256, created_at")
    .eq("project_id", projectId)
    .in(
      "id",
      items.flatMap((i) => [i.id, ...(i.supersededBy ? [i.supersededBy] : [])]),
    );
  if (rows.error) throw new Error(rows.error.message);
  const rowOf = new Map((rows.data ?? []).map((r) => [r.id, r]));
  const fresh = Date.now() - INTAKE_TTL_HOURS * 3600_000;
  const documentOf = new Map<string, string>();

  const ordered = [...items].sort(
    (a, b) => Number(Boolean(a.supersededBy)) - Number(Boolean(b.supersededBy)),
  );
  const outcomes: ConfirmOutcome[] = [];
  for (const item of ordered) {
    const row = rowOf.get(item.id);
    if (!row || Date.parse(row.created_at) < fresh) {
      outcomes.push({ id: item.id, ok: false, error: "expired" });
      continue;
    }
    // The later index, imported now or earlier. Without it an earlier index would enter the
    // baseline as in force: it is refused and nothing is imported for it.
    let supersededBy: string | undefined;
    const later = item.supersededBy ? rowOf.get(item.supersededBy) : undefined;
    if (later && later.id !== item.id) {
      supersededBy = documentOf.get(later.id);
      if (!supersededBy) {
        const existing = await supabase
          .from("document")
          .select("id")
          .eq("project_id", projectId)
          .eq("sha256", later.sha256)
          .maybeSingle();
        if (existing.error) throw new Error(existing.error.message);
        supersededBy = existing.data?.id;
      }
    }
    if (item.supersededBy && !supersededBy) {
      outcomes.push({ id: item.id, ok: false, error: "laterIndexMissing" });
      continue;
    }
    const stored = await supabase.storage.from("documents").download(`${projectId}/${row.sha256}`);
    const bytes = stored.error ? null : new Uint8Array(await stored.data.arrayBuffer());
    // Bytes that are not the staged ones are not imported in their place.
    if (!bytes || sha256(bytes) !== row.sha256) {
      outcomes.push({ id: item.id, ok: false, error: "expired" });
      continue;
    }
    // One file that fails unexpectedly is reported, the others are still imported: confirming it
    // again completes it (the import of the same bytes links what is missing).
    let result: Awaited<ReturnType<typeof importSpecificationFile>>;
    try {
      result = await importSpecificationFile(
        supabase,
        projectId,
        { name: row.file_name, type: "", bytes },
        {
          kind: item.kind,
          kindLabel: item.kind === "other" ? item.kindLabel : null,
          effectiveOn,
          workPackageIds: item.workPackageIds,
          dpgf: item.kind === "dpgf" ? item.dpgf : null,
          supersededBy,
          // The person saw "may be a scan" on the row and kept it.
          acceptUnread: true,
        },
      );
    } catch (error) {
      console.warn(`intake: a file was not finished: ${(error as Error).message}`);
      outcomes.push({ id: item.id, ok: false, error: "interrupted", fileName: row.file_name });
      continue;
    }
    if (result.ok) {
      documentOf.set(item.id, result.documentId);
      outcomes.push({
        id: item.id,
        ok: true,
        duplicate: result.duplicate,
        unread: result.unread,
        documentId: result.documentId,
        pendingLinks: result.pendingLinks,
      });
    } else outcomes.push({ id: item.id, ok: false, error: result.error });
  }
  return outcomes;
}
