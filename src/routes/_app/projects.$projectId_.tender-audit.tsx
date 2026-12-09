import { createFileRoute, notFound } from "@tanstack/react-router";
import { TenderAudit } from "@/components/tender/TenderAudit";
import { getTenderAudits } from "@/lib/tender/tender";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// R89b: the sampled audit of the tender file's findings. For an account that does not read the
// tender file, this screen does not exist: the answer is that of an address the tool does not
// have. A reader who does not run audits is told who does.
export const Route = createFileRoute("/_app/projects/$projectId_/tender-audit")({
  validateSearch: (search: Record<string, unknown>): { audit?: string } =>
    typeof search.audit === "string" && UUID.test(search.audit) ? { audit: search.audit } : {},
  loaderDeps: ({ search }) => ({ audit: search.audit }),
  loader: async ({ params, deps }) => {
    const audits = await getTenderAudits({
      data: { projectId: params.projectId, auditId: deps.audit },
    });
    if (!audits) throw notFound();
    return { audits };
  },
  component: TenderAuditScreen,
});

function TenderAuditScreen() {
  const { projectId } = Route.useParams();
  const { audits } = Route.useLoaderData();
  return <TenderAudit projectId={projectId} audits={audits} />;
}
