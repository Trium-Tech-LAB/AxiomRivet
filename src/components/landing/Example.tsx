import { Check, Cpu, FlaskConical, Sigma, TriangleAlert, UserCheck } from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { Arrow, ROLE, Section } from "./Section";

/** The scale of the bars, in m/s: the limit sits at 5 of 7. */
const SCALE = 7;
const LIMIT = 5;

const DUCTS = [
  { id: "ductA", velocity: 4.5 },
  { id: "ductB", velocity: 6 },
] as const;

/**
 * One invented requirement checked on two ducts, from the quoted passage to the decision. The
 * bars are decoration: each value and its reading are written beside them.
 */
export function Example() {
  const t = useT();
  return (
    <Section id="example" title={t("home.example.title")}>
      <div className="rounded-2xl border bg-card p-4 sm:p-6">
        <p className="mb-5 inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
          <FlaskConical aria-hidden className="size-3.5" />
          {t("home.example.fictional")}
        </p>
        <div className="grid gap-3 lg:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1.4fr]">
          <Stage title={t("home.example.requirement")}>
            <blockquote className="border-l-4 border-link pl-3 italic">
              {t("home.example.requirementText")}
            </blockquote>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("home.example.requirementSource")}
            </p>
          </Stage>
          <Arrow />
          <Stage title={t("home.example.values")}>
            <ul className="grid gap-2 text-sm">
              {DUCTS.map(({ id }) => (
                <li key={id}>
                  <span className="font-medium">{t(`home.example.${id}`)}</span>
                  <br />
                  <span className="text-muted-foreground">{t(`home.example.${id}Values`)}</span>
                </li>
              ))}
            </ul>
            <Tag tone="person" icon={<UserCheck aria-hidden className="size-3.5" />}>
              {t("home.how.who.person")}
            </Tag>
          </Stage>
          <Arrow />
          <Stage title={t("home.example.calculation")}>
            <p className="rounded-lg bg-muted p-2 text-sm font-medium">
              {t("home.example.formula")}
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Tag tone="machine" icon={<Cpu aria-hidden className="size-3.5" />}>
                {t("home.example.engine")}
              </Tag>
              <Tag tone="machine" icon={<Sigma aria-hidden className="size-3.5" />}>
                {t("home.example.lean")}
              </Tag>
            </div>
          </Stage>
          <Arrow />
          <Stage title={t("home.example.result")}>
            <ul className="grid gap-4">
              {DUCTS.map(({ id, velocity }) => {
                const over = velocity > LIMIT;
                return (
                  <li key={id}>
                    <p className="flex items-start gap-1.5 text-sm">
                      {over ? (
                        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-late" />
                      ) : (
                        <Check
                          aria-hidden
                          className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-400"
                        />
                      )}
                      <span>
                        <span className="font-medium">{t(`home.example.${id}`)}</span>{" "}
                        {t(`home.example.${id}Result`)}
                      </span>
                    </p>
                    <Bar value={velocity} over={over} />
                  </li>
                );
              })}
            </ul>
            <p className="text-right text-xs text-muted-foreground">{t("home.example.limit")}</p>
          </Stage>
        </div>
        <div className="mt-5 flex flex-wrap gap-2 text-xs font-medium">
          <span className="rounded-full border px-3 py-1">{t("home.example.assurance")}</span>
          <span className="rounded-full border border-late/40 bg-late-soft px-3 py-1 text-late">
            {t("home.example.status")}
          </span>
        </div>
        <p className="mt-4 flex gap-2 text-sm">
          <UserCheck
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-400"
          />
          {t("home.example.decision")}
        </p>
      </div>
    </Section>
  );
}

function Stage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-background p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

function Tag({
  tone,
  icon,
  children,
}: {
  tone: "person" | "machine";
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        ROLE[tone].chip,
      )}
    >
      {icon}
      {children}
    </span>
  );
}

/** A value against the limit: the filled part is the value, the dark tick is the limit. */
function Bar({ value, over }: { value: number; over: boolean }) {
  return (
    <div aria-hidden className="relative mt-2 h-3 rounded-full bg-muted">
      <div
        className={cn(
          "h-full rounded-full",
          over ? "bg-late" : "bg-emerald-600 dark:bg-emerald-500",
        )}
        style={{ width: `${(value / SCALE) * 100}%` }}
      />
      <div
        className="absolute -top-1 -bottom-1 w-0.5 bg-foreground"
        style={{ left: `${(LIMIT / SCALE) * 100}%` }}
      />
    </div>
  );
}
