import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ElectricalStatement } from "@/components/electrical/ElectricalStatement";
import { ZoneInventory } from "@/components/fire-safety/ZoneInventory";
import { useT } from "@/i18n";
import { getLighting, recordLightingZone } from "@/lib/lighting/lighting";

export const Route = createFileRoute("/_app/projects/$projectId_/lighting")({
  // The zone drawings are off unless switched on for the view by `drawings=on` (never stored).
  validateSearch: z.object({ drawings: z.enum(["on"]).optional() }),
  loaderDeps: ({ search }) => ({ drawings: search.drawings === "on" }),
  loader: ({ params, deps }) =>
    getLighting({ data: { projectId: params.projectId, drawings: deps.drawings } }),
  component: LightingPage,
});

function LightingPage() {
  const t = useT();
  return (
    <ZoneInventory
      ns="lighting"
      projectId={Route.useParams().projectId}
      data={Route.useLoaderData()}
      fields={[
        {
          name: "units",
          label: t("lighting.zones.units"),
          formLabel: t("lighting.form.units"),
          inputClass: "w-96",
        },
      ]}
      zoneInputClass="w-48"
      kindLabel={(kind: "unit") => t(`lighting.kinds.${kind}`)}
      record={(data) => recordLightingZone({ data })}
      statement={<ElectricalStatement />}
    />
  );
}
