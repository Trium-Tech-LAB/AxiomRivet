import { createFileRoute } from "@tanstack/react-router";
import { ExportButton } from "@/components/ExportButton";
import { ChainsPanel } from "@/components/project/ChainsPanel";
import { CommentsPanel } from "@/components/project/CommentsPanel";
import { PhaseSourcesPanel } from "@/components/project/PhaseSourcesPanel";
import { ReplySheetPanel } from "@/components/project/ReplySheetPanel";
import { SpecificationPanel } from "@/components/project/SpecificationPanel";
import { MembersPanel } from "@/components/workflow/WorkflowPanel";
import { listChains } from "@/lib/chains/import";
import { listCommentSources } from "@/lib/comments/import";
import { listPendingLinks, listWorkPackages } from "@/lib/contract/contract";
import { getPhaseSources } from "@/lib/execution/execution";
import { getIntake } from "@/lib/intake/intake";
import { getProject } from "@/lib/projects";
import { getReplyTemplate } from "@/lib/reply-sheet/functions";
import { listSpecifications } from "@/lib/specification/import";
import { getWorkflow } from "@/lib/workflow/workflow";

export const Route = createFileRoute("/_app/projects/$projectId")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [
      project,
      specifications,
      commentSources,
      chains,
      workPackages,
      replyTemplate,
      intake,
      phaseSources,
      pendingLinks,
    ] = await Promise.all([
      getProject({ data }),
      listSpecifications({ data }),
      listCommentSources({ data }),
      listChains({ data }),
      listWorkPackages({ data }),
      getReplyTemplate({ data }),
      getIntake({ data }),
      getPhaseSources({ data }),
      listPendingLinks({ data }),
    ]);
    const workflow = await getWorkflow({ data });
    return {
      project,
      specifications,
      commentSources,
      chains,
      workPackages,
      replyTemplate,
      intake,
      phaseSources,
      pendingLinks,
      workflow,
    };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const {
    project,
    specifications,
    commentSources,
    chains,
    workPackages,
    replyTemplate,
    intake,
    phaseSources,
    pendingLinks,
    workflow,
  } = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-10 px-6 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
        {commentSources.length > 0 && <ExportButton projectId={project.id} />}
      </div>
      <SpecificationPanel
        projectId={project.id}
        specifications={specifications}
        workPackages={workPackages}
        intake={intake}
        pendingLinks={pendingLinks}
      />
      <PhaseSourcesPanel projectId={project.id} sources={phaseSources} />
      <CommentsPanel projectId={project.id} sources={commentSources} />
      <ReplySheetPanel
        projectId={project.id}
        template={replyTemplate}
        reviewSheets={commentSources.filter((s) => s.type === "review_sheet")}
      />
      <ChainsPanel projectId={project.id} chains={chains} />
      <MembersPanel projectId={project.id} workflow={workflow} />
    </section>
  );
}
