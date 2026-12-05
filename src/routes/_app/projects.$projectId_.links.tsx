import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useId } from "react";
import { z } from "zod";
import { LinksPanel } from "@/components/links/LinksPanel";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { getEntryLinks } from "@/lib/links/links";

// R12a: the links of a chosen register entry, its open flags and its template's proposals.
export const Route = createFileRoute("/_app/projects/$projectId_/links")({
  validateSearch: z.object({ entry: z.uuid().optional() }),
  loaderDeps: ({ search }) => ({ entry: search.entry }),
  loader: ({ params, deps }) =>
    getEntryLinks({ data: { projectId: params.projectId, entryId: deps.entry } }),
  component: LinkedDocuments,
});

function LinkedDocuments() {
  const t = useT();
  const id = useId();
  const { projectId } = Route.useParams();
  const { entry } = Route.useSearch();
  const { roles, ...links } = Route.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <section className="mx-auto flex max-w-4xl flex-col gap-6 px-6 pt-2 pb-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("links.title")}</h1>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-entry`}>{t("links.choose")}</Label>
        <select
          id={`${id}-entry`}
          className="h-9 max-w-xl rounded-md border bg-background px-2 text-sm"
          value={entry ?? ""}
          onChange={(e) => navigate({ search: { entry: e.target.value || undefined } })}
        >
          <option value="" />
          {links.entries.map((e) => (
            <option key={e.id} value={e.id}>
              {e.code} · {e.title}
            </option>
          ))}
        </select>
      </div>
      {links.entry ? (
        <LinksPanel projectId={projectId} links={links} roles={roles} />
      ) : (
        <p className="text-sm text-muted-foreground">{t("links.pick")}</p>
      )}
    </section>
  );
}
