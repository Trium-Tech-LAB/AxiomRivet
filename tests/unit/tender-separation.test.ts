import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// R86, the three separations as the source holds them: only the tender file's own modules name
// its tables or its bucket, none of them reaches the model, and none issues a link to a file.

const SRC = join(import.meta.dirname, "../../src");
const OWN = [
  /^lib\/tender\//,
  /^components\/tender\//,
  /^routes\/_app\/projects\.\$projectId_\.tender(-register|-handover|-audit)?\.tsx$/,
];
/** Generated types, and the two lines that show or hide the menu entry. */
const ALLOWED = new Set(["lib/database.types.ts", "routeTree.gen.ts", "lib/shell.server.ts"]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = sources(SRC).map((path) => ({
  name: relative(SRC, path).replaceAll("\\", "/"),
  text: readFileSync(path, "utf8"),
}));
const own = files.filter((f) => OWN.some((rule) => rule.test(f.name)));

describe("the tender file in the source", () => {
  it("has modules of its own", () => {
    expect(own.length).toBeGreaterThan(5);
  });

  it("is read by no module but its own", () => {
    // The catalogs label the states and counts of R87, whose identifiers end in `_tender`: those
    // keys are set aside, anything else a catalog would name is still caught.
    // R89 adds the kind of result feedback names (R5a) and the two subjects of the validation
    // catalog, labelled like every other kind and subject.
    const labels =
      /\b[a-z_]*(only_in|unmatched)_tender\b|\btender_(finding|documents_as_priced|pricing_coverage): /g;
    const naming = files
      .filter((f) => !OWN.some((rule) => rule.test(f.name)) && !ALLOWED.has(f.name))
      .filter((f) =>
        /tender_(piece|fragment|reader|pair|reading|finding|sampled)|["'`]tender["'`]|TENDER_BUCKET|_tender\b|lib\/tender\//.test(
          /^i18n\/[a-z]+\.ts$/.test(f.name) ? f.text.replace(labels, "") : f.text,
        ),
      )
      .map((f) => f.name);
    // The side menu names the screens' addresses and their labels, and the list of the kinds of
    // result feedback is sent on names the finding's; nothing else.
    expect(naming).toEqual(["components/nav/SideNav.tsx", "lib/feedback/values.ts"]);
    // The shell asks one question, whether the caller reads the tender file, and reads no table.
    const shell = files.find((f) => f.name === "lib/shell.server.ts")?.text ?? "";
    expect([...shell.matchAll(/rpc\("([a-z_]*tender[a-z_]*)"/g)].map((m) => m[1])).toEqual([
      "reads_tender",
    ]);
    expect(shell).not.toMatch(/from\("tender/);
  });

  it("reaches no model: no module of its own imports the adapter, a prompt or the settings", () => {
    const reaching = own
      .filter((f) => /from "[^"]*\/(llm|model-settings\/[^"]*|[^"]*prompt)"/.test(f.text))
      .map((f) => f.name);
    expect(reaching).toEqual([]);
  });

  it("issues no link to a stored file", () => {
    const linking = own.filter((f) => /createSignedUrl|getPublicUrl|signedUrl/i.test(f.text));
    expect(linking.map((f) => f.name)).toEqual([]);
  });

  it("logs no message of a reader or of the database from the import", () => {
    const text = own.find((f) => f.name === "lib/tender/import.server.ts")?.text ?? "";
    expect(text).not.toMatch(/\.message\b(?!\))/);
    expect(text.match(/console\.\w+\(/g)).toHaveLength(2);
  });
});
