import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { FeedbackButton } from "@/components/feedback/FeedbackButton";
import { FireSafetyStatement } from "@/components/fire-safety/FireSafetyStatement";
import { SourceButton } from "@/components/source/SourceViewer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useDateFormat, useT } from "@/i18n";
import { SEPARATORS } from "@/lib/tags/pattern";
import type { Listing, Placed } from "@/lib/tags/reconcile";
import { getTags, readTags, setTagPattern } from "@/lib/tags/tags";

export const Route = createFileRoute("/_app/projects/$projectId_/tags")({
  loader: ({ params }) => getTags({ data: { projectId: params.projectId } }),
  component: TagsPage,
});

type Data = Awaited<ReturnType<typeof getTags>>;
type Refusal =
  | "noPattern"
  | "notDrawing"
  | "unreadableFile"
  | "stale"
  | "forbidden"
  | "invalid"
  | "busy";

const SEPARATOR_NAME: Record<(typeof SEPARATORS)[number], string> = {
  "-": "hyphen",
  " ": "space",
  _: "underscore",
  ".": "dot",
  "/": "slash",
  "": "none",
};
const separatorLabel = (s: string) =>
  `tags.pattern.names.${SEPARATOR_NAME[s as "-"] ?? "none"}` as MessageKey;

/** Runs a server action, shows its refusal, reloads the page data on success. */
function useAction() {
  const router = useRouter();
  const t = useT();
  // A click before hydration would be lost.
  const hydrated = useHydrated();
  const [error, setError] = useState<Refusal | null>(null);
  const [pending, setPending] = useState(false);
  const act = async <T extends { ok: true } | { ok: false; error: Refusal }>(
    call: () => Promise<T>,
  ) => {
    setPending(true);
    setError(null);
    try {
      const outcome = await call();
      if (!outcome.ok) setError(outcome.error);
      else await router.invalidate();
      return outcome;
    } finally {
      setPending(false);
    }
  };
  const errorAlert = error && (
    <Alert variant="destructive">
      <AlertDescription>{t(`tags.errors.${error}`)}</AlertDescription>
    </Alert>
  );
  return { act, busy: pending || !hydrated, errorAlert };
}

function TagsPage() {
  const t = useT();
  const data = Route.useLoaderData();
  const r = data.reconciliation;
  const c = r.counts;
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-6 px-6 pt-2 pb-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("tags.title")}</h1>
      {/* R27: the drawings of a smoke control package are read here too. */}
      {data.workPackages.some((w) => w.trade === "smoke_control") && <FireSafetyStatement />}
      <p className="max-w-3xl text-sm text-muted-foreground">{t("tags.intro")}</p>
      <p data-testid="tags-indicative" className="text-sm font-medium">
        {t("tags.indicative")}
      </p>
      <div className="rounded-md border p-3 text-sm">
        <h2 className="font-medium">{t("tags.notProves")}</h2>
        <p className="text-muted-foreground">{t("tags.notProvesText")}</p>
      </div>
      {data.external ? (
        <p className="text-sm">{t("tags.external")}</p>
      ) : (
        <>
          <PatternCard data={data} />
          <DrawingsCard data={data} />
          {data.pattern && (
            <>
              <section
                aria-label={t("tags.counts.title")}
                data-testid="tag-counts"
                className="flex flex-col gap-1 text-sm"
              >
                <h2 className="text-lg font-semibold">{t("tags.counts.title")}</h2>
                <p>{t("tags.counts.drawings", { read: c.drawingsRead, total: c.drawings })}</p>
                <p>
                  {t("tags.counts.pages", {
                    pages: c.pages,
                    text: c.pagesText,
                    ocr: c.pagesOcr,
                    unreadable: c.pagesUnreadable,
                  })}
                </p>
                <p>
                  {t("tags.counts.occurrences", {
                    occurrences: c.occurrences,
                    matched: c.matched,
                    misplaced: c.misplaced,
                    extra: c.extra,
                  })}
                </p>
                <p>
                  {t("tags.counts.equipment", {
                    equipment: c.equipment,
                    found: c.equipmentFound,
                    missing: c.equipmentMissing,
                  })}
                </p>
              </section>
              <ListSection
                testId="tags-missing"
                title="tags.missing.title"
                text="tags.missing.text"
                count={r.missing.length}
              >
                {r.missing.map((m) => (
                  <li key={m.tag} className="flex flex-col gap-1">
                    <span className="font-medium">{m.tag}</span>
                    {m.listings.map((l) => (
                      <ListingLine key={`${l.fragmentId}-${l.source}`} listing={l} data={data} />
                    ))}
                  </li>
                ))}
              </ListSection>
              <ListSection testId="tags-extra" title="tags.extra.title" count={r.extra.length}>
                {r.extra.map((o) => (
                  <OccurrenceLine
                    key={`${o.documentId}-${o.page}-${o.rect.join()}`}
                    occurrence={o}
                  />
                ))}
              </ListSection>
              <ListSection
                testId="tags-misplaced"
                title="tags.misplaced.title"
                count={r.misplaced.length}
              >
                {r.misplaced.map((o) => (
                  <OccurrenceLine
                    key={`${o.documentId}-${o.page}-${o.rect.join()}`}
                    occurrence={o}
                    note={t("tags.misplaced.listedFor", {
                      packages: [...new Set(o.listings.flatMap((l) => l.workPackageIds))]
                        .map((id) => data.workPackages.find((w) => w.id === id)?.code ?? "")
                        .join(", "),
                    })}
                  />
                ))}
              </ListSection>
              <ListSection
                testId="tags-unreadable"
                title="tags.unreadable.title"
                count={r.unreadable.length}
              >
                {r.unreadable.map((p) => (
                  <li key={`${p.documentId}-${p.page}`}>
                    {p.drawing} &middot; {t("tags.page", { page: p.page })} &middot;{" "}
                    {t(`tags.unreadable.reasons.${p.reason as "no_text"}`)}
                  </li>
                ))}
              </ListSection>
            </>
          )}
        </>
      )}
    </section>
  );
}

function ListSection({
  testId,
  title,
  text,
  count,
  children,
}: {
  testId: string;
  title: MessageKey;
  text?: MessageKey;
  count: number;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section aria-label={t(title)} data-testid={testId} className="flex flex-col gap-2 text-sm">
      <h2 className="text-lg font-semibold">
        {t(title)} ({count})
      </h2>
      {text && <p className="text-muted-foreground">{t(text)}</p>}
      {count === 0 ? <p>{t("tags.none")}</p> : <ul className="flex flex-col gap-2">{children}</ul>}
    </section>
  );
}

function OccurrenceLine({ occurrence: o, note }: { occurrence: Placed; note?: string }) {
  const t = useT();
  return (
    <li data-testid={`tag-${o.tag}`} className="flex flex-wrap items-center gap-2">
      <span className="font-medium">{o.tag}</span>
      <span>
        {o.drawing} &middot; {t("tags.page", { page: o.page })}
        {o.confidence !== null && <> &middot; {t("tags.ocr", { confidence: o.confidence })}</>}
        {note && <> &middot; {note}</>}
      </span>
      <SourceButton source={{ documentId: o.documentId, page: o.page, rect: o.rect }} />
    </li>
  );
}

function ListingLine({ listing: l, data }: { listing: Listing; data: Data }) {
  const t = useT();
  const packages = l.workPackageIds.length
    ? l.workPackageIds
        .map((id) => data.workPackages.find((w) => w.id === id)?.code ?? "")
        .join(", ")
    : t("tags.common");
  return (
    <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
      {t(`tags.sources.${l.source}`)} &middot; {l.label}
      {l.page !== null && <> &middot; {t("tags.page", { page: l.page })}</>} &middot; {packages}
      <SourceButton source={{ fragmentId: l.fragmentId, passage: l.passage }} />
    </span>
  );
}

function PatternCard({ data }: { data: Data }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction();
  const { projectId } = Route.useParams();
  const p = data.pattern;
  const [saved, setSaved] = useState(false);
  const example = p ? `${p.prefixes[0]}${p.separators[0]}${"0".repeat(p.digitsMin - 1)}1` : "";
  return (
    <section
      aria-label={t("tags.pattern.title")}
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <h2 className="text-lg font-semibold">{t("tags.pattern.title")}</h2>
      <p data-testid="tag-pattern" className="text-sm">
        {p
          ? t("tags.pattern.current", {
              prefixes: p.prefixes.join(", "),
              separators: p.separators.map((s) => t(separatorLabel(s))).join(", "),
              min: p.digitsMin,
              max: p.digitsMax,
              suffix: p.suffixLetters,
              example,
            })
          : t("tags.pattern.none")}
      </p>
      {data.canSetPattern && (
        <form
          className="grid gap-3 text-sm md:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setSaved(false);
            void act(() =>
              setTagPattern({
                data: {
                  projectId,
                  pattern: {
                    prefixes: String(form.get("prefixes") ?? "")
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                    separators: form
                      .getAll("separators")
                      .map(String) as (typeof SEPARATORS)[number][],
                    digitsMin: Number(form.get("digitsMin")),
                    digitsMax: Number(form.get("digitsMax")),
                    suffixLetters: Number(form.get("suffix")),
                  },
                },
              }),
            ).then((o) => setSaved(o.ok));
          }}
        >
          <div className="flex flex-col gap-1 md:col-span-2">
            <Label htmlFor="tag-prefixes">{t("tags.pattern.prefixes")}</Label>
            <Input
              id="tag-prefixes"
              name="prefixes"
              defaultValue={p?.prefixes.join(", ") ?? ""}
              required
            />
          </div>
          <fieldset className="flex flex-wrap gap-3 md:col-span-2">
            <legend className="mb-1">{t("tags.pattern.separators")}</legend>
            {SEPARATORS.map((s) => (
              <label key={SEPARATOR_NAME[s]} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  name="separators"
                  value={s}
                  defaultChecked={p ? p.separators.includes(s) : s === "-"}
                />
                {t(separatorLabel(s))}
              </label>
            ))}
          </fieldset>
          {(
            [
              ["digitsMin", "tags.pattern.digitsMin", p?.digitsMin ?? 2, 1, 6],
              ["digitsMax", "tags.pattern.digitsMax", p?.digitsMax ?? 3, 1, 6],
              ["suffix", "tags.pattern.suffix", p?.suffixLetters ?? 0, 0, 2],
            ] as const
          ).map(([name, label, value, min, max]) => (
            <div key={name} className="flex flex-col gap-1">
              <Label htmlFor={`tag-${name}`}>{t(label)}</Label>
              <Input
                id={`tag-${name}`}
                name={name}
                type="number"
                min={min}
                max={max}
                defaultValue={value}
              />
            </div>
          ))}
          <div className="md:col-span-2">
            <Button type="submit" disabled={busy}>
              {t("tags.pattern.save")}
            </Button>
          </div>
        </form>
      )}
      {saved && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("tags.pattern.saved")}
        </p>
      )}
      {errorAlert}
    </section>
  );
}

function DrawingsCard({ data }: { data: Data }) {
  const t = useT();
  return (
    <section aria-label={t("tags.drawings.title")} className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("tags.drawings.title")}</h2>
      {data.drawings.length === 0 && <p className="text-sm">{t("tags.drawings.none")}</p>}
      <ul className="flex flex-col gap-3">
        {data.drawings.map((d) => (
          <DrawingLine key={d.documentId} drawing={d} data={data} />
        ))}
      </ul>
    </section>
  );
}

function DrawingLine({ drawing: d, data }: { drawing: Data["drawings"][number]; data: Data }) {
  const t = useT();
  const dateTime = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const { act, busy, errorAlert } = useAction();
  const [ocrAll, setOcrAll] = useState(false);
  const reading = d.reading;
  return (
    <li
      aria-label={d.label}
      data-testid="tag-drawing"
      className="flex flex-col gap-2 rounded-md border p-3 text-sm"
    >
      <span className="font-medium">
        {d.label} &middot; {d.fileName}
      </span>
      <span className="text-muted-foreground">
        {reading
          ? t("tags.drawings.reading", {
              date: dateTime.format(new Date(reading.createdAt)),
              mode: t(`tags.drawings.modes.${reading.mode as "auto"}`),
              pages: reading.pages.length,
              occurrences: reading.occurrences.length,
            })
          : t("tags.drawings.notRead")}
      </span>
      {reading && <FeedbackButton kind="tag_reading" subjectId={reading.id} />}
      {data.canRead && data.pattern && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={busy}
            onClick={() =>
              void act(() =>
                readTags({ data: { documentId: d.documentId, mode: ocrAll ? "ocr" : "auto" } }),
              )
            }
          >
            {busy ? t("tags.drawings.reading_") : t("tags.drawings.read")}
          </Button>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={ocrAll} onChange={(e) => setOcrAll(e.target.checked)} />
            {t("tags.drawings.ocrAll")}
          </label>
        </div>
      )}
      {errorAlert}
    </li>
  );
}
