import { createFileRoute } from "@tanstack/react-router";
import { ProjectArchive } from "@/components/archive/ProjectArchive";
import { OwnerChanges, OwnershipTransfer } from "@/components/workflow/OwnershipTransfer";
import { MembersPanel } from "@/components/workflow/WorkflowPanel";
import { useT } from "@/i18n";
import { getProject } from "@/lib/projects";
import { listOwnerChanges, listTransferable } from "@/lib/workflow/ownership";
import { getWorkflow } from "@/lib/workflow/workflow";

// The project's settings (audit of simplicity, 2026-12-10): its members and their roles, its
// owner, its archive. Moved off the page where documents are added, which only adds documents.
export const Route = createFileRoute("/_app/projects/$projectId_/settings")({
  loader: async ({ params }) => {
    const data = { projectId: params.projectId };
    const [project, workflow, transferable, ownerChanges] = await Promise.all([
      getProject({ data }),
      getWorkflow({ data }),
      listTransferable(),
      listOwnerChanges({ data }),
    ]);
    return {
      project,
      workflow,
      // Set for the owner of the project, and for a deployment administrator who is a member.
      ownership: transferable.find((p) => p.projectId === params.projectId) ?? null,
      ownerChanges,
    };
  },
  component: ProjectSettingsPage,
});

function ProjectSettingsPage() {
  const { project, workflow, ownership, ownerChanges } = Route.useLoaderData();
  const t = useT();
  return (
    <section className="flex max-w-5xl flex-col gap-10 px-5 pt-4 pb-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        {t("nav.projectSettings")}
      </h1>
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
