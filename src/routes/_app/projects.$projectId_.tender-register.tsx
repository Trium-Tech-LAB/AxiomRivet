import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";
import { TenderRegister } from "@/components/tender/TenderRegister";
import { getTenderRegister, registerFilter } from "@/lib/tender/tender";

// R89: the tender register. For an account that does not read the tender file, this screen does
// not exist: the answer is that of an address the tool does not have.
const search = z.object({
  status: registerFilter.shape.status.catch(undefined),
  pass: registerFilter.shape.pass.catch(undefined),
  change: registerFilter.shape.change.catch(undefined),
  workPackage: registerFilter.shape.workPackage.catch(undefined),
  listed: registerFilter.shape.listed.catch(undefined),
  page: z.number().int().min(0).max(100_000).optional().catch(undefined),
});

export const Route = createFileRoute("/_app/projects/$projectId_/tender-register")({
  validateSearch: search,
  loaderDeps: ({ search: s }) => s,
  loader: async ({ params, deps }) => {
    const { page, ...filter } = deps;
    const register = await getTenderRegister({
      data: { projectId: params.projectId, filter, page },
    });
    if (!register) throw notFound();
    return { register };
  },
  component: TenderRegisterScreen,
});

function TenderRegisterScreen() {
  const { projectId } = Route.useParams();
  const { register } = Route.useLoaderData();
  const { page: _page, ...filter } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <TenderRegister
      projectId={projectId}
      register={register}
      filter={filter}
      show={(next, page) => void navigate({ search: { ...next, page: page || undefined } })}
    />
  );
}
