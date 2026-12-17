import { createFileRoute, Link, useHydrated } from "@tanstack/react-router";
import {
  FileSearch,
  MessageCircleQuestionMark,
  MessagesSquare,
  Search,
  Waypoints,
} from "lucide-react";
import { PieceKind } from "@/components/project/piece";
import { VariantsNote } from "@/components/search/VariantsNote";
import { SimpleFind } from "@/components/simple/SimpleFind";
import { useOpenSource } from "@/components/source/SourceViewer";
import { ScreenTour } from "@/components/tour/Tour";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale, useT } from "@/i18n";
import { listWorkPackages, PIECE_KINDS } from "@/lib/contract/contract";
import { getProject } from "@/lib/projects";
import { PHASES, searchFragmentsFn, searchSchema } from "@/lib/search/screen";
import { selectClass } from "@/lib/utils";

// The database returns at most this many hits by default (search_project_fragments).
const LIMIT = 50;
// The highlighted passage: the hit's own text, kept short enough for the viewer's request.
const PASSAGE = 2000;

export const Route = createFileRoute("/_app/projects/$projectId_/search")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ params, deps, context }) => {
    const data = { projectId: params.projectId };
    const [project, workPackages, found] = await Promise.all([
      getProject({ data }),
      listWorkPackages({ data }),
      searchFragmentsFn({ data: { ...data, ...deps } }),
    ]);
    return {
      project,
      workPackages,
      hits: found.hits,
      how: found.search,
      external: context.external,
      // A design office keeps the complete interface (its own screens) for now.
      simple: context.preferences.uiMode === "simple" && !context.external,
    };
  },
  component: SearchScreen,
});

type Hit = Awaited<ReturnType<typeof searchFragmentsFn>>["hits"][number];

function SearchScreen() {
  const t = useT();
  const { workPackages, hits, how, external, simple } = Route.useLoaderData();
  const params = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const set = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const codeOf = new Map(workPackages.map((w) => [w.id, w.code]));
  // The filters work through the router: disabled until hydration so that an early change is not lost.
  const hydrated = useHydrated();

  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      {simple ? (
        <div className="flex flex-col gap-6 pt-6">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {t("simple.nav.documents")}
          </h1>
          <ScreenTour screen="documents" />
          <SimpleFind
            key={search.q}
            projectId={params.projectId}
            q={search.q}
            filters={{ phase: search.phase, wp: search.wp, kind: search.kind, on: search.on }}
          />
        </div>
      ) : (
        <div>
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
            {t("search.title")}
          </h1>
        </div>
      )}

      <search aria-label={simple ? t("simple.find.refine") : undefined}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
            set({ q: q || undefined });
          }}
        >
          <div className={simple ? "hidden" : "flex gap-2"}>
            <Input
              key={search.q}
              name="q"
              type="search"
              defaultValue={search.q}
              maxLength={500}
              placeholder={t("search.placeholder")}
              aria-label={t("search.query")}
            />
            <Button type="submit">
              <Search aria-hidden />
              {t("search.submit")}
            </Button>
          </div>
          <Refine simple={simple}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <label className="flex items-center gap-2">
                {t("search.phase")}
                <select
                  className={selectClass}
                  disabled={!hydrated}
                  value={search.phase ?? ""}
                  onChange={(e) =>
                    set({ phase: (e.target.value || undefined) as typeof search.phase })
                  }
                >
                  <option value="">{t("search.all")}</option>
                  {PHASES.map((p) => (
                    <option key={p} value={p}>
                      {t(`search.phases.${p}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                {t("search.workPackage")}
                <select
                  className={selectClass}
                  disabled={!hydrated}
                  value={search.wp ?? ""}
                  onChange={(e) => set({ wp: e.target.value || undefined })}
                >
                  <option value="">{t("search.all")}</option>
                  {workPackages.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2">
                {t("search.kind")}
                <select
                  className={selectClass}
                  disabled={!hydrated}
                  value={search.kind ?? ""}
                  onChange={(e) =>
                    set({ kind: (e.target.value || undefined) as typeof search.kind })
                  }
                >
                  <option value="">{t("search.all")}</option>
                  {PIECE_KINDS.filter((k) => k !== "drawing").map((k) => (
                    <option key={k} value={k}>
                      {t(`pieceKinds.${k}`)}
                    </option>
                  ))}
                </select>
              </label>
              {external ? (
                // D5: a design office reads the baseline as it stands, with no effective date.
                <span className="text-muted-foreground" data-testid="dates-withheld">
                  {t("search.datesWithheld")}
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <label htmlFor="search-on">{t("search.date")}</label>
                  <Input
                    id="search-on"
                    type="date"
                    className="h-9 w-auto"
                    disabled={!hydrated}
                    value={search.on ?? ""}
                    onChange={(e) => set({ on: e.target.value || undefined })}
                  />
                </span>
              )}
            </div>
          </Refine>
        </form>
      </search>

      {search.q && (
        <div className="flex flex-col gap-3" data-tour="searchResults">
          <p className="text-sm text-muted-foreground" role="status">
            {hits.length === 0 ? t("search.none") : t.plural("search.results", hits.length)}
            {hits.length >= LIMIT && ` · ${t("search.limit", { count: LIMIT })}`}
          </p>
          {how.mode === "hybrid" && (
            <p className="text-xs text-muted-foreground" data-testid="search-mode">
              {t(how.fallback ? "search.hybridFallback" : "search.hybrid")}
            </p>
          )}
          {how.variants && <VariantsNote variants={how.variants} />}
          <ol className="flex flex-col divide-y rounded-md border" aria-label={t("search.title")}>
            {hits.map((hit) => (
              <HitItem key={hit.id} hit={hit} codeOf={codeOf} internal={!external} />
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/** The simple interface folds the filters away under "Refine"; the complete one shows them. */
function Refine({ simple, children }: { simple: boolean; children: React.ReactNode }) {
  const t = useT();
  if (!simple) return children;
  return (
    <details className="rounded-2xl border bg-card px-5 py-3" data-tour="searchRefine">
      <summary className="min-h-11 cursor-pointer content-center font-semibold">
        {t("simple.find.refine")}
      </summary>
      <div className="pt-2 pb-2">{children}</div>
    </details>
  );
}

/** One hit, title first: the piece, then the passage, then where it sits. Opens the source. */
function HitItem({
  hit,
  codeOf,
  internal,
}: {
  hit: Hit;
  codeOf: Map<string, string>;
  /** R94: only our accounts ask the project manager; a design office never does. */
  internal: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const open = useOpenSource();
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
  const place = hit.sheet
    ? t("specification.location", { sheet: hit.sheet, row: hit.row_number })
    : hit.page
      ? t("search.page", { page: hit.page })
      : null;
  const packages = hit.work_package_ids.length
    ? hit.work_package_ids.map((id) => codeOf.get(id) ?? "").join(", ")
    : t("search.common");
  // R14: a question may cite a passage of a piece a design office can read (never the CCAP or DPGF).
  const params = Route.useParams();
  const citable = hit.piece_kind !== null && hit.piece_kind !== "ccap" && hit.piece_kind !== "dpgf";
  // R38: an interface item cites a contract piece or a change order (the database checks it is
  // in force and binds a side).
  const interfaceSource = hit.phase === "contract" || hit.phase === "change_order";
  return (
    <li className="flex items-start">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => open({ fragmentId: hit.id, passage: hit.text.slice(0, PASSAGE) })}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-medium">
              <PieceKind kind={hit.piece_kind} label={hit.piece_kind_label} /> · {hit.file_name}
            </span>
            {hit.piece_index && (
              <span className="font-mono text-xs text-muted-foreground">
                {t("search.index", { index: hit.piece_index })}
              </span>
            )}
          </span>
          <span className="line-clamp-3 text-sm">{hit.text}</span>
          <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span className="rounded bg-muted px-1.5 font-medium text-foreground">
              {t(`search.phases.${hit.phase}`)}
            </span>
            {[
              ...sourceOf(hit, t, date),
              place,
              hit.article ? t("search.article", { article: hit.article }) : null,
              hit.effective_on ? t("search.from", { date: date(hit.effective_on) }) : null,
              hit.phase === "contract" && !hit.in_force ? t("search.notInForce") : null,
              packages,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <FileSearch aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      </button>
      {citable && (
        <Link
          to="/projects/$projectId/questions"
          params={params}
          search={{ fragment: hit.id }}
          title={t("questions.fromSearch")}
          aria-label={t("questions.fromSearch")}
          className="m-2 rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <MessageCircleQuestionMark aria-hidden className="size-4" />
        </Link>
      )}
      {citable && internal && (
        <Link
          to="/projects/$projectId/pm-questions"
          params={params}
          search={{ fragment: hit.id }}
          title={t("pmQuestions.fromSearch")}
          aria-label={t("pmQuestions.fromSearch")}
          className="m-2 rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <MessagesSquare aria-hidden className="size-4" />
        </Link>
      )}
      {interfaceSource && (
        <Link
          to="/projects/$projectId/interfaces"
          params={params}
          search={{ fragment: hit.id }}
          title={t("interfaces.fromSearch")}
          aria-label={t("interfaces.fromSearch")}
          className="m-2 rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Waypoints aria-hidden className="size-4" />
        </Link>
      )}
    </li>
  );
}

/** Where a hit of another phase than the contract comes from: its code, index and date. */
function sourceOf(hit: Hit, t: ReturnType<typeof useT>, date: (iso: string) => string) {
  const index = hit.source_index && t("search.index", { index: hit.source_index });
  switch (hit.phase) {
    case "execution":
      return [
        hit.source_code,
        index,
        hit.source_date && t("search.deposited", { date: date(hit.source_date) }),
      ];
    case "review":
      return [
        hit.source_code,
        index,
        hit.review_code,
        hit.source_date && t("search.returned", { date: date(hit.source_date) }),
      ];
    case "site_meeting":
      return [
        hit.source_code && t("search.meeting", { number: hit.source_code }),
        hit.source_date ? date(hit.source_date) : t("search.undated"),
      ];
    default:
      return [];
  }
}
