import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";
import { TenderItems } from "@/components/tender/TenderItems";
import { TENDER_ITEM_STATUSES } from "@/lib/tender/items";
import { TENDER_ITEM_KINDS } from "@/lib/tender/kinds";
import { getOfferItems } from "@/lib/tender/tender";

// R90: the offer assumptions register. For an account that does not read the tender file, this
// screen does not exist: the answer is that of an address the tool does not have.
const search = z.object({
  status: z.enum(TENDER_ITEM_STATUSES).optional().catch(undefined),
  kind: z.enum(TENDER_ITEM_KINDS).optional().catch(undefined),
});

export const Route = createFileRoute("/_app/projects/$projectId_/tender-assumptions")({
  validateSearch: search,
  loader: async ({ params }) => {
    const view = await getOfferItems({ data: { projectId: params.projectId } });
    if (!view) throw notFound();
    return { view };
  },
  component: TenderAssumptionsScreen,
});

function TenderAssumptionsScreen() {
  const { projectId } = Route.useParams();
  const { view } = Route.useLoaderData();
  const filter = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <TenderItems
      projectId={projectId}
      view={view}
      filter={filter}
      show={(next) => void navigate({ search: next })}
    />
  );
}
