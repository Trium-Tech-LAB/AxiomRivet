import { createFileRoute } from "@tanstack/react-router";
import { SpecificationPanel } from "@/components/project/SpecificationPanel";
import { getProject } from "@/lib/projects";
import { listSpecifications } from "@/lib/specification/import";

export const Route = createFileRoute("/_app/projects/$projectId")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, specifications] = await Promise.all([
      getProject({ data }),
      listSpecifications({ data }),
    ]);
    return { project, specifications };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const { project, specifications } = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-10 px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
      <SpecificationPanel projectId={project.id} specifications={specifications} />
    </section>
  );
}
