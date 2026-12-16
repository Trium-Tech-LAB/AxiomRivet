import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { type MessageKey, useT } from "@/i18n";
import { archiveAsBuiltFiles, exportAsBuiltSheet, getAsBuilt } from "@/lib/as-built/as-built";
import type { ApartLine, IndexLine } from "@/lib/as-built/build";

export const Route = createFileRoute("/_app/projects/$projectId_/as-built")({
  loader: ({ params }) => getAsBuilt({ data: { projectId: params.projectId } }),
  component: AsBuiltPage,
});

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function save(base64: string, fileName: string, type: string) {
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

type Data = Awaited<ReturnType<typeof getAsBuilt>>;

/** The packages that hold lines, in code order, then the lines of no package. */
function groups<T extends { workPackageId: string | null }>(data: Data, lines: T[]) {
  const out: { key: string; code: string | null; lines: T[] }[] = [];
  for (const p of data.packages) {
    const of = lines.filter((l) => l.workPackageId === p.id);
    if (of.length > 0) out.push({ key: p.id, code: p.code, lines: of });
  }
  const common = lines.filter((l) => l.workPackageId === null);
  if (common.length > 0) out.push({ key: "common", code: null, lines: common });
  return out;
}

function AsBuiltPage() {
  const t = useT();
  const data = Route.useLoaderData();
  const { projectId } = Route.useParams();
  const hydrated = useHydrated();
  const runExport = useServerFn(exportAsBuiltSheet);
  const runArchive = useServerFn(archiveAsBuiltFiles);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <section className="flex max-w-6xl flex-col gap-6 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex max-w-3xl flex-col gap-2">
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
            {t("asBuilt.title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("asBuilt.intro")}</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={!hydrated}
            onClick={async () => {
              const { fileName, base64 } = await runExport({ data: { projectId } });
              save(base64, fileName, XLSX);
            }}
          >
            {t("asBuilt.export.button")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!hydrated || pending || data.lines.every((l) => !l.file)}
            onClick={async () => {
              setPending(true);
              setMessage(null);
              const r = await runArchive({ data: { projectId } });
              setPending(false);
              if (!r.ok) {
                setMessage(t(`asBuilt.archive.${r.error}`));
                return;
              }
              save(r.base64, r.fileName, "application/zip");
              setMessage(
                [
                  t("asBuilt.archive.done", { count: r.included }),
                  ...(r.mismatched.length > 0
                    ? [t("asBuilt.archive.mismatched", { files: r.mismatched.join(", ") })]
                    : []),
                  ...(r.missing.length > 0
                    ? [t("asBuilt.archive.missing", { files: r.missing.join(", ") })]
                    : []),
                ].join(" "),
              );
            }}
          >
            {t("asBuilt.archive.button")}
          </Button>
        </div>
      </div>
      {message && (
        <p role="status" className="text-sm" data-testid="as-built-archive">
          {message}
        </p>
      )}

      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">
          {t("asBuilt.indexHeading", { count: data.lines.length })}
        </h2>
        {data.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("asBuilt.noneValidated")}</p>
        ) : (
          groups<IndexLine>(data, data.lines).map((g) => (
            <IndexTable key={g.key} code={g.code} lines={g.lines} />
          ))
        )}
      </div>

      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">
          {t("asBuilt.apartHeading", { count: data.apart.length })}
        </h2>
        {data.apart.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("asBuilt.noneApart")}</p>
        ) : (
          groups<ApartLine>(data, data.apart).map((g) => (
            <ApartTable key={g.key} code={g.code} lines={g.lines} />
          ))
        )}
      </div>
    </section>
  );
}

function IndexTable({ code, lines }: { code: string | null; lines: IndexLine[] }) {
  const t = useT();
  const columns = [
    "code",
    "title",
    "revision",
    "depositedOn",
    "returnedOn",
    "reviewCode",
    "basis",
    "file",
  ] as const;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-medium">{code ?? t("asBuilt.common")}</h3>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm" data-testid="as-built-index">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c} className="px-3 py-2 font-semibold">
                  {t(`asBuilt.columns.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.entryId} className="border-t" data-testid="as-built-line">
                <td className="px-3 py-2">{l.code}</td>
                <td className="px-3 py-2">{l.title}</td>
                <td className="px-3 py-2">{l.revision ?? ""}</td>
                <td className="px-3 py-2 tabular-nums">{l.depositedOn ?? ""}</td>
                <td className="px-3 py-2 tabular-nums">{l.returnedOn ?? ""}</td>
                <td className="px-3 py-2">{l.reviewCode ?? ""}</td>
                <td className="px-3 py-2">{t(`asBuilt.basis.${l.basis}`)}</td>
                <td className="px-3 py-2">
                  {l.file ? (
                    <span title={l.file.sha256}>{l.file.fileName}</span>
                  ) : (
                    <span className="text-muted-foreground">{t("asBuilt.noFile")}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ApartTable({ code, lines }: { code: string | null; lines: ApartLine[] }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-medium">{code ?? t("asBuilt.common")}</h3>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm" data-testid="as-built-apart">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              {(["code", "title", "revision", "status", "reason"] as const).map((c) => (
                <th key={c} className="px-3 py-2 font-semibold">
                  {t(`asBuilt.columns.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.entryId} className="border-t" data-testid="as-built-apart-line">
                <td className="px-3 py-2">{l.code}</td>
                <td className="px-3 py-2">{l.title}</td>
                <td className="px-3 py-2">{l.revision ?? ""}</td>
                <td className="px-3 py-2">{t(`register.statuses.${l.status}`)}</td>
                <td className="px-3 py-2">
                  {"recorded" in l.reason
                    ? l.reason.recorded
                    : t(`register.reasons.${l.reason.derived}` as MessageKey, {
                        code: l.reason.code ?? "",
                      })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
