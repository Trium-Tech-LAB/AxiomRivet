import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ExportButton } from "@/components/ExportButton";
import { ChainsPanel } from "@/components/project/ChainsPanel";
import { CommentsPanel } from "@/components/project/CommentsPanel";
import { PhaseSourcesPanel } from "@/components/project/PhaseSourcesPanel";
import { ReplySheetPanel } from "@/components/project/ReplySheetPanel";
import { SpecificationPanel } from "@/components/project/SpecificationPanel";
import { ORIGINS, SimpleAdd } from "@/components/simple/SimpleAdd";
import { listChains } from "@/lib/chains/import";
import { listCommentSources } from "@/lib/comments/import";
import { listPendingLinks, listWorkPackages } from "@/lib/contract/contract";
import { getPhaseSources } from "@/lib/execution/execution";
import { getIntake } from "@/lib/intake/intake";
import { getProject } from "@/lib/projects";
import { getReplyTemplate } from "@/lib/reply-sheet/functions";
import { getReviewers } from "@/lib/reviewers/manage";
import { listSpecifications } from "@/lib/specification/import";

// The simple interface shows "Add documents" here, the origin asked first; `full` opens this
// complete screen from it.
const searchSchema = z.object({
  origin: z.enum(ORIGINS).optional(),
  full: z.boolean().optional(),
});

export const Route = createFileRoute("/_app/projects/$projectId")({
  validateSearch: searchSchema,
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
      getReviewers({ data }),
    ]);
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
      // R99: the reviewers a returned drawing of a chain may name.
      reviewers: reviewers.reviewers,
    };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const { uiMode } = Route.useRouteContext().preferences;
  const search = Route.useSearch();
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
  } = Route.useLoaderData();
  if (uiMode === "simple" && !search.full)
    return (
      <SimpleAdd
        origin={search.origin}
        data={{
          projectId: project.id,
          specification: { specifications, workPackages, intake, pendingLinks },
          comments: commentSources,
          chains: { chains, reviewers },
          phaseSources,
        }}
      />
    );
  return (
    <section className="flex max-w-5xl flex-col gap-10 px-5 pt-2 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">{project.name}</h1>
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
    </section>
  );
}
