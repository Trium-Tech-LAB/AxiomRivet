import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { linkWorkPackageFn } from "@/lib/contract/contract";

export type PendingPiece = {
  documentId: string;
  fileName: string;
  pendingLinks: { workPackageId: string; readers: string[] }[];
};

/**
 * The work packages an import left unlinked because an external party holding them would read
 * the piece (R11): each is linked only once a person confirms what that party will read, as on
 * the contract screen, or left unlinked.
 */
export function PendingLinks({
  pieces,
  workPackages,
}: {
  pieces: PendingPiece[];
  workPackages: { id: string; code: string }[];
}) {
  const t = useT();
  const router = useRouter();
  const link = useServerFn(linkWorkPackageFn);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const rows = pieces.flatMap((p) =>
    p.pendingLinks.map((l) => ({ ...l, documentId: p.documentId, fileName: p.fileName })),
  );
  const open = rows.filter((r) => !done.has(`${r.documentId}/${r.workPackageId}`));
  if (open.length === 0) return null;
  const close = (r: (typeof rows)[number]) =>
    setDone((d) => new Set(d).add(`${r.documentId}/${r.workPackageId}`));
  return (
    <Alert data-testid="pending-links">
      <AlertDescription className="flex flex-col gap-2">
        <span className="font-medium">{t("specification.pendingLinks.title")}</span>
        {open.map((r) => (
          <div
            key={`${r.documentId}/${r.workPackageId}`}
            className="flex flex-wrap items-center gap-2"
          >
            <span>
              {t("specification.pendingLinks.item", {
                file: r.fileName,
                code: workPackages.find((w) => w.id === r.workPackageId)?.code ?? "",
                parties:
                  r.readers.length > 0
                    ? r.readers.join(", ")
                    : t("specification.pendingLinks.someone"),
              })}
            </span>
            <Button
              size="sm"
              onClick={async () => {
                setFailed(false);
                const outcome = await link({
                  data: {
                    documentId: r.documentId,
                    workPackageId: r.workPackageId,
                    confirmExternal: true,
                  },
                });
                if (outcome.ok) {
                  close(r);
                  await router.invalidate();
                } else setFailed(true);
              }}
            >
              {t("contract.exposureConfirm")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => close(r)}>
              {t("specification.pendingLinks.leave")}
            </Button>
          </div>
        ))}
        {failed && <span role="alert">{t("specification.pendingLinks.failed")}</span>}
      </AlertDescription>
    </Alert>
  );
}
