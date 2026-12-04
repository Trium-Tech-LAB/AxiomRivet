import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import { sendFeedbackFn } from "@/lib/feedback/feedback";
import { FEEDBACK_CATEGORIES, type RESULT_KINDS } from "@/lib/feedback/values";

/** Wrong, missed or unclear, with an optional comment, on one result. */
export function FeedbackButton({
  kind,
  subjectId,
}: {
  kind: (typeof RESULT_KINDS)[number];
  subjectId: string;
}) {
  const t = useT();
  const send = useServerFn(sendFeedbackFn);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<"sent" | "failed" | null>(null);
  return (
    <div className="flex flex-col gap-2 text-sm">
      {outcome && (
        <p role="status" className="text-muted-foreground">
          {t(outcome === "sent" ? "feedback.sent" : "feedback.failed")}
        </p>
      )}
      {!open ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setOutcome(null);
              setOpen(true);
            }}
          >
            {t("feedback.button")}
          </Button>
        </div>
      ) : (
        <form
          aria-label={t("feedback.title")}
          className="flex flex-col gap-2 rounded-md border p-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setPending(true);
            try {
              const result = await send({
                data: {
                  kind,
                  subjectId,
                  category: String(form.get("category")) as (typeof FEEDBACK_CATEGORIES)[number],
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
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 font-medium">{t("feedback.category")}</legend>
            {FEEDBACK_CATEGORIES.map((category) => (
              <label key={category} className="flex items-center gap-1">
                <input type="radio" name="category" value={category} required />
                {t(`feedback.categories.${category}`)}
              </label>
            ))}
          </fieldset>
          <Label htmlFor={`${id}-comment`}>{t("feedback.comment")}</Label>
          <Textarea id={`${id}-comment`} name="comment" maxLength={4000} />
          <p className="text-xs text-muted-foreground">{t("feedback.commentHint")}</p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {t("feedback.send")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              {t("feedback.cancel")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
