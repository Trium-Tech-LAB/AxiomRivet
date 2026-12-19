import { describe, expect, it } from "vitest";
import { API } from "../src/api-content.ts";
import { endpoints, fields, renderApiPage, SPEC, typeText } from "../src/api-page.ts";
import { CONTENT, LOCALES } from "../src/content.ts";
import { renderDocs } from "../src/docs.ts";
import { DOCS } from "../src/docs-content.ts";
import { parseLearningReport } from "../src/learning.ts";
import { mediaKey, parseRange } from "../src/media.ts";
import { escapeHtml, renderPage } from "../src/page.ts";
import { toRelease } from "../src/releases.ts";
import { parseReport } from "../src/reports.ts";
import { type Env, route } from "../src/worker.ts";

const valid = {
  app_version: "1.9.0",
  screen: "/_authed/projects/$projectId/remarks",
  action: "export the reply sheet",
  comment: "The export button does nothing.",
  locale: "fr",
};

describe("bug reports", () => {
  it("accepts the fields the bug button records", () => {
    expect(parseReport(valid)).toEqual(valid);
    expect(parseReport({ ...valid, action: undefined, locale: undefined })).toEqual({
      ...valid,
      action: "",
      locale: null,
    });
  });

  it("refuses anything beyond those fields", () => {
    expect(parseReport({ ...valid, project: "x" })).toEqual({ error: "invalid", field: "body" });
    expect(parseReport([valid])).toEqual({ error: "invalid", field: "body" });
    expect(parseReport(null)).toEqual({ error: "invalid", field: "body" });
  });

  it("refuses a screen that is a URL with ids rather than a route pattern", () => {
    for (const screen of [
      "/projects/3f2b1c4d-1111-4222-8333-444455556666/remarks",
      "https://example.org/projects",
      "projects",
      "/projects?id=1",
      "/projects/12345/remarks",
    ]) {
      expect(parseReport({ ...valid, screen })).toEqual({ error: "invalid", field: "screen" });
    }
  });

  it("refuses an e-mail address or an id in free text", () => {
    expect(parseReport({ ...valid, comment: "call me at someone@example.org" })).toEqual({
      error: "invalid",
      field: "comment",
    });
    expect(parseReport({ ...valid, action: "open 3f2b1c4d-1111-4222-8333-444455556666" })).toEqual({
      error: "invalid",
      field: "action",
    });
  });

  it("refuses an id in the comment and invisible or bidirectional characters", () => {
    expect(
      parseReport({ ...valid, comment: "Project 3f2b1c4d-1111-4222-8333-444455556666 fails." }),
    ).toMatchObject({ field: "comment" });
    expect(parseReport({ ...valid, comment: "abc\u202edef" })).toMatchObject({ field: "comment" });
    // Beyond U+FFFF, read whole: tag characters spell a hidden name.
    const tags = [..."ACME"].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join("");
    for (const hidden of [`Export failed${tags}`, "a\u2060b", "a\u00adb", "a\u061cb", "a\ufe0fb"])
      expect(parseReport({ ...valid, comment: hidden })).toMatchObject({ field: "comment" });
    expect(parseReport({ ...valid, comment: "Accents é à, 中文 and 😀" })).not.toHaveProperty(
      "error",
    );
    expect(parseReport({ ...valid, comment: "abc\u0085def" })).toMatchObject({ field: "comment" });
    expect(parseReport({ ...valid, comment: "line one\nline two" })).not.toHaveProperty("error");
  });

  it("bounds every field", () => {
    expect(parseReport({ ...valid, comment: "x".repeat(2001) })).toMatchObject({
      field: "comment",
    });
    expect(parseReport({ ...valid, comment: "  " })).toMatchObject({ field: "comment" });
    expect(parseReport({ ...valid, app_version: "latest" })).toMatchObject({
      field: "app_version",
    });
    expect(parseReport({ ...valid, locale: "de" })).toMatchObject({ field: "locale" });
    expect(parseReport({ ...valid, comment: "a\u0000b" })).toMatchObject({ field: "comment" });
  });
});

describe("release manifest", () => {
  const github = {
    tag_name: "v1.9.0",
    published_at: "2026-12-10T19:00:00Z",
    html_url: "https://github.com/Trium-Tech-LAB/AxiomRivet/releases/tag/v1.9.0",
    draft: false,
    prerelease: false,
  };

  it("keeps only what a server needs", () => {
    expect(toRelease(github)).toEqual({
      schema: 1,
      version: "1.9.0",
      tag: "v1.9.0",
      published_at: "2026-12-10T19:00:00Z",
      notes_url: github.html_url,
      repository: "https://github.com/Trium-Tech-LAB/AxiomRivet.git",
    });
  });

  it("refuses drafts, pre-releases and tags that are not versions", () => {
    expect(toRelease({ ...github, draft: true })).toBeNull();
    expect(toRelease({ ...github, prerelease: true })).toBeNull();
    expect(toRelease({ ...github, tag_name: "v1.9.0; rm -rf /" })).toBeNull();
    expect(toRelease({ ...github, html_url: "https://evil.example/x" })?.notes_url).toBe(
      "https://github.com/Trium-Tech-LAB/AxiomRivet/releases/tag/v1.9.0",
    );
  });
});

describe("media", () => {
  it("serves one byte range, clamped to the file", () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange("bytes=0-9", 100)).toEqual({ offset: 0, length: 10 });
    expect(parseRange("bytes=90-", 100)).toEqual({ offset: 90, length: 10 });
    expect(parseRange("bytes=0-999999", 100)).toEqual({ offset: 0, length: 100 });
    expect(parseRange("bytes=-10", 100)).toEqual({ offset: 90, length: 10 });
    expect(parseRange("bytes=-1000", 100)).toEqual({ offset: 0, length: 100 });
    expect(parseRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(parseRange("bytes=9-5", 100)).toBe("unsatisfiable");
    expect(parseRange("bytes=0-1,5-6", 100)).toBeNull();
  });

  it("maps plain file names only", () => {
    expect(mediaKey("/media/presentation-fr.mp4")).toBe("presentation-fr.mp4");
    expect(mediaKey("/media/../secret.mp4")).toBeNull();
    expect(mediaKey("/media/a/b.mp4")).toBeNull();
    expect(mediaKey("/media/x.exe")).toBeNull();
  });
});

describe("landing page", () => {
  it("escapes text", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });

  for (const locale of LOCALES) {
    it(`renders in ${locale} with its language and links to the other`, () => {
      const html = renderPage(locale, "https://axiomrivet.trium-tech.com");
      expect(html).toContain(`<html lang="${locale}">`);
      expect(html).toContain('hreflang="fr" href="https://axiomrivet.trium-tech.com/"');
      expect(html).toContain('hreflang="en" href="https://axiomrivet.trium-tech.com/en/"');
      expect(html).toContain(escapeHtml(CONTENT[locale].hero.title));
      // One script, the site's own file; nothing inline and nothing from another site.
      expect(html.match(/<script\b[^>]*>/gi)).toEqual(['<script src="/site.js" defer>']);
    });
  }

  it("states no verdict on a document, in any language", () => {
    const banned = /\b(compliant|compliance|conforming|conforme|conformité|certifié|certified)\b/i;
    for (const locale of LOCALES) {
      const text = JSON.stringify(CONTENT[locale]);
      expect(text).not.toMatch(banned);
    }
  });
});

describe("release fetch", () => {
  it("asks GitHub's latest release and maps it", async () => {
    const { fetchLatestRelease } = await import("../src/releases.ts");
    let asked = "";
    const fake = (async (url: string) => {
      asked = url;
      return new Response(
        JSON.stringify({
          tag_name: "v2.0.0",
          published_at: "2027-01-01T00:00:00Z",
          html_url: "https://github.com/Trium-Tech-LAB/AxiomRivet/releases/tag/v2.0.0",
        }),
      );
    }) as unknown as typeof fetch;
    expect((await fetchLatestRelease(fake))?.version).toBe("2.0.0");
    expect(asked).toBe("https://api.github.com/repos/Trium-Tech-LAB/AxiomRivet/releases/latest");
    const failing = (async () => new Response("", { status: 403 })) as unknown as typeof fetch;
    expect(await fetchLatestRelease(failing)).toBeNull();
  });

  it("falls back on the release page's redirect when the API refuses", async () => {
    const { fetchLatestRelease } = await import("../src/releases.ts");
    const fake = (async (url: string) =>
      url.startsWith("https://api.github.com/")
        ? new Response("rate limited", { status: 403 })
        : new Response(null, {
            status: 302,
            headers: {
              location: "https://github.com/Trium-Tech-LAB/AxiomRivet/releases/tag/v1.9.0",
            },
          })) as unknown as typeof fetch;
    expect(await fetchLatestRelease(fake)).toMatchObject({ version: "1.9.0", published_at: null });
    const elsewhere = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/releases/tag/v9.9.9" },
      })) as unknown as typeof fetch;
    expect(await fetchLatestRelease(elsewhere)).toBeNull();
  });
});

describe("classification reports (R136)", () => {
  const report = {
    schema: 1,
    app_version: "1.12.0",
    agreement: [
      {
        proposed_kind: "drawing",
        origin: "pattern",
        model: null,
        prompt_version: null,
        outcome: "confirmed",
        confirmed_kind: "drawing",
        files: 35,
      },
    ],
    patterns: [{ position: 0, token: "PLN", kind: "drawing" }],
    labels: [{ label: "RAPPORT <word> <n>", pieces: 3 }],
  };

  it("accepts counts and words of the trade vocabulary", () => {
    expect(parseLearningReport(report)).toEqual(report);
  });

  it("refuses any word outside the vocabulary, an extra field or a free model name", () => {
    expect(
      parseLearningReport({ ...report, labels: [{ label: "RAPPORT DUPONT", pieces: 1 }] }),
    ).toEqual({ error: "invalid", field: "labels" });
    expect(
      parseLearningReport({ ...report, labels: [{ label: "<word> <n>", pieces: 1 }] }),
    ).toEqual({ error: "invalid", field: "labels" });
    expect(
      parseLearningReport({
        ...report,
        patterns: [{ position: 0, token: "ACME", kind: "drawing" }],
      }),
    ).toEqual({ error: "invalid", field: "patterns" });
    expect(parseLearningReport({ ...report, project: "x" })).toEqual({
      error: "invalid",
      field: "body",
    });
    expect(
      parseLearningReport({
        ...report,
        agreement: [{ ...report.agreement[0], model: "a model by Dupont" }],
      }),
    ).toEqual({ error: "invalid", field: "agreement" });
  });
});

describe("documentation and API pages", () => {
  const origin = "https://axiomrivet.trium-tech.com";
  const banned = /\b(compliant|compliance|conforming|conforme|conformité|certifié|certified)\b/i;

  it("keeps the same sections, in the same order, in every language", () => {
    expect(DOCS.fr.sections.map((s) => s.id)).toEqual(DOCS.en.sections.map((s) => s.id));
    expect(API.fr.sections.map((s) => s.id)).toEqual(API.en.sections.map((s) => s.id));
  });

  it("states no verdict on a document, in any language", () => {
    for (const locale of LOCALES) {
      expect(JSON.stringify(DOCS[locale])).not.toMatch(banned);
      expect(JSON.stringify(API[locale])).not.toMatch(banned);
    }
  });

  for (const locale of LOCALES) {
    it(`renders the documentation in ${locale}, with its contents and the other language`, () => {
      const html = renderDocs(locale, origin);
      expect(html).toContain(`<html lang="${locale}">`);
      expect(html).not.toMatch(/<script/i);
      expect(html).toContain(`hreflang="fr" href="${origin}/docs/"`);
      expect(html).toContain(`hreflang="en" href="${origin}/en/docs/"`);
      for (const section of DOCS[locale].sections) {
        expect(html).toContain(`href="#${section.id}"`);
        expect(html).toContain(`id="${section.id}"`);
      }
    });

    it(`generates the API reference in ${locale} from every operation of the document`, () => {
      const html = renderApiPage(locale, origin);
      expect(html).not.toMatch(/<script/i);
      for (const { path, operation } of endpoints()) {
        expect(html).toContain(`id="op-${operation.operationId}"`);
        expect(html).toContain(`<code>${escapeHtml(path)}</code>`);
      }
      for (const key of Object.keys(SPEC.components.responses)) {
        expect(html).toContain(`id="error-${key.slice(1)}"`);
      }
    });
  }

  it("has a French summary for each operation and a French text for each error, and no other", () => {
    const ids = endpoints().map((ep) => ep.operation.operationId);
    expect(Object.keys(API.fr.summaries).sort()).toEqual([...ids].sort());
    const statuses = Object.keys(SPEC.components.responses).map((key) => key.slice(1));
    expect(Object.keys(API.fr.errorText).sort()).toEqual([...statuses].sort());
  });

  it("flattens the fields of an answer with their descriptions", () => {
    const search = endpoints().find((ep) => ep.operation.operationId === "searchProject");
    const schema = search?.operation.responses["200"]?.content?.["application/json"]?.schema;
    expect(schema).toBeDefined();
    const rows = fields(schema ?? {});
    const fragment = rows.find((row) => row.path === "items[].fragment_id");
    expect(fragment).toMatchObject({ type: "string (uuid)" });
    expect(fragment?.description).toContain("exact substring");
    expect(typeText({ anyOf: [{ type: "string" }, { type: "null" }] })).toBe("string | null");
    expect(typeText({ type: "array", items: { type: "string", enum: ["a", "b"] } })).toBe(
      'array of "a" | "b"',
    );
  });

  it("serves the pages, the OpenAPI document and the paths without their slash", async () => {
    const env = {} as Env;
    const ctx = {} as ExecutionContext;
    const get = (path: string) => route(new Request(`${origin}${path}`), env, ctx);
    for (const path of ["/docs/", "/en/docs/", "/docs/api/", "/en/docs/api/"]) {
      const response = await get(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
    }
    const spec = await get("/docs/openapi.json");
    expect(spec.headers.get("content-type")).toContain("application/json");
    expect(await spec.json()).toEqual(SPEC);
    for (const [from, to] of [
      ["/docs", "/docs/"],
      ["/api", "/docs/api/"],
      ["/en/docs/api", "/en/docs/api/"],
    ]) {
      const response = await get(from as string);
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe(`${origin}${to}`);
    }
  });

  it("links the landing page to the documentation and the API", () => {
    expect(renderPage("fr", origin)).toContain('href="/docs/api/"');
    expect(renderPage("en", origin)).toContain('href="/en/docs/"');
  });
});
