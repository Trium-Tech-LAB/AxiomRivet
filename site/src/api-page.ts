// The API page (/docs/api/, /en/docs/api/): the text of src/api-content.ts, then a reference
// generated from the application's OpenAPI document, api-client/openapi.json, which
// `pnpm api:client` writes from the endpoints themselves. The site is deployed from the same
// commit, so the reference never drifts from the code it describes; nothing of it is written by
// hand except the French summaries.
import openapi from "../../api-client/openapi.json";
import { API } from "./api-content.ts";
import type { Locale } from "./content.ts";
import { blockHtml, toc } from "./docs.ts";
import { escapeHtml, inline, OPENAPI_PATH, shell } from "./layout.ts";

const e = escapeHtml;

export type Schema = {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  const?: unknown;
  items?: Schema;
  prefixItems?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: Schema | boolean;
  propertyNames?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  $ref?: string;
  description?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
};

type Parameter = {
  name: string;
  in: string;
  required?: boolean;
  schema: Schema;
  description?: string;
};
type Media = Record<string, { schema: Schema }>;
type Operation = {
  operationId: string;
  summary: string;
  description?: string;
  tags: string[];
  parameters?: Parameter[];
  requestBody?: { required?: boolean; content: Media };
  responses: Record<string, { $ref?: string; description?: string; content?: Media }>;
};
export type OpenApi = {
  info: { title: string; version: string; description?: string };
  tags: { name: string; description: string }[];
  paths: Record<string, Record<string, Operation>>;
  components: {
    responses: Record<string, { description: string }>;
    schemas: Record<string, Schema>;
  };
};

export const SPEC = openapi as unknown as OpenApi;

export type Endpoint = { method: string; path: string; operation: Operation };

/** Every operation of the document, in its order. */
export function endpoints(spec: OpenApi = SPEC): Endpoint[] {
  return Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, operation]) => ({
      method: method.toUpperCase(),
      path,
      operation,
    })),
  );
}

const refName = (ref: string) => ref.slice(ref.lastIndexOf("/") + 1);

/** A short reading of a schema's type: `string (uuid)`, `array of object`, `"a" | "b" | null`. */
export function typeText(s: Schema): string {
  if (s.$ref) return refName(s.$ref);
  if (s.const !== undefined) return JSON.stringify(s.const);
  const variants = s.anyOf ?? s.oneOf;
  if (variants) return [...new Set(variants.map(typeText))].join(" | ");
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  const type = Array.isArray(s.type) ? s.type.join(" | ") : s.type;
  if (type === "array") {
    if (s.prefixItems) return `[${s.prefixItems.map(typeText).join(", ")}]`;
    return `array of ${s.items ? typeText(s.items) : "any"}`;
  }
  if (
    type === "object" &&
    !s.properties &&
    s.additionalProperties &&
    s.additionalProperties !== true
  ) {
    return `map of ${typeText(s.additionalProperties)}`;
  }
  if (type === undefined) return "any";
  return s.format ? `${type} (${s.format})` : type;
}

/** Bounds worth a reader's eye; a regular expression is left to the document. */
function bounds(s: Schema): string {
  const out: string[] = [];
  if (s.minLength !== undefined || s.maxLength !== undefined)
    out.push(`length ${s.minLength ?? 0}..${s.maxLength ?? "∞"}`);
  if (s.minimum !== undefined || s.maximum !== undefined)
    out.push(`${s.minimum ?? "−∞"}..${s.maximum ?? "∞"}`);
  if (s.minItems !== undefined || s.maxItems !== undefined)
    out.push(`items ${s.minItems ?? 0}..${s.maxItems ?? "∞"}`);
  if (s.default !== undefined) out.push(`default ${JSON.stringify(s.default)}`);
  return out.join(", ");
}

export type Field = { path: string; type: string; required: boolean; description: string };

const MAX_DEPTH = 6;

/** The fields of a schema, flattened into dotted paths (`items[].fragment_id`). */
export function fields(schema: Schema, prefix = "", depth = 0, out: Field[] = []): Field[] {
  if (depth > MAX_DEPTH) return out;
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) {
    const objects = variants.filter((v) => v.properties || v.items?.properties);
    for (const [i, v] of objects.entries()) {
      fields(v, objects.length > 1 && prefix ? `${prefix} (${i + 1})` : prefix, depth, out);
    }
    return out;
  }
  if (schema.items && !schema.properties)
    return fields(schema.items, `${prefix}[]`, depth + 1, out);
  for (const [name, child] of Object.entries(schema.properties ?? {})) {
    const path = prefix ? `${prefix}.${name}` : name;
    const extra = bounds(child);
    out.push({
      path,
      type: extra ? `${typeText(child)} (${extra})` : typeText(child),
      required: schema.required?.includes(name) ?? false,
      description: child.description ?? "",
    });
    const nested = child.anyOf ?? child.oneOf;
    if (child.properties || child.items || nested) fields(child, path, depth + 1, out);
  }
  return out;
}

function fieldTable(rows: Field[], t: (typeof API)["en"]["reference"]): string {
  if (rows.length === 0) return "";
  return `<div class="table-wrap" tabindex="0"><table class="fields"><thead><tr><th scope="col">${e(t.name)}</th><th scope="col">${e(t.type)}</th><th scope="col">${e(t.required)}</th><th scope="col">${e(t.description)}</th></tr></thead><tbody>${rows
    .map(
      (f) =>
        `<tr><th scope="row"><code>${e(f.path)}</code></th><td><code>${e(f.type)}</code></td><td>${f.required ? e(t.yes) : ""}</td><td>${inline(f.description)}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}

const anchor = (operationId: string) => `op-${operationId}`;

function operationHtml(locale: Locale, { method, path, operation: op }: Endpoint): string {
  const c = API[locale];
  const t = c.reference;
  const summary = c.summaries[op.operationId] ?? op.summary;
  const description = op.description ?? "";
  const scope = op.tags[0] ?? "";
  const params = op.parameters ?? [];
  const paramTable = params.length
    ? `<h4>${e(t.parameters)}</h4><div class="table-wrap" tabindex="0"><table class="fields"><thead><tr><th scope="col">${e(t.name)}</th><th scope="col">${e(t.where)}</th><th scope="col">${e(t.type)}</th><th scope="col">${e(t.required)}</th></tr></thead><tbody>${params
        .map((param) => {
          const extra = bounds(param.schema);
          const type = extra ? `${typeText(param.schema)} (${extra})` : typeText(param.schema);
          return `<tr><th scope="row"><code>${e(param.name)}</code></th><td>${e(t.in[param.in] ?? param.in)}</td><td><code>${e(type)}</code></td><td>${param.required ? e(t.yes) : ""}</td></tr>`;
        })
        .join("")}</tbody></table></div>`
    : "";
  const content = op.requestBody?.content ?? {};
  const json = content["application/json"];
  const body = json
    ? `<h4>${e(t.body)}</h4>${fieldTable(fields(json.schema), t)}`
    : content["application/octet-stream"]
      ? `<h4>${e(t.body)}</h4><p>${e(t.bytes)}</p>`
      : "";
  const ok = op.responses["200"]?.content?.["application/json"]?.schema;
  const answer = ok
    ? `<details class="answer"><summary>${e(t.answer)}${e(t.colon)}${e(t.fields)}</summary>${fieldTable(fields(ok), t)}</details>`
    : "";
  const errors = Object.keys(op.responses)
    .filter((status) => status !== "200")
    .map((status) => `<a href="#error-${status}">${status}</a>`)
    .join(" ");
  const details =
    locale === "en"
      ? `<p>${inline(description)}</p>`
      : `<details class="original"><summary>${e(t.more)}</summary><p lang="en">${inline(description)}</p></details>`;
  return `<article class="operation" id="${anchor(op.operationId)}">
  <h3><span class="method method-${method.toLowerCase()}">${e(method)}</span> <code>${e(path)}</code></h3>
  <p class="op-meta"><code>${e(op.operationId)}</code> · ${e(t.scope)} <code>${e(scope)}</code></p>
  <p class="op-summary">${inline(summary)}</p>
  ${details}
  ${paramTable}
  ${body}
  ${answer}
  <p class="op-errors">${e(t.errors)}${e(t.colon)}${errors}</p>
</article>`;
}

function errorsHtml(locale: Locale, spec: OpenApi): string {
  const c = API[locale];
  const rows = Object.entries(spec.components.responses).map(([key, value]) => {
    const status = key.replace(/^E/, "");
    const text = c.errorText[status] ?? value.description;
    return `<tr id="error-${status}"><th scope="row">${e(status)}</th><td>${inline(text)}</td></tr>`;
  });
  return `<section id="errors" aria-labelledby="errors-title"><h2 id="errors-title">${e(c.errors.title)}</h2><p>${inline(c.errors.intro)}</p><div class="table-wrap" tabindex="0"><table><thead><tr><th scope="col">${e(c.errors.status)}</th><th scope="col">${e(c.errors.meaning)}</th></tr></thead><tbody>${rows.join("")}</tbody></table></div></section>`;
}

function referenceHtml(locale: Locale, spec: OpenApi): string {
  const c = API[locale];
  const t = c.reference;
  const all = endpoints(spec);
  const groups = spec.tags.map((tag) => {
    const ops = all.filter((ep) => ep.operation.tags[0] === tag.name);
    const index = `<ul class="op-index">${ops
      .map(
        (ep) =>
          `<li><a href="#${anchor(ep.operation.operationId)}"><span class="method method-${ep.method.toLowerCase()}">${e(ep.method)}</span> <code>${e(ep.path)}</code></a></li>`,
      )
      .join("")}</ul>`;
    return `<section class="tag-group" id="scope-${e(tag.name)}" aria-labelledby="scope-${e(tag.name)}-title"><h3 class="tag-title" id="scope-${e(tag.name)}-title">${e(t.tags[tag.name] ?? tag.name)} · <code>${e(tag.name)}</code></h3>${index}${ops.map((ep) => operationHtml(locale, ep)).join("\n")}</section>`;
  });
  return `<section id="reference" aria-labelledby="reference-title"><h2 id="reference-title">${e(t.title)}</h2><p>${e(t.intro)}</p><p class="actions"><a class="button light small" href="${OPENAPI_PATH}" download="axiomrivet-openapi.json">${e(t.download)}</a> <span class="small">OpenAPI 3.1</span></p>${groups.join("\n")}</section>`;
}

const rendered = new Map<string, string>();

export function renderApiPage(locale: Locale, origin: string, spec: OpenApi = SPEC): string {
  const key = `${locale} ${origin}`;
  const cached = spec === SPEC ? rendered.get(key) : undefined;
  if (cached !== undefined) return cached;
  const c = API[locale];
  const entries = [
    ...c.sections.map((s) => ({ id: s.id, title: s.title })),
    { id: "errors", title: c.errors.title },
    { id: "reference", title: c.reference.title },
  ];
  const body = `<div class="doc">
  <header class="doc-head">
    <h1>${e(c.title)}</h1>
    <p class="lead">${e(c.intro)}</p>
    <p class="badge"><span class="dot"></span>${e(c.version)}</p>
  </header>
  <div class="doc-grid">
    ${toc(c.toc, entries)}
    <div class="doc-body">
${c.sections
  .map(
    (section) =>
      `<section id="${section.id}" aria-labelledby="${section.id}-title"><h2 id="${section.id}-title">${e(section.title)}</h2>${section.blocks.map(blockHtml).join("\n")}</section>`,
  )
  .join("\n")}
${errorsHtml(locale, spec)}
${referenceHtml(locale, spec)}
    </div>
  </div>
</div>`;
  const html = shell({
    locale,
    origin,
    page: "api",
    title: c.meta.title,
    description: c.meta.description,
    body,
  });
  if (spec === SPEC) rendered.set(key, html);
  return html;
}

let specText: string | null = null;

/** The OpenAPI document as this site serves it, for a reader or a model to download. */
export function openapiText(): string {
  specText ??= JSON.stringify(SPEC, null, 2);
  return specText;
}
