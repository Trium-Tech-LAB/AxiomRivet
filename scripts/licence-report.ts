// Writes docs/LICENCES.md: the licence of every npm package installed, every crate of the engine,
// and the tools and models the tool runs. A licence that is not known to be compatible with
// Apache-2.0 is flagged for a human, never resolved here. Exits 1 if one is flagged and has no
// recorded resolution.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Permissive or weak-copyleft licences that an Apache-2.0 project may depend on.
const COMPATIBLE = new Set([
  "0BSD",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC0-1.0",
  "CC-BY-4.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "PostgreSQL",
  "Python-2.0",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
]);

// Packages whose licence field is missing or unusual, checked by hand: name → resolution.
const RESOLVED: Record<string, string> = {
  "axiomrivet-engine": "This repository's own crate, under its LICENSE.",
  "@fontsource-variable/geist":
    "Font under the SIL Open Font License 1.1, which allows bundling it with software under any licence; the font keeps its own licence.",
  "@img/sharp-libvips-darwin-arm64":
    "Prebuilt library loaded dynamically by sharp (through @huggingface/transformers), installed by the package manager and never redistributed by this repository; LGPL-3.0 permits that use.",
  "@img/sharp-libvips-linux-x64":
    "Prebuilt library loaded dynamically by sharp (through @huggingface/transformers), installed by the package manager and never redistributed by this repository; LGPL-3.0 permits that use.",
  "@img/sharp-libvips-linux-arm64":
    "Prebuilt library loaded dynamically by sharp (through @huggingface/transformers), installed by the package manager and never redistributed by this repository; LGPL-3.0 permits that use.",
  bubblewrap:
    "A separate program each check runs in, installed from Debian into the image that install.sh builds on the server, never redistributed by this repository; LGPL-2.0 permits that use.",
  duck: "Its LICENSE file is the BSD 2-clause text (mammoth → lop → duck).",
  buffers:
    "Open: the package states no licence (exceljs → unzipper → binary → buffers). Installed by the package manager, never redistributed by this repository. To settle before publication: upstream licence or a replacement.",
};

export function compatible(expression: string): boolean {
  const cleaned = expression.replace(/[()]/g, "").trim();
  // "A OR B" (also written "A/B"): one compatible choice is enough; "A AND B": all must be.
  return cleaned
    .split(/\s+OR\s+|\//)
    .some((alt) => alt.split(/\s+AND\s+/).every((id) => COMPATIBLE.has(id.trim())));
}

type Row = { source: string; name: string; version: string; licence: string };

function npmRows(): Row[] {
  const store = "node_modules/.pnpm";
  const rows = new Map<string, Row>();
  for (const entry of readdirSync(store)) {
    const modules = join(store, entry, "node_modules");
    if (!existsSync(modules)) continue;
    for (const top of readdirSync(modules)) {
      const names = top.startsWith("@")
        ? readdirSync(join(modules, top)).map((n) => `${top}/${n}`)
        : [top];
      for (const name of names) {
        const file = join(modules, name, "package.json");
        if (!existsSync(file)) continue;
        const pkg = JSON.parse(readFileSync(file, "utf8"));
        if (!pkg.name || !pkg.version) continue;
        const raw = pkg.license ?? pkg.licenses?.map((l: { type: string }) => l.type).join(" OR ");
        const licence = typeof raw === "string" ? raw : (raw?.type ?? "UNKNOWN");
        rows.set(`${pkg.name}@${pkg.version}`, {
          source: "npm",
          name: pkg.name,
          version: pkg.version,
          licence,
        });
      }
    }
  }
  return [...rows.values()];
}

function crateRows(): Row[] {
  const out = execFileSync(
    "cargo",
    ["metadata", "--format-version", "1", "--manifest-path", "engine/Cargo.toml"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(out).packages.map(
    (p: { name: string; version: string; license: string | null }) => ({
      source: "crate",
      name: p.name,
      version: p.version,
      licence: p.license ?? "UNKNOWN",
    }),
  );
}

// Run as separate programs, not linked into the application; checked by hand.
const TOOLS: Row[] = [
  {
    source: "tool",
    name: "Lean 4 toolchain",
    version: "see lean/lean-toolchain",
    licence: "Apache-2.0",
  },
  {
    source: "tool",
    name: "Qdrant",
    version: "see src/lib/search/pins.json",
    licence: "Apache-2.0",
  },
  {
    source: "model",
    name: "multilingual-e5-small (ONNX export)",
    version: "see src/lib/search/pins.json",
    licence: "MIT",
  },
  { source: "tool", name: "Tesseract OCR", version: "system package", licence: "Apache-2.0" },
  {
    source: "tool",
    name: "bubblewrap",
    version: "Debian snapshot, see deploy/image/Dockerfile",
    licence: "LGPL-2.0-or-later",
  },
  {
    source: "tool",
    name: "Docker's seccomp and AppArmor profiles, adapted (deploy/security)",
    version: "see deploy/security/README.md",
    licence: "Apache-2.0",
  },
  { source: "tool", name: "PostgreSQL", version: "Supabase self-hosting", licence: "PostgreSQL" },
  {
    source: "tool",
    name: "Supabase CLI and services",
    version: "see docs/DEPLOY.md",
    licence: "MIT OR Apache-2.0",
  },
];

function main() {
  const rows = [...npmRows(), ...crateRows(), ...TOOLS].sort((a, b) =>
    `${a.source}${a.name}`.localeCompare(`${b.source}${b.name}`),
  );
  const flagged = rows.filter((r) => !compatible(r.licence));
  const unresolved = flagged.filter((r) => !RESOLVED[r.name]);
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.licence, (counts.get(r.licence) ?? 0) + 1);
  const lines = [
    "# Dependency licences",
    "",
    "Generated by `node scripts/licence-report.ts` from the installed npm packages (development",
    "dependencies included), the crates of the rule engine, and the tools and model the tool runs.",
    "The repository is under Apache-2.0 (`LICENSE`). A licence not known to be compatible is",
    "flagged below with its resolution; none is resolved by the script.",
    "",
    `Packages: ${rows.length}. Flagged: ${flagged.length}. Unresolved: ${unresolved.length}.`,
    "",
    "## Flagged",
    "",
    ...(flagged.length
      ? ["| Source | Name | Version | Licence | Resolution |", "|---|---|---|---|---|"].concat(
          flagged.map(
            (r) =>
              `| ${r.source} | ${r.name} | ${r.version} | ${r.licence} | ${RESOLVED[r.name] ?? "**unresolved**"} |`,
          ),
        )
      : ["None."]),
    "",
    "## Licences by count",
    "",
    "| Licence | Packages |",
    "|---|---|",
    ...[...counts].sort((a, b) => b[1] - a[1]).map(([l, n]) => `| ${l} | ${n} |`),
    "",
    "## Tools and model",
    "",
    "| Name | Version | Licence |",
    "|---|---|---|",
    ...TOOLS.map((r) => `| ${r.name} | ${r.version} | ${r.licence} |`),
    "",
  ];
  writeFileSync("docs/LICENCES.md", lines.join("\n"));
  console.log(
    `${rows.length} packages, ${flagged.length} flagged, ${unresolved.length} unresolved`,
  );
  if (unresolved.length) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
