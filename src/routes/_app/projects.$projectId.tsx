import { createFileRoute } from "@tanstack/react-router";
import { ProjectArchive } from "@/components/archive/ProjectArchive";
import { ExportButton } from "@/components/ExportButton";
import { ChainsPanel } from "@/components/project/ChainsPanel";
import { CommentsPanel } from "@/components/project/CommentsPanel";
import { PhaseSourcesPanel } from "@/components/project/PhaseSourcesPanel";
import { ReplySheetPanel } from "@/components/project/ReplySheetPanel";
import { SpecificationPanel } from "@/components/project/SpecificationPanel";
import { OwnerChanges, OwnershipTransfer } from "@/components/workflow/OwnershipTransfer";
import { MembersPanel } from "@/components/workflow/WorkflowPanel";
import { useT } from "@/i18n";
import { listChains } from "@/lib/chains/import";
import { listCommentSources } from "@/lib/comments/import";
import { listPendingLinks, listWorkPackages } from "@/lib/contract/contract";
import { getPhaseSources } from "@/lib/execution/execution";
import { getIntake } from "@/lib/intake/intake";
import { getProject } from "@/lib/projects";
import { getReplyTemplate } from "@/lib/reply-sheet/functions";
import { getReviewers } from "@/lib/reviewers/manage";
import { listSpecifications } from "@/lib/specification/import";
import { listOwnerChanges, listTransferable } from "@/lib/workflow/ownership";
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
      transferable,
      ownerChanges,
      reviewers,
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
      listTransferable(),
      listOwnerChanges({ data }),
      getReviewers({ data }),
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
      // Set for the owner of the project, and for a deployment administrator who is a member.
      ownership: transferable.find((p) => p.projectId === params.projectId) ?? null,
      ownerChanges,
      // R99: the reviewers a returned drawing of a chain may name.
      reviewers: reviewers.reviewers,
    };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const {
    reviewers,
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
    ownership,
    ownerChanges,
  } = Route.useLoaderData();
  const t = useT();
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
      <ChainsPanel projectId={project.id} chains={chains} reviewers={reviewers} />
      <MembersPanel projectId={project.id} ownerId={project.owner_id} workflow={workflow} />
      {(ownership || ownerChanges.length > 0) && (
        <section aria-labelledby="ownership-title" className="flex flex-col gap-3">
          <h2 id="ownership-title" className="text-lg font-semibold">
            {t("ownership.title")}
          </h2>
          {ownership && (
            <>
              <p className="text-sm text-muted-foreground">{t("ownership.intro")}</p>
              <OwnershipTransfer project={ownership} />
            </>
          )}
          {ownerChanges.length > 0 && <OwnerChanges changes={ownerChanges} />}
        </section>
      )}
      {/* R103: the owner, or a deployment administrator who is a member, archives the project. */}
      {ownership && <ProjectArchive projectId={project.id} />}
    </section>
  );
}
