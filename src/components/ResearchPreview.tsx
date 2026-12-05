import { useT } from "@/i18n";

/**
 * The "research preview" label (R33, Publication in docs/ROADMAP.md): the first thing of every
 * screen, the sign-in screen included, one line kept at the top above everything else. What is
 * sticky or full-screen below it starts under it (--preview-h in src/styles.css), so that no layout
 * covers it. It adds to the "not validated, indicative result" labels and never replaces them.
 */
export function ResearchPreview() {
  const t = useT();
  return (
    <aside
      data-testid="research-preview"
      className="sticky top-0 z-[60] flex h-(--preview-h) items-center justify-center gap-x-2 overflow-hidden border-b bg-muted px-4 text-xs whitespace-nowrap text-foreground"
    >
      <strong className="font-semibold">{t("preview.label")}</strong>
      <span className="hidden truncate text-muted-foreground md:inline">{t("preview.detail")}</span>
    </aside>
  );
}
