// The fabricated project's fragments, as the import of step 42 cuts them: each .docx through
// splitSpecification, the DPGF row by row through parseDpgf. Ids are `<piece>#<ordinal>`; a live
// run maps the stored fragment ids onto the same pieces by file name.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDpgf } from "../../../src/lib/specification/dpgf.ts";
import { splitSpecification } from "../../../src/lib/specification/split.ts";
import {
  ASSISTANT_DPGF,
  ASSISTANT_PIECES,
  type PieceKey,
} from "../../../tests/fixtures/assistant.ts";

export type BenchFragment = { id: string; piece: PieceKey; text: string };

export const FIXTURE_DIR = join(import.meta.dirname, "../../../tests/fixtures/files");

export async function loadBenchFragments(dir = FIXTURE_DIR): Promise<BenchFragment[]> {
  const out: BenchFragment[] = [];
  for (const p of ASSISTANT_PIECES) {
    const bytes = new Uint8Array(readFileSync(join(dir, p.file)));
    const drafts =
      p.kind === "dpgf"
        ? (await parseDpgf(bytes, ASSISTANT_DPGF.sheet, ASSISTANT_DPGF.mapping)).fragments
        : await splitSpecification(bytes);
    for (const d of drafts) out.push({ id: `${p.key}#${d.ordinal}`, piece: p.key, text: d.text });
  }
  return out;
}
