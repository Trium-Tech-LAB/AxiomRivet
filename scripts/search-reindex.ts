// Rebuilds the Qdrant index of the current embedding model from every fragment in Postgres:
//   pnpm search:reindex             drops the index and embeds every indexed fragment again
//   pnpm search:reindex --missing   keeps the index and embeds only the fragments it misses
//   (on a server: sudo axr pnpm search:reindex --missing)
// The index is derived: dropping it loses nothing, and the search falls back to full text while
// it is missing or incomplete. `--missing` takes no fragment out: after pieces were removed or
// passages re-split, run the full rebuild.

import { completeIndex, rebuildIndex } from "../src/lib/search/index.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";

// Read as resplit reads its flag: `pnpm search:reindex -- --missing` passes the "--" along.
const missing = process.argv.includes("--missing");
const started = performance.now();
const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
(missing
  ? completeIndex(serviceClient()).then(({ collection, fragments, added }) =>
      console.log(
        `index ${collection}: ${added} fragments added, ${fragments} indexed fragments in Postgres, in ${seconds()} s`,
      ),
    )
  : rebuildIndex(serviceClient()).then(({ collection, fragments }) =>
      console.log(`index ${collection}: ${fragments} fragments indexed in ${seconds()} s`),
    )
).catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});
