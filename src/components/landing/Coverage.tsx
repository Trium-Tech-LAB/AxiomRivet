import {
  Cable,
  CalendarClock,
  Check,
  Droplets,
  Fan,
  Flame,
  History,
  Landmark,
  Link2,
  type LucideIcon,
  MessagesSquare,
  RotateCw,
  ScanSearch,
  ShowerHead,
  Zap,
} from "lucide-react";
import { PartyChip } from "@/components/Party";
import { type MessageKey, useT } from "@/i18n";
import type { Holder } from "@/lib/register/rank";
import { Section } from "./Section";

const CYCLE: { id: "draft" | "check" | "approve" | "visa" | "sort" | "back"; party: Holder }[] = [
  { id: "draft", party: "design_office" },
  { id: "check", party: "us" },
  { id: "approve", party: "us" },
  { id: "visa", party: "project_manager" },
  { id: "sort", party: "us" },
  { id: "back", party: "design_office" },
];

type Trade = "hvac" | "power" | "lowCurrent" | "sprinkler" | "piping";
type CheckId = "a" | "b" | "c" | "d" | "e";

const TRADES: { id: Trade; icon: LucideIcon; checks: CheckId[]; fireSafety: boolean }[] = [
  { id: "hvac", icon: Fan, checks: ["a", "b", "c", "d", "e"], fireSafety: true },
  { id: "power", icon: Zap, checks: ["a", "b", "c", "d", "e"], fireSafety: false },
  { id: "lowCurrent", icon: Cable, checks: ["a", "b", "c", "d"], fireSafety: true },
  { id: "sprinkler", icon: ShowerHead, checks: ["a", "b", "c", "d"], fireSafety: true },
  { id: "piping", icon: Droplets, checks: ["a", "b", "c", "d", "e"], fireSafety: false },
];

const MORE: { key: MessageKey; icon: LucideIcon }[] = [
  { key: "home.coverage.review", icon: ScanSearch },
  { key: "home.coverage.steering", icon: CalendarClock },
  { key: "home.coverage.interfaces", icon: Link2 },
  { key: "home.coverage.changes", icon: History },
  { key: "home.coverage.assistant", icon: MessagesSquare },
];

export function Coverage() {
  const t = useT();
  return (
    <Section id="coverage" title={t("home.coverage.title")}>
      <h3 className="text-lg font-semibold">{t("home.coverage.cycleTitle")}</h3>
      <Cycle />

      <h3 className="mt-12 text-lg font-semibold">{t("home.coverage.tradesTitle")}</h3>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {TRADES.map(({ id, icon: Icon, checks, fireSafety }) => (
          <li key={id} className="flex flex-col rounded-2xl border bg-card p-4">
            <span className="grid size-11 place-items-center rounded-xl bg-selected text-link">
              <Icon aria-hidden className="size-6" />
            </span>
            <h4 className="mt-3 font-semibold">{t(`home.coverage.${id}.name`)}</h4>
            <ul className="mt-2 grid flex-1 content-start gap-1.5 text-sm">
              {checks.map((c) => (
                <li key={c} className="flex gap-1.5">
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-link" />
                  {t(`home.coverage.${id}.${c}` as MessageKey)}
                </li>
              ))}
            </ul>
            {fireSafety && (
              <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-late-soft p-2 text-xs font-medium text-late">
                <Flame aria-hidden className="size-4 shrink-0" />
                {t("home.coverage.fireSafety")}
              </p>
            )}
          </li>
        ))}
      </ul>

      <h3 className="mt-12 text-lg font-semibold">{t("home.coverage.moreTitle")}</h3>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {MORE.map(({ key, icon: Icon }) => (
          <li key={key} className="flex items-center gap-3 rounded-xl border bg-card p-3 text-sm">
            <Icon aria-hidden className="size-6 shrink-0 text-link" />
            {t(key)}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * The deliverable's loop over the contract baseline: six steps, each with the party that holds
 * the document (colour, icon and name), back to the design office for the next index.
 */
function Cycle() {
  const t = useT();
  return (
    <div className="mt-4">
      <ol className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {CYCLE.map(({ id, party }, index) => (
          <li
            key={id}
            className="relative flex flex-col gap-2 rounded-xl border-t-4 bg-card p-3 shadow-xs"
            style={{ borderTopColor: `var(--party-${party.replace("_", "-")})` }}
          >
            <span className="flex items-center justify-between gap-2">
              <PartyChip party={party} />
              <span aria-hidden className="text-sm font-bold text-muted-foreground">
                {index + 1}
              </span>
            </span>
            <span className="flex items-start gap-1.5 text-sm font-medium">
              {id === "back" && <RotateCw aria-hidden className="mt-0.5 size-4 shrink-0" />}
              {t(`home.coverage.${id}`)}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex items-center gap-3 rounded-xl bg-[#111827] p-4 text-[#f1f5f9]">
        <Landmark aria-hidden className="size-7 shrink-0 text-primary" />
        <p>
          <span className="font-semibold">{t("home.coverage.baseline")}</span>
          <span className="block text-sm text-slate-300">{t("home.coverage.baselineText")}</span>
        </p>
      </div>
    </div>
  );
}
