import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// R86, the three separations as the source holds them: only the tender file's own modules name
// its tables or its bucket, none of them reaches the model, and none issues a link to a file.
// R90 opens one door in the second: the offer items proposal, in one server module, behind the
// deployment's setting. R91 opens a second one: a quote read as a datasheet is, in one server
// module, behind the same setting. R92b opens a third: a question to the assistant that includes
// the offer, in one server module, behind the same setting. The tests below name those doors and
// nothing else.

const SRC = join(import.meta.dirname, "../../src");
const OWN = [
  /^lib\/tender\//,
  /^components\/tender\//,
  /^routes\/_app\/projects\.\$projectId_\.tender(-register|-handover|-audit|-assumptions|-quotes)?\.tsx$/,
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
    // R91 adds the kind of result of a row of a quote's comparison, R92b an exchange with the
    // assistant that used the offer and its subject.
    const labels =
      /\b[a-z_]*(only_in|unmatched)_tender\b|\btender_(finding|item|quote_row|offer_items|documents_as_priced|pricing_coverage|assistant_exchange|assistant): /g;
    const naming = files
      .filter((f) => !OWN.some((rule) => rule.test(f.name)) && !ALLOWED.has(f.name))
      .filter((f) =>
        /tender_(piece|fragment|reader|pair|reading|finding|sampled|item|model|quote|priced_reference)|["'`]tender["'`]|TENDER_BUCKET|_tender\b|\/tender\//.test(
          /^i18n\/[a-z]+\.ts$/.test(f.name) ? f.text.replace(labels, "") : f.text,
        ),
      )
      .map((f) => f.name);
    // The side menu and its sections (sections.ts) name the screens' addresses and their labels,
    // and the list of the kinds of
    // result feedback is sent on names the finding's and the item's. R90: the adapter takes the
    // kinds of an item and its deterministic stand-in from the tender file's modules, and the
    // model settings screen shows the deployment's setting. R91: the deadlines list the end of
    // a quote's validity, under a kind of their own that links to the quotes' screen. Nothing
    // else.
    // R92: the source viewer opens a row of a pricing study through one function of the tender
    // file, and the assessment and change order screens show its panel, one component. R92b: the
    // assistant's screen shows the offer's source group, one component and two server functions.
    // R103: the archive's catalog of tables names the tender file's tables to leave them out.
    // R137: the upload transport names its target `tender` (the type and the API's endpoints that
    // stage files for the tender screen); neither reads the tender file.
    expect(naming).toEqual([
      "components/nav/SideNav.tsx",
      "components/nav/sections.ts",
      "components/steering/ItemLink.tsx",
      "lib/api/upload.server.ts",
      "lib/archive/tables.ts",
      "lib/deadlines/build.ts",
      "lib/deadlines/deadlines.server.ts",
      "lib/feedback/values.ts",
      "lib/llm.ts",
      "lib/source/read.server.ts",
      "lib/upload/limits.ts",
      "routes/_app/projects.$projectId_.assistant.tsx",
      "routes/_app/projects.$projectId_.change-orders.tsx",
      "routes/_app/projects.$projectId_.review.tsx",
      "routes/_app/settings.model.tsx",
    ]);
    const textOf = (name: string) => files.find((f) => f.name === name)?.text ?? "";
    const tenderImports = (name: string) =>
      [...textOf(name).matchAll(/from "[^"]*\/tender\/([^"]+)"/g)].map((m) => m[1]);
    expect(tenderImports("lib/source/read.server.ts")).toEqual(["beside.server"]);
    expect(textOf("lib/source/read.server.ts")).not.toMatch(/from\("tender|rpc\("[a-z_]*tender/);
    for (const name of [
      "routes/_app/projects.$projectId_.change-orders.tsx",
      "routes/_app/projects.$projectId_.review.tsx",
    ]) {
      expect(tenderImports(name)).toEqual(["OfferBeside"]);
      expect(textOf(name)).not.toMatch(/from\("tender|rpc\("[a-z_]*tender/);
    }
    const assistant = "routes/_app/projects.$projectId_.assistant.tsx";
    expect(tenderImports(assistant)).toEqual(["OfferAssistant", "offer-assistant"]);
    expect(textOf(assistant)).not.toMatch(/from\("tender|rpc\("[a-z_]*tender/);
    // The deadlines take one function of the tender file, which answers an account that does
    // not read it with nothing, and read no tender table themselves.
    const deadlines = files.find((f) => f.name === "lib/deadlines/deadlines.server.ts")?.text ?? "";
    expect([...deadlines.matchAll(/from "\.\.\/tender\/([^"]+)"/g)].map((m) => m[1])).toEqual([
      "validity.server",
    ]);
    expect(deadlines).not.toMatch(/from\("tender|rpc\("[a-z_]*tender/);
    for (const name of ["lib/deadlines/build.ts", "components/steering/ItemLink.tsx"]) {
      const text = files.find((f) => f.name === name)?.text ?? "";
      expect(text).not.toMatch(/from "[^"]*\/tender\/|from\("tender|rpc\("[a-z_]*tender/);
    }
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

  it("reaches the model from three modules only: the items of R90, the quotes of R91, the assistant of R92b", () => {
    const imports = /from "[^"]*\/(llm|model-settings\/[^"]*|[^"]*prompt)"/;
    const reaching = own.filter((f) => imports.test(f.text)).map((f) => f.name);
    expect(reaching).toEqual([
      "lib/tender/assistant-prompt.ts",
      "lib/tender/assistant.server.ts",
      "lib/tender/items-prompt.ts",
      "lib/tender/items-simulated.ts",
      "lib/tender/items.server.ts",
      "lib/tender/items.ts",
      "lib/tender/offer-assistant.ts",
      "lib/tender/quotes-prompt.ts",
      "lib/tender/quotes.server.ts",
      "lib/tender/quotes.ts",
    ]);
    const text = (name: string) => own.find((f) => f.name === name)?.text ?? "";
    // All but the server modules take types from the adapter and nothing that runs; the
    // assistant's prompt adds the offer's rules to R43's, whose builder it calls.
    const servers = [
      "lib/tender/assistant.server.ts",
      "lib/tender/items.server.ts",
      "lib/tender/offer-assistant.ts",
      "lib/tender/quotes.server.ts",
    ];
    for (const name of reaching.filter((n) => !servers.includes(n))) {
      const lines = text(name)
        .split("\n")
        .filter((line) => imports.test(line))
        .filter(
          (line) =>
            !(
              name === "lib/tender/assistant-prompt.ts" &&
              line === 'import { ASSISTANT_SYSTEM, assistantPrompt } from "../assistant/prompt";'
            ),
        );
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line).toMatch(/^import type /);
    }
    // R92b: one module calls the assistant's model, once, with the prompt of one builder that
    // refuses unless the setting was read as on, on passages masked first.
    expect(own.filter((f) => /\.answerQuestion\(/.test(f.text)).map((f) => f.name)).toEqual([
      "lib/tender/assistant.server.ts",
    ]);
    expect(text("lib/tender/assistant.server.ts").match(/\.answerQuestion\(/g)).toHaveLength(1);
    expect(own.filter((f) => /offerAssistantPrompt\(/.test(f.text)).map((f) => f.name)).toEqual([
      "lib/tender/assistant-prompt.ts",
      "lib/tender/assistant.server.ts",
    ]);
    expect(text("lib/tender/assistant-prompt.ts")).toMatch(
      /if \(settings\.tenderModel !== true\) throw new TenderTextWithheld\(\);/,
    );
    expect(text("lib/tender/assistant.server.ts")).toMatch(/maskForReading\(/);
    // One module calls the model, and one function of it does.
    const callers = own.filter((f) => /\.proposeOfferItems\(/.test(f.text)).map((f) => f.name);
    expect(callers).toEqual(["lib/tender/items.server.ts"]);
    expect(text("lib/tender/items.server.ts").match(/\.proposeOfferItems\(/g)).toHaveLength(1);
    // R91: one module resolves the model of the datasheet comparison and hands it to one call,
    // which goes through the checks of R22 (`compareDatasheet`) from one pure function.
    const resolving = own.flatMap((f) =>
      [...f.text.matchAll(/resolveModel\(([^)]*)\)/g)].map((m) => `${f.name}: ${m[1]}`),
    );
    expect(resolving).toEqual([
      'lib/tender/items.server.ts: "offer_item_proposal"',
      'lib/tender/offer-assistant.ts: "assistant"',
      'lib/tender/quotes.server.ts: "datasheet_comparison"',
    ]);
    expect(own.filter((f) => /await compareQuote\(/.test(f.text)).map((f) => f.name)).toEqual([
      "lib/tender/quotes.server.ts",
    ]);
    expect(text("lib/tender/quotes.server.ts").match(/await compareQuote\(/g)).toHaveLength(1);
    expect(own.filter((f) => /compareDatasheet\(/.test(f.text)).map((f) => f.name)).toEqual([
      "lib/tender/quotes.ts",
    ]);
    expect(text("lib/tender/quotes.ts").match(/compareDatasheet\(/g)).toHaveLength(1);
    // No method of the adapter is called on a model anywhere else in the tender file: the
    // comparison, the coverage, the register and the audits still reach no model.
    for (const f of own)
      expect(f.text).not.toMatch(/\.(compareDatasheet|proposeRequirements|assess[A-Za-z]*)\(/);
    // The quote's prompt is built by one function, which refuses unless the setting was read as
    // on, and the text it is handed went through the mask of the amounts first.
    expect(own.filter((f) => /buildQuotePrompt\(/.test(f.text)).map((f) => f.name)).toEqual([
      "lib/tender/quotes-prompt.ts",
      "lib/tender/quotes.server.ts",
    ]);
    expect(text("lib/tender/quotes-prompt.ts")).toMatch(
      /if \(settings\.tenderModel !== true\) throw new TenderTextWithheld\(\);/,
    );
    expect(text("lib/tender/quotes.ts")).toMatch(/maskForReading\(/);
    // The prompt is built by one function, which refuses unless the setting was read as on.
    expect(own.filter((f) => /buildOfferItemsPrompt\(/.test(f.text)).map((f) => f.name)).toEqual([
      "lib/tender/items-prompt.ts",
      "lib/tender/items.server.ts",
    ]);
    expect(text("lib/tender/items-prompt.ts")).toMatch(
      /if \(settings\.tenderModel !== true\) throw new TenderTextWithheld\(\);/,
    );
  });

  it("leaves the offer out of every prompt, reply, reply sheet and export to the client (R92)", () => {
    // The panel's module is imported by its component and the server functions only; what builds
    // an assessment's prompt, its reply, the reply sheet or an export reads nothing of it.
    const importing = files
      .filter((f) => /from "(?:[^"]*\/tender\/|\.\/)beside(\.server)?"/.test(f.text))
      .map((f) => f.name);
    expect(importing).toEqual([
      "components/tender/OfferBeside.tsx",
      "lib/source/read.server.ts",
      "lib/tender/beside.server.ts",
      "lib/tender/tender.ts",
    ]);
    for (const f of files.filter((f) =>
      /^lib\/(assessment|reply-sheet|comments|export|library|assistant)/.test(f.name),
    ))
      expect([f.name, /tender|OfferBeside/i.test(f.text)]).toEqual([f.name, false]);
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
