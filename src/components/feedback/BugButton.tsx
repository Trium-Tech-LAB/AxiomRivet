import { useMatches, useParams } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Bug } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import { reportBugFn } from "@/lib/feedback/feedback";

/**
 * A bug report on the current screen: the screen is the route's identifier (no id of a row), the
 * server adds the application's version.
 */
/** `iconOnly`: the label is read by screen readers and shown as a tooltip only (simple interface). */
export function BugButton({ iconOnly = false }: { iconOnly?: boolean }) {
  const t = useT();
  const report = useServerFn(reportBugFn);
  const id = useId();
  const screen = useMatches().at(-1)?.routeId ?? "/";
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<"sent" | "failed" | null>(null);
  return (
    <aside aria-label={t("bug.title")} className="relative flex items-center gap-2">
      {outcome && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(outcome === "sent" ? "bug.sent" : "bug.failed")}
        </p>
      )}
      <Button
        type="button"
        variant="ghost"
        title={iconOnly ? t("bug.button") : undefined}
        aria-expanded={open}
        onClick={() => {
          setOutcome(null);
          setOpen(!open);
        }}
      >
        <Bug aria-hidden />
        {iconOnly ? <span className="sr-only">{t("bug.button")}</span> : t("bug.button")}
      </Button>
      {open && (
        <form
          className="absolute top-10 right-0 z-30 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-xl border bg-popover p-3 text-sm shadow-lg"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setPending(true);
            try {
              const result = await report({
                data: {
                  ...(projectId && { projectId }),
                  screen,
                  action: String(form.get("action") ?? ""),
                  comment: String(form.get("comment") ?? ""),
                },
              });
              setOutcome(result.ok ? "sent" : "failed");
              if (result.ok) setOpen(false);
            } finally {
              setPending(false);
            }
          }}
        >
          <Label htmlFor={`${id}-action`}>{t("bug.action")}</Label>
          <Input id={`${id}-action`} name="action" maxLength={500} />
          <Label htmlFor={`${id}-comment`}>{t("bug.comment")}</Label>
          <Textarea id={`${id}-comment`} name="comment" required maxLength={4000} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {t("bug.send")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              {t("bug.cancel")}
            </Button>
          </div>
        </form>
      )}
    </aside>
  );
}
