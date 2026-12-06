import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  assignThemeFn,
  createChecklistItemFn,
  getRecurring,
  renameThemeFn,
  setChecklistItemActiveFn,
  setProjectManagerFn,
  unassignThemeFn,
} from "@/lib/recurring/recurring";

export const Route = createFileRoute("/_app/recurring")({
  loader: () => getRecurring({ data: {} }),
  component: RecurringPage,
});

type Loaded = Extract<Awaited<ReturnType<typeof getRecurring>>, { internal: true }>;
type Refusal = "forbidden" | "refused" | "invalid" | "wrongStep";
const select = "h-9 rounded-md border bg-background px-2 text-sm";

/** Runs a server action, shows its refusal, reloads the page data on success. */
function useAction() {
  const router = useRouter();
  const t = useT();
  const hydrated = useHydrated();
  const [error, setError] = useState<Refusal | null>(null);
  const [pending, setPending] = useState(false);
  const act = async (call: () => Promise<{ ok: true } | { ok: false; error: Refusal }>) => {
    setPending(true);
    setError(null);
    try {
      const outcome = await call();
      if (!outcome.ok) setError(outcome.error);
      else await router.invalidate();
      return outcome.ok;
    } finally {
      setPending(false);
    }
  };
  const errorAlert = error && (
    <Alert variant="destructive">
      <AlertDescription>{t(`recurring.errors.${error}`)}</AlertDescription>
    </Alert>
  );
  return { act, busy: pending || !hydrated, errorAlert };
}

function RecurringPage() {
  const t = useT();
  const data = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-6 px-6 pt-2 pb-10">
      <div className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("recurring.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("recurring.intro")}</p>
      </div>
      {!data.internal ? (
        <p className="text-sm text-muted-foreground">{t("recurring.notInternal")}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {t(`recurring.vectors.${data.vectors}`)}
            {data.truncated && ` ${t("recurring.truncated", { count: data.maxRemarks })}`}
          </p>
          <Themes data={data} />
          <Proposals data={data} />
          <Additions data={data} />
          <Checklist data={data} />
          <Managers data={data} />
        </>
      )}
    </section>
  );
}

function Themes({ data }: { data: Loaded }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("recurring.themes.heading")}</h2>
      {data.themes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("recurring.themes.none")}</p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="themes">
          {data.themes.map((theme) => (
            <ThemeRow key={theme.id} theme={theme} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ThemeRow({ theme }: { theme: Loaded["themes"][number] }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction();
  const [name, setName] = useState(theme.name);
  const [item, setItem] = useState("");
  const [trade, setTrade] = useState<"" | "hvac" | "smoke_control">("");
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3 text-sm" data-testid="theme">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{theme.name}</h3>
        <span className="text-xs text-muted-foreground">
          {t("recurring.themes.counts", {
            occurrences: theme.occurrences,
            deliverables: theme.deliverables,
            projects: theme.projects,
          })}
        </span>
      </div>
      <ul className="list-disc pl-5 text-xs text-muted-foreground">
        {theme.sample.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      {theme.members.length > 0 && (
        <details className="text-xs" data-testid="theme-members">
          <summary className="cursor-pointer">
            {t("recurring.themes.members", { count: theme.members.length })}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {theme.members.map((m) => (
              <li key={m.commentId} className="flex items-start justify-between gap-2">
                <span className="text-muted-foreground">{m.text}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 shrink-0 px-2"
                  disabled={busy}
                  onClick={() =>
                    void act(() => unassignThemeFn({ data: { commentIds: [m.commentId] } }))
                  }
                >
                  {t("recurring.themes.takeOut")}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <div>
          <p className="font-medium">{t("recurring.themes.perTrade")}</p>
          <ul>
            {theme.perTrade.map((p) => (
              <li key={p.key ?? "none"}>
                {p.key ? t(`trades.${p.key}` as never) : t("recurring.themes.noTrade")}:{" "}
                {p.deliverables}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="font-medium">{t("recurring.themes.perManager")}</p>
          <ul data-testid="per-manager">
            {theme.perManager.map((p) => (
              <li key={p.key ?? "none"}>
                {p.key ?? t("recurring.themes.noManager")}: {p.deliverables}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => renameThemeFn({ data: { themeId: theme.id, name } }));
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-name`}>{t("recurring.themes.name")}</Label>
          <Input
            id={`${id}-name`}
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button size="sm" variant="outline" type="submit" disabled={busy}>
          {t("recurring.themes.rename")}
        </Button>
      </form>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await act(() =>
              createChecklistItemFn({
                data: { themeId: theme.id, text: item, trade: trade || null, entryKind: null },
              }),
            )
          )
            setItem("");
        }}
      >
        <div className="flex min-w-72 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-item`}>{t("recurring.checklist.text")}</Label>
          <Input
            id={`${id}-item`}
            value={item}
            maxLength={500}
            onChange={(e) => setItem(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-trade`}>{t("recurring.checklist.trade")}</Label>
          <select
            id={`${id}-trade`}
            className={select}
            value={trade}
            onChange={(e) => setTrade(e.target.value as typeof trade)}
          >
            <option value="">{t("recurring.checklist.all")}</option>
            <option value="hvac">{t("trades.hvac" as never)}</option>
            <option value="smoke_control">{t("trades.smoke_control" as never)}</option>
          </select>
        </div>
        <Button size="sm" type="submit" disabled={busy || item.trim() === ""}>
          {t("recurring.themes.toChecklist")}
        </Button>
      </form>
      {errorAlert}
    </li>
  );
}

function Proposals({ data }: { data: Loaded }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("recurring.proposals.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("recurring.proposals.explain")}</p>
      {data.proposals.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("recurring.proposals.none")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.proposals.map((p) => (
            <ProposalRow key={p.units.map((u) => u.id).join()} proposal={p} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ProposalRow({ proposal }: { proposal: Loaded["proposals"][number] }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction();
  const [name, setName] = useState("");
  const [left, setLeft] = useState<Set<string>>(new Set());
  const kept = proposal.units.filter((u) => !left.has(u.id));
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3 text-sm" data-testid="proposal">
      <p className="text-xs text-muted-foreground">
        {t("recurring.proposals.spans", {
          deliverables: proposal.deliverables,
          projects: proposal.projects,
        })}
      </p>
      <ul className="flex flex-col gap-1">
        {proposal.units.map((u) => (
          <li key={u.id} className="flex items-start gap-2">
            <input
              type="checkbox"
              id={`${id}-${u.id}`}
              checked={!left.has(u.id)}
              aria-label={t("recurring.proposals.remark")}
              onChange={(e) => {
                const next = new Set(left);
                if (e.target.checked) next.delete(u.id);
                else next.add(u.id);
                setLeft(next);
              }}
            />
            <label htmlFor={`${id}-${u.id}`} className="flex flex-col">
              <span className="whitespace-pre-wrap">{u.text}</span>
              <span className="text-xs text-muted-foreground">
                {u.project}
                {u.occurrences > 1 &&
                  ` · ${t("recurring.proposals.occurrences", { count: u.occurrences })}`}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() =>
            assignThemeFn({
              data: { themeId: null, name, commentIds: kept.flatMap((u) => u.commentIds) },
            }),
          );
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-name`}>{t("recurring.proposals.name")}</Label>
          <Input
            id={`${id}-name`}
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button size="sm" type="submit" disabled={busy || name.trim() === "" || kept.length < 2}>
          {t("recurring.proposals.confirm")}
        </Button>
      </form>
      {errorAlert}
    </li>
  );
}

function Additions({ data }: { data: Loaded }) {
  const t = useT();
  if (data.additions.length === 0 && data.themes.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("recurring.additions.heading")}</h2>
      {data.additions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("recurring.additions.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.additions.map((a) => (
            <AdditionRow key={a.unit.id} addition={a} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AdditionRow({ addition }: { addition: Loaded["additions"][number] }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction();
  return (
    <li className="flex flex-col gap-1 rounded-md border p-2 text-sm" data-testid="addition">
      <span className="whitespace-pre-wrap">{addition.unit.text}</span>
      <span className="text-xs text-muted-foreground">{addition.unit.project}</span>
      <div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void act(() =>
              assignThemeFn({
                data: {
                  themeId: addition.themeId,
                  name: null,
                  commentIds: addition.unit.commentIds,
                },
              }),
            )
          }
        >
          {t("recurring.additions.add", { theme: addition.themeName })}
        </Button>
      </div>
      {errorAlert}
    </li>
  );
}

function Checklist({ data }: { data: Loaded }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("recurring.checklist.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("recurring.checklist.explain")}</p>
      {data.checklist.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("recurring.checklist.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="checklist">
          {data.checklist.map((item) => (
            <ChecklistRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ChecklistRow({ item }: { item: Loaded["checklist"][number] }) {
  const t = useT();
  const { act, busy, errorAlert } = useAction();
  return (
    <li className="flex flex-col gap-1 rounded-md border p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>{item.text}</span>
        {item.trade && <Badge variant="outline">{t(`trades.${item.trade}` as never)}</Badge>}
        {!item.active && <Badge variant="secondary">{t("recurring.checklist.retired")}</Badge>}
        {item.canRetire && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              void act(() =>
                setChecklistItemActiveFn({ data: { itemId: item.id, active: !item.active } }),
              )
            }
          >
            {item.active ? t("recurring.checklist.retire") : t("recurring.checklist.restore")}
          </Button>
        )}
      </div>
      {item.themeName && (
        <span className="text-xs text-muted-foreground">
          {t("recurring.checklist.fromTheme", { theme: item.themeName })}
        </span>
      )}
      {errorAlert}
    </li>
  );
}

function Managers({ data }: { data: Loaded }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("recurring.managers.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("recurring.managers.explain")}</p>
      <ul className="flex flex-col gap-2">
        {data.projectManagers.map((p) => (
          <ManagerRow key={p.projectId} row={p} />
        ))}
      </ul>
    </div>
  );
}

function ManagerRow({ row }: { row: Loaded["projectManagers"][number] }) {
  const t = useT();
  const id = useId();
  const { act, busy, errorAlert } = useAction();
  const [label, setLabel] = useState(row.label ?? "");
  return (
    <li className="flex flex-col gap-1 text-sm">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => setProjectManagerFn({ data: { projectId: row.projectId, label } }));
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-pm`}>
            {t("recurring.managers.label", { project: row.project })}
          </Label>
          <Input
            id={`${id}-pm`}
            value={label}
            placeholder={t("recurring.managers.notSet")}
            maxLength={200}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <Button size="sm" variant="outline" type="submit" disabled={busy || label.trim() === ""}>
          {t("recurring.managers.save")}
        </Button>
      </form>
      {errorAlert}
    </li>
  );
}
