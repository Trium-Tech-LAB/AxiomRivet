import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { importSpecification, type listSpecifications } from "@/lib/specification/import";

type Specifications = Awaited<ReturnType<typeof listSpecifications>>;
type Outcome = Awaited<ReturnType<typeof importSpecification>>;

export function SpecificationPanel({
  projectId,
  specifications,
}: {
  projectId: string;
  specifications: Specifications;
}) {
  const t = useT();
  const router = useRouter();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <section aria-labelledby="specification-title" className="flex flex-col gap-4">
      <h2 id="specification-title" className="text-lg font-semibold">
        {t("specification.title")}
      </h2>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const data = new FormData(form);
          data.set("projectId", projectId);
          setPending(true);
          try {
            setOutcome(await importSpecification({ data }));
            form.reset();
            await router.invalidate();
          } finally {
            setPending(false);
          }
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="specification-file">{t("specification.file")}</Label>
          <Input
            id="specification-file"
            name="file"
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            required
          />
        </div>
        <Button type="submit" disabled={pending}>
          {t("specification.import")}
        </Button>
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
      {specifications.map((document) => (
        <div key={document.id} className="rounded-md border">
          <h3 className="border-b px-4 py-2 text-sm font-medium">
            {document.file_name}{" "}
            <span className="text-muted-foreground">
              {t.plural("specification.fragmentCount", document.fragment.length)}
            </span>
          </h3>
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
                  <td className="px-4 py-2 tabular-nums">{fragment.page ?? "–"}</td>
                  <td className="px-4 py-2 text-muted-foreground">{fragment.text.slice(0, 160)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
