import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useLocale, useT } from "@/i18n";
import { clearFlag, createLink, type EntryLinks, withdrawLink } from "@/lib/links/links";
import { LINK_KINDS, type LinkKind } from "@/lib/links/templates";
import type { ProjectRole } from "@/lib/workflow/workflow";

// R12a: the links in force of one register entry, its open flags and the links its template
// proposes. Every write is a person's act; the panel changes nothing of a linked document.

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";
const WRITERS: ProjectRole[] = ["producer", "change_manager", "checker", "approver"];

function useAction() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      await router.invalidate();
      return true;
    } finally {
      setPending(false);
    }
  };
  return { run, error, pending };
}

export function LinksPanel({
  projectId,
  links,
  roles,
}: {
  projectId: string;
  links: EntryLinks;
  roles: ProjectRole[];
}) {
  const t = useT();
  const id = useId();
  const date = new Intl.DateTimeFormat(useLocale(), { dateStyle: "short" });
  const add = useServerFn(createLink);
  const withdraw = useServerFn(withdrawLink);
  const clear = useServerFn(clearFlag);
  const { run, error, pending } = useAction();
  const [target, setTarget] = useState("");
  const [kind, setKind] = useState<LinkKind>("sizes");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const { entry } = links;
  if (!entry) return null;
  const writer = roles.some((r) => WRITERS.includes(r));
  const errorKey = `links.errors.${error}` as MessageKey;

  return (
    <section
      aria-label={t("links.panel")}
      className="flex flex-col gap-4 text-sm"
      data-testid="links-panel"
    >
      <h3 className="font-semibold">{t("links.panel")}</h3>
      <p className="text-muted-foreground">{t("links.caution")}</p>

      <div className="flex flex-col gap-2">
        <h4 className="font-medium">{t("links.flags")}</h4>
        {links.flags.length === 0 ? (
          <p className="text-muted-foreground">{t("links.noFlags")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {links.flags.map((f) => (
              <li
                key={f.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
                data-testid="entry-flag"
              >
                <span>
                  {t("links.flag", {
                    code: f.sourceCode,
                    index: f.index,
                    kind: t(`links.kinds.${f.kind}`),
                  })}
                </span>
                <span className="text-muted-foreground">{date.format(new Date(f.at))}</span>
                {writer &&
                  (["checked", "new_index_started"] as const).map((outcome) => (
                    <Button
                      key={outcome}
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() => run(() => clear({ data: { flagId: f.id, outcome } }))}
                    >
                      {t(`links.outcomes.${outcome}`)}
                    </Button>
                  ))}
              </li>
            ))}
          </ul>
        )}
      </div>

      {links.links.length === 0 ? (
        <p className="text-muted-foreground">{t("links.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {links.links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2" data-testid="entry-link">
              <span>{t(`links.${l.outgoing ? "kinds" : "inverse"}.${l.kind}`)}</span>
              <Link
                to="/projects/$projectId/register"
                params={{ projectId }}
                search={{ entry: l.other.id }}
                className="font-semibold hover:underline"
              >
                <span className="font-mono">{l.other.code}</span> {l.other.title}
              </Link>
              <span className="text-muted-foreground">
                {t("links.added", {
                  origin: t(`links.origins.${l.origin}`),
                  date: date.format(new Date(l.at)),
                })}
              </span>
              {writer && (
                <form
                  className="flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(() =>
                      withdraw({ data: { linkId: l.id, reason: reasons[l.id] ?? "" } }),
                    );
                  }}
                >
                  <Input
                    aria-label={t("links.withdrawReason")}
                    placeholder={t("links.withdrawReason")}
                    className="h-8 w-48"
                    required
                    value={reasons[l.id] ?? ""}
                    onChange={(e) => setReasons({ ...reasons, [l.id]: e.target.value })}
                  />
                  <Button size="sm" variant="ghost" disabled={pending}>
                    {t("links.withdraw")}
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}

      {writer && links.proposals.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="font-medium">{t("links.proposals")}</h4>
          <ul className="flex flex-col gap-2">
            {links.proposals.map((p) => (
              <li
                key={`${p.toId}-${p.kind}`}
                className="flex flex-wrap items-center gap-2"
                data-testid="link-proposal"
              >
                <span>{t(`links.kinds.${p.kind}`)}</span>
                <span>
                  <span className="font-mono">{p.code}</span> {p.title}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => run(() => add({ data: { ...p, origin: "template" } }))}
                >
                  {t("links.confirm")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {writer && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              add({ data: { fromId: entry.id, toId: target, kind, origin: "manual" } }),
            );
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-kind`}>{t("links.kind")}</Label>
            <select
              id={`${id}-kind`}
              className={selectClass}
              value={kind}
              onChange={(e) => setKind(e.target.value as LinkKind)}
            >
              {LINK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`links.kinds.${k}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-target`}>{t("links.target")}</Label>
            <select
              id={`${id}-target`}
              className={selectClass}
              required
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="" />
              {links.entries
                .filter((e) => e.id !== entry.id)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.code} · {e.title}
                  </option>
                ))}
            </select>
          </div>
          <Button variant="outline" disabled={pending}>
            {t("links.submit")}
          </Button>
        </form>
      )}

      {error && (
        <Alert variant="destructive" role="status">
          <AlertDescription>
            {t(errorKey) === errorKey ? t("links.errors.invalid") : t(errorKey)}
          </AlertDescription>
        </Alert>
      )}
    </section>
  );
}
