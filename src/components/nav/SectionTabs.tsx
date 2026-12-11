import { Link, useLocation } from "@tanstack/react-router";
import { useT } from "@/i18n";
import type { Trade } from "@/lib/contract/contract";
import { sectionOf, shownTabs } from "./sections";

const tabClass =
  "flex min-h-10 shrink-0 items-center rounded-t-md border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring aria-[current=page]:border-link aria-[current=page]:font-semibold aria-[current=page]:text-foreground";

/**
 * The screens of the current section as a row of tabs (audit of simplicity, 2026-12-10): links,
 * not an ARIA tablist, since each tab is a page of its own with its address. The row scrolls
 * sideways on a narrow screen rather than wrapping.
 */
export function SectionTabs({
  projectId,
  trades,
  tender,
}: {
  projectId: string;
  /** The trades of the work packages the account sees; null when the project has none yet. */
  trades: readonly Trade[] | null;
  /** Whether the account reads the tender file of the project. */
  tender: boolean;
}) {
  const t = useT();
  const { pathname } = useLocation();
  const section = sectionOf(pathname);
  // The tender file's section shows no tab to an account that does not read it (its screens
  // answer "not found").
  if (!section || (section.tender && !tender)) return null;
  const tabs = shownTabs(section, trades);
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={t("nav.tabs.label")} data-section-tabs={section.id} className="border-b px-5">
      <ul className="-mb-px flex gap-1 overflow-x-auto md:flex-wrap md:overflow-visible">
        {tabs.map((tab) => (
          <li key={tab.segment} className="flex">
            <Link
              // Every tab takes the project id only: typed as the project page for that.
              to={`/projects/$projectId/${tab.segment}` as "/projects/$projectId"}
              params={{ projectId }}
              className={tabClass}
            >
              {t(tab.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
