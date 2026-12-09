import {
  BadgeX,
  BookOpenText,
  Calculator,
  Cpu,
  Droplets,
  Files,
  Flame,
  FlaskConical,
  Hammer,
  History,
  type LucideIcon,
  MessageSquareText,
  Quote,
  SearchCheck,
  Sparkles,
  Table2,
  TriangleAlert,
  Upload,
  UserCheck,
  Wifi,
  Wind,
  Wrench,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { ROLE, Section } from "./Section";

/** The sections of the simple page, in the order of the presentation video. */
export const SIMPLE_SECTIONS = [
  "problem",
  "solution",
  "how",
  "examples",
  "benefits",
  "trades",
  "limits",
] as const;

type Item = { id: string; icon: LucideIcon };

const PROBLEMS = [
  { id: "pile", icon: Files },
  { id: "recompute", icon: Calculator },
  { id: "article", icon: BookOpenText },
  { id: "tables", icon: Table2 },
  { id: "rework", icon: Hammer },
] as const satisfies readonly Item[];

const SOLUTION = [
  { id: "source", icon: Quote },
  { id: "compute", icon: SearchCheck },
  { id: "reply", icon: MessageSquareText },
  { id: "decide", icon: UserCheck },
] as const satisfies readonly Item[];

const BENEFITS = [
  { id: "source", icon: Quote },
  { id: "early", icon: SearchCheck },
  { id: "trace", icon: History },
] as const satisfies readonly Item[];

const TRADES = [
  { id: "hvac", icon: Wind },
  { id: "power", icon: Zap },
  { id: "lowCurrent", icon: Wifi },
  { id: "sprinkler", icon: Droplets },
  { id: "piping", icon: Wrench },
] as const satisfies readonly Item[];

const LIMITS = [
  { id: "certify", icon: BadgeX },
  { id: "rules", icon: TriangleAlert },
  { id: "measured", icon: FlaskConical },
] as const satisfies readonly Item[];

function IconBadge({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full bg-selected text-link",
        className,
      )}
    >
      <Icon aria-hidden className="size-5" />
    </span>
  );
}

/**
 * The page for people who do not work with software: the story of the presentation video
 * (problem, what the tool does, how, three examples, what you gain, trades, limits), in plain
 * words. The expert version keeps the detail (model, rule engine, proof).
 */
export function SimpleHome() {
  const t = useT();
  return (
    <>
      <Section id="problem" title={t("home.simple.problem.title")}>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {PROBLEMS.map(({ id, icon }) => (
            <li key={id} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
              <IconBadge icon={icon} className="bg-muted text-foreground" />
              <span>
                <span className="block font-semibold leading-snug">
                  {t(`home.simple.problem.${id}.title`)}
                </span>
                <span className="mt-1 block text-sm text-muted-foreground">
                  {t(`home.simple.problem.${id}.text`)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="solution" title={t("home.simple.solution.title")}>
        <ul className="grid gap-3 sm:grid-cols-2">
          {SOLUTION.map(({ id, icon }) => (
            <li
              key={id}
              className={cn(
                "flex items-center gap-3 rounded-xl border bg-card p-4 text-lg",
                id === "decide" && ROLE.person.ring,
              )}
            >
              <IconBadge icon={icon} />
              <span className="font-medium">{t(`home.simple.solution.${id}`)}</span>
            </li>
          ))}
        </ul>
      </Section>

      <How />
      <Examples />

      <Section id="benefits" title={t("home.simple.benefits.title")}>
        <ul className="grid gap-3 md:grid-cols-3">
          {BENEFITS.map(({ id, icon }) => (
            <li key={id} className="flex items-center gap-3 rounded-xl border bg-card p-4">
              <IconBadge icon={icon} />
              <span className="font-medium">{t(`home.simple.benefits.${id}`)}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="trades" title={t("home.simple.trades.title")}>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {TRADES.map(({ id, icon }) => (
            <li key={id} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
              <IconBadge icon={icon} />
              <span className="font-semibold leading-snug">{t(`home.simple.trades.${id}`)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 flex items-start gap-2 text-sm">
          <Flame
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-orange-700 dark:text-orange-400"
          />
          {t("home.simple.trades.fire")}
        </p>
      </Section>

      <Section id="limits" title={t("home.simple.limits.title")}>
        <ul className="grid gap-3 md:grid-cols-3">
          {LIMITS.map(({ id, icon }) => (
            <li key={id} className="flex gap-3 rounded-xl border bg-card p-4">
              <IconBadge icon={icon} className="bg-muted text-foreground" />
              <span>
                <span className="block font-semibold">{t(`home.simple.limits.${id}.title`)}</span>
                <span className="block text-sm text-muted-foreground">
                  {t(`home.simple.limits.${id}.text`)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

/** Three steps, numbered; the middle one shows who reads (the AI) and who computes (a program). */
function How() {
  const t = useT();
  return (
    <Section id="how" title={t("home.simple.how.title")}>
      <ol className="grid gap-4 lg:grid-cols-3">
        <Step n={1} icon={Upload} title={t("home.simple.how.upload.title")}>
          <p className="text-muted-foreground">{t("home.simple.how.upload.text")}</p>
        </Step>
        <Step n={2} icon={Sparkles} title={t("home.simple.how.read.title")}>
          <p className={cn("flex gap-2 rounded-lg p-3 text-sm", ROLE.model.chip)}>
            <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t("home.simple.how.read.ai")}
          </p>
          <p className={cn("mt-2 flex gap-2 rounded-lg p-3 text-sm", ROLE.machine.chip)}>
            <Cpu aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t("home.simple.how.read.program")}
          </p>
        </Step>
        <Step n={3} icon={UserCheck} title={t("home.simple.how.decide.title")}>
          <p className={cn("rounded-lg p-3 text-sm", ROLE.person.chip)}>
            {t("home.simple.how.decide.text")}
          </p>
        </Step>
      </ol>
      <p className="mt-4 max-w-3xl text-sm text-muted-foreground">
        {t("home.simple.how.safeguard")}
      </p>
    </Section>
  );
}

function Step({
  n,
  icon: Icon,
  title,
  children,
}: {
  n: number;
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="rounded-xl border bg-card p-5">
      <div className="mb-3 flex items-center gap-3">
        <span className="relative">
          <IconBadge icon={Icon} className="size-12" />
          <span
            aria-hidden
            className="absolute -top-1 -right-1 grid size-6 place-items-center rounded-full bg-[#111827] text-xs font-bold text-[#f1f5f9]"
          >
            {n}
          </span>
        </span>
        <h3 className="text-lg font-semibold leading-snug">{title}</h3>
      </div>
      {children}
    </li>
  );
}

/** The video's three examples, on an invented project. */
function Examples() {
  const t = useT();
  const tile = "rounded-lg border bg-background p-3";
  const label = "block text-xs font-medium text-muted-foreground uppercase tracking-wide";
  return (
    <Section id="examples" title={t("home.simple.examples.title")}>
      <p className="-mt-4 mb-6 inline-block rounded-full border bg-muted px-3 py-1 text-sm">
        {t("home.simple.examples.fictional")}
      </p>
      <div className="grid gap-4 lg:grid-cols-3">
        <article aria-labelledby="ex-note" className="rounded-xl border bg-card p-5">
          <h3 id="ex-note" className="mb-4 text-lg font-semibold">
            {t("home.simple.examples.note.title")}
          </h3>
          <dl className="grid gap-2">
            <div className={tile}>
              <dt className={label}>{t("home.simple.examples.note.requirement")}</dt>
              <dd className="mt-1 font-medium">{t("home.simple.examples.note.requirementText")}</dd>
            </div>
            <div className={tile}>
              <dt className={label}>{t("home.simple.examples.note.values")}</dt>
              <dd className="mt-1 font-medium">{t("home.simple.examples.note.valuesText")}</dd>
            </div>
            <div className={cn(tile, "border-orange-600 dark:border-orange-400")}>
              <dt className={label}>{t("home.simple.examples.note.result")}</dt>
              <dd className="mt-1 text-2xl font-semibold">
                {t("home.simple.examples.note.resultText")}
              </dd>
              <dd className="mt-1 text-sm font-medium text-orange-800 dark:text-orange-300">
                {t("home.simple.examples.note.gap")}
              </dd>
            </div>
          </dl>
          <p className={cn("mt-3 rounded-lg p-3 text-sm", ROLE.person.chip)}>
            {t("home.simple.examples.note.decide")}
          </p>
        </article>

        <article aria-labelledby="ex-comment" className="rounded-xl border bg-card p-5">
          <h3 id="ex-comment" className="mb-4 text-lg font-semibold">
            {t("home.simple.examples.comment.title")}
          </h3>
          <p className="flex gap-3">
            <IconBadge icon={MessageSquareText} />
            <span>{t("home.simple.examples.comment.propose")}</span>
          </p>
          <dl className="mt-4 grid gap-2">
            <div className={tile}>
              <dt className={label}>{t("home.simple.examples.comment.remark")}</dt>
              <dd className="mt-1 font-medium">{t("home.simple.examples.comment.remarkText")}</dd>
            </div>
            <div className={cn(tile, ROLE.model.chip)}>
              <dt className="block text-xs font-medium tracking-wide uppercase">
                {t("home.simple.examples.comment.reply")}
              </dt>
              <dd className="mt-1">{t("home.simple.examples.comment.replyText")}</dd>
            </div>
            <div className={tile}>
              <dt className={label}>{t("home.simple.examples.comment.passage")}</dt>
              <dd className="mt-1">
                <mark className="rounded bg-yellow-200 px-1 text-foreground dark:bg-yellow-900">
                  {t("home.simple.examples.comment.passageText")}
                </mark>
              </dd>
            </div>
          </dl>
          <p className={cn("mt-3 rounded-lg p-3 text-sm", ROLE.person.chip)}>
            {t("home.simple.examples.comment.decide")}
          </p>
        </article>

        <article aria-labelledby="ex-daily" className="rounded-xl border bg-card p-5">
          <h3 id="ex-daily" className="mb-4 text-lg font-semibold">
            {t("home.simple.examples.daily.title")}
          </h3>
          <p>{t("home.simple.examples.daily.text")}</p>
          <ul aria-hidden className="mt-4 grid grid-cols-2 gap-2">
            {(
              [
                ["us", 1],
                ["office", 3],
                ["manager", 0],
                ["late", 1],
              ] as const
            ).map(([id, n]) => (
              <li
                key={id}
                className={cn(tile, id === "late" && "border-orange-600 dark:border-orange-400")}
              >
                <span className="block text-xl font-semibold">{n}</span>
                <span className="block text-xs text-muted-foreground">
                  {t(`home.simple.examples.daily.${id}`)}
                </span>
              </li>
            ))}
          </ul>
        </article>
      </div>
    </Section>
  );
}
