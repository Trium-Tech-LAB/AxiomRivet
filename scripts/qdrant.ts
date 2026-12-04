// Runs the pinned Qdrant release in the foreground, bound to this machine, telemetry off:
//   pnpm search:qdrant
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PINS } from "../src/lib/search/pins.ts";

export const qdrantDir = () => resolve(process.env.QDRANT_DIR || ".local/qdrant");
export const qdrantBinary = () => join(qdrantDir(), "qdrant");

function main(): void {
  const binary = qdrantBinary();
  if (!existsSync(binary)) throw new Error(`no Qdrant binary at ${binary}: run pnpm search:setup`);
  const version = execFileSync(binary, ["--version"], { encoding: "utf8" }).trim();
  if (version !== `qdrant ${PINS.qdrant.version}`)
    throw new Error(`${binary} is "${version}", pinned ${PINS.qdrant.version}`);
  const storage = join(qdrantDir(), "storage");
  // The storage holds every project's vectors and ids: readable by this account only.
  mkdirSync(storage, { recursive: true, mode: 0o700 });
  chmodSync(qdrantDir(), 0o700);
  chmodSync(storage, 0o700);
  console.log(`${version}, http://127.0.0.1:6333, storage ${storage}`);
  const child = spawn(binary, [], {
    cwd: qdrantDir(),
    stdio: "inherit",
    env: {
      PATH: process.env.PATH ?? "",
      QDRANT__SERVICE__HOST: "127.0.0.1",
      QDRANT__SERVICE__HTTP_PORT: "6333",
      QDRANT__SERVICE__GRPC_PORT: "6334",
      QDRANT__STORAGE__STORAGE_PATH: storage,
      QDRANT__STORAGE__SNAPSHOTS_PATH: join(qdrantDir(), "snapshots"),
      QDRANT__TELEMETRY_DISABLED: "true",
      ...(process.env.QDRANT_API_KEY
        ? { QDRANT__SERVICE__API_KEY: process.env.QDRANT_API_KEY }
        : {}),
    },
  });
  child.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
