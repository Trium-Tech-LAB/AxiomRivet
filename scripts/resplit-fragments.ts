// Cuts the long fragments stored before the fragment cap into parts beside them:
//   pnpm resplit [--dry-run]          (on a server: sudo axr pnpm resplit -- --dry-run)
// Each fragment of a piece the import splits that is longer than FRAGMENT_CAP gets parts that
// hold its exact text, cut at spaces and line ends (partsOf, src/lib/specification/split.ts);
// the fragment itself is kept, unchanged, for every row that points at it, and the searches read
// its parts from then on (migration 20270211103500). Prints counts only, never a text or a name.
// A second run changes nothing. Take a backup first (sudo axr backup): parts are never removed.

import { serviceClient } from "../src/lib/service.server.ts";
import { FRAGMENT_CAP, partsOf } from "../src/lib/specification/split.ts";

const dryRun = process.argv.includes("--dry-run");
const db = serviceClient();

// A page of candidates at a time, by id: a cut fragment leaves the list, so never by offset.
const PAGE = 100;

async function main() {
  const documents = new Set<string>();
  let found = 0;
  let parts = 0;
  let cut = 0;
  let already = 0;
  let refused = 0;
  let after: string | null = null;
  for (;;) {
    const page = await db.rpc("resplit_candidates", {
      p_cap: FRAGMENT_CAP,
      p_after: after ?? undefined,
      p_limit: PAGE,
    });
    if (page.error) throw new Error(page.error.message);
    const candidates: { fragment_id: string; document_id: string; text: string }[] =
      page.data ?? [];
    const last = candidates.at(-1);
    if (!last) break;
    after = last.fragment_id;
    for (const candidate of candidates) {
      found++;
      documents.add(candidate.document_id);
      const texts = partsOf(candidate.text);
      if (texts.length < 2) {
        refused++;
        continue;
      }
      if (dryRun) {
        parts += texts.length;
        continue;
      }
      const written = await db.rpc("resplit_fragment", {
        p_fragment_id: candidate.fragment_id,
        p_texts: texts,
      });
      if (written.error) {
        // The reason only: the database's message names no text.
        console.error(`fragment not cut: ${written.error.message}`);
        refused++;
      } else if (written.data === 0) already++;
      else {
        cut++;
        parts += written.data;
      }
    }
    if (candidates.length < PAGE) break;
  }
  const verb = dryRun ? "would cut" : "cut";
  console.log(
    `${verb} ${dryRun ? found - refused : cut} fragments over ${FRAGMENT_CAP} characters ` +
      `in ${documents.size} documents into ${parts} parts` +
      (dryRun ? "" : `; ${already} already cut, ${refused} not cut`),
  );
  if (!dryRun && cut > 0)
    console.log("with hybrid search on, rebuild the vector index: sudo axr pnpm search:reindex");
  if (refused > 0) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
