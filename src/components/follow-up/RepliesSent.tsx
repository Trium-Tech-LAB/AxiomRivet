import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { recordRepliesSentFn } from "@/lib/follow-up/follow-up";

/**
 * After an export of the replies: the remarks it wrote a validated reply for and that the
 * follow-up still counts as open, proposed as answered. A person confirms once the sheet is
 * sent; the export itself records nothing (audit lot 4).
 */
export function RepliesSent({ commentIds }: { commentIds: string[] }) {
  const t = useT();
  const router = useRouter();
  const record = useServerFn(recordRepliesSentFn);
  const [pending, setPending] = useState(false);
  const [recorded, setRecorded] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  if (commentIds.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="replies-sent">
      {recorded === null ? (
        <>
          <p>{t.plural("followUp.repliesSent.proposal", commentIds.length)}</p>
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setFailed(false);
              try {
                const result = await record({ data: { commentIds } });
                if (!result.ok) return setFailed(true);
                setRecorded(result.recorded);
                await router.invalidate();
              } finally {
                setPending(false);
              }
            }}
          >
            {t.plural("followUp.repliesSent.record", commentIds.length)}
          </Button>
          {failed && <p role="alert">{t("followUp.repliesSent.refused")}</p>}
        </>
      ) : (
        <p role="status">{t.plural("followUp.repliesSent.recorded", recorded)}</p>
      )}
    </div>
  );
}
