import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { proposeNoteInventory } from "@/lib/calc-note/propose.server";
import { readDepositFile } from "@/lib/execution/import.server";
import { SimulatedModel } from "@/lib/llm";
import { type Db, noteStored, serviceClient } from "./helpers";
import { must } from "./register-setup";

/** The bytes of a fabricated fixture file, by name. */
export const fixtureBytes = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url))),
  );

/** The design office deposits the file of an index, its bytes stored as the server stores them. */
export async function depositFile(
  db: Db,
  projectId: string,
  entryId: string,
  index: string,
  fileName: string,
  bytes: Uint8Array,
) {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const upload = await serviceClient()
    .storage.from("documents")
    .upload(`${projectId}/${sha}`, bytes, { contentType: "application/octet-stream" });
  if (upload.error && !/exists/i.test(upload.error.message)) throw upload.error;
  await noteStored(db, projectId, sha);
  return db.rpc("deposit_index_file", {
    p_entry_id: entryId,
    p_index: index,
    p_file_name: fileName,
    p_sha256: sha,
    p_byte_size: bytes.length,
  });
}

/**
 * Our side reads a deposited calculation note (R15) and settles its inventory (R19): the model
 * proposes, the checker rejects every proposed item. What a note needs before it is verified.
 */
export async function readAndSettle(reader: Db, checker: Db, fileId: string) {
  const read = await readDepositFile(reader, fileId);
  if (!read.ok) throw new Error(`deposit not read: ${read.error}`);
  await settleInventory(checker, read.documentId);
  return read.documentId;
}

/** The model proposes the inventory of a note document, the checker rejects every item. */
export async function settleInventory(checker: Db, documentId: string) {
  const run = await proposeNoteInventory(checker, new SimulatedModel(), documentId);
  if (run.proposed === 0) throw new Error("no item proposed");
  await rejectProposed(checker, documentId);
}

/**
 * A person adds one calculation by hand (R19, origin `manual`) on the note's first fragment that
 * holds `passage`, then the checker rejects every item: the inventory is settled, no file read.
 */
export async function settleByHand(
  checker: Db,
  documentId: string,
  item: { quantity: string; value: string; unit: string; passage: string },
) {
  const fragments = await must(
    checker.from("fragment").select("id, text").eq("document_id", documentId).order("ordinal"),
  );
  const fragment = fragments.find((f) => f.text.includes(item.passage));
  if (!fragment) throw new Error(`no fragment holds ${item.passage}`);
  const { error } = await checker.rpc("propose_note_item", {
    p_document_id: documentId,
    p_quantity: item.quantity,
    p_value: item.value,
    p_unit: item.unit,
    p_inputs: [],
    p_fragment_id: fragment.id,
    p_passage: item.passage,
    p_origin: "manual",
  });
  if (error) throw new Error(error.message);
  await rejectProposed(checker, documentId);
  // As a run over the whole note leaves it: every passage examined (audit lot 4, J8).
  const examined = await checker.rpc("record_note_examined", {
    p_document_id: documentId,
    p_fragment_ids: fragments.map((f) => f.id),
  });
  if (examined.error) throw new Error(examined.error.message);
}

async function rejectProposed(checker: Db, documentId: string) {
  const items = await must(checker.rpc("note_items", { p_document_id: documentId }));
  for (const item of items)
    if (item.state === "proposed") {
      const { error } = await checker.rpc("decide_note_item", {
        p_revises_id: item.row_id,
        p_status: "rejected",
      });
      if (error) throw new Error(error.message);
    }
}
