import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Refusal } from "@/components/register/RegisterParts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { useT } from "@/i18n";
import { getReviewers, keepReviewer } from "@/lib/reviewers/manage";
import { REVIEWER_KINDS, type Reviewer, type ReviewerKind } from "@/lib/reviewers/reviewers";
import { selectClass } from "@/lib/utils";

// R99: the project's reviewers, a list a person keeps: a label, a kind, and whether every index
// deposited from now on awaits the reviewer's return (R95). The tool gives no reviewer's opinion
// more weight than another's and says nothing of what one binds.
export const Route = createFileRoute("/_app/projects/$projectId_/reviewers")({
  loader: ({ params }) => getReviewers({ data: { projectId: params.projectId } }),
  component: ReviewersPage,
});

type Draft = { label: string; kind: ReviewerKind; expected: boolean };

function ReviewerForm({
  projectId,
  reviewer,
  onDone,
}: {
  projectId: string;
  reviewer: Reviewer | null;
  onDone?: () => void;
}) {
  const t = useT();
  const id = useId();
  const keep = useServerFn(keepReviewer);
  const { run, error, busy } = useAction();
  const [draft, setDraft] = useState<Draft>({
    label: reviewer?.label ?? "",
    kind: reviewer?.kind ?? "project_manager",
    expected: reviewer?.expected ?? false,
  });
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const ok = await run(() =>
          keep({
            data: {
              projectId,
              reviewerId: reviewer?.id ?? null,
              ...draft,
              withdrawn: false,
            },
          }),
        );
        if (ok) {
          if (!reviewer) setDraft({ label: "", kind: "project_manager", expected: false });
          onDone?.();
        }
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-label`}>{t("reviewers.label")}</Label>
        <Input
          id={`${id}-label`}
          className="w-56"
          required
          maxLength={100}
          value={draft.label}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-kind`}>{t("reviewers.kind")}</Label>
        <select
          id={`${id}-kind`}
          className={selectClass}
          value={draft.kind}
          onChange={(e) => setDraft({ ...draft, kind: e.target.value as ReviewerKind })}
        >
          {REVIEWER_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`reviewers.kinds.${k}`)}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={draft.expected}
          onChange={(e) => setDraft({ ...draft, expected: e.target.checked })}
        />
        {t("reviewers.expected")}
      </label>
      <Button type="submit" variant="outline" disabled={busy}>
        {reviewer ? t("reviewers.save") : t("reviewers.add")}
      </Button>
      <Refusal error={error} />
    </form>
  );
}

function ReviewerLine({
  projectId,
  reviewer: r,
  keeps,
}: {
  projectId: string;
  reviewer: Reviewer;
  keeps: boolean;
}) {
  const t = useT();
  const keep = useServerFn(keepReviewer);
  const { run, error, busy } = useAction();
  const [editing, setEditing] = useState(false);
  return (
    <li className="flex flex-col gap-2 px-3 py-2" data-testid="reviewer">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-medium">{r.label}</span>
        <Badge variant="outline">{t(`reviewers.kinds.${r.kind}`)}</Badge>
        {r.expected && <Badge variant="secondary">{t("reviewers.expectedBadge")}</Badge>}
        {r.withdrawn && <Badge variant="secondary">{t("reviewers.withdrawnBadge")}</Badge>}
        {keeps && !r.withdrawn && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setEditing(!editing)}>
              {t("reviewers.edit")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                run(() =>
                  keep({
                    data: {
                      projectId,
                      reviewerId: r.id,
                      label: r.label,
                      kind: r.kind,
                      expected: false,
                      withdrawn: true,
                    },
                  }),
                )
              }
            >
              {t("reviewers.withdraw")}
            </Button>
          </>
        )}
        {keeps && r.withdrawn && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              run(() =>
                keep({
                  data: {
                    projectId,
                    reviewerId: r.id,
                    label: r.label,
                    kind: r.kind,
                    expected: false,
                    withdrawn: false,
                  },
                }),
              )
            }
          >
            {t("reviewers.restore")}
          </Button>
        )}
      </div>
      {editing && (
        <ReviewerForm projectId={projectId} reviewer={r} onDone={() => setEditing(false)} />
      )}
      <Refusal error={error} />
    </li>
  );
}

function ReviewersPage() {
  const t = useT();
  const { projectId } = Route.useParams();
  const { reviewers, keeps, internal } = Route.useLoaderData();
  if (!internal)
    return (
      <section className="max-w-4xl px-5 pt-2 pb-10">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("reviewers.title")}
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">{t("reviewers.forbidden")}</p>
      </section>
    );
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-col gap-1">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
          {t("reviewers.title")}
        </h1>
        <p className="max-w-[75ch] text-sm text-muted-foreground">{t("reviewers.intro")}</p>
      </div>
      {keeps && <ReviewerForm projectId={projectId} reviewer={null} />}
      {reviewers.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("reviewers.empty")}</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm" aria-label={t("reviewers.title")}>
          {reviewers.map((r) => (
            <ReviewerLine key={r.id} projectId={projectId} reviewer={r} keeps={keeps} />
          ))}
        </ul>
      )}
    </section>
  );
}
