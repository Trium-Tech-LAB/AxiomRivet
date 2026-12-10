import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n";
import { sendFeedbackFn, sendItemFeedbackFn } from "@/lib/feedback/feedback";
import {
  type COMPUTED_KINDS,
  FEEDBACK_CATEGORIES,
  type FIRE_DETECTION_LISTS,
  type LOAD_LISTS,
  type POINTS_LISTS,
  type RESULT_KINDS,
  type SMOKE_LISTS,
  type SPRINKLER_LISTS,
} from "@/lib/feedback/values";

type Stored = Exclude<(typeof RESULT_KINDS)[number], (typeof COMPUTED_KINDS)[number]>;

/** A value computed when read: the row it is computed from and which value it is. */
export type ComputedSubject =
  | {
      kind: "duration_value";
      anchorId: string;
      locator: { duration: string; kind: string; work_package_id: string | null };
    }
  | {
      kind: "smoke_reconciliation_item" | "lighting_reconciliation_item";
      anchorId: string;
      locator: { list: (typeof SMOKE_LISTS)[number]; tag: string | null; zone_id: string | null };
    }
  | {
      kind: "fire_detection_reconciliation_item";
      anchorId: string;
      locator: {
        list: (typeof FIRE_DETECTION_LISTS)[number];
        tag: string | null;
        zone_id: string | null;
      };
    }
  | {
      kind: "sprinkler_reconciliation_item";
      anchorId: string;
      locator: {
        list: (typeof SPRINKLER_LISTS)[number];
        tag: string | null;
        zone_id: string | null;
      };
    }
  | {
      kind: "load_reconciliation_item";
      anchorId: string;
      locator: { list: (typeof LOAD_LISTS)[number]; tag: string | null; zone_id: string | null };
    }
  | {
      kind: "points_reconciliation_item";
      anchorId: string;
      locator: { list: (typeof POINTS_LISTS)[number]; tag: string | null; zone_id: null };
    };

/** Wrong, missed or unclear, with an optional comment, on one result. */
export function FeedbackButton(
  props: { kind: Stored; subjectId: string } | { computed: ComputedSubject },
) {
  const t = useT();
  const sendStored = useServerFn(sendFeedbackFn);
  const sendComputed = useServerFn(sendItemFeedbackFn);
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
              const category = String(form.get("category")) as (typeof FEEDBACK_CATEGORIES)[number];
              const comment = String(form.get("comment") ?? "");
              const result =
                "computed" in props
                  ? await sendComputed({ data: { ...props.computed, category, comment } })
                  : await sendStored({
                      data: { kind: props.kind, subjectId: props.subjectId, category, comment },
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
