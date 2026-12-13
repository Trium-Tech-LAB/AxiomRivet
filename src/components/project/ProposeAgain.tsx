import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { type Again, proposeAgainFn } from "@/lib/intake/reproposal";
import type { ProposeAgainResult, ProposeAgainTarget } from "@/lib/intake/reproposal.server";

/**
 * Proposes again, with what was learned since, the files of a target nothing classified or that
 * people confirmed as `other` (R134). The proposals show beside the files; nothing changes until a
 * person confirms.
 */
export function ProposeAgain({
  projectId,
  target,
  label,
}: {
  projectId: string;
  target: ProposeAgainTarget;
  label: string;
}) {
  const t = useT();
  const router = useRouter();
  const run = useServerFn(proposeAgainFn);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ProposeAgainResult | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="propose-again">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          try {
            setResult(await run({ data: { projectId, target } }));
            await router.invalidate();
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? t("intake.again.busy") : label}
      </Button>
      {result && (
        <span role="status" className="text-muted-foreground">
          {result.ok
            ? t("intake.again.done", {
                proposed: result.proposed,
                classified: result.classified,
                unread: result.unread,
                left: result.left,
              })
            : t("intake.again.forbidden")}
        </span>
      )}
    </div>
  );
}

/** Where a proposal made again comes from, and whether it is indicative. */
export function AgainOrigin({ again }: { again: Again }) {
  const t = useT();
  return (
    <span className="text-xs text-muted-foreground" data-testid="again-origin">
      {again.kind && again.origin
        ? t("intake.again.origin", {
            origin: t(`classificationSettings.origins.${again.origin}`),
          })
        : t("intake.again.nothing")}
      {again.indicative && <> · {t("validation.featureIndicative")}</>}
    </span>
  );
}
