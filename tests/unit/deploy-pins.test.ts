import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PINS } from "@/lib/search/pins";

// R33: the one-command install downloads nothing unpinned, and its pins agree with the others of
// the repository (the Lean toolchain, the search pins, pnpm).

const dockerfile = readFileSync("deploy/image/Dockerfile", "utf8");
const compose = readFileSync("deploy/compose.yml", "utf8");
const toolchain = readFileSync("lean/lean-toolchain", "utf8").trim().replace(/^.*:v/, "");
const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as { packageManager: string };

const DIGEST = /@sha256:[0-9a-f]{64}$/;

describe("pins of the deployment", () => {
  it("pins every base image of the application image by digest", () => {
    const bases = [...dockerfile.matchAll(/^FROM\s+(\S+)/gm)].map((m) => m[1] ?? "");
    const external = bases.filter((b) => b.includes("/") || b.includes(":"));
    expect(external.length).toBeGreaterThanOrEqual(4);
    for (const base of external) expect(base).toMatch(DIGEST);
    // Every other FROM is an earlier stage of the same file, or scratch.
    const stages = new Set([...dockerfile.matchAll(/^FROM\s+\S+\s+AS\s+(\S+)/gm)].map((m) => m[1]));
    for (const base of bases.filter((b) => !external.includes(b))) {
      const stage = base.replace(/\$\{TARGETARCH\}/, "amd64");
      expect(base === "scratch" || stages.has(stage)).toBe(true);
    }
    expect(dockerfile).not.toMatch(/^#\s*syntax=/m);
  });

  it("checks every download of the image by SHA-256 and every Debian package by a dated snapshot", () => {
    const adds = [...dockerfile.matchAll(/^ADD\s+(.*)$/gm)].map((m) => m[1] ?? "");
    expect(adds.length).toBeGreaterThanOrEqual(7);
    for (const add of adds) expect(add).toMatch(/^--checksum=sha256:[0-9a-f]{64}\b/);
    expect(dockerfile).not.toMatch(/\b(curl|wget)\b[^\n]*https?:/);
    const aptSources = [...dockerfile.matchAll(/deb \[check-valid-until=no\] (\S+)/g)];
    expect(aptSources.length).toBeGreaterThan(0);
    for (const [, url] of aptSources)
      expect(url).toMatch(
        /^http:\/\/snapshot\.debian\.org\/archive\/debian(-security)?\/\$DEBIAN_SNAPSHOT$/,
      );
    expect(dockerfile).toMatch(/^ARG DEBIAN_SNAPSHOT=\d{8}T\d{6}Z$/m);
  });

  it("pins every image of compose.yml by digest, Qdrant at the version of the search pins", () => {
    const images = [...compose.matchAll(/^\s+image:\s+(\S+)/gm)].map((m) => m[1] ?? "");
    const pulled = images.filter((i) => !i.startsWith("axiomrivet-app:"));
    expect(pulled.length).toBeGreaterThanOrEqual(6);
    for (const image of pulled) expect(image).toMatch(DIGEST);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a compose variable, read literally
    expect(images).toContain("axiomrivet-app:${AXR_REVISION:?}");
    const qdrant = pulled.find((i) => i.startsWith("qdrant/qdrant:"));
    expect(qdrant).toMatch(
      new RegExp(`^qdrant/qdrant:v${PINS.qdrant.version.replaceAll(".", "\\.")}-`),
    );
  });

  it("takes Lean at the version of lean/lean-toolchain, and pnpm at the packageManager's", () => {
    const leans = [...dockerfile.matchAll(/lean4\/releases\/download\/v([\d.]+)\/lean-([\d.]+)-/g)];
    expect(leans).toHaveLength(2);
    for (const [, tag, file] of leans) expect([tag, file]).toEqual([toolchain, toolchain]);
    const pnpm = packageJson.packageManager.replace(/^pnpm@/, "");
    expect(dockerfile).toContain(`https://registry.npmjs.org/pnpm/-/pnpm-${pnpm}.tgz`);
  });

  it("takes every file of the embedding model at its pinned revision and digest", () => {
    const files = Object.entries(PINS.model.files);
    expect(files.length).toBeGreaterThan(0);
    for (const [path, sha] of files) {
      const url = `https://huggingface.co/${PINS.model.id}/resolve/${PINS.model.revision}/${path}`;
      expect(dockerfile).toContain(`ADD --checksum=sha256:${sha} \\\n\t${url}`);
    }
  });

  it("builds the image from an allow-list that leaves out client documents and standards", () => {
    const ignore = readFileSync(".dockerignore", "utf8").split("\n");
    expect(ignore.find((line) => line && !line.startsWith("#"))).toBe("*");
    const allowed = ignore.filter((line) => line.startsWith("!"));
    for (const line of allowed) expect(line).not.toMatch(/corpus|standards|reference|\.env/);
  });
});

describe("networks of the deployment", () => {
  it("gives the host no address on any internal network (isolated gateway mode)", () => {
    const section = compose.slice(compose.search(/^networks:$/m)).split(/^\S.*:$/m)[1] ?? "";
    const networks = section.split(/^ {2}(?=\S)/m).filter((n) => n.trim() !== "");
    const internal = networks.filter((n) => /^\s+internal: true$/m.test(n));
    expect(internal.map((n) => n.split(":")[0])).toEqual(["internal", "api"]);
    for (const network of internal) {
      expect(network).toMatch(/^\s+com\.docker\.network\.bridge\.gateway_mode_ipv4: isolated$/m);
      expect(network).toMatch(/^\s+com\.docker\.network\.bridge\.gateway_mode_ipv6: isolated$/m);
    }
  });
});
