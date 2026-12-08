import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ZoneInventory } from "@/components/fire-safety/ZoneInventory";
import { useT } from "@/i18n";
import type { Kind } from "@/lib/smoke/reconcile";
import { getSmoke, recordSmokeZone } from "@/lib/smoke/smoke";

export const Route = createFileRoute("/_app/projects/$projectId_/smoke")({
  // The zone drawings are off unless switched on for the view by `drawings=on` (never stored).
  validateSearch: z.object({ drawings: z.enum(["on"]).optional() }),
  loaderDeps: ({ search }) => ({ drawings: search.drawings === "on" }),
  loader: ({ params, deps }) =>
    getSmoke({ data: { projectId: params.projectId, drawings: deps.drawings } }),
  component: SmokePage,
});

function SmokePage() {
  const t = useT();
  return (
    <ZoneInventory
      ns="smoke"
      projectId={Route.useParams().projectId}
      data={Route.useLoaderData()}
      fields={[
        {
          name: "fans",
          label: t("smoke.zones.fans"),
          formLabel: t("smoke.form.fans"),
          inputClass: "w-56",
        },
        {
          name: "devices",
          label: t("smoke.zones.devices"),
          formLabel: t("smoke.form.devices"),
          inputClass: "w-72",
        },
      ]}
      zoneInputClass="w-32"
      kindLabel={(kind: Kind) => t(`smoke.kinds.${kind}`)}
      record={(data) => recordSmokeZone({ data })}
    />
  );
}
