import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import { type Box, findOnPage, locatePassage, type Run, spanBox } from "@/lib/source/locate";

type Mark = Box & { kind: "passage" | "find" };

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** A line is marked when it is part of the passage; a short line (a number, a word) proves nothing. */
export function lineBelongsToPassage(line: string, passage: string) {
  const text = squash(line);
  const wanted = squash(passage);
  return text.replace(/\s/g, "").length >= 12 && (wanted.includes(text) || text.includes(wanted));
}

const documents = new Map<string, Promise<PDFDocumentProxy>>();

/** One loaded document per URL, shared by its pages, the page count and the find. */
export function loadPdf(url: string): Promise<PDFDocumentProxy> {
  let loading = documents.get(url);
  if (!loading) {
    loading = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      return pdfjs.getDocument({ url }).promise;
    });
    documents.set(url, loading);
    // Signed URLs change on every load: keep the last few documents only.
    for (const key of documents.keys()) if (documents.size > 4) documents.delete(key);
  }
  return loading;
}

let canvasContext: CanvasRenderingContext2D | null = null;
/** The advance of a text in a font family, as pdf.js's text layer measures it. */
function measurer(fontFamily: string) {
  canvasContext ??= document.createElement("canvas").getContext("2d");
  const context = canvasContext;
  return (text: string) => {
    if (!context) return text.length;
    context.font = `100px ${fontFamily}`;
    return context.measureText(text).width;
  };
}

/**
 * Renders one page of a PDF, with a box over the cited passage however short (a value, a table
 * cell), boxes over the occurrences of `query`, and an annotation rectangle. Runs in the browser
 * only: pdf.js is loaded on demand so the server bundle never carries it.
 */
export function PdfPage({
  url,
  page,
  passage = "",
  fragmentText = "",
  rect,
  crop = false,
  scale = 1,
  query = "",
}: {
  url: string;
  page: number;
  passage?: string;
  /** The cited fragment, to tell apart several occurrences of a short passage on the page. */
  fragmentText?: string;
  /** An annotation rectangle [x1, y1, x2, y2] in PDF points, framed on the page. */
  rect?: number[] | null;
  /** Show only the rectangle, enlarged to the width available, instead of the whole page. */
  crop?: boolean;
  /** Zoom, 1 fitting the page to the width available. */
  scale?: number;
  /** Searched text, marked wherever it is on the page. */
  query?: string;
}) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const figure = useRef<HTMLElement>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void } | null = null;
    (async () => {
      const pdf = await loadPdf(url);
      const pdfPage = await pdf.getPage(Math.min(Math.max(page, 1), pdf.numPages));
      const target = canvas.current;
      if (cancelled || !target) return;
      const width = (figure.current?.parentElement?.clientWidth ?? 640) * scale;
      const ratio = window.devicePixelRatio || 1;
      const [zx1 = 0, zy1 = 0, zx2 = 0, zy2 = 0] = rect ?? [];
      const zoned = crop && rect && rect.length >= 4 && zx2 !== zx1 && zy2 !== zy1;
      // A zone of a few centimetres on a large sheet would be a few pixels wide on the whole page.
      const viewport = pdfPage.getViewport({
        scale: zoned
          ? Math.min(width / Math.abs(zx2 - zx1), 8)
          : width / pdfPage.getViewport({ scale: 1 }).width,
      });
      const [ox, oy] = zoned
        ? viewport.convertToViewportPoint(Math.min(zx1, zx2), Math.max(zy1, zy2))
        : [0, 0];
      const [ex, ey] = zoned
        ? viewport.convertToViewportPoint(Math.max(zx1, zx2), Math.min(zy1, zy2))
        : [viewport.width, viewport.height];
      const shown = { width: Math.abs(ex - ox), height: Math.abs(ey - oy) };
      target.width = Math.floor(shown.width * ratio);
      target.height = Math.floor(shown.height * ratio);
      setSize(shown);
      const rendering = pdfPage.render({
        canvas: target,
        viewport,
        transform: [ratio, 0, 0, ratio, -Math.min(ox, ex) * ratio, -Math.min(oy, ey) * ratio],
      });
      task = rendering;
      await rendering.promise;

      const content = await pdfPage.getTextContent();
      const runs = content.items.filter((item) => "str" in item) as Run[];
      const toViewport = (x: number, y: number) => viewport.convertToViewportPoint(x, y);
      const boxes = (spans: ReturnType<typeof locatePassage>, kind: Mark["kind"]) =>
        spans.flatMap((span) => {
          const run = runs[span.run];
          if (!run) return [];
          const family = content.styles[run.fontName ?? ""]?.fontFamily ?? "sans-serif";
          return [{ ...spanBox(run, span, toViewport, viewport.scale, measurer(family)), kind }];
        });

      let found: Mark[] = passage
        ? boxes(locatePassage(runs, passage, fragmentText), "passage")
        : [];
      if (passage && found.length === 0) {
        // Not found character by character (a passage that runs onto the next page, a text layer
        // read differently): mark the lines that belong to it.
        const lines = new Map<
          number,
          { text: string; x0: number; x1: number; y: number; h: number }
        >();
        for (const item of runs) {
          if (!item.str.trim()) continue;
          const [x = 0, y = 0] = toViewport(item.transform[4] ?? 0, item.transform[5] ?? 0);
          const h = Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) * viewport.scale;
          const key = Math.round(item.transform[5] ?? 0);
          const line = lines.get(key) ?? { text: "", x0: x, x1: x, y, h };
          line.text = `${line.text} ${item.str}`;
          line.x0 = Math.min(line.x0, x);
          line.x1 = Math.max(line.x1, x + item.width * viewport.scale);
          line.h = Math.max(line.h, h);
          lines.set(key, line);
        }
        found = [...lines.values()]
          .filter((line) => lineBelongsToPassage(line.text, passage))
          .map((line) => ({
            left: line.x0 - 2,
            top: line.y - line.h,
            width: line.x1 - line.x0 + 4,
            height: line.h * 1.25,
            kind: "passage" as const,
          }));
      }
      for (const spans of findOnPage(runs, query)) found.push(...boxes(spans, "find"));
      if (rect && rect.length >= 4 && !zoned) {
        const [ax = 0, ay = 0, bx = 0, by = 0] = rect;
        const [x1 = 0, y1 = 0] = toViewport(ax, ay);
        const [x2 = 0, y2 = 0] = toViewport(bx, by);
        found.push({
          left: Math.min(x1, x2) - 4,
          top: Math.min(y1, y2) - 4,
          width: Math.abs(x2 - x1) + 8,
          height: Math.abs(y2 - y1) + 8,
          kind: "passage",
        });
      }
      if (!cancelled) setMarks(found);
    })().catch((error: unknown) => {
      if ((error as { name?: string })?.name === "RenderingCancelledException") return;
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [url, page, passage, fragmentText, rect, crop, scale, query]);

  // The first mark is brought into view: the first occurrence searched, else the cited passage.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the marks are drawn
  useEffect(() => {
    if (crop) return;
    figure.current
      ?.querySelector(query ? "[data-mark=find]" : "[data-mark]")
      ?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [marks, crop, query]);

  if (failed) return <p className="text-sm text-muted-foreground">{t("review.pdfUnavailable")}</p>;
  return (
    <figure
      ref={figure}
      className="relative bg-white"
      style={{ width: size.width || "100%" }}
      aria-label={t("review.pdfPage", { page })}
    >
      <canvas ref={canvas} style={{ width: size.width || "100%", height: size.height || "auto" }} />
      {marks.map((mark) => (
        <span
          key={`${mark.kind}-${mark.left}-${mark.top}`}
          className={`pointer-events-none absolute ${mark.kind === "find" ? "source-find" : "source-mark"}`}
          style={{ left: mark.left, top: mark.top, width: mark.width, height: mark.height }}
          data-mark={mark.kind}
          data-testid={mark.kind === "find" ? "pdf-find" : "pdf-highlight"}
        />
      ))}
    </figure>
  );
}
