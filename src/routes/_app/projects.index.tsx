import { createFileRoute, Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import {
  ServerActions,
  ServerSettings,
  useServerAdminHome,
} from "@/components/simple/SimpleServerAdmin";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale, useT } from "@/i18n";
import { PROJECT_SETTINGS, type ProjectSetting, type SettingsTaken } from "@/lib/project-settings";
import { createProject, listProjects, listSettingsSources } from "@/lib/projects";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/projects/")({
  loader: async () => {
    const [projects, sources] = await Promise.all([listProjects(), listSettingsSources()]);
    return { projects, sources };
  },
  component: Projects,
});

type Outcome = { id: string; name: string; taken: SettingsTaken | null; takeFailed: boolean };

function Projects() {
  const t = useT();
  const locale = useLocale();
  const { projects, sources } = Route.useLoaderData();
  const { external, preferences, deploymentAdmin } = Route.useRouteContext();
  // The simple interface opens on the server's actions for its administrator (part 7), read
  // after the page shows so the list of projects never waits for them.
  const admin = preferences.uiMode === "simple" && deploymentAdmin;
  const home = useServerAdminHome(admin);
  const router = useRouter();
  // R105: settings taken from an earlier project the person administers, each by its own choice.
  const [sourceId, setSourceId] = useState("");
  const [chosen, setChosen] = useState<ProjectSetting[]>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const hydrated = useHydrated();

  return (
    <section className={cn("px-5 py-10", admin ? "flex max-w-5xl flex-col gap-10" : "max-w-3xl")}>
      {admin && <ServerActions home={home} />}
      <div>
        {admin ? (
          <h2 className="text-xl font-bold">{t("projects.title")}</h2>
        ) : (
          <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
            {t("projects.title")}
          </h1>
        )}
        <form
          className="mt-6 flex flex-col gap-4"
          data-tour="projectsCreate"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const name = String(new FormData(form).get("name") ?? "");
            const settingsFrom =
              sourceId && chosen.length > 0 ? { projectId: sourceId, settings: chosen } : undefined;
            setOutcome(null);
            const project = await createProject({ data: { name, settingsFrom } });
            form.reset();
            setSourceId("");
            setChosen([]);
            if (!settingsFrom) {
              await router.navigate({
                to: "/projects/$projectId",
                params: { projectId: project.id },
              });
              return;
            }
            // What was taken is shown before the project opens: a setting the source does not
            // hold is said so, and a refusal is never hidden.
            setOutcome({
              id: project.id,
              name,
              taken: project.taken,
              takeFailed: project.takeFailed,
            });
            await router.invalidate();
          }}
        >
          <div className="flex items-end gap-3">
            <div className="flex flex-1 flex-col gap-2">
              <Label htmlFor="project-name">{t("projects.name")}</Label>
              <Input id="project-name" name="name" required maxLength={200} />
            </div>
            <Button type="submit">{t("projects.create")}</Button>
          </div>
          {sources.length > 0 && (
            <fieldset
              className="flex flex-col gap-3 rounded-md border p-4 text-sm"
              data-tour="projectsSettingsFrom"
            >
              <legend className="px-1 font-medium">{t("projects.settingsFrom.title")}</legend>
              <p className="text-muted-foreground">{t("projects.settingsFrom.intro")}</p>
              <div className="flex flex-col gap-2">
                <Label htmlFor="settings-source">{t("projects.settingsFrom.source")}</Label>
                <select
                  id="settings-source"
                  className="h-9 rounded-md border bg-background px-2"
                  value={sourceId}
                  disabled={!hydrated}
                  onChange={(e) => setSourceId(e.target.value)}
                >
                  <option value="">{t("projects.settingsFrom.none")}</option>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              {sourceId && (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {PROJECT_SETTINGS.map((setting) => (
                    <li key={setting}>
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={chosen.includes(setting)}
                          onChange={(e) =>
                            setChosen((was) =>
                              e.target.checked
                                ? [...was, setting]
                                : was.filter((s) => s !== setting),
                            )
                          }
                        />
                        <span>{t(`projects.settingsFrom.settings.${setting}`)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {sourceId && (
                <p className="text-muted-foreground">{t("projects.settingsFrom.never")}</p>
              )}
            </fieldset>
          )}
        </form>
        {outcome && (
          <div
            role="status"
            className="mt-6 flex flex-col gap-2 rounded-md border p-4 text-sm"
            data-tour="projectsTaken"
          >
            {outcome.takeFailed ? (
              <p>{t("projects.settingsFrom.failed", { name: outcome.name })}</p>
            ) : (
              <>
                <p>{t("projects.settingsFrom.taken", { name: outcome.name })}</p>
                <ul className="list-disc pl-5">
                  {PROJECT_SETTINGS.flatMap((s) => {
                    const counts = outcome.taken?.[s];
                    if (!counts) return [];
                    const said = [
                      counts.taken > 0
                        ? t("projects.settingsFrom.rows", { count: counts.taken })
                        : counts.left > 0
                          ? t("projects.settingsFrom.nothingTaken")
                          : t("projects.settingsFrom.notSet"),
                      counts.left > 0
                        ? t("projects.settingsFrom.left", { count: counts.left })
                        : "",
                    ].filter(Boolean);
                    return [
                      <li key={s}>
                        {t(`projects.settingsFrom.settings.${s}`)}
                        {t("projects.settingsFrom.separator")}
                        {said.join(t("projects.settingsFrom.listSeparator"))}
                      </li>,
                    ];
                  })}
                </ul>
              </>
            )}
            <div>
              <Button asChild size="sm">
                <Link to="/projects/$projectId" params={{ projectId: outcome.id }}>
                  {t("projects.settingsFrom.open")}
                </Link>
              </Button>
            </div>
          </div>
        )}
        {projects.length === 0 ? (
          <p className="mt-8 text-sm text-muted-foreground">{t("projects.empty")}</p>
        ) : (
          <ul className="mt-8 divide-y rounded-md border" data-tour="projectsList">
            {projects.map((project) => (
              <li key={project.id}>
                <Link
                  // A project opens on today's work; a design office on its own view.
                  to={external ? "/projects/$projectId/office" : "/projects/$projectId/today"}
                  params={{ projectId: project.id }}
                  className="flex justify-between px-4 py-3 hover:bg-muted focus-visible:bg-muted"
                >
                  <span className="font-medium">{project.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
                      new Date(project.created_at),
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {admin && <ServerSettings home={home} external={external} />}
    </section>
  );
}
