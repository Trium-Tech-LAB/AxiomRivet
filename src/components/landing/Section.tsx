import { ArrowDown, ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A landing section: its own landmark, named by its heading, reachable from the page's menu. */
export function Section({
  id,
  title,
  intro,
  children,
  className,
}: {
  id: string;
  title: string;
  intro?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn("scroll-mt-12 border-t py-14", className)}
    >
      <h2 id={`${id}-title`} className="text-2xl font-semibold tracking-tight sm:text-3xl">
        {title}
      </h2>
      {intro && <p className="mt-2 max-w-2xl text-muted-foreground">{intro}</p>}
      <div className="mt-8">{children}</div>
    </section>
  );
}

/**
 * The three roles the page explains, one colour each and always with an icon and a word: the
 * model proposes (dashed, it can be wrong), the programs compute and prove, a person decides.
 */
export const ROLE = {
  model: {
    ring: "border-2 border-dashed border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-950/50 dark:text-amber-200",
    chip: "border border-dashed border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-950/50 dark:text-amber-200",
  },
  machine: {
    ring: "border-2 border-indigo-600 bg-indigo-50 text-indigo-900 dark:border-indigo-400 dark:bg-indigo-950/50 dark:text-indigo-200",
    chip: "border border-indigo-600 bg-indigo-50 text-indigo-900 dark:border-indigo-400 dark:bg-indigo-950/50 dark:text-indigo-200",
  },
  person: {
    ring: "border-2 border-emerald-700 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-950/50 dark:text-emerald-200",
    chip: "border border-emerald-700 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-950/50 dark:text-emerald-200",
  },
} as const;
export type Role = keyof typeof ROLE;

/** The arrow between two stages: down on a phone, across on a wide screen. */
export function Arrow() {
  return (
    <div aria-hidden className="flex items-center justify-center text-muted-foreground">
      <ArrowDown className="size-7 lg:hidden" />
      <ArrowRight className="hidden size-7 lg:block" />
    </div>
  );
}
