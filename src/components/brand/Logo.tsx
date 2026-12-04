import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

/** The maintainer's logo: the "A" in the ink colour, the roof in the brand fill, a night-blue dot. */
export function Logo({ className, onNight = false }: { className?: string; onNight?: boolean }) {
  return (
    <svg viewBox="0 0 100 90" aria-hidden="true" className={cn("h-7 w-auto shrink-0", className)}>
      <path d="M50 8 L91 80 H70 L50 44 L30 80 H9 Z" fill={onNight ? "#f1f5f9" : "#111827"} />
      <path d="M50 44 L72 57 L72 68 L28 68 L28 57 Z" fill="#38bdf8" />
      <circle cx="50" cy="59" r="6" fill="#111827" />
    </svg>
  );
}

/** "Axiom" in the text colour, "Rivet" in the link blue on light, in sky blue on night blue. */
export function Wordmark({ onNight = false }: { onNight?: boolean }) {
  const name = useT()("app.name");
  // The name is one catalog entry; the wordmark colours its second word, "Rivet".
  return (
    <span className="font-bold tracking-tight">
      {name.slice(0, 5)}
      <span className={onNight ? "text-[#38bdf8]" : "text-link"}>{name.slice(5)}</span>
    </span>
  );
}
