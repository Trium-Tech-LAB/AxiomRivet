import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { leaveUnlinkedFn, linkWorkPackageFn } from "@/lib/contract/contract";

export type PendingPiece = {
  documentId: string;
  fileName: string;
  /** Whether this account links or leaves it (administrator or change manager). */
  canDecide: boolean;
  /** Readers null: not known to this account (they are read again at the confirmation). */
  pendingLinks: { workPackageId: string; readers: { id: string; name: string }[] | null }[];
};

/**
 * The work packages imports left unlinked because an external party holding them would read
 * the piece (R11): each is linked only once a person confirms what that party will read, as on
 * the contract screen, or left unlinked. Recorded in the database, so they are asked again after
 * a reload until a person decides.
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
  const leave = useServerFn(leaveUnlinkedFn);
  const [failed, setFailed] = useState(false);
  // The parties read again at a confirmation, when they changed since the import showed them.
  const [shown, setShown] = useState<Map<string, { id: string; name: string }[] | null>>(new Map());
  const rows = pieces.flatMap((p) =>
    p.pendingLinks.map((l) => ({
      ...l,
      readers: shown.get(`${p.documentId}/${l.workPackageId}`) ?? l.readers,
      documentId: p.documentId,
      fileName: p.fileName,
      canDecide: p.canDecide,
    })),
  );
  // What the database lists: a decision reloads the page's data, so the row leaves the list.
  const open = rows;
  if (open.length === 0) return null;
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
              {r.readers?.length === 0
                ? t("specification.pendingLinks.noReader", {
                    file: r.fileName,
                    code: workPackages.find((w) => w.id === r.workPackageId)?.code ?? "",
                  })
                : t("specification.pendingLinks.item", {
                    file: r.fileName,
                    code: workPackages.find((w) => w.id === r.workPackageId)?.code ?? "",
                    parties: r.readers
                      ? r.readers.map((p) => p.name).join(", ")
                      : t("specification.pendingLinks.someone"),
                  })}
            </span>
            {r.canDecide ? (
              <>
                <Button
                  size="sm"
                  onClick={async () => {
                    setFailed(false);
                    const outcome = await link({
                      data: {
                        documentId: r.documentId,
                        workPackageId: r.workPackageId,
                        confirmExternal: true,
                        confirmedParties: (r.readers ?? []).map((p) => p.id),
                      },
                    });
                    if (outcome.ok && "readers" in outcome)
                      setShown((m) =>
                        new Map(m).set(`${r.documentId}/${r.workPackageId}`, outcome.readers),
                      );
                    else if (outcome.ok) await router.invalidate();
                    else setFailed(true);
                  }}
                >
                  {t("contract.exposureConfirm")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    setFailed(false);
                    const outcome = await leave({
                      data: { documentId: r.documentId, workPackageId: r.workPackageId },
                    });
                    if (!outcome.ok) return setFailed(true);
                    await router.invalidate();
                  }}
                >
                  {t("specification.pendingLinks.leave")}
                </Button>
              </>
            ) : (
              <span className="text-muted-foreground">
                {t("specification.pendingLinks.byManager")}
              </span>
            )}
          </div>
        ))}
        <span className="text-muted-foreground">{t("specification.pendingLinks.unlinked")}</span>
        {failed && <span role="alert">{t("specification.pendingLinks.failed")}</span>}
      </AlertDescription>
    </Alert>
  );
}
