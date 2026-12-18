import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale, useT } from "@/i18n";
import { getSimilarReplies, type LibraryReply } from "@/lib/library/library";

/**
 * R47: validated replies to similar remarks, from this project and the others the caller reads,
 * found without a model. A reply is copied as the starting point of this one, then edited and
 * validated as usual.
 */
export function Library({
  commentId,
  projectId,
  onUse,
}: {
  commentId: string;
  projectId: string;
  onUse: (reply: LibraryReply) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
  const load = useServerFn(getSimilarReplies);
  const [replies, setReplies] = useState<LibraryReply[] | null>(null);
  useEffect(() => {
    let live = true;
    load({ data: { commentId } })
      .then((r) => live && setReplies(r))
      .catch(() => live && setReplies([]));
    return () => {
      live = false;
    };
  }, [commentId, load]);
  if (!replies || replies.length === 0) return null;
  return (
    <section aria-labelledby="library-title" className="mt-6 flex flex-col gap-2 text-sm">
      <h3 id="library-title" className="font-medium">
        {t("library.title")}
      </h3>
      <p className="text-xs text-muted-foreground">{t("library.explain")}</p>
      <ul className="flex flex-col gap-2">
        {replies.map((r) => (
          <li
            key={r.commentId}
            className="flex flex-col gap-1 rounded border px-3 py-2"
            data-testid="library-reply"
          >
            <p className="text-xs text-muted-foreground">
              {r.projectId === projectId ? t("library.thisProject") : r.projectName} ·{" "}
              {date(r.decidedAt)}
              {r.theme && ` · ${t("library.theme", { name: r.theme })}`}
            </p>
            <p className="italic">{r.remark}</p>
            <p>{r.reply}</p>
            <div>
              <Button type="button" size="sm" variant="outline" onClick={() => onUse(r)}>
                {t("library.use")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
