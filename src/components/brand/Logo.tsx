import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * The maintainer's logo: the "A" night blue on light themes and slate white on night blue, the
 * roof in the person's accent fill (R32), a night-blue dot.
 */
export function Logo({ className, onNight = false }: { className?: string; onNight?: boolean }) {
  return (
    <svg viewBox="0 0 100 90" aria-hidden="true" className={cn("h-7 w-auto shrink-0", className)}>
      <path
        data-part="letter"
        d="M50 8 L91 80 H70 L50 44 L30 80 H9 Z"
        fill={onNight ? "#f1f5f9" : "var(--logo-a)"}
      />
      <path data-part="roof" d="M50 44 L72 57 L72 68 L28 68 L28 57 Z" fill="var(--primary)" />
      <circle cx="50" cy="59" r="6" fill="#111827" />
    </svg>
  );
}

/** "Axiom" in the text colour, "Rivet" in the accent text on light, in the accent fill on night blue. */
export function Wordmark({ onNight = false }: { onNight?: boolean }) {
  const name = useT()("app.name");
  // The name is one catalog entry; the wordmark colours its second word, "Rivet".
  return (
    <span className="font-bold tracking-tight">
      {name.slice(0, 5)}
      <span className={onNight ? "text-primary" : "text-link"}>{name.slice(5)}</span>
    </span>
  );
}
