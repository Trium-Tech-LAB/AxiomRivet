import {
  Check,
  Cpu,
  Gavel,
  type LucideIcon,
  Plus,
  ShieldCheck,
  Sigma,
  Sparkles,
  Upload,
  UserCheck,
  X,
} from "lucide-react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { ROLE, type Role, Section } from "./Section";

type Step = "upload" | "read" | "validate" | "compute" | "prove" | "decide";

const STEPS: { id: Step; icon: LucideIcon; role: Role }[] = [
  { id: "upload", icon: Upload, role: "person" },
  { id: "read", icon: Sparkles, role: "model" },
  { id: "validate", icon: UserCheck, role: "person" },
  { id: "compute", icon: Cpu, role: "machine" },
  { id: "prove", icon: Sigma, role: "machine" },
  { id: "decide", icon: Gavel, role: "person" },
];

const LEGEND: { role: Role; icon: LucideIcon }[] = [
  { role: "model", icon: Sparkles },
  { role: "machine", icon: Cpu },
  { role: "person", icon: UserCheck },
];

/**
 * The six steps as a timeline: across on a wide screen, down on a phone. An ordered list, so a
 * screen reader reads the steps in order; the lines and circles are decoration.
 */
export function HowItWorks() {
  const t = useT();
  return (
    <Section id="how" title={t("home.how.title")} intro={t("home.how.intro")}>
      <ul className="mb-8 flex flex-wrap gap-2">
        {LEGEND.map(({ role, icon: Icon }) => (
          <li
            key={role}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium",
              ROLE[role].chip,
            )}
          >
            <Icon aria-hidden className="size-4" />
            {t(`home.how.legend.${role}`)}
          </li>
        ))}
      </ul>
      <ol className="grid gap-6 lg:grid-cols-6 lg:gap-4">
        {STEPS.map(({ id, icon: Icon, role }, index) => (
          <li key={id} className="relative flex gap-4 lg:flex-col lg:items-center lg:text-center">
            {index < STEPS.length - 1 && (
              <>
                <span
                  aria-hidden
                  className="absolute top-14 -bottom-4 left-6 w-0.5 bg-border lg:hidden"
                />
                <span
                  aria-hidden
                  className="absolute top-6 left-[calc(50%+1.75rem)] hidden h-0.5 w-[calc(100%-2.5rem)] bg-border lg:block"
                />
              </>
            )}
            <span
              aria-hidden
              className={cn(
                "relative grid size-12 shrink-0 place-items-center rounded-full",
                ROLE[role].ring,
              )}
            >
              <Icon className="size-6" />
              <span className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-foreground text-[0.7rem] font-bold text-background">
                {index + 1}
              </span>
            </span>
            <div className="pb-2">
              <h3 className="font-semibold leading-snug">{t(`home.how.${id}.title`)}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t(`home.how.${id}.text`)}</p>
              <span
                className={cn(
                  "mt-2 inline-block rounded-full px-2 py-0.5 text-xs font-medium",
                  ROLE[role].chip,
                )}
              >
                {t(`home.how.who.${role}`)}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** The model against the engine and Lean: what each can do, cannot do, and its safeguard. */
export function Why() {
  const t = useT();
  return (
    <Section id="why" title={t("home.why.title")} intro={t("home.why.intro")}>
      <div className="grid items-stretch gap-4 md:grid-cols-[1fr_auto_1fr]">
        <Card side="llm" tone="model" icon={Sparkles} />
        <div aria-hidden className="grid place-items-center text-muted-foreground">
          <Plus className="size-8" />
        </div>
        <Card side="proof" tone="machine" icon={Sigma} />
      </div>
      <p className="mt-4 flex items-center gap-3 rounded-xl border-2 border-emerald-700 bg-emerald-50 p-4 font-medium text-emerald-900 dark:border-emerald-400 dark:bg-emerald-950/50 dark:text-emerald-200">
        <UserCheck aria-hidden className="size-6 shrink-0" />
        {t("home.why.together")}
      </p>
    </Section>
  );
}

function Card({ side, tone, icon: Icon }: { side: "llm" | "proof"; tone: Role; icon: LucideIcon }) {
  const t = useT();
  return (
    <article className="flex flex-col rounded-2xl border bg-card p-5">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cn("grid size-11 place-items-center rounded-full", ROLE[tone].ring)}
        >
          <Icon className="size-5" />
        </span>
        <h3 className="text-lg font-semibold">{t(`home.why.${side}.title`)}</h3>
      </div>
      <ul className="my-4 grid flex-1 content-start gap-3">
        <li className="flex gap-2">
          <Check
            aria-hidden
            className="mt-0.5 size-5 shrink-0 text-emerald-700 dark:text-emerald-400"
          />
          {t(`home.why.${side}.can`)}
        </li>
        <li className="flex gap-2">
          <X aria-hidden className="mt-0.5 size-5 shrink-0 text-late" />
          {t(`home.why.${side}.cannot`)}
        </li>
      </ul>
      <p className="flex gap-2 rounded-lg bg-muted p-3 text-sm">
        <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-link" />
        {t(`home.why.${side}.guard`)}
      </p>
    </article>
  );
}
