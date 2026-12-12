import { execFileSync } from "node:child_process";
import { Validator } from "@seriousme/openapi-schema-validator";
import { describe, expect, it } from "vitest";
import { openApiDocument } from "@/lib/api/openapi";
import { ENDPOINTS } from "@/lib/api/router.server";
import { OPERATIONS } from "../../api-client/client";
import pkg from "../../package.json" with { type: "json" };

// R122: the OpenAPI document is built from the endpoints' own schemas, validates against the
// OpenAPI 3.1 schema, and the committed copy and the client's types are what the code gives.

const document = openApiDocument(ENDPOINTS, pkg.version);

describe("the OpenAPI document", () => {
  it("validates as OpenAPI 3.1", async () => {
    const result = await new Validator().validate(structuredClone(document));
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it("names each operation once, as the typed client calls it", () => {
    const ids = ENDPOINTS.map((e) => e.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.fromEntries(ENDPOINTS.map((e) => [e.operationId, [e.method, e.path]]))).toEqual(
      OPERATIONS,
    );
  });

  it("states every endpoint's scope, query, body and errors", () => {
    for (const e of ENDPOINTS) {
      const op = (document.paths[e.path] as Record<string, Record<string, unknown>>)[
        e.method.toLowerCase()
      ];
      expect(op?.operationId).toBe(e.operationId);
      expect(op?.description).toContain(`Scope: \`${e.scope}\`.`);
      expect(Object.keys(op?.responses as object)).toContain("401");
      if (e.method === "POST") {
        // As strict as the router: a field the endpoint does not take is refused (400).
        const body = op?.requestBody as {
          content: { "application/json": { schema: { additionalProperties?: unknown } } };
        };
        expect(body.content["application/json"].schema.additionalProperties).toBe(false);
      }
    }
  });

  it("is committed as the code gives it, with the client's types (pnpm api:client)", () => {
    // Exits 1 and names the stale file otherwise.
    execFileSync("pnpm", ["-s", "exec", "tsx", "scripts/api-client.ts", "--check"], {
      encoding: "utf8",
    });
  });

  it("uses no verdict word in what the tool writes", () => {
    const text = JSON.stringify(document).toLowerCase();
    for (const word of ["compliant", "conforming", "conforme", "compliance"])
      expect(text).not.toContain(word);
  });
});
