import { createFileRoute, notFound } from "@tanstack/react-router";
import { TenderHandover } from "@/components/tender/TenderHandover";
import { getTenderHandover } from "@/lib/tender/tender";

// R89: the handover sheet of the offer. For an account that does not read the tender file, this
// screen does not exist: the answer is that of an address the tool does not have.
export const Route = createFileRoute("/_app/projects/$projectId_/tender-handover")({
  loader: async ({ params }) => {
    const handover = await getTenderHandover({ data: { projectId: params.projectId } });
    if (!handover) throw notFound();
    return { handover };
  },
  component: TenderHandoverScreen,
});

function TenderHandoverScreen() {
  const { projectId } = Route.useParams();
  const { handover } = Route.useLoaderData();
  return <TenderHandover projectId={projectId} handover={handover} />;
}
