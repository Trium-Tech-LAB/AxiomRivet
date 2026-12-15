// Shows what the hybrid search runs on, and whether the index covers Postgres:
//   pnpm search:status
// Exits 1 when Qdrant is down or not the pinned version, or the model is missing or altered.
import { CONTRACT_PHASES } from "../src/lib/contract/kinds.ts";
import { MODEL_ID, QDRANT_VERSION, searchMode } from "../src/lib/search/config.ts";
import { localEmbedder, verifyModelFiles } from "../src/lib/search/embedder.server.ts";
import { collectionFor } from "../src/lib/search/index.server.ts";
import { PINS } from "../src/lib/search/pins.ts";
import { Qdrant } from "../src/lib/search/qdrant.server.ts";
import { serviceClient } from "../src/lib/service.server.ts";

async function main(): Promise<number> {
  let failed = false;
  console.log(`search_mode: ${searchMode()}`);
  const qdrant = new Qdrant();
  try {
    const running = await qdrant.version();
    console.log(`qdrant: pinned ${QDRANT_VERSION}, running ${running}`);
    if (running !== QDRANT_VERSION) failed = true;
  } catch (error) {
    console.log(`qdrant: pinned ${QDRANT_VERSION}, ${(error as Error).message}`);
    failed = true;
  }
  try {
    const digest = await verifyModelFiles();
    console.log(`model: ${MODEL_ID} revision ${PINS.model.revision} digest sha256:${digest}`);
    const embedder = await localEmbedder();
    // A fabricated sentence: the model loads and answers on this machine.
    const [vector = []] = await embedder.embed(["Debit d'air neuf du local technique."], "query");
    const norm = Math.hypot(...vector);
    console.log(`embedding: dimension ${vector.length}, norm ${norm.toFixed(6)}`);
    if (!failed) {
      const collection = collectionFor(embedder);
      const db = serviceClient();
      const fragments = await db
        .from("live_fragment")
        .select("id", { count: "exact", head: true })
        .in("phase", CONTRACT_PHASES);
      const points = (await qdrant.exists(collection))
        ? (
            await (
              await fetch(`${qdrant.url}/collections/${collection}`, {
                headers: process.env.QDRANT_API_KEY
                  ? { "api-key": process.env.QDRANT_API_KEY }
                  : {},
              })
            ).json()
          ).result.points_count
        : 0;
      console.log(`index ${collection}: ${points} points for ${fragments.count} fragments`);
    }
  } catch (error) {
    console.log(`model: ${(error as Error).message}`);
    failed = true;
  }
  return failed ? 1 : 0;
}

main().then((code) => process.exit(code));
