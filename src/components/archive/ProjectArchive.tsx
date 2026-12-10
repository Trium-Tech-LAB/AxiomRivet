import { useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useDateFormat, useLocale, useT } from "@/i18n";
import {
  downloadArchivePart,
  getProjectArchives,
  requestProjectArchive,
} from "@/lib/archive/archive";
import type { ArchiveRefusal, ArchiveSummary } from "@/lib/archive/archive.server";
import { selectClass } from "@/lib/utils";

// R103: the archive of a whole project, for its owner or a deployment administrator. Each part is
// downloaded on its own; the request and every download are recorded in the audit trail.

function save(fileName: string, base64: string) {
  const url = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], {
      type: "application/zip",
    }),
  );
  const link = window.document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export function ProjectArchive({ projectId }: { projectId: string }) {
  const t = useT();
  const hydrated = useHydrated();
  const locale = useLocale();
  const date = useDateFormat({ dateStyle: "medium", timeStyle: "short" });
  const list = useServerFn(getProjectArchives);
  const ask = useServerFn(requestProjectArchive);
  const download = useServerFn(downloadArchivePart);
  const [archives, setArchives] = useState<ArchiveSummary[] | null>(null);
  const [error, setError] = useState<ArchiveRefusal | "failed" | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const size = (bytes: number) =>
    new Intl.NumberFormat(locale, {
      style: "unit",
      unit: "megabyte",
      maximumFractionDigits: 1,
    }).format(bytes / 1_000_000);

  const load = useCallback(
    () =>
      list({ data: { projectId } }).then(
        (a) => setArchives(a),
        () => setError("failed"),
      ),
    [list, projectId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, call: () => Promise<void>) => {
    setError(null);
    setPending(key);
    try {
      await call();
    } catch {
      setError("failed");
    } finally {
      setPending(null);
    }
  };

  return (
    <section
      className="flex flex-col gap-3"
      aria-label={t("archive.title")}
      data-testid="project-archive"
    >
      <h2 className="text-lg font-semibold">{t("archive.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("archive.intro")}</p>
      <div>
        <Button
          type="button"
          disabled={!hydrated || pending !== null}
          onClick={() =>
            run("request", async () => {
              const result = await ask({ data: { projectId } });
              if (!result.ok) return setError(result.error);
              await load();
            })
          }
        >
          {t("archive.request")}
        </Button>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`archive.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
      {archives?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("archive.none")}</p>
      )}
      {archives?.map((a) => (
        <div key={a.id} className="flex flex-col gap-1 rounded-md border p-3 text-sm">
          <p className="font-medium">
            {t("archive.requested", { date: date.format(new Date(a.requestedAt)) })}
          </p>
          <ul className="flex flex-col gap-1">
            {[null, ...a.parts].map((p, part) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a part is its position in the archive
              <li key={part} className="flex flex-wrap items-center gap-2">
                <span>
                  {p === null
                    ? t("archive.rowsPart")
                    : t("archive.filesPart", {
                        part,
                        files: p.files,
                        size: size(p.bytes),
                        package: p.package ?? t("archive.common"),
                      })}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!hydrated || pending !== null}
                  onClick={() =>
                    run(`${a.id}-${part}`, async () => {
                      const result = await download({ data: { archiveId: a.id, part } });
                      if (!result.ok) return setError(result.error);
                      save(result.fileName, result.base64);
                    })
                  }
                >
                  {t("archive.download", { part })}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** For a deployment administrator: choose any project of the deployment, then archive it. */
export function ProjectArchiveChoice({
  projects,
}: {
  projects: { projectId: string; name: string }[];
}) {
  const t = useT();
  const [projectId, setProjectId] = useState("");
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <Label htmlFor="archive-project">{t("archive.chooseProject")}</Label>
        <select
          id="archive-project"
          className={`${selectClass} max-w-xl`}
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <option value="">{t("ownership.chooseProject")}</option>
          {projects.map((p) => (
            <option key={p.projectId} value={p.projectId}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      {projectId && <ProjectArchive key={projectId} projectId={projectId} />}
    </div>
  );
}
