import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { previewReviewSheet } from "@/lib/comments/import";
import type { SkippedEntry } from "@/lib/comments/types";
import type { SheetPreview } from "@/lib/comments/xlsx";
import { type PieceKind as Kind, PIECE_KINDS } from "@/lib/contract/kinds";
import type { getIntake } from "@/lib/intake/intake";
import { importSpecification, type listSpecifications } from "@/lib/specification/import";
import { AnchorLabel } from "./CommentsPanel";
import { IntakePanel } from "./IntakePanel";
import { PendingLinks } from "./PendingLinks";
import { FragmentLocation, PieceKind } from "./piece";

type Specifications = Awaited<ReturnType<typeof listSpecifications>>;
type Outcome = Awaited<ReturnType<typeof importSpecification>>;

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm";
export const COLUMNS = {
  designation: /d[ée]signation|libell[ée]/i,
  unit: /^unit[ée]?$|^u$/i,
  quantity: /quantit[ée]|qt[ée]/i,
} as const;
type Column = keyof typeof COLUMNS;

export function SpecificationPanel({
  projectId,
  specifications,
  workPackages,
  intake,
}: {
  projectId: string;
  specifications: Specifications;
  workPackages: { id: string; code: string }[];
  intake: Awaited<ReturnType<typeof getIntake>>;
}) {
  const t = useT();
  const router = useRouter();
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<Kind>("cctp");
  const [sheets, setSheets] = useState<SheetPreview[] | null>(null);
  const [sheet, setSheet] = useState("");
  const [mapping, setMapping] = useState<Record<Column, string>>({
    designation: "",
    unit: "",
    quantity: "",
  });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Each import starts its pending links afresh: a link left unlinked at an earlier import of the
  // same file is offered again.
  const [attempt, setAttempt] = useState(0);
  const [importedName, setImportedName] = useState("");
  const [crashed, setCrashed] = useState(false);
  const [pending, setPending] = useState(false);
  const workbook = kind === "dpgf" && file?.name.toLowerCase().endsWith(".xlsx");
  const columns = sheets?.find((s) => s.name === sheet)?.columns ?? [];

  const selectSheet = (selected: SheetPreview | undefined) => {
    setSheet(selected?.name ?? "");
    const find = (column: Column) =>
      selected?.columns.find((c) => COLUMNS[column].test(c.header))?.letter ?? "";
    setMapping({
      designation: find("designation"),
      unit: find("unit"),
      quantity: find("quantity"),
    });
  };

  const choose = async (chosen: File | null) => {
    setFile(chosen);
    setSheets(null);
    setOutcome(null);
    if (!chosen?.name.toLowerCase().endsWith(".xlsx")) return;
    setKind("dpgf");
    const data = new FormData();
    data.set("projectId", projectId);
    data.set("file", chosen);
    const preview = await previewReviewSheet({ data });
    if (!preview.ok) return setOutcome(preview);
    setSheets(preview.sheets);
    selectSheet(
      preview.sheets.find((s) => s.columns.some((c) => COLUMNS.designation.test(c.header))) ??
        preview.sheets[0],
    );
  };

  return (
    <section aria-labelledby="specification-title" className="flex flex-col gap-4">
      <h2 id="specification-title" className="text-lg font-semibold">
        {t("specification.title")}
      </h2>
      <IntakePanel projectId={projectId} intake={intake} workPackages={workPackages} />
      <form
        className="flex flex-col gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          const data = new FormData();
          data.set("projectId", projectId);
          if (file) data.set("file", file);
          data.set(
            "piece",
            JSON.stringify({
              kind,
              kindLabel: kind === "other" ? values.get("kindLabel") : null,
              effectiveOn: values.get("effectiveOn") || null,
              workPackageIds: values.getAll("workPackage"),
              dpgf: workbook
                ? {
                    sheet,
                    mapping: {
                      designation: mapping.designation,
                      unit: mapping.unit || null,
                      quantity: mapping.quantity || null,
                    },
                  }
                : null,
            }),
          );
          setPending(true);
          setCrashed(false);
          setImportedName(file?.name ?? "");
          try {
            setOutcome(await importSpecification({ data }));
            setAttempt((n) => n + 1);
            form.reset();
            setFile(null);
            setSheets(null);
            setKind("cctp");
            await router.invalidate();
          } catch {
            // Never a silent failure: the person is told the import did not go through.
            setOutcome(null);
            setCrashed(true);
          } finally {
            setPending(false);
          }
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-file`}>{t("specification.file")}</Label>
            <Input
              id={`${id}-file`}
              name="file"
              type="file"
              accept=".pdf,.docx,.xlsx"
              required
              onChange={(event) => void choose(event.target.files?.[0] ?? null)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-kind`}>{t("specification.kind")}</Label>
            <select
              id={`${id}-kind`}
              className={selectClass}
              value={kind}
              onChange={(event) => setKind(event.target.value as Kind)}
            >
              {PIECE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`pieceKinds.${k}`)}
                </option>
              ))}
            </select>
          </div>
          {kind === "other" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-label`}>{t("specification.kindLabel")}</Label>
              <Input id={`${id}-label`} name="kindLabel" required maxLength={200} />
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-on`}>{t("specification.effectiveOn")}</Label>
            <Input id={`${id}-on`} name="effectiveOn" type="date" className="w-auto" />
          </div>
          {workPackages.length > 0 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">
                {t("specification.workPackages")}
              </legend>
              <div className="flex h-9 flex-wrap items-center gap-3 text-sm">
                {workPackages.map((wp) => (
                  <label key={wp.id} className="flex items-center gap-1">
                    <input type="checkbox" name="workPackage" value={wp.id} />
                    {wp.code}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <Button type="submit" disabled={pending || Boolean(workbook && !mapping.designation)}>
            {t("specification.import")}
          </Button>
        </div>
        {workbook && sheets && (
          <fieldset className="flex flex-wrap items-end gap-4 rounded-md border p-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-sheet`}>{t("specification.sheet")}</Label>
              <select
                id={`${id}-sheet`}
                className={selectClass}
                value={sheet}
                onChange={(event) => selectSheet(sheets.find((s) => s.name === event.target.value))}
              >
                {sheets.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {(Object.keys(COLUMNS) as Column[]).map((column) => (
              <div key={column} className="flex flex-col gap-2">
                <Label htmlFor={`${id}-${column}`}>{t(`specification.columns.${column}`)}</Label>
                <select
                  id={`${id}-${column}`}
                  className={selectClass}
                  value={mapping[column]}
                  required={column === "designation"}
                  onChange={(event) => setMapping({ ...mapping, [column]: event.target.value })}
                >
                  <option value="">{t("specification.columns.none")}</option>
                  {columns.map((c) => (
                    <option key={c.letter} value={c.letter}>
                      {c.letter} — {c.header}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </fieldset>
        )}
      </form>
      {outcome && (
        <Alert variant={outcome.ok ? "default" : "destructive"} role="status">
          <AlertDescription>
            {outcome.ok
              ? t.plural(
                  outcome.duplicate ? "specification.duplicate" : "specification.imported",
                  outcome.fragmentCount,
                )
              : t(`import.errors.${outcome.error}`)}
          </AlertDescription>
        </Alert>
      )}
      {outcome?.ok && outcome.pendingLinks.length > 0 && (
        <PendingLinks
          key={attempt}
          pieces={[
            {
              documentId: outcome.documentId,
              fileName: importedName,
              pendingLinks: outcome.pendingLinks,
            },
          ]}
          workPackages={workPackages}
        />
      )}
      {crashed && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t("specification.failed")}</AlertDescription>
        </Alert>
      )}
      {specifications.map((document) => (
        <PieceView key={document.id} document={document} />
      ))}
    </section>
  );
}

function PieceView({ document }: { document: Specifications[number] }) {
  const t = useT();
  const skipped = document.skipped_entries as SkippedEntry[];
  return (
    <div className="rounded-md border">
      <h3 className="border-b px-4 py-2 text-sm font-medium">
        {document.file_name}{" "}
        <span className="text-muted-foreground">
          <PieceKind kind={document.piece_kind} label={document.piece_kind_label} /> ·{" "}
          {document.piece_kind !== "drawing" && (
            <>{t(`documentLanguages.${document.language}`)} · </>
          )}
          {document.piece_kind === "drawing"
            ? t("specification.notRead")
            : document.source_entry_count !== null
              ? t("specification.reconciliation", {
                  rows: document.source_entry_count,
                  read: document.fragment.length,
                  skipped: skipped.length,
                })
              : t.plural("specification.fragmentCount", document.fragment.length)}
        </span>
      </h3>
      {skipped.length > 0 && (
        <ul className="border-b px-4 py-2 text-sm">
          {skipped.map((entry) => (
            <li key={JSON.stringify(entry.anchor)} className="py-1">
              <AnchorLabel anchor={entry.anchor} /> — {t(`comments.skipReasons.${entry.reason}`)}
            </li>
          ))}
        </ul>
      )}
      {document.fragment.length > 0 && (
        <details>
          <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground">
            {t("specification.fragments")}
          </summary>
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">{t("specification.section")}</th>
                <th className="px-4 py-2 font-medium">{t("specification.page")}</th>
                <th className="px-4 py-2 font-medium">{t("specification.excerpt")}</th>
              </tr>
            </thead>
            <tbody>
              {document.fragment.map((fragment) => (
                <tr key={fragment.id} className="border-t align-top">
                  <td className="px-4 py-2">
                    {fragment.section_path.join(" › ") || t("specification.noSection")}
                  </td>
                  <td className="px-4 py-2 tabular-nums">
                    <FragmentLocation fragment={fragment} />
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{fragment.text.slice(0, 160)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
