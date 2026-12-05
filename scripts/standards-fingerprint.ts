// Fingerprints the regulations and standards kept in standards/ (local only, ignored by git), so the
// confidentiality guard can refuse a tracked file or commit message that copies them:
//   pnpm standards:fingerprint [directory]
// Writes <directory>/.fingerprints: one hash per run of 12 consecutive words, never a word. Reads
// .md, .markdown and .txt as UTF-8 and PDF through its text layer. Reports counts only.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { readPdfLines } from "../src/lib/specification/split.ts";
import { runHashes } from "./word-runs.ts";

const TEXT = new Set([".md", ".markdown", ".txt"]);

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

async function textOf(path: string): Promise<string | null> {
  const ext = extname(path).toLowerCase();
  if (TEXT.has(ext)) return readFileSync(path, "utf8");
  if (ext === ".pdf") {
    const { lines } = await readPdfLines(new Uint8Array(readFileSync(path)));
    return lines.map((line) => line.text).join("\n");
  }
  return null;
}

async function main(): Promise<void> {
  const dir = resolve(process.argv[2] ?? "standards");
  const hashes = new Set<string>();
  let read = 0;
  let skipped = 0;
  for (const path of filesUnder(dir)) {
    let text: string | null;
    try {
      text = await textOf(path);
    } catch {
      text = null; // A scanned PDF has no text to fingerprint.
    }
    if (text === null) {
      skipped++;
      continue;
    }
    read++;
    for (const hash of runHashes(text)) hashes.add(hash);
  }
  writeFileSync(join(dir, ".fingerprints"), `${[...hashes].sort().join("\n")}\n`);
  console.log(
    `standards:fingerprint: ${read} file(s) read, ${skipped} skipped, ${hashes.size} runs of 12 words`,
  );
}

main().catch((error: Error) => {
  console.error(`standards:fingerprint: ${error.message}`);
  process.exit(1);
});
