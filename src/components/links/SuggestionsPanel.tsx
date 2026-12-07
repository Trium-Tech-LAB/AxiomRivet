import { Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { type MessageKey, useT } from "@/i18n";
import { createLink, type EntrySuggestions, rejectSuggestion } from "@/lib/links/links";
import type { ProjectRole } from "@/lib/workflow/workflow";

// R22a: the suggested links of one register entry, each with its evidence. A suggestion is
// computed on each read and writes nothing: a person confirms it (create_entry_link) or rejects it.

const WRITERS: ProjectRole[] = ["producer", "change_manager", "checker", "approver"];

export function SuggestionsPanel({
  projectId,
  entryId,
  suggestions,
  roles,
  tags,
}: {
  projectId: string;
  entryId: string;
  suggestions: EntrySuggestions;
  roles: ProjectRole[];
  tags: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const confirm = useServerFn(createLink);
  const reject = useServerFn(rejectSuggestion);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const writer = roles.some((r) => WRITERS.includes(r));
  const run = async (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if (result.ok) await router.invalidate();
      else setError(result.error);
    } finally {
      setPending(false);
    }
  };
  const { tagSource } = suggestions;
  const errorKey = `links.errors.${error}` as MessageKey;

  return (
    <section
      aria-label={t("links.suggestions.title")}
      className="flex flex-col gap-3 text-sm"
      data-testid="link-suggestions"
    >
      <h3 className="font-semibold">{t("links.suggestions.title")}</h3>
      <p className="font-medium" data-testid="suggestions-indicative">
        {t("links.suggestions.indicative")}
      </p>
      <p className="text-muted-foreground">{t("links.suggestions.caution")}</p>
      <p className="flex flex-wrap items-center gap-2" data-testid="tag-source">
        <span>
          {t(`links.suggestions.tags.${tagSource.state}`, {
            withTags: tagSource.withTags,
            drawings: tagSource.drawings,
            read: tagSource.read,
          })}
        </span>
        <Link
          to="/projects/$projectId/links"
          params={{ projectId }}
          search={{ entry: entryId, tags: tags ? "off" : undefined }}
          className="underline"
        >
          {t(tags ? "links.suggestions.tags.switchOff" : "links.suggestions.tags.switchOn")}
        </Link>
      </p>
      {suggestions.suggestions.length === 0 ? (
        <p className="text-muted-foreground">{t("links.suggestions.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {suggestions.suggestions.map((s) => (
            <li
              key={`${s.fromId}-${s.toId}`}
              className="flex flex-col gap-2 rounded-lg border px-3 py-2"
              data-testid="link-suggestion"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span>{t(`links.${s.outgoing ? "kinds" : "inverse"}.${s.kind}`)}</span>
                <span className="font-semibold">
                  <span className="font-mono">{s.other.code}</span> {s.other.title}
                </span>
              </div>
              <ul className="flex flex-col gap-1">
                {s.evidence.map((e) => (
                  <li key={e.key} data-testid="suggestion-evidence">
                    <span className="font-medium">
                      {t(`links.suggestions.sources.${e.source}`)}
                    </span>
                    {" · "}
                    {t("links.suggestions.found", { label: e.label, document: e.foundIn })}
                    {e.found.page !== null &&
                      ` (${t("links.suggestions.page", { page: e.found.page })})`}
                    <blockquote className="border-l-2 pl-2 text-muted-foreground">
                      {e.found.excerpt}
                    </blockquote>
                    {e.basis && (
                      <p className="text-muted-foreground">
                        {t("links.suggestions.basis", {
                          document: e.basisIn ?? "",
                          excerpt: e.basis.excerpt,
                        })}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              {writer && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!hydrated || pending}
                    onClick={() =>
                      run(() =>
                        confirm({
                          data: {
                            fromId: s.fromId,
                            toId: s.toId,
                            kind: s.kind,
                            origin: "suggestion",
                          },
                        }),
                      )
                    }
                  >
                    {t("links.suggestions.confirm")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!hydrated || pending}
                    onClick={() =>
                      run(() =>
                        reject({
                          data: {
                            fromId: s.fromId,
                            toId: s.toId,
                            evidence: s.evidence.map((e) => e.key),
                          },
                        }),
                      )
                    }
                  >
                    {t("links.suggestions.reject")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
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
