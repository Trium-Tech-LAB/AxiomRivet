import { useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useDateFormat, useT } from "@/i18n";
import type { FormFinding } from "@/lib/deposit-check/check";
import {
  type exportTransmittalSlip as ExportFn,
  exportTransmittalSlip,
  getDepositedIndices,
} from "@/lib/deposit-check/deposit-check";
import type { DepositedIndex, FormCheck } from "@/lib/deposit-check/deposit-check.server";

// R102: the form of an index's files against the register (listed, never a refusal), and the
// transmittal slip of the indices a person selects (a file the person sends; the tool sends
// nothing).

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Indices on one slip, at most: the server refuses more. */
const MAX_SLIP = 500;

export function FormCheckList({ check }: { check: FormCheck }) {
  const t = useT();
  const line = (f: FormFinding) => {
    if (f.kind === "noFile") return t("depositCheck.noFile");
    if (f.kind === "notRead") return t("depositCheck.notRead", { file: f.fileName });
    return t(`depositCheck.${f.source}.${f.kind}`, {
      file: f.fileName,
      code: check.code,
      index: check.index,
      found: f.found ?? "",
    });
  };
  return (
    <div className="flex flex-col gap-1 text-sm" role="status" data-testid="form-check">
      {check.findings.length === 0 ? (
        <p>{t.plural("depositCheck.none", check.files - check.unchecked)}</p>
      ) : (
        <>
          <p className="font-medium">{t("depositCheck.title")}</p>
          <ul className="list-disc pl-5" data-testid="form-check-findings">
            {check.findings.map((f, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: findings have no identity of their own
              <li key={i}>{line(f)}</li>
            ))}
          </ul>
        </>
      )}
      {check.unchecked > 0 && <p>{t.plural("depositCheck.unchecked", check.unchecked)}</p>}
      <p className="text-xs text-muted-foreground">{t("depositCheck.neverBlocks")}</p>
    </div>
  );
}

export function TransmittalPanel({ projectId }: { projectId: string }) {
  const t = useT();
  const hydrated = useHydrated();
  const date = useDateFormat({ dateStyle: "short", timeZone: "UTC" });
  const read = useServerFn(getDepositedIndices);
  const run = useServerFn(exportTransmittalSlip);
  const router = useRouter();
  const [rows, setRows] = useState<DepositedIndex[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<"notDeposited" | "failed" | null>(null);
  const [pending, setPending] = useState(false);
  // Read again each time the page's data is: a deposit made on this screen joins the list.
  useEffect(() => {
    const load = () =>
      read({ data: { projectId } }).then(
        (r) => setRows(r),
        () => setError("failed"),
      );
    void load();
    return router.subscribe("onResolved", () => void load());
  }, [projectId, read, router]);
  const key = (r: DepositedIndex) => `${r.entryId}\n${r.index}`;
  const tooMany = selected.size > MAX_SLIP;
  return (
    <section
      className="flex flex-col gap-2 rounded-md border p-4"
      aria-label={t("transmittal.title")}
    >
      <h2 className="text-lg font-semibold">{t("transmittal.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("transmittal.intro")}</p>
      {rows === null ? null : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("transmittal.empty")}</p>
      ) : (
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto text-sm">
          {rows.map((r) => (
            <li key={key(r)}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected.has(key(r))}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(key(r));
                    else next.delete(key(r));
                    setSelected(next);
                  }}
                />
                <span>
                  {t("transmittal.line", {
                    code: r.code,
                    title: r.title,
                    index: r.index,
                    date: date.format(new Date(`${r.depositedOn}T00:00:00Z`)),
                    files: r.files,
                  })}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {(error || tooMany) && (
        <Alert variant="destructive">
          <AlertDescription>
            {tooMany
              ? t("transmittal.tooMany")
              : error === "notDeposited"
                ? t("transmittal.errors.notDeposited")
                : t("transmittal.failed")}
          </AlertDescription>
        </Alert>
      )}
      <div>
        <Button
          type="button"
          disabled={!hydrated || pending || selected.size === 0 || tooMany}
          onClick={async () => {
            setError(null);
            const indices = (rows ?? [])
              .filter((r) => selected.has(key(r)))
              .map((r) => ({ entryId: r.entryId, index: r.index }));
            setPending(true);
            const result: Awaited<ReturnType<typeof ExportFn>> | null = await run({
              data: { projectId, indices },
            })
              .catch(() => null)
              .finally(() => setPending(false));
            if (!result) return setError("failed");
            if (!result.ok) return setError(result.error);
            const url = URL.createObjectURL(
              new Blob([Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0))], {
                type: XLSX,
              }),
            );
            const link = window.document.createElement("a");
            link.href = url;
            link.download = result.fileName;
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          {t.plural("transmittal.button", selected.size)}
        </Button>
      </div>
    </section>
  );
}
