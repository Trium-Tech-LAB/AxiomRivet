import { Link, useHydrated, useLocation, useRouter, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarClock,
  CircleUser,
  FolderOpen,
  LayoutGrid,
  ListTodo,
  LogOut,
  MessageCircleQuestion,
  Plus,
  Server,
  SlidersHorizontal,
  SquareStack,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { BugButton } from "@/components/feedback/BugButton";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { SourceProvider } from "@/components/source/SourceViewer";
import { HelpButton, TourProvider, type TourState } from "@/components/tour/Tour";
import { useT } from "@/i18n";
import { signOut } from "@/lib/auth";
import { savePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

// The simple interface's frame (docs/UI-SIMPLE.md): one bar on top with four entries and the
// "Add documents" button, a bar of shortcuts at the bottom of a phone, and the screen centred
// below. No side menu and no tabs: the rare screens stay in the complete interface.

const entry =
  "flex min-h-11 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-[0.9375rem] font-semibold text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-selected aria-[current=page]:text-foreground";
const menuItem =
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[0.9375rem] hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-[18px] [&_svg]:text-muted-foreground";
const phoneEntry =
  "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-xs font-semibold text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:text-link [&_svg]:size-5";

/** Closes the account menu when a link in it is followed. */
const close = (event: React.MouseEvent<HTMLElement>) =>
  event.currentTarget.closest("details")?.removeAttribute("open");

/** The account menu: settings, language, the way back to the complete interface, sign out. */
function AccountMenu({ deploymentAdmin }: { deploymentAdmin: boolean }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(savePreferences);
  const doSignOut = useServerFn(signOut);
  const details = useRef<HTMLDetailsElement>(null);
  const { pathname } = useLocation();
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on each navigation.
  useEffect(() => details.current?.removeAttribute("open"), [pathname]);
  return (
    <details ref={details} className="relative" data-tour="account">
      <summary
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full border bg-card hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
        aria-label={t("simple.account")}
        title={t("simple.account")}
      >
        <CircleUser aria-hidden className="size-6" />
      </summary>
      <div className="absolute top-13 right-0 z-40 flex w-72 flex-col gap-0.5 rounded-xl border bg-popover p-1.5 shadow-lg">
        <Link to="/projects" activeOptions={{ exact: true }} onClick={close} className={menuItem}>
          <LayoutGrid aria-hidden />
          {t("simple.nav.projects")}
        </Link>
        <Link to="/deadlines" onClick={close} className={menuItem}>
          <CalendarClock aria-hidden />
          {t("simple.deadlines")}
        </Link>
        <Link to="/settings/appearance" onClick={close} className={menuItem}>
          <SlidersHorizontal aria-hidden />
          {t("simple.settings")}
        </Link>
        {deploymentAdmin && (
          <Link to="/settings/status" onClick={close} className={menuItem}>
            <Server aria-hidden />
            {t("simple.serverSettings")}
          </Link>
        )}
        <button
          type="button"
          className={menuItem}
          disabled={!hydrated}
          data-testid="simple-to-full"
          onClick={async () => {
            await save({ data: { uiMode: "full" } });
            await router.invalidate();
          }}
        >
          <SquareStack aria-hidden />
          {t("simple.toFull")}
        </button>
        <div className="px-3 py-2">
          <LanguageSwitcher />
        </div>
        <button type="button" className={menuItem} onClick={() => void doSignOut()}>
          <LogOut aria-hidden />
          {t("auth.signOut")}
        </button>
      </div>
    </details>
  );
}

/** Every signed-in screen of the simple interface. */
export function SimpleShell({
  projectId,
  switcher,
  deploymentAdmin,
  external = false,
  tours,
  children,
}: {
  projectId?: string;
  switcher: ReactNode;
  deploymentAdmin: boolean;
  /** A design office: its To do is its own screen, and it adds documents of its own there. */
  external?: boolean;
  /** What the person did with the guided tours (docs/UI-SIMPLE.md, "Guided tours"). */
  tours: TourState;
  children: ReactNode;
}) {
  const t = useT();
  const params = projectId ? { projectId } : undefined;
  // Search lives in Documents: its screen keeps the entry marked.
  const onSearch = useRouterState({
    select: (s) => s.location.pathname.endsWith("/search"),
  });
  // A design office's To do and Add are one screen: To do is current only without `add`.
  const todoSearch = external ? { add: undefined } : {};
  const todoActive = { includeSearch: external, explicitUndefined: external };
  return (
    <TourProvider
      projectId={projectId}
      external={external}
      deploymentAdmin={deploymentAdmin}
      initial={tours}
    >
      <div className="flex min-h-screen flex-col bg-background" data-interface="simple">
        <a
          href="#content"
          className="sr-only z-50 rounded-lg bg-card px-3 py-2 font-semibold text-link focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:outline-2 focus:outline-ring"
        >
          {t("nav.skipToContent")}
        </a>
        <header className="sticky top-(--preview-h) z-30 flex items-center gap-3 border-b bg-card px-4 py-2.5 lg:gap-4 lg:px-6">
          <Link
            to="/projects"
            activeOptions={{ exact: true }}
            className="flex items-center gap-2 rounded-lg py-1 text-[1.0625rem] focus-visible:outline-2 focus-visible:outline-ring"
            data-tour="logo"
          >
            <Logo />
            <span className="max-xl:sr-only">
              <Wordmark />
            </span>
          </Link>
          <div className="min-w-0 flex-1 lg:max-w-48 lg:flex-none xl:max-w-xs" data-tour="project">
            {switcher}
          </div>
          {params ? (
            <nav aria-label={t("simple.nav.label")} className="hidden flex-1 gap-1 lg:flex">
              <Link
                to={external ? "/projects/$projectId/office" : "/projects/$projectId/today"}
                params={params}
                search={todoSearch}
                activeOptions={todoActive}
                className={entry}
                data-tour="navToday"
              >
                {t("simple.nav.today")}
              </Link>
              <Link
                to={external ? "/projects/$projectId/search" : "/projects/$projectId/register"}
                params={params}
                className={cn(entry, onSearch && "bg-selected text-foreground")}
                data-tour="navDocuments"
              >
                {t("simple.nav.documents")}
              </Link>
              {/* A design office asks the assistant from the complete interface. */}
              {!external && (
                <Link
                  to="/projects/$projectId/assistant"
                  params={params}
                  className={entry}
                  data-tour="navAssistant"
                >
                  {t("simple.nav.assistant")}
                </Link>
              )}
            </nav>
          ) : (
            <span className="hidden flex-1 lg:block" />
          )}
          {params && (
            <Link
              to={external ? "/projects/$projectId/office" : "/projects/$projectId"}
              params={params}
              search={external ? { add: true } : {}}
              activeOptions={{ exact: true, includeSearch: true }}
              className="hidden min-h-11 items-center gap-2 whitespace-nowrap rounded-lg bg-primary px-4 text-[0.9375rem] font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:flex"
              data-tour="add"
            >
              <Plus aria-hidden className="size-[18px]" />
              <span className="xl:hidden">{t("simple.nav.addShort")}</span>
              <span className="max-xl:hidden">
                {t(external ? "simple.nav.addOne" : "simple.nav.add")}
              </span>
            </Link>
          )}
          <HelpButton />
          <span className="flex" data-tour="bug">
            <BugButton iconOnly />
          </span>
          <AccountMenu deploymentAdmin={deploymentAdmin} />
        </header>
        <SourceProvider>
          <main
            id="content"
            tabIndex={-1}
            className={cn("flex-1 focus:outline-none", params && "pb-24 lg:pb-0")}
          >
            <div className="mx-auto w-full max-w-6xl">{children}</div>
          </main>
        </SourceProvider>
        {params && (
          <nav
            aria-label={t("simple.nav.phone")}
            className="fixed inset-x-0 bottom-0 z-30 flex gap-1 border-t bg-card px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:hidden"
          >
            <Link
              to={external ? "/projects/$projectId/office" : "/projects/$projectId/today"}
              params={params}
              search={todoSearch}
              activeOptions={todoActive}
              className={phoneEntry}
              data-tour="navToday"
            >
              <ListTodo aria-hidden />
              {t("simple.nav.today")}
            </Link>
            <Link
              to={external ? "/projects/$projectId/search" : "/projects/$projectId/register"}
              params={params}
              className={cn(phoneEntry, onSearch && "text-link")}
              data-tour="navDocuments"
            >
              <FolderOpen aria-hidden />
              {t("simple.nav.documents")}
            </Link>
            {!external && (
              <Link
                to="/projects/$projectId/assistant"
                params={params}
                className={phoneEntry}
                data-tour="navAssistant"
              >
                <MessageCircleQuestion aria-hidden />
                {t("simple.nav.assistant")}
              </Link>
            )}
            <Link
              to={external ? "/projects/$projectId/office" : "/projects/$projectId"}
              params={params}
              search={external ? { add: true } : {}}
              activeOptions={{ exact: true, includeSearch: true }}
              className={phoneEntry}
              data-tour="add"
            >
              <Plus aria-hidden />
              {t("simple.nav.addShort")}
            </Link>
          </nav>
        )}
      </div>
    </TourProvider>
  );
}
