import {
  createFileRoute,
  Link,
  Outlet,
  redirect,
  useHydrated,
  useLocation,
  useParams,
  useRouter,
} from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarClock,
  ChevronDown,
  LayoutGrid,
  LogOut,
  Menu,
  Repeat2,
  Signpost,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { FirstProjectGuide, GUIDE_TITLE_ID, SHOW_GUIDE_ID } from "@/components/FirstProjectGuide";
import { BugButton } from "@/components/feedback/BugButton";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { navItem as item, ProjectNav, SettingsGroup } from "@/components/nav/SideNav";
import { SourceProvider } from "@/components/source/SourceViewer";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { getCurrentUser, signOut } from "@/lib/auth";
import { getGuideProgress } from "@/lib/guide";
import { getNavTrades } from "@/lib/nav";
import { isExternalAccount } from "@/lib/office/office";
import { savePreferences } from "@/lib/preferences";
import { listProjects } from "@/lib/projects";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ location, context }) => {
    const user = await getCurrentUser();
    if (!user) throw redirect({ to: "/login" });
    // The database refuses a session without its second factor where it is required; this only
    // routes to it.
    if (!user.secondFactorPassed) throw redirect({ to: "/second-factor" });
    const external = await isExternalAccount();
    // R12: a design office works from its own view; our register and imports are not its screens.
    const ours = location.pathname.match(
      /^\/projects\/([0-9a-f-]{36})(\/register|\/links|\/today)?\/?$/,
    );
    if (external && ours?.[1])
      throw redirect({ to: "/projects/$projectId/office", params: { projectId: ours[1] } });
    // R32: the first review cycle guide, on our side, for a person who has not hidden it.
    const projectId = location.pathname.match(/^\/projects\/([0-9a-f-]{36})/)?.[1];
    const [guide, navTrades] = await Promise.all([
      projectId && !external && !context.preferences.guideHidden
        ? getGuideProgress({ data: { projectId } }).catch(() => null)
        : null,
      // The menu only: a failure shows every trade screen, each of which reads under RLS.
      projectId && !external ? getNavTrades({ data: { projectId } }).catch(() => null) : null,
    ]);
    return { user, external, guide, navTrades };
  },
  loader: () => listProjects(),
  component: AppLayout,
});

/** The current project, and the others one click away. */
function ProjectSwitcher({ projectId }: { projectId: string }) {
  const t = useT();
  const projects = Route.useLoaderData();
  const current = projects.find((p) => p.id === projectId);
  const close = (event: React.MouseEvent<HTMLElement>) =>
    event.currentTarget.closest("details")?.removeAttribute("open");
  return (
    <details className="relative">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-full border bg-card px-3 text-sm font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        {current?.name}
        <ChevronDown aria-hidden className="size-4" />
      </summary>
      <nav
        aria-label={t("nav.projects")}
        className="absolute top-11 left-0 z-30 flex max-h-96 w-72 flex-col overflow-y-auto rounded-xl border bg-popover p-1.5 shadow-lg"
      >
        {projects.map((p) => (
          <Link
            key={p.id}
            to="/projects/$projectId"
            params={{ projectId: p.id }}
            onClick={close}
            className="truncate rounded-md px-3 py-2 text-sm hover:bg-muted aria-[current=page]:font-semibold"
          >
            {p.name}
          </Link>
        ))}
      </nav>
    </details>
  );
}

/** Shows the first review cycle guide again, for a person who hid it. */
function ShowGuide() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(savePreferences);
  return (
    <Button
      id={SHOW_GUIDE_ID}
      variant="outline"
      size="sm"
      disabled={!hydrated}
      onClick={async () => {
        await save({ data: { guideHidden: false } });
        await router.invalidate();
        requestAnimationFrame(() => document.getElementById(GUIDE_TITLE_ID)?.focus());
      }}
    >
      <Signpost aria-hidden />
      {t("guide.show")}
    </Button>
  );
}

/** Every signed-in screen: the sidebar, the project bar, the source viewer beside the content. */
function AppLayout() {
  const t = useT();
  const { deploymentAdmin, external, guide, navTrades, preferences } = Route.useRouteContext();
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { pathname } = useLocation();
  const doSignOut = useServerFn(signOut);
  // On a phone the menu folds behind one button, and closes once a screen is chosen.
  const [menuOpen, setMenuOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on each navigation.
  useEffect(() => setMenuOpen(false), [pathname]);
  return (
    <div className="min-h-screen bg-background md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only z-50 rounded-lg bg-card px-3 py-2 font-semibold text-link focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:outline-2 focus:outline-ring"
      >
        {t("nav.skipToContent")}
      </a>
      <aside className="flex flex-col px-2.5 py-3 md:sticky md:top-(--preview-h) md:h-[calc(100vh-var(--preview-h))] md:overflow-y-auto md:py-4">
        <div className="flex items-center gap-2 md:mb-4">
          <Link
            to="/projects"
            className="flex flex-1 items-center gap-2 rounded-lg px-3 py-1 text-[1.0625rem] focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Logo />
            <Wordmark />
          </Link>
          <button
            type="button"
            className="flex min-h-10 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring md:hidden"
            aria-expanded={menuOpen}
            aria-controls="side-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Menu aria-hidden className="size-[18px]" />
            {t("nav.menu")}
          </button>
        </div>
        <div
          id="side-menu"
          className={cn(
            "mt-3 flex-1 flex-col gap-0.5 md:mt-0 md:flex",
            menuOpen ? "flex" : "hidden",
          )}
        >
          {projectId && <ProjectNav projectId={projectId} external={external} trades={navTrades} />}
          <nav aria-label={t("nav.general")} className="md:mt-auto md:pt-4">
            <ul className="flex flex-col gap-0.5">
              <li>
                <Link to="/projects" activeOptions={{ exact: true }} className={item}>
                  <LayoutGrid aria-hidden />
                  {t("nav.projects")}
                </Link>
              </li>
              <li>
                <Link to="/deadlines" className={item}>
                  <CalendarClock aria-hidden />
                  {t("deadlines.open")}
                </Link>
              </li>
              {!external && (
                <li>
                  <Link to="/recurring" className={item}>
                    <Repeat2 aria-hidden />
                    {t("nav.recurring")}
                  </Link>
                </li>
              )}
              <SettingsGroup external={external} deploymentAdmin={deploymentAdmin} />
              <li>
                <button type="button" className={item} onClick={() => void doSignOut()}>
                  <LogOut aria-hidden />
                  {t("auth.signOut")}
                </button>
              </li>
            </ul>
          </nav>
          <div className="px-3 pt-2">
            <LanguageSwitcher />
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-col border-t bg-card md:mt-2 md:rounded-tl-2xl md:border-l">
        <header className="flex min-h-14 items-center gap-2 px-5">
          {projectId && <ProjectSwitcher projectId={projectId} />}
          <span className="flex-1" />
          {projectId && !external && preferences.guideHidden && <ShowGuide />}
          <BugButton />
        </header>
        {projectId && guide && <FirstProjectGuide projectId={projectId} progress={guide} />}
        <SourceProvider>
          <main id="content" tabIndex={-1} className="focus:outline-none">
            <Outlet />
          </main>
        </SourceProvider>
      </div>
    </div>
  );
}
