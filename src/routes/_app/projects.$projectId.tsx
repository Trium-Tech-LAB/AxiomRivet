import { createFileRoute } from "@tanstack/react-router";
import { getProject } from "@/lib/projects";

export const Route = createFileRoute("/_app/projects/$projectId")({
  loader: ({ params }) => getProject({ data: { projectId: params.projectId } }),
  component: ProjectPage,
});

function ProjectPage() {
  const project = Route.useLoaderData();
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
    </section>
  );
}
