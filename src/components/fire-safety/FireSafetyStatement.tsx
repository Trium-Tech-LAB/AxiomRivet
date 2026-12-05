import type { ReactNode } from "react";
import { useT } from "@/i18n";

/**
 * Fire safety (ROADMAP.md, "Fire safety: what the tool must never claim"): the one-line statement
 * on every screen of a fire safety package, the full statement one action away.
 */
export function FireSafetyStatement({ children }: { children?: ReactNode }) {
  const t = useT();
  return (
    <div
      data-testid="fire-safety"
      className="flex flex-col gap-1 rounded-md border border-amber-500/60 bg-amber-50 p-3 text-sm dark:bg-amber-950/30"
    >
      <details>
        <summary className="cursor-pointer font-medium">
          {t("checks.fireSafetyLine")}{" "}
          <span className="text-muted-foreground">({t("checks.fireSafetyMore")})</span>
        </summary>
        <p className="mt-2 text-muted-foreground">{t("validation.fireSafety")}</p>
      </details>
      {children}
    </div>
  );
}
