import {
  Building2,
  FileText,
  type LucideIcon,
  MessageSquareText,
  Quote,
  SearchCheck,
  Waypoints,
} from "lucide-react";
import { useId } from "react";
import { Logo } from "@/components/brand/Logo";
import { type MessageKey, useT } from "@/i18n";
import { Arrow } from "./Section";

type Item = { icon: LucideIcon; label: MessageKey; hint: MessageKey };

const INPUTS: Item[] = [
  { icon: FileText, label: "home.flow.contract", hint: "home.flow.contractHint" },
  { icon: Building2, label: "home.flow.deliverables", hint: "home.flow.deliverablesHint" },
  { icon: MessageSquareText, label: "home.flow.comments", hint: "home.flow.commentsHint" },
];
const OUTPUTS: Item[] = [
  { icon: Quote, label: "home.flow.replies", hint: "home.flow.repliesHint" },
  { icon: SearchCheck, label: "home.flow.gaps", hint: "home.flow.gapsHint" },
  { icon: Waypoints, label: "home.flow.steering", hint: "home.flow.steeringHint" },
];

/** What goes in, the tool, what comes out: three cards on each side of the logo. */
export function Overview() {
  const t = useT();
  return (
    <figure
      aria-label={t("home.flow.label")}
      className="grid items-center gap-4 rounded-2xl border bg-card p-4 sm:p-6 lg:grid-cols-[1fr_auto_auto_auto_1fr]"
    >
      <Column title={t("home.flow.in")} items={INPUTS} />
      <Arrow />
      <div className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-[#111827] px-6 py-5 text-[#f1f5f9]">
        <Logo onNight className="h-12" />
        <span className="font-bold tracking-tight">{t("app.name")}</span>
      </div>
      <Arrow />
      <Column title={t("home.flow.out")} items={OUTPUTS} />
    </figure>
  );
}

function Column({ title, items }: { title: string; items: Item[] }) {
  const t = useT();
  const id = useId();
  return (
    <div>
      <p
        id={id}
        className="mb-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase"
      >
        {title}
      </p>
      <ul aria-labelledby={id} className="grid gap-2">
        {items.map(({ icon: Icon, label, hint }) => (
          <li key={label} className="flex items-start gap-3 rounded-xl border bg-background p-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-selected text-link">
              <Icon aria-hidden className="size-5" />
            </span>
            <span>
              <span className="block font-medium leading-snug">{t(label)}</span>
              <span className="block text-sm text-muted-foreground">{t(hint)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
