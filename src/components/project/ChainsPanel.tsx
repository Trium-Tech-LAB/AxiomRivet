import { Link, useRouter } from "@tanstack/react-router";
import { useId, useMemo, useState } from "react";
import { Hint } from "@/components/Hint";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { type Chain, type ChainFileResult, importChainReturn } from "@/lib/chains/import";
import { compareRevisions, compilePattern, type FileMatch, matchFiles } from "@/lib/chains/pattern";
import { NOT_RECORDED, offeredReviewers, type Reviewer } from "@/lib/reviewers/reviewers";
import { selectClass } from "@/lib/utils";

type Outcome = { fileName: string; result: ChainFileResult | { ok: false; error: "failed" } };

/** The preview in chain order, so the user sees the revision order before importing. */
const chainOrder = (a: FileMatch, b: FileMatch) =>
  a.ok && b.ok
    ? compareRevisions(a.fields.documentCode, b.fields.documentCode) ||
      compareRevisions(a.fields.revision, b.fields.revision)
    : Number(!a.ok) - Number(!b.ok);

export function ChainsPanel({
  projectId,
  chains,
  reviewers = [],
}: {
  projectId: string;
  chains: Chain[];
  /** R99: the project's reviewers; the files of one import name the one chosen. */
  reviewers?: Reviewer[];
}) {
  const t = useT();
  const offered = offeredReviewers(reviewers);
  const [reviewer, setReviewer] = useState("");
  const router = useRouter();
  const id = useId();
  const [files, setFiles] = useState<File[]>([]);
  const [pattern, setPattern] = useState("");
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [unmatched, setUnmatched] = useState<FileMatch[]>([]);
  const [pending, setPending] = useState(false);

  const compiled = useMemo(() => (pattern ? compilePattern(pattern) : null), [pattern]);
  const preview = useMemo(
    () =>
      compiled?.ok
        ? matchFiles(
            files.map((f) => f.name),
            compiled,
          )
        : [],
    [compiled, files],
  );
  const matched = preview.filter((m) => m.ok);
  const ordered = [...preview].sort(chainOrder);

  const submit = async () => {
    setPending(true);
    const done: Outcome[] = [];
    try {
      for (const match of preview) {
        const file = files.find((f) => f.name === match.fileName);
        if (!match.ok || !file) continue;
        const data = new FormData();
        data.set("projectId", projectId);
        data.set("file", file);
        data.set(
          "fields",
          JSON.stringify({
            ...match.fields,
            reviewerId: reviewer && reviewer !== NOT_RECORDED ? reviewer : null,
          }),
        );
        // One failing file is reported and the others still go through.
        try {
          done.push({ fileName: file.name, result: await importChainReturn({ data }) });
        } catch {
          done.push({ fileName: file.name, result: { ok: false, error: "failed" } });
        }
        setOutcomes([...done]);
      }
      setUnmatched(preview.filter((m) => !m.ok));
      setOutcomes(done);
      setFiles([]);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t("chains.title")}
      </h2>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-files`}>{t("chains.files")}</Label>
          <Input
            id={`${id}-files`}
            type="file"
            accept=".pdf"
            multiple
            onChange={(event) => {
              setFiles([...(event.target.files ?? [])]);
              setOutcomes([]);
              setUnmatched([]);
            }}
          />
        </div>
        {offered.length > 0 && (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-reviewer`}>{t("reviewers.ofFiles")}</Label>
            <select
              id={`${id}-reviewer`}
              className={selectClass}
              required
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
            >
              <option value="" disabled>
                {t("reviewers.choose")}
              </option>
              {offered.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
              <option value={NOT_RECORDED}>{t("reviewers.notRecorded")}</option>
            </select>
          </div>
        )}
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Label htmlFor={`${id}-pattern`}>{t("chains.pattern")}</Label>
            <Hint id={`${id}-pattern-help`}>{t("chains.patternHelp")}</Hint>
          </div>
          <Input
            id={`${id}-pattern`}
            value={pattern}
            onChange={(event) => setPattern(event.target.value)}
            aria-describedby={`${id}-pattern-help`}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
          {compiled && !compiled.ok && (
            <p role="alert" className="text-sm text-destructive">
              {t(`chains.patternErrors.${compiled.error}`)}
            </p>
          )}
        </div>
        {preview.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm" aria-label={t("chains.preview")}>
              <thead className="border-b bg-muted/40 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("chains.columns.file")}</th>
                  <th className="px-3 py-2 font-medium">{t("chains.columns.code")}</th>
                  <th className="px-3 py-2 font-medium">{t("chains.columns.revision")}</th>
                  <th className="px-3 py-2 font-medium">{t("chains.columns.reviewCode")}</th>
                  <th className="px-3 py-2 font-medium">{t("chains.columns.date")}</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map((m) => (
                  <tr key={m.fileName} className="border-b last:border-0">
                    <td className="px-3 py-2 break-all">{m.fileName}</td>
                    {m.ok ? (
                      <>
                        <td className="px-3 py-2">{m.fields.documentCode}</td>
                        <td className="px-3 py-2">{m.fields.revision}</td>
                        <td className="px-3 py-2">{m.fields.reviewCode ?? "—"}</td>
                        <td className="px-3 py-2">{m.fields.returnedOn ?? "—"}</td>
                      </>
                    ) : (
                      <td colSpan={4} className="px-3 py-2 text-destructive">
                        {t(`chains.unmatchedReasons.${m.reason}`)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div>
          <Button type="submit" disabled={pending || matched.length === 0}>
            {t.plural("chains.import", matched.length)}
          </Button>
        </div>
      </form>

      {(outcomes.length > 0 || unmatched.length > 0) && (
        <div className="rounded-md border" data-testid="chain-import-result">
          <h3 className="border-b px-4 py-2 text-sm font-medium">{t("chains.result")}</h3>
          <ul className="px-4 py-2 text-sm">
            {outcomes.map(({ fileName, result }) => (
              <li key={fileName} className="py-1">
                <span className="break-all">{fileName}</span> —{" "}
                {result.ok
                  ? t("chains.imported", {
                      entries: result.sourceEntries,
                      created: result.created,
                      skipped: result.skipped.length,
                    })
                  : result.error === "alreadyInChain"
                    ? t("chains.alreadyInChain")
                    : result.error === "indexNotOpen"
                      ? t("chains.indexNotOpen")
                      : result.error === "failed"
                        ? t("chains.importFailed")
                        : t(`import.errors.${result.error}`)}
              </li>
            ))}
          </ul>
          {unmatched.length > 0 && (
            <ul className="border-t px-4 py-2 text-sm" aria-label={t("chains.unmatched")}>
              {unmatched.map((m) => (
                <li key={m.fileName} className="py-1" data-testid="unmatched-file">
                  <span className="break-all">{m.fileName}</span> —{" "}
                  {!m.ok && t(`chains.unmatchedReasons.${m.reason}`)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {chains.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm" aria-label={t("chains.list")}>
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">{t("chains.columns.code")}</th>
                <th className="px-3 py-2 font-medium">{t("chains.columns.returns")}</th>
              </tr>
            </thead>
            <tbody>
              {chains.map((chain) => (
                <tr key={chain.documentCode} className="border-b last:border-0">
                  <td className="px-3 py-2 align-top font-medium">
                    <div className="flex flex-col items-start gap-2">
                      {chain.documentCode}
                      <Link
                        to="/projects/$projectId/chain"
                        params={{ projectId }}
                        search={{ code: chain.documentCode }}
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        {t("chains.open")}
                      </Link>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <ol className="flex flex-wrap gap-x-4 gap-y-1">
                      {chain.returns.map((r) => (
                        <li key={r.id}>
                          {t("chains.returnSummary", {
                            revision: r.revision,
                            code: r.reviewCode ?? "—",
                            comments: r.comments,
                          })}
                        </li>
                      ))}
                    </ol>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
