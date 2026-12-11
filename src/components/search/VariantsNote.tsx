import { useT } from "@/i18n";
import type { Variants } from "@/lib/search/reformulation";

/**
 * R117: what was searched beside a question, shown on demand; a variant is never a source. A call
 * that failed says that the question was searched as written.
 */
export function VariantsNote({ variants }: { variants: Variants }) {
  const t = useT();
  if (variants.outcome === "failed")
    return (
      <p className="text-xs text-muted-foreground" data-testid="variants-failed">
        {t("reformulation.failed")}
      </p>
    );
  if (variants.texts.length === 0) return null;
  return (
    <details className="text-xs text-muted-foreground" data-testid="variants">
      <summary className="cursor-pointer">
        {t.plural("reformulation.searchedAs", variants.texts.length)}
      </summary>
      <ul className="mt-1 list-disc pl-5">
        {variants.texts.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <p className="mt-1">{t("reformulation.notSources")}</p>
    </details>
  );
}
