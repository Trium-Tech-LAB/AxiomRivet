import { Building2, Stamp, User } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import type { Holder } from "@/lib/register/rank";
import { cn } from "@/lib/utils";

export const PARTY_ICON = { us: User, design_office: Building2, project_manager: Stamp } as const;
/** The party's fixed colour, as a CSS value: dots, track segments, icons. */
export const partyColor = (party: Holder) => `var(--party-${party.replace("_", "-")})`;

/** A party, always with its icon and its label (the label may carry the step: "Us · Sort"). */
export function PartyChip({
  party,
  children,
  className,
}: {
  party: Holder;
  children?: ReactNode;
  className?: string;
}) {
  const t = useT();
  const Icon = PARTY_ICON[party];
  const v = party.replace("_", "-");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full py-0.5 pr-2.5 pl-2 text-[0.8125rem] font-semibold whitespace-nowrap",
        className,
      )}
      style={{ background: `var(--party-${v}-soft)`, color: `var(--party-${v}-text)` }}
    >
      <Icon aria-hidden className="size-3.5" />
      {children ?? t(`register.holders.${party}`)}
    </span>
  );
}
