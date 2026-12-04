// Rebuilds the Qdrant index of the current embedding model from every fragment in Postgres:
//   pnpm search:reindex
// The index is derived: dropping it loses nothing, and the search falls back to full text while
// it is missing or incomplete.

import { rebuildIndex } from "../src/lib/search/index.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";

const started = performance.now();
rebuildIndex(serviceClient())
  .then(({ collection, fragments }) => {
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`index ${collection}: ${fragments} fragments indexed in ${seconds} s`);
  })
  .catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
  });
