import type { z } from "zod";
import { resolveModel } from "../model-settings/settings.server";
import { searchSchema } from "../search/screen";
import { searchProjectWith } from "../search/screen.server";
import type { Allowlist } from "./guard";
import type { ApiCall, Endpoint } from "./router.server";

/**
 * R120: the API's read endpoints. Each runs the code of the matching screen, or reads the same
 * rows, with the token's session: row-level security decides every row, and a token limited to
 * some projects reaches no other (migration 20270211100700). Items carry their sources and their
 * status as stored: enums are the stored English identifiers, never a translated label.
 */

const notFound = () => Object.assign(new Error("not found"), { code: "not_found" });
const badRequest = () => Object.assign(new Error("bad request"), { code: "bad_request" });

/** The query's parameters through a screen's own schema; a refusal answers 400. */
function parse<T extends z.ZodType>(schema: T, query: URLSearchParams): z.infer<T> {
  const parsed = schema.safeParse(Object.fromEntries(query));
  if (!parsed.success) throw badRequest();
  return parsed.data;
}

const allow = (tables: string[], rpcs: string[]): Allowlist => ({
  tables: new Set(tables),
  rpcs: new Set(rpcs),
});

const project = (call: ApiCall) => call.params.projectId ?? "";

export const READ_ENDPOINTS: Endpoint[] = [
  {
    // The search screen (R9), with part A's arms where the deployment turned them on.
    method: "GET",
    path: "/projects/{projectId}/search",
    scope: "read",
    allow: allow(
      ["project"],
      [
        "search_arms",
        "search_project_fragments",
        "search_project_fragments_by_ids",
        "change_order_in_force",
      ],
    ),
    handle: async (call) => {
      const filters = parse(searchSchema.strict(), call.query);
      const { hits, search } = await searchProjectWith(call.db, project(call), filters, {
        reformulate: () => resolveModel("reformulation"),
      });
      return {
        items: hits.map((h) => ({
          fragment_id: h.id,
          document_id: h.document_id,
          file_name: h.file_name,
          piece_kind: h.piece_kind,
          piece_kind_label: h.piece_kind_label,
          phase: h.phase,
          article: h.article,
          page: h.page,
          sheet: h.sheet,
          row_number: h.row_number,
          text: h.text,
          in_force: h.in_force,
          effective_on: h.effective_on,
          work_package_ids: h.work_package_ids,
        })),
        search: {
          mode: search.mode,
          fallback: search.fallback,
          variants: search.variants?.texts ?? null,
        },
      };
    },
  },
  {
    // A fragment with its document, article and page: what the source viewer shows, as text.
    method: "GET",
    path: "/projects/{projectId}/fragments/{fragmentId}",
    scope: "read",
    allow: allow(["fragment", "document"], []),
    handle: async (call) => {
      const { data: fragment, error } = await call.db
        .from("fragment")
        .select(
          "id, document_id, ordinal, section_path, article, page, sheet, row_number, cell, phase, text",
        )
        .eq("project_id", project(call))
        .eq("id", call.params.fragmentId ?? "")
        .maybeSingle();
      if (error) throw error;
      if (!fragment) throw notFound();
      const { data: document, error: failed } = await call.db
        .from("document")
        .select(
          "id, type, file_name, piece_kind, piece_kind_label, phase, language, index_label, imported_at",
        )
        .eq("id", fragment.document_id)
        .maybeSingle();
      if (failed) throw failed;
      if (!document) throw notFound();
      return { fragment, document };
    },
  },
];
