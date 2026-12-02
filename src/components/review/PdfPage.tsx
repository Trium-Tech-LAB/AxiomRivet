import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";

type Mark = { left: number; top: number; width: number; height: number };

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** A line is marked when it is part of the passage; a short line (a number, a word) proves nothing. */
export function lineBelongsToPassage(line: string, passage: string) {
  const text = squash(line);
  const wanted = squash(passage);
  return text.replace(/\s/g, "").length >= 12 && (wanted.includes(text) || text.includes(wanted));
}

/**
 * Renders one page of a PDF and marks the lines of the cited passage. Runs in the browser only:
 * pdf.js is loaded on demand so the server bundle never carries it.
 */
export function PdfPage({
  url,
  page,
  passage = "",
  rect,
  crop = false,
}: {
  url: string;
  page: number;
  passage?: string;
  /** An annotation rectangle [x1, y1, x2, y2] in PDF points, framed on the page. */
  rect?: number[] | null;
  /** Show only the rectangle, enlarged to the width available, instead of the whole page. */
  crop?: boolean;
}) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      const pdf = await pdfjs.getDocument({ url }).promise;
      const pdfPage = await pdf.getPage(Math.min(Math.max(page, 1), pdf.numPages));
      const target = canvas.current;
      if (cancelled || !target) return;
      const width = target.parentElement?.clientWidth ?? 640;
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
      await pdfPage.render({
        canvas: target,
        viewport,
        transform: [ratio, 0, 0, ratio, -Math.min(ox, ex) * ratio, -Math.min(oy, ey) * ratio],
      }).promise;

      // Mark every text line that belongs to the passage.
      const content = await pdfPage.getTextContent();
      const lines = new Map<
        number,
        { text: string; x0: number; x1: number; y: number; h: number }
      >();
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        const h = Math.hypot(item.transform[2], item.transform[3]) * viewport.scale;
        const key = Math.round(item.transform[5]);
        const line = lines.get(key) ?? { text: "", x0: x, x1: x, y, h };
        line.text = `${line.text} ${item.str}`;
        line.x0 = Math.min(line.x0, x);
        line.x1 = Math.max(line.x1, x + item.width * viewport.scale);
        line.h = Math.max(line.h, h);
        lines.set(key, line);
      }
      const found = [...lines.values()]
        .filter((line) => passage !== "" && lineBelongsToPassage(line.text, passage))
        .map((line) => ({
          left: line.x0 - 2,
          top: line.y - line.h,
          width: line.x1 - line.x0 + 4,
          height: line.h * 1.25,
        }));
      if (rect && rect.length >= 4 && !zoned) {
        const [ax = 0, ay = 0, bx = 0, by = 0] = rect;
        const [x1, y1] = viewport.convertToViewportPoint(ax, ay);
        const [x2, y2] = viewport.convertToViewportPoint(bx, by);
        found.push({
          left: Math.min(x1, x2) - 4,
          top: Math.min(y1, y2) - 4,
          width: Math.abs(x2 - x1) + 8,
          height: Math.abs(y2 - y1) + 8,
        });
      }
      if (!cancelled) setMarks(found);
    })().catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [url, page, passage, rect, crop]);

  if (failed) return <p className="text-sm text-muted-foreground">{t("review.pdfUnavailable")}</p>;
  return (
    <figure className="relative w-full" aria-label={t("review.pdfPage", { page })}>
      <canvas ref={canvas} style={{ width: size.width || "100%", height: size.height || "auto" }} />
      {marks.map((mark) => (
        <span
          key={`${mark.left}-${mark.top}`}
          className="pointer-events-none absolute rounded-[2px] bg-[var(--highlight)] mix-blend-multiply"
          style={mark}
          data-testid="pdf-highlight"
        />
      ))}
    </figure>
  );
}
