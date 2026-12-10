import type { ReactNode } from "react";
import { useT } from "@/i18n";

/** An explanation kept behind a "?": closed by default, opened by click or keyboard. */
export function Hint({
  children,
  id,
  align = "left",
}: {
  children: ReactNode;
  id?: string;
  align?: "left" | "right";
}) {
  const t = useT();
  return (
    <details className="group relative inline-block align-middle">
      <summary
        aria-label={t("help")}
        className="relative grid size-5.5 cursor-pointer list-none place-items-center rounded-full border after:absolute after:-inset-2.5 after:content-[''] text-xs font-bold text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
      >
        ?
      </summary>
      <div
        id={id}
        className={`absolute top-7 ${align === "left" ? "left-0" : "right-0"} z-30 w-80 rounded-lg bg-foreground p-3 text-sm leading-snug font-normal text-background shadow-lg`}
      >
        {children}
      </div>
    </details>
  );
}
