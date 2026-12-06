import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale, useT } from "@/i18n";
import { createProject, listProjects } from "@/lib/projects";

export const Route = createFileRoute("/_app/projects/")({
  loader: () => listProjects(),
  component: Projects,
});

function Projects() {
  const t = useT();
  const locale = useLocale();
  const projects = Route.useLoaderData();
  const router = useRouter();

  return (
    <section className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("projects.title")}</h1>
      <form
        className="mt-6 flex items-end gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const name = String(new FormData(form).get("name") ?? "");
          const project = await createProject({ data: { name } });
          form.reset();
          await router.navigate({ to: "/projects/$projectId", params: { projectId: project.id } });
        }}
      >
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="project-name">{t("projects.name")}</Label>
          <Input id="project-name" name="name" required maxLength={200} />
        </div>
        <Button type="submit">{t("projects.create")}</Button>
      </form>
      {projects.length === 0 ? (
        <p className="mt-8 text-sm text-muted-foreground">{t("projects.empty")}</p>
      ) : (
        <ul className="mt-8 divide-y rounded-md border">
          {projects.map((project) => (
            <li key={project.id}>
              <Link
                // A project opens on today's work; a design office is sent to its own view.
                to="/projects/$projectId/today"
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
    </section>
  );
}
