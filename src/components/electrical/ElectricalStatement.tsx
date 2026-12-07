import { useT } from "@/i18n";

/**
 * R54 (ROADMAP.md, trade package 2): on the screens of an electrical power package, the tool says
 * that it replaces neither the initial verification of the installation by an inspection body nor
 * any certificate the installation needs before energising; the full statement one action away.
 */
export function ElectricalStatement() {
  const t = useT();
  return (
    <div
      data-testid="electrical-statement"
      className="rounded-md border border-amber-500/60 bg-amber-50 p-3 text-sm dark:bg-amber-950/30"
    >
      <details>
        <summary className="cursor-pointer font-medium">
          {t("checks.electricalLine")}{" "}
          <span className="text-muted-foreground">({t("checks.fireSafetyMore")})</span>
        </summary>
        <p className="mt-2 text-muted-foreground">{t("checks.electricalStatement")}</p>
      </details>
    </div>
  );
}
