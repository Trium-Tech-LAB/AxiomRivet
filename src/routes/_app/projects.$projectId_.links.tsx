import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useId } from "react";
import { z } from "zod";
import { LinksPanel } from "@/components/links/LinksPanel";
import { SuggestionsPanel } from "@/components/links/SuggestionsPanel";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { getEntryLinks, getLinkSuggestions } from "@/lib/links/links";

// R12a: the links of a chosen register entry, its open flags and its template's proposals; R22a: the
// links suggested from its evidence, the tag source switched off by `tags=off`.
export const Route = createFileRoute("/_app/projects/$projectId_/links")({
  validateSearch: z.object({ entry: z.uuid().optional(), tags: z.enum(["off"]).optional() }),
  loaderDeps: ({ search }) => ({ entry: search.entry, tags: search.tags !== "off" }),
  loader: async ({ params, deps }) => {
    const [links, suggestions] = await Promise.all([
      getEntryLinks({ data: { projectId: params.projectId, entryId: deps.entry } }),
      deps.entry
        ? getLinkSuggestions({
            data: { projectId: params.projectId, entryId: deps.entry, tags: deps.tags },
          })
        : null,
    ]);
    return { ...links, suggestions };
  },
  component: LinkedDocuments,
});

function LinkedDocuments() {
  const t = useT();
  const id = useId();
  const { projectId } = Route.useParams();
  const { entry, tags } = Route.useSearch();
  const { roles, suggestions, ...links } = Route.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <section className="flex max-w-4xl flex-col gap-6 px-5 pt-2 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{t("links.title")}</h1>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-entry`}>{t("links.choose")}</Label>
        <select
          id={`${id}-entry`}
          className="h-9 max-w-xl rounded-md border bg-background px-2 text-sm"
          value={entry ?? ""}
          onChange={(e) => navigate({ search: { entry: e.target.value || undefined, tags } })}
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
        <>
          <LinksPanel projectId={projectId} links={links} roles={roles} />
          {suggestions && (
            <SuggestionsPanel
              projectId={projectId}
              entryId={links.entry.id}
              suggestions={suggestions}
              roles={roles}
              tags={tags !== "off"}
            />
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("links.pick")}</p>
      )}
    </section>
  );
}
