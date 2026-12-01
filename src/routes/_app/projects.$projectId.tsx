import { createFileRoute } from "@tanstack/react-router";
import { CommentsPanel } from "@/components/project/CommentsPanel";
import { SpecificationPanel } from "@/components/project/SpecificationPanel";
import { listCommentSources } from "@/lib/comments/import";
import { getProject } from "@/lib/projects";
import { listSpecifications } from "@/lib/specification/import";

export const Route = createFileRoute("/_app/projects/$projectId")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, specifications, commentSources] = await Promise.all([
      getProject({ data }),
      listSpecifications({ data }),
      listCommentSources({ data }),
    ]);
    return { project, specifications, commentSources };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const { project, specifications, commentSources } = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-10 px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
      <SpecificationPanel projectId={project.id} specifications={specifications} />
      <CommentsPanel projectId={project.id} sources={commentSources} />
    </section>
  );
}
