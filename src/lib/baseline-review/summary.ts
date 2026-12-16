// The one-line detail of a finding, from its stored detail, in the active locale. Pure.

import type { MessageKey } from "@/i18n";
import type { Json } from "../database.types";
import { shownComputed } from "./computed";
import type { FindingKind } from "./review";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

const text = (v: unknown) => (v === null || v === undefined ? "-" : String(v));

export function findingSummary(f: { kind: FindingKind; detail: Json }, t: T): string {
  const d = (f.detail ?? {}) as Record<string, unknown>;
  switch (f.kind) {
    case "piece_not_received":
      return t(
        d.byPerson === false
          ? "baselineReview.findings.detail.listedByTool"
          : "baselineReview.findings.detail.listed",
        {
          title: text(d.title),
        },
      );
    case "piece_not_listed":
      return t("baselineReview.findings.detail.notListed", { fileName: text(d.fileName) });
    case "piece_index_differs":
      return t("baselineReview.findings.detail.indexDiffers", {
        title: text(d.title),
        listed: text(d.listedIndex),
        received: text(d.indexInForce),
      });
    case "article_without_row":
      return t("baselineReview.findings.detail.article", {
        article: text(d.article),
        title: text(d.title ?? ""),
      });
    case "row_without_article":
      return t("baselineReview.findings.detail.row", {
        article: text(d.article),
        sheet: text(d.sheet),
        row: text(d.row),
      });
    case "tag_gap":
      return t(
        d.side === "drawn_not_listed"
          ? "baselineReview.findings.detail.drawnNotListed"
          : "baselineReview.findings.detail.listedNotDrawn",
        { tag: text(d.tag) },
      );
    case "index_cited_differs":
      return t("baselineReview.findings.detail.cited", {
        code: text(d.code),
        cited: text(d.cited),
        inForce: text(d.inForce),
      });
    case "differing_values": {
      const sides = (Array.isArray(d.sides) ? d.sides : []) as {
        threshold?: string;
        unit?: string;
      }[];
      return t("baselineReview.findings.detail.values", {
        kind: t(`requirements.kinds.${text(d.quantityKind)}` as MessageKey),
        comparator: t(`requirements.comparators.${text(d.comparator)}` as MessageKey),
        values: [...new Set(sides.map((s) => `${text(s.threshold)} ${text(s.unit)}`))].join(" / "),
      });
    }
    case "interface_gap":
    case "interface_overlap":
      return t("baselineReview.findings.detail.interface", { subject: text(d.subject) });
    case "table_total":
    case "table_velocity":
    case "table_balance": {
      const r = (d.threshold ?? {}) as { comparator?: string; threshold?: string; unit?: string };
      return t("baselineReview.findings.detail.table", {
        rule: t(`checks.rules.${text(d.rule)}` as MessageKey),
        computed:
          shownComputed(
            typeof d.computed === "string" ? d.computed : null,
            typeof d.computedUnit === "string" ? d.computedUnit : null,
            typeof r.unit === "string" ? r.unit : "",
            typeof d.computedExact === "string" ? d.computedExact : null,
          ) || "-",
        threshold: `${t(`requirements.comparators.${text(r.comparator)}` as MessageKey)} ${text(r.threshold)} ${text(r.unit)}`,
      });
    }
  }
}
