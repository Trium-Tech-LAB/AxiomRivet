import type { ReactNode } from "react";

/** A titled, counted list of a reconciliation: its items, or `empty` when it has none. */
export function GapList({
  testId,
  title,
  count,
  empty,
  feedback,
  children,
}: {
  testId: string;
  title: string;
  count: number;
  empty: string;
  /** For a list of possible gaps: the report on the list as a whole (what it missed). */
  feedback?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} data-testid={testId} className="flex flex-col gap-1 text-sm">
      <h3 className="font-medium">
        {title} ({count})
      </h3>
      {feedback && <div data-testid={`${testId}-feedback`}>{feedback}</div>}
      {count === 0 ? (
        <p className="text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-1">{children}</ul>
      )}
    </section>
  );
}
