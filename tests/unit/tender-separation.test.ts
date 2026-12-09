import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// R86, the three separations as the source holds them: only the tender file's own modules name
// its tables or its bucket, none of them reaches the model, and none issues a link to a file.
// R90 opens one door in the second: the offer items proposal, in one server module, behind the
// deployment's setting. The tests below name that door and nothing else.

const SRC = join(import.meta.dirname, "../../src");
const OWN = [
  /^lib\/tender\//,
  /^components\/tender\//,
  /^routes\/_app\/projects\.\$projectId_\.tender(-register|-handover|-audit|-assumptions)?\.tsx$/,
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
    // R90 adds the kind of result of an item and the subject of the offer items proposal.
    const labels =
      /\b[a-z_]*(only_in|unmatched)_tender\b|\btender_(finding|item|offer_items|documents_as_priced|pricing_coverage): /g;
    const naming = files
      .filter((f) => !OWN.some((rule) => rule.test(f.name)) && !ALLOWED.has(f.name))
      .filter((f) =>
        /tender_(piece|fragment|reader|pair|reading|finding|sampled|item|model)|["'`]tender["'`]|TENDER_BUCKET|_tender\b|\/tender\//.test(
          /^i18n\/[a-z]+\.ts$/.test(f.name) ? f.text.replace(labels, "") : f.text,
        ),
      )
      .map((f) => f.name);
    // The side menu names the screens' addresses and their labels, and the list of the kinds of
    // result feedback is sent on names the finding's and the item's. R90: the adapter takes the
    // kinds of an item and its deterministic stand-in from the tender file's modules, and the
    // model settings screen shows the deployment's setting. Nothing else.
    expect(naming).toEqual([
      "components/nav/SideNav.tsx",
      "lib/feedback/values.ts",
      "lib/llm.ts",
      "routes/_app/settings.model.tsx",
    ]);
    // The adapter reads no tender table and takes two pure modules only.
    const adapter = files.find((f) => f.name === "lib/llm.ts")?.text ?? "";
    expect([...adapter.matchAll(/from "\.\/tender\/([^"]+)"/g)].map((m) => m[1])).toEqual([
      "items-simulated",
      "kinds",
    ]);
    expect(adapter).not.toMatch(/from\("tender|rpc\("[a-z_]*tender/);
    // The settings screen reads and sets the setting, and nothing else of the tender file.
    const settings = files.find((f) => f.name === "routes/_app/settings.model.tsx")?.text ?? "";
    expect([...new Set(settings.match(/[A-Za-z/-]*tender[A-Za-z/-]*/gi))].sort()).toEqual([
      "/components/tender/TenderModelSetting",
      "/lib/tender/tender",
      "TenderModelSetting",
      "getTenderModelSetting",
      "tenderModel",
    ]);
    // The shell asks one question, whether the caller reads the tender file, and reads no table.
    const shell = files.find((f) => f.name === "lib/shell.server.ts")?.text ?? "";
    expect([...shell.matchAll(/rpc\("([a-z_]*tender[a-z_]*)"/g)].map((m) => m[1])).toEqual([
      "reads_tender",
    ]);
    expect(shell).not.toMatch(/from\("tender/);
  });

  it("reaches the model from one module only, the offer items of R90", () => {
    const imports = /from "[^"]*\/(llm|model-settings\/[^"]*|[^"]*prompt)"/;
    const reaching = own.filter((f) => imports.test(f.text)).map((f) => f.name);
    expect(reaching).toEqual([
      "lib/tender/items-prompt.ts",
      "lib/tender/items-simulated.ts",
      "lib/tender/items.server.ts",
      "lib/tender/items.ts",
    ]);
    const text = (name: string) => own.find((f) => f.name === name)?.text ?? "";
    // Three of them take types from the adapter and nothing that runs.
    for (const name of reaching.filter((n) => n !== "lib/tender/items.server.ts")) {
      const lines = text(name)
        .split("\n")
        .filter((line) => imports.test(line));
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line).toMatch(/^import type /);
    }
    // One module calls the model, and one function of it does.
    const callers = own.filter((f) => /\.proposeOfferItems\(/.test(f.text)).map((f) => f.name);
    expect(callers).toEqual(["lib/tender/items.server.ts"]);
    expect(text("lib/tender/items.server.ts").match(/\.proposeOfferItems\(/g)).toHaveLength(1);
    // No other method of the adapter is called from the tender file: the comparison, the
    // coverage, the register and the audit of R86 to R89 still reach no model.
    for (const f of own) expect(f.text).not.toMatch(/resolveModel\((?!"offer_item_proposal"\))/);
    // The prompt is built by one function, which refuses unless the setting was read as on.
    expect(own.filter((f) => /buildOfferItemsPrompt\(/.test(f.text)).map((f) => f.name)).toEqual([
      "lib/tender/items-prompt.ts",
      "lib/tender/items.server.ts",
    ]);
    expect(text("lib/tender/items-prompt.ts")).toMatch(
      /if \(settings\.tenderModel !== true\) throw new TenderTextWithheld\(\);/,
    );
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
