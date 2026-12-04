import { createFileRoute, Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { ExportButton } from "@/components/ExportButton";
import { ChainsPanel } from "@/components/project/ChainsPanel";
import { CommentsPanel } from "@/components/project/CommentsPanel";
import { ReplySheetPanel } from "@/components/project/ReplySheetPanel";
import { SpecificationPanel } from "@/components/project/SpecificationPanel";
import { buttonVariants } from "@/components/ui/button";
import { MembersPanel } from "@/components/workflow/WorkflowPanel";
import { useT } from "@/i18n";
import { listChains } from "@/lib/chains/import";
import { listCommentSources } from "@/lib/comments/import";
import { listWorkPackages } from "@/lib/contract/contract";
import { getIntake } from "@/lib/intake/intake";
import { getProject } from "@/lib/projects";
import { getReplyTemplate } from "@/lib/reply-sheet/functions";
import { listSpecifications } from "@/lib/specification/import";
import { getWorkflow } from "@/lib/workflow/workflow";

export const Route = createFileRoute("/_app/projects/$projectId")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, specifications, commentSources, chains, workPackages, replyTemplate, intake] =
      await Promise.all([
        getProject({ data }),
        listSpecifications({ data }),
        listCommentSources({ data }),
        listChains({ data }),
        listWorkPackages({ data }),
        getReplyTemplate({ data }),
        getIntake({ data }),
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
      workflow,
    };
  },
  component: ProjectPage,
});

function ProjectPage() {
  const t = useT();
  const {
    project,
    specifications,
    commentSources,
    chains,
    workPackages,
    replyTemplate,
    intake,
    workflow,
  } = Route.useLoaderData();
  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-10 px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">{project.name}</h1>
        <div className="flex items-center gap-3">
          <Link
            to="/projects/$projectId/search"
            params={{ projectId: project.id }}
            className={buttonVariants({ variant: "outline" })}
          >
            <Search aria-hidden />
            {t("search.open")}
          </Link>
          {commentSources.length > 0 && (
            <>
              <ExportButton projectId={project.id} />
              <Link
                to="/projects/$projectId/review"
                params={{ projectId: project.id }}
                className={buttonVariants()}
              >
                {t("review.open")}
              </Link>
            </>
          )}
        </div>
      </div>
      {specifications.length > 0 && (
        <Link
          to="/projects/$projectId/requirements"
          params={{ projectId: project.id }}
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          {t("requirements.open")}
        </Link>
      )}
      {specifications.length > 0 && (
        <Link
          to="/projects/$projectId/checks"
          params={{ projectId: project.id }}
          className={buttonVariants({ variant: "outline", className: "self-start" })}
        >
          {t("checks.open")}
        </Link>
      )}
      <Link
        to="/projects/$projectId/register"
        params={{ projectId: project.id }}
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("register.open")}
      </Link>
      <Link
        to="/projects/$projectId/contract"
        params={{ projectId: project.id }}
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("contract.open")}
      </Link>
      <Link
        to="/projects/$projectId/dashboard"
        params={{ projectId: project.id }}
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("dashboard.open")}
      </Link>
      <Link
        to="/projects/$projectId/feedback"
        params={{ projectId: project.id }}
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("feedbackAdmin.open")}
      </Link>
      <Link
        to="/projects/$projectId/audit"
        params={{ projectId: project.id }}
        className={buttonVariants({ variant: "outline", className: "self-start" })}
      >
        {t("sampledAudit.open")}
      </Link>
      <SpecificationPanel
        projectId={project.id}
        specifications={specifications}
        workPackages={workPackages}
        intake={intake}
      />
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
