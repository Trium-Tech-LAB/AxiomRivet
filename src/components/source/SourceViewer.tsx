import { useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileSearch,
  Minus,
  Plus,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { loadPdf, type PageTarget, PdfPage } from "@/components/review/PdfPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";
import { findOnPage, type Run } from "@/lib/source/locate";
import { getSource, type Source, type SourceView } from "@/lib/source/source";

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const FIT = ZOOMS.indexOf(1);

type View<K extends SourceView["kind"]> = Extract<SourceView, { kind: K }>;

/** What a screen lays over the pages of a PDF (R22b): clickable tags, a tag to place by hand. */
export type PdfOverlay = {
  targets: (page: number) => PageTarget[];
  onPlace?: (page: number, x: number, y: number) => void;
  /** The page shown, and whether it has a text layer, once read. */
  onPage?: (page: number, hasText: boolean) => void;
};

/** Column number to its letters: 1 is A, 27 is AA. */
function letters(column: number): string {
  let out = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="size-8"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** Wheel distance, in pixels, that moves the zoom one step (a trackpad pinch sends small ones). */
const WHEEL_STEP = 60;

/**
 * Ctrl + wheel (and a trackpad pinch, which browsers send as one) zooms the document in the
 * box, one step of ZOOMS per WHEEL_STEP, instead of zooming the whole page. The listener is not
 * passive, so that the browser's own page zoom can be prevented.
 */
function useWheelZoom(
  box: RefObject<HTMLElement | null>,
  setZoom: Dispatch<SetStateAction<number>>,
) {
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let travelled = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      travelled += event.deltaY;
      const steps = Math.trunc(travelled / WHEEL_STEP);
      if (steps === 0) return;
      travelled -= steps * WHEEL_STEP;
      setZoom((zoom) => Math.min(Math.max(zoom - steps, 0), ZOOMS.length - 1));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [box, setZoom]);
}

function Zoom({ zoom, setZoom }: { zoom: number; setZoom: (zoom: number) => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-1">
      <IconButton
        label={t("source.zoomOut")}
        disabled={zoom === 0}
        onClick={() => setZoom(Math.max(zoom - 1, 0))}
      >
        <Minus aria-hidden />
      </IconButton>
      <span
        className="w-12 text-center tabular-nums"
        data-testid="source-zoom"
        title={t("source.zoomHint")}
      >
        {Math.round((ZOOMS[zoom] ?? 1) * 100)} %
      </span>
      <IconButton
        label={t("source.zoomIn")}
        disabled={zoom === ZOOMS.length - 1}
        onClick={() => setZoom(Math.min(zoom + 1, ZOOMS.length - 1))}
      >
        <Plus aria-hidden />
      </IconButton>
    </div>
  );
}

/** The bar above the source: its file first, then the controls of its kind. */
function Bar({
  title,
  meta,
  onClose,
  children,
}: {
  title: string;
  meta?: string;
  onClose?: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 text-sm">
      <span className="min-w-0 truncate font-semibold" data-testid="source-title">
        {title}
      </span>
      {meta && <span className="text-muted-foreground">{meta}</span>}
      <span className="flex-1" />
      {children}
      {onClose && (
        <IconButton label={t("source.close")} onClick={onClose}>
          <X aria-hidden />
        </IconButton>
      )}
    </div>
  );
}

function PdfSource({
  view,
  onClose,
  overlay,
}: {
  view: View<"pdf">;
  onClose?: () => void;
  overlay?: PdfOverlay;
}) {
  const t = useT();
  const [page, setPage] = useState(view.page);
  const [pages, setPages] = useState<number | null>(null);
  const [typedPage, setTypedPage] = useState(String(view.page));
  const [zoom, setZoom] = useState(FIT);
  const pdfBox = useRef<HTMLDivElement>(null);
  useWheelZoom(pdfBox, setZoom);
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  // The page of every occurrence found, in reading order; `hit` is the current one.
  const [hits, setHits] = useState<number[]>([]);
  const [hit, setHit] = useState(-1);

  useEffect(() => {
    loadPdf(view.url).then(
      (pdf) => setPages(pdf.numPages),
      () => setPages(null),
    );
  }, [view.url]);
  useEffect(() => {
    setTypedPage(String(page));
  }, [page]);

  const go = (next: number) => setPage(Math.min(Math.max(next, 1), pages ?? next));

  async function find(step: 1 | -1) {
    const text = typed.trim();
    if (!text) {
      setQuery("");
      setHits([]);
      setHit(-1);
      return;
    }
    if (text === query) {
      if (hits.length === 0) return;
      const next = (hit + step + hits.length) % hits.length;
      setHit(next);
      setPage(hits[next] ?? page);
      return;
    }
    const pdf = await loadPdf(view.url);
    const found: number[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const content = await (await pdf.getPage(p)).getTextContent();
      const runs = content.items.filter((item) => "str" in item) as Run[];
      for (const _ of findOnPage(runs, text)) found.push(p);
    }
    const from = found.findIndex((p) => p >= page);
    const first = found.length === 0 ? -1 : Math.max(from, 0);
    setQuery(text);
    setHits(found);
    setHit(first);
    if (first >= 0) setPage(found[first] ?? page);
  }

  return (
    <>
      <Bar title={view.fileName} onClose={onClose}>
        <div className="flex items-center gap-1">
          <IconButton
            label={t("source.previousPage")}
            disabled={page <= 1}
            onClick={() => go(page - 1)}
          >
            <ChevronLeft aria-hidden />
          </IconButton>
          <form
            className="flex items-center gap-1 tabular-nums"
            onSubmit={(event) => {
              event.preventDefault();
              go(Number(typedPage) || page);
            }}
          >
            <Input
              aria-label={t("source.page")}
              inputMode="numeric"
              className="h-8 w-12 px-1 text-center"
              value={typedPage}
              onChange={(event) => setTypedPage(event.target.value)}
              onBlur={() => go(Number(typedPage) || page)}
            />
            <span className="text-muted-foreground" data-testid="source-pages">
              / {pages ?? "–"}
            </span>
          </form>
          <IconButton
            label={t("source.nextPage")}
            disabled={pages !== null && page >= pages}
            onClick={() => go(page + 1)}
          >
            <ChevronRight aria-hidden />
          </IconButton>
        </div>
        <Zoom zoom={zoom} setZoom={setZoom} />
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            void find(1);
          }}
        >
          <Input
            type="search"
            aria-label={t("source.find")}
            placeholder={t("source.find")}
            className="h-8 w-32"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.shiftKey) {
                event.preventDefault();
                void find(-1);
              }
            }}
          />
          {query && (
            <span className="tabular-nums text-muted-foreground" data-testid="source-hits">
              {hits.length === 0 ? 0 : hit + 1} / {hits.length}
            </span>
          )}
          <IconButton
            label={t("source.previousMatch")}
            disabled={hits.length === 0}
            onClick={() => void find(-1)}
          >
            <ChevronUp aria-hidden />
          </IconButton>
          <IconButton
            label={t("source.nextMatch")}
            disabled={hits.length === 0}
            onClick={() => void find(1)}
          >
            <ChevronDown aria-hidden />
          </IconButton>
        </form>
      </Bar>
      <div
        ref={pdfBox}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so that the keyboard scrolls the page (axe scrollable-region-focusable)
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto bg-muted p-4"
        data-testid="source-pdf-box"
      >
        {/* The page fits this box's content width, padding excluded. */}
        <div>
          <PdfPage
            url={view.url}
            page={page}
            passage={page === view.page ? view.passage : ""}
            fragmentText={view.fragmentText}
            rect={page === view.page ? view.rect : null}
            scale={ZOOMS[zoom]}
            query={query}
            targets={overlay?.targets(page)}
            onPlace={overlay?.onPlace && ((x, y) => overlay.onPlace?.(page, x, y))}
            onText={overlay?.onPage && ((hasText) => overlay.onPage?.(page, hasText))}
          />
        </div>
      </div>
    </>
  );
}

function SheetSource({ view, onClose }: { view: View<"sheet">; onClose?: () => void }) {
  const [zoom, setZoom] = useState(FIT);
  const sheetBox = useRef<HTMLDivElement>(null);
  useWheelZoom(sheetBox, setZoom);
  const cited = useRef<HTMLTableCellElement>(null);
  // Braces: scrollIntoView returns a promise in recent browsers, never a cleanup.
  useEffect(() => {
    cited.current?.scrollIntoView({ block: "center", inline: "center" });
  }, []);
  const columns = Math.max(0, ...view.rows.map((r) => r.length));
  return (
    <>
      <Bar title={view.fileName} meta={view.sheet} onClose={onClose}>
        <Zoom zoom={zoom} setZoom={setZoom} />
      </Bar>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so that the keyboard scrolls the grid */}
      <div ref={sheetBox} tabIndex={0} className="min-h-0 flex-1 overflow-auto bg-muted p-4">
        <table aria-label={view.sheet} className="source-grid" style={{ zoom: ZOOMS[zoom] }}>
          <thead>
            <tr>
              <th />
              {Array.from({ length: columns }, (_, c) => (
                <th key={letters(c + 1)} scope="col">
                  {letters(c + 1)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((cells, i) => {
              const number = view.firstRow + i;
              const on = number === view.row;
              return (
                <tr
                  key={number}
                  aria-current={on || undefined}
                  className={on ? "source-row" : undefined}
                >
                  <th scope="row">{number}</th>
                  {cells.map((text, c) => {
                    const mark = on && (view.column === null || view.column === c + 1);
                    const first = mark && (view.column !== null || c === 0);
                    return (
                      <td
                        // biome-ignore lint/suspicious/noArrayIndexKey: a column has no other identity
                        key={c}
                        ref={first ? cited : undefined}
                        className={mark ? "source-cell" : undefined}
                        data-testid={mark ? "sheet-highlight" : undefined}
                        data-cell={`${letters(c + 1)}${number}`}
                      >
                        {text}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/**
 * R92: a row of a pricing study of the tender file among the rows around it, as the tender file
 * holds them (its designation, unit, quantity and what its price cell holds), never the
 * workbook's own cells: no price is shown.
 */
function TenderRowsSource({ view, onClose }: { view: View<"tenderRows">; onClose?: () => void }) {
  const t = useT();
  const cited = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    cited.current?.scrollIntoView({ block: "center" });
  }, []);
  return (
    <>
      <Bar title={view.fileName} meta={view.sheet ?? undefined} onClose={onClose} />
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so that the keyboard scrolls it (axe scrollable-region-focusable) */}
      <div tabIndex={0} className="min-h-0 flex-1 overflow-auto p-4">
        <p className="mb-2 text-sm text-muted-foreground">{t("tender.beside.viewer")}</p>
        <table aria-label={view.sheet ?? view.fileName} className="source-grid">
          <thead>
            <tr>
              <th scope="col">{t("tender.beside.columns.row")}</th>
              <th scope="col">{t("tender.beside.columns.article")}</th>
              <th scope="col">{t("tender.beside.columns.designation")}</th>
              <th scope="col">{t("tender.beside.columns.quantity")}</th>
              <th scope="col">{t("tender.beside.columns.unit")}</th>
              <th scope="col">{t("tender.beside.columns.price")}</th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((r) => {
              const on = r.row === view.row;
              return (
                <tr
                  key={r.row}
                  ref={on ? cited : undefined}
                  aria-current={on || undefined}
                  className={on ? "source-row" : undefined}
                  data-testid={on ? "tender-row-highlight" : undefined}
                >
                  <th scope="row">{r.row}</th>
                  <td>{r.article ?? ""}</td>
                  <td>{r.designation}</td>
                  <td>{r.quantity ?? ""}</td>
                  <td>{r.unit ?? ""}</td>
                  <td>
                    {r.priceState === null
                      ? ""
                      : r.priceState === "mention"
                        ? (r.priceMention ?? "")
                        : t(`tender.beside.priceStates.${r.priceState}`)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function TextSource({ view, onClose }: { view: View<"text">; onClose?: () => void }) {
  const cited = useRef<HTMLElement>(null);
  useEffect(() => {
    cited.current?.scrollIntoView({ block: "center" });
  }, []);
  const at = view.passage ? view.text.indexOf(view.passage) : -1;
  return (
    <>
      <Bar title={view.fileName} onClose={onClose} />
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so that the keyboard scrolls it (axe scrollable-region-focusable) */}
      <div tabIndex={0} className="min-h-0 flex-1 overflow-auto p-4">
        <p className="max-w-[70ch] whitespace-pre-line leading-relaxed">
          {at < 0 ? (
            view.text
          ) : (
            <>
              {view.text.slice(0, at)}
              <mark ref={cited} className="citation-mark" data-testid="text-highlight">
                {view.passage}
              </mark>
              {view.text.slice(at + view.passage.length)}
            </>
          )}
        </p>
      </div>
    </>
  );
}

/**
 * The source viewer: a cited passage in its document, at its page, sheet or paragraph, read with
 * the account's own rights. Every screen that shows a citation opens it, through `SourceButton`
 * (beside the item, in the split view of `SourceProvider`) or embedded where the screen already
 * has a source column.
 */
export function SourceViewer({
  source,
  onClose,
  overlay,
}: {
  source: Source;
  onClose?: () => void;
  overlay?: PdfOverlay;
}) {
  const t = useT();
  const read = useServerFn(getSource);
  const [view, setView] = useState<SourceView | null | undefined>(undefined);
  const key = JSON.stringify(source);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the source's value
  useEffect(() => {
    let live = true;
    setView(undefined);
    read({ data: source }).then(
      (next) => live && setView(next),
      () => live && setView(null),
    );
    return () => {
      live = false;
    };
  }, [key, read]);

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="source-viewer"
      aria-busy={view === undefined}
    >
      {view === undefined ? (
        onClose && <Bar title="" onClose={onClose} />
      ) : view === null ? (
        <>
          <Bar title="" onClose={onClose} />
          <p className="p-4 text-sm text-muted-foreground">{t("source.unavailable")}</p>
        </>
      ) : view.kind === "pdf" ? (
        <PdfSource key={key} view={view} onClose={onClose} overlay={overlay} />
      ) : view.kind === "sheet" ? (
        <SheetSource key={key} view={view} onClose={onClose} />
      ) : view.kind === "tenderRows" ? (
        <TenderRowsSource key={key} view={view} onClose={onClose} />
      ) : (
        <TextSource key={key} view={view} onClose={onClose} />
      )}
    </div>
  );
}

const OpenSource = createContext<(source: Source) => void>(() => {});
const WIDTH_KEY = "source-width";
const DEFAULT_WIDTH = 640;
const MIN_WIDTH = 360;

/**
 * The split view: the screen on the left, the source on the right, with a divider that a pointer
 * or the arrow keys move (double-click: default width). The width is remembered on this browser.
 * Below the large breakpoint the source covers the screen.
 */
export function SourceProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [source, setSource] = useState<Source | null>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const opener = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const stored = Number(window.localStorage.getItem(WIDTH_KEY));
    if (stored >= MIN_WIDTH) setWidth(stored);
  }, []);
  const resize = useCallback((next: number) => {
    const bounded = Math.round(Math.min(Math.max(next, MIN_WIDTH), window.innerWidth - 320));
    setWidth(bounded);
    window.localStorage.setItem(WIDTH_KEY, String(bounded));
  }, []);

  const open = useCallback((next: Source) => {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    setSource(next);
  }, []);
  const close = useCallback(() => {
    setSource(null);
    opener.current?.focus();
  }, []);
  useEffect(() => {
    if (source) panel.current?.focus();
  }, [source]);

  return (
    <OpenSource.Provider value={open}>
      <div
        className={
          source ? "lg:grid lg:grid-cols-[minmax(0,1fr)_12px_var(--source-width)]" : undefined
        }
        style={{ "--source-width": `${width}px` } as CSSProperties}
      >
        <div className="min-w-0">{children}</div>
        {source && (
          <>
            {/* biome-ignore lint/a11y/useSemanticElements: an <hr> cannot be moved with a pointer */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t("source.resize")}
              aria-valuenow={width}
              aria-valuemin={MIN_WIDTH}
              tabIndex={0}
              className="source-divider sticky top-(--preview-h) hidden h-[calc(100vh-var(--preview-h))] lg:flex"
              onDoubleClick={() => resize(DEFAULT_WIDTH)}
              onKeyDown={(event) => {
                const step = event.shiftKey ? 128 : 32;
                if (event.key === "ArrowLeft") resize(width + step);
                else if (event.key === "ArrowRight") resize(width - step);
                else if (event.key === "Escape") close();
                else return;
                event.preventDefault();
              }}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                const move = (e: PointerEvent) => resize(window.innerWidth - e.clientX - 6);
                const target = event.currentTarget;
                target.addEventListener("pointermove", move);
                target.addEventListener(
                  "pointerup",
                  () => target.removeEventListener("pointermove", move),
                  { once: true },
                );
              }}
            />
            <aside
              ref={panel}
              tabIndex={-1}
              aria-label={t("source.title")}
              className="fixed inset-x-0 top-(--preview-h) bottom-0 z-50 flex flex-col bg-background outline-none lg:sticky lg:top-(--preview-h) lg:z-auto lg:h-[calc(100vh-var(--preview-h))]"
              onKeyDown={(event) => {
                if (event.key === "Escape") close();
              }}
            >
              <SourceViewer key={JSON.stringify(source)} source={source} onClose={close} />
            </aside>
          </>
        )}
      </div>
    </OpenSource.Provider>
  );
}

/** Opens the source beside the screen: the one entry point for a citation shown on a screen. */
export function useOpenSource() {
  return useContext(OpenSource);
}

export function SourceButton({ source, className }: { source: Source; className?: string }) {
  const t = useT();
  const open = useOpenSource();
  // A click before hydration would be lost: the viewer opens only once the page is interactive.
  const hydrated = useHydrated();
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      disabled={!hydrated}
      className={`size-7 shrink-0 ${className ?? ""}`}
      aria-label={t("source.open")}
      title={t("source.open")}
      onClick={() => open(source)}
    >
      <FileSearch aria-hidden />
    </Button>
  );
}
