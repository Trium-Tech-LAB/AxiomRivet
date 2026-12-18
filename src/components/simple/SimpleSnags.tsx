// The handover snags in the simple interface (docs/UI-SIMPLE.md, "The handover snags"): grouped in
// the order the work goes, those still on us by work package with the late ones first, those
// waiting for the project manager's answer, then the accepted and the absent ones folded. Each
// snag is the complete screen's own card and acts; the latest list and the write back of its
// states close the page. Importing a list and the filters stay on the complete screen.
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { ListPanel, SnagCard, type SnagsLoaded } from "@/components/snags/SnagParts";
import { ScreenTour } from "@/components/tour/Tour";
import { useT } from "@/i18n";
import type { SnagRow } from "@/lib/snags/snags.server";
import { awaitingAnswer, overdue, toClear } from "@/lib/snags/state";

const GROUPS = ["toClear", "awaitingAnswer", "accepted", "absent"] as const;
type Group = (typeof GROUPS)[number];

const tourOf: Record<Group, string> = {
  toClear: "snagToClear",
  awaitingAnswer: "snagAwaitingAnswer",
  accepted: "snagAccepted",
  absent: "snagAbsent",
};

/** The snags of a group, in the order they are worked: the late ones, then by due date. */
export function snagsOf(rows: SnagRow[], group: Group, today: string) {
  const inGroup = rows.filter((s) =>
    group === "toClear"
      ? toClear(s)
      : group === "awaitingAnswer"
        ? awaitingAnswer(s)
        : group === "accepted"
          ? s.inLatestList && s.state === "accepted"
          : !s.inLatestList,
  );
  return inGroup.sort(
    (a, b) =>
      Number(overdue(b, today)) - Number(overdue(a, today)) ||
      (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
      a.reference.localeCompare(b.reference),
  );
}

function SnagGroup({
  group,
  count,
  children,
}: {
  group: Group;
  count: number;
  children: ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  const title = t.plural(`simple.snags.groups.${group}.title`, count);
  const detail = t(`simple.snags.groups.${group}.detail`);
  // What needs nothing more stays folded.
  if (group === "accepted" || group === "absent")
    return (
      <details
        className="flex flex-col gap-4"
        data-tour={tourOf[group]}
        data-testid={`simple-snags-${group}`}
      >
        <summary className="cursor-pointer text-xl font-semibold">{title}</summary>
        <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
        <div className="mt-4 flex flex-col gap-4">{children}</div>
      </details>
    );
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4"
      data-tour={tourOf[group]}
      data-testid={`simple-snags-${group}`}
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={titleId} className="text-xl font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      {children}
    </section>
  );
}

/** The snags still on us, one block per work package, the package with a late snag first. */
function ByPackage({ snags, loaded }: { snags: SnagRow[]; loaded: SnagsLoaded }) {
  const t = useT();
  const keys = [...new Set(snags.map((s) => s.workPackageId ?? ""))];
  return keys.map((key) => {
    const pkg = loaded.packages.find((w) => w.id === key);
    const mine = snags.filter((s) => (s.workPackageId ?? "") === key);
    return (
      <div key={key || "none"} className="flex flex-col gap-3" data-testid="simple-snags-package">
        <h3 className="text-base font-semibold">
          {pkg ? `${pkg.code} ${pkg.name}` : t("simple.snags.noPackage")}
        </h3>
        {mine.map((s) => (
          <SnagCard key={s.id} snag={s} loaded={loaded} />
        ))}
      </div>
    );
  });
}

export function SimpleSnags({ projectId, loaded }: { projectId: string; loaded: SnagsLoaded }) {
  const t = useT();
  const { rows, internal, today } = loaded;
  return (
    <section
      className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
      data-testid="simple-snags"
    >
      <ScreenTour screen="snags" />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("snags.title")}</h1>
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.snags.intro")}</p>
      </div>
      {!internal || rows.length === 0 ? (
        <p className="text-[0.9375rem] text-muted-foreground" data-testid="simple-snags-empty">
          {internal && loaded.canImport ? t("simple.snags.importOnFull") : t("snags.empty")}
        </p>
      ) : (
        GROUPS.map((g) => {
          const list = snagsOf(rows, g, today);
          if (list.length === 0) return null;
          return (
            <SnagGroup key={g} group={g} count={list.length}>
              {g === "toClear" ? (
                <ByPackage snags={list} loaded={loaded} />
              ) : (
                list.map((s) => <SnagCard key={s.id} snag={s} loaded={loaded} />)
              )}
            </SnagGroup>
          );
        })
      )}
      {internal && loaded.list && <ListPanel loaded={loaded} />}
      <Link
        to="/projects/$projectId/snags"
        params={{ projectId }}
        search={{ full: true }}
        className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="snagFull"
      >
        {t("simple.snags.openFull")}
      </Link>
    </section>
  );
}
