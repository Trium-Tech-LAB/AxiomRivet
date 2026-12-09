import { createFileRoute, notFound } from "@tanstack/react-router";
import { TenderQuotes } from "@/components/tender/TenderQuotes";
import { getTenderQuotes } from "@/lib/tender/tender";

// R91: the equipment priced in the quotes of the tender file. For an account that does not read
// the tender file, this screen does not exist: the answer is that of an address the tool does
// not have.
export const Route = createFileRoute("/_app/projects/$projectId_/tender-quotes")({
  loader: async ({ params }) => {
    const view = await getTenderQuotes({ data: { projectId: params.projectId } });
    if (!view) throw notFound();
    return { view };
  },
  component: TenderQuotesScreen,
});

function TenderQuotesScreen() {
  const { projectId } = Route.useParams();
  const { view } = Route.useLoaderData();
  return <TenderQuotes projectId={projectId} view={view} />;
}
