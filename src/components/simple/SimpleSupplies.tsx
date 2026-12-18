// The long-lead supplies in the simple interface (docs/UI-SIMPLE.md, "The long-lead supplies"): the
// two lists of R98 first (the latest day to order passed with no order, then to order soon with the
// datasheet not approved), the other supplies followed folded, then the equipment with no supply
// dates yet, folded. Each supply is the complete screen's own cell: its dates, its two derived days
// and the form that records new ones. The equipment list, its datasheets, proposals and drawings
// stay on the complete screen.
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { SupplyCell } from "@/components/equipment/Supplies";
import { ScreenTour } from "@/components/tour/Tour";
import { useT } from "@/i18n";
import type { getEquipment } from "@/lib/equipment/equipment";
import type { SuppliesRead, Supply } from "@/lib/supplies/supplies";

type Equipment = Awaited<ReturnType<typeof getEquipment>>;

const GROUPS = ["order_late", "to_order_soon", "followed", "none"] as const;
type Group = (typeof GROUPS)[number];

const tourOf: Record<Group, string> = {
  order_late: "supplyLate",
  to_order_soon: "supplySoon",
  followed: "supplyFollowed",
  none: "supplyNone",
};

function SupplyGroup({
  group,
  title,
  detail,
  children,
}: {
  group: Group;
  title: string;
  detail: string;
  children: ReactNode;
}) {
  const titleId = useId();
  // What needs nothing now stays folded.
  if (group === "followed" || group === "none")
    return (
      <details
        className="flex flex-col gap-4"
        data-tour={tourOf[group]}
        data-testid={`simple-supplies-${group}`}
      >
        <summary className="cursor-pointer text-xl font-semibold">{title}</summary>
        <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
        <ul className="mt-4 flex flex-col gap-4">{children}</ul>
      </details>
    );
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4"
      data-tour={tourOf[group]}
      data-testid={`simple-supplies-${group}`}
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={titleId} className="text-xl font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      <ul className="flex flex-col gap-4">{children}</ul>
    </section>
  );
}

/** One piece of equipment: its tag, designation, package and datasheet, then its supply. */
function Item({
  equipmentId,
  tag,
  designation,
  packageCode,
  datasheet,
  supply,
  canWrite,
}: {
  equipmentId: string;
  tag: string;
  designation: string;
  packageCode: string;
  datasheet: string;
  supply: Supply | undefined;
  canWrite: boolean;
}) {
  return (
    <li
      id={`item-${equipmentId}`}
      className="flex flex-col gap-2 rounded-xl border bg-card px-5 py-4 text-sm"
      data-testid="simple-supply"
    >
      <p className="text-[0.9375rem] font-medium">
        {tag}
        {designation && ` · ${designation}`}
        {packageCode && ` · ${packageCode}`}
      </p>
      <p className="text-muted-foreground">{datasheet}</p>
      <SupplyCell equipmentId={equipmentId} tag={tag} supply={supply} canWrite={canWrite} />
    </li>
  );
}

export function SimpleSupplies({
  projectId,
  equipment,
  supplies,
}: {
  projectId: string;
  equipment: Equipment;
  supplies: SuppliesRead | null;
}) {
  const t = useT();
  const code = (id: string | null) => equipment.workPackages.find((w) => w.id === id)?.code ?? "";
  const datasheetOf = (s: Supply) =>
    s.datasheet
      ? t(s.datasheet.approved ? "supplies.approved" : "supplies.notApproved", {
          code: s.datasheet.code,
        })
      : t(s.datasheetHidden ? "supplies.datasheetHidden" : "supplies.noDatasheet");
  const listed = new Set(
    supplies
      ? [...supplies.lists.order_late, ...supplies.lists.to_order_soon].map((s) => s.equipmentId)
      : [],
  );
  const followed = (supplies?.supplies ?? []).filter((s) => !listed.has(s.equipmentId));
  const withSupply = new Set((supplies?.supplies ?? []).map((s) => s.equipmentId));
  const without = equipment.lines.filter((l) => !withSupply.has(l.id));
  const supplyItem = (s: Supply) => (
    <Item
      key={s.equipmentId}
      equipmentId={s.equipmentId}
      tag={s.tag}
      designation={s.designation}
      packageCode={code(s.workPackageId)}
      datasheet={datasheetOf(s)}
      supply={s}
      canWrite={equipment.canWrite}
    />
  );
  const late = supplies?.lists.order_late ?? [];
  const soon = supplies?.lists.to_order_soon ?? [];
  return (
    <section
      className="flex flex-col gap-8 px-4 pt-8 pb-12 sm:px-6 md:pt-10"
      data-testid="simple-supplies"
    >
      <ScreenTour screen="supplies" />
      <div className="flex flex-col gap-1.5">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("supplies.title")}</h1>
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.supplies.intro")}</p>
      </div>
      {equipment.external || !supplies ? (
        <p className="text-[0.9375rem] text-muted-foreground">{t("equipment.external")}</p>
      ) : (
        <>
          {late.length + soon.length + followed.length + without.length === 0 && (
            <p
              className="text-[0.9375rem] text-muted-foreground"
              data-testid="simple-supplies-empty"
            >
              {t("simple.supplies.empty")}
            </p>
          )}
          {late.length > 0 && (
            <SupplyGroup
              group="order_late"
              title={t.plural("simple.supplies.groups.order_late.title", late.length)}
              detail={t("simple.supplies.groups.order_late.detail")}
            >
              {late.map(supplyItem)}
            </SupplyGroup>
          )}
          {soon.length > 0 && (
            <SupplyGroup
              group="to_order_soon"
              title={t.plural("simple.supplies.groups.to_order_soon.title", soon.length)}
              detail={t.plural("simple.supplies.groups.to_order_soon.detail", supplies.dueSoonDays)}
            >
              {soon.map(supplyItem)}
            </SupplyGroup>
          )}
          {followed.length > 0 && (
            <SupplyGroup
              group="followed"
              title={t.plural("simple.supplies.groups.followed.title", followed.length)}
              detail={t("simple.supplies.groups.followed.detail")}
            >
              {followed.map(supplyItem)}
            </SupplyGroup>
          )}
          {without.length > 0 && (
            <SupplyGroup
              group="none"
              title={t.plural("simple.supplies.groups.none.title", without.length)}
              detail={t("simple.supplies.groups.none.detail")}
            >
              {without.map((l) => (
                <Item
                  key={l.id}
                  equipmentId={l.id}
                  tag={l.tag}
                  designation={l.designation}
                  packageCode={code(l.workPackageId)}
                  datasheet={
                    l.datasheet
                      ? t("simple.supplies.datasheet", { code: l.datasheet.code })
                      : t("supplies.noDatasheet")
                  }
                  supply={undefined}
                  canWrite={equipment.canWrite}
                />
              ))}
            </SupplyGroup>
          )}
        </>
      )}
      <Link
        to="/projects/$projectId/equipment"
        params={{ projectId }}
        search={{ full: true }}
        className="self-start text-[0.9375rem] font-semibold text-link underline underline-offset-4"
        data-tour="supplyFull"
      >
        {t("simple.supplies.openFull")}
      </Link>
    </section>
  );
}
