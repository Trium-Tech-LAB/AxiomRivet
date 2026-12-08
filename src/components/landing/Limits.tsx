import {
  BadgeX,
  Flame,
  FlaskConical,
  type LucideIcon,
  Server,
  TriangleAlert,
  UserCheck,
} from "lucide-react";
import { useT } from "@/i18n";
import { Section } from "./Section";

type Limit = "certify" | "person" | "rules" | "fire" | "data" | "measured";

const LIMITS: { id: Limit; icon: LucideIcon }[] = [
  { id: "certify", icon: BadgeX },
  { id: "person", icon: UserCheck },
  { id: "rules", icon: TriangleAlert },
  { id: "fire", icon: Flame },
  { id: "data", icon: Server },
  { id: "measured", icon: FlaskConical },
];

/** The research preview's honesty, stated before anyone signs in. */
export function Limits() {
  const t = useT();
  return (
    <Section id="limits" title={t("home.limits.title")}>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LIMITS.map(({ id, icon: Icon }) => (
          <li key={id} className="flex gap-3 rounded-xl border bg-card p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-foreground">
              <Icon aria-hidden className="size-5" />
            </span>
            <span>
              <span className="block font-semibold">{t(`home.limits.${id}.title`)}</span>
              <span className="block text-sm text-muted-foreground">
                {t(`home.limits.${id}.text`)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
