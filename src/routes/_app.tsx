import {
  createFileRoute,
  Link,
  Outlet,
  redirect,
  useHydrated,
  useParams,
  useRouter,
} from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  Archive,
  BadgeCheck,
  Ban,
  BookCheck,
  BotMessageSquare,
  Calculator,
  CalendarClock,
  ChevronDown,
  ClipboardCheck,
  Compass,
  Fan,
  FilePen,
  FileSearch,
  FileText,
  Flag,
  FolderUp,
  Gauge,
  Landmark,
  Layers,
  LayoutGrid,
  Library,
  Lightbulb,
  Link2,
  ListChecks,
  ListTodo,
  LogOut,
  type LucideIcon,
  Mail,
  MessageCircleQuestionMark,
  MessageSquare,
  Network,
  Palette,
  Repeat,
  Repeat2,
  Scale,
  Search,
  Send,
  Settings,
  Signpost,
  Stethoscope,
  Sun,
  Tags,
  UserCog,
  Users,
  Wind,
} from "lucide-react";
import type { ReactNode } from "react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { FirstProjectGuide, GUIDE_TITLE_ID, SHOW_GUIDE_ID } from "@/components/FirstProjectGuide";
import { BugButton } from "@/components/feedback/BugButton";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { PARTY_ICON, partyColor } from "@/components/Party";
import { SourceProvider } from "@/components/source/SourceViewer";
import { Button } from "@/components/ui/button";
import { type MessageKey, useT } from "@/i18n";
import { getCurrentUser, signOut } from "@/lib/auth";
import { getGuideProgress } from "@/lib/guide";
import { isExternalAccount } from "@/lib/office/office";
import { savePreferences } from "@/lib/preferences";
import { listProjects } from "@/lib/projects";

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
    const guide =
      projectId && !external && !context.preferences.guideHidden
        ? await getGuideProgress({ data: { projectId } }).catch(() => null)
        : null;
    return { user, external, guide };
  },
  loader: () => listProjects(),
  component: AppLayout,
});

// Labels wrap in the side column rather than being cut; the phone bar scrolls on one line.
const item =
  "flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-[0.9375rem] leading-tight font-medium whitespace-nowrap text-foreground md:py-1.5 md:whitespace-normal hover:bg-card focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-link [&_svg]:size-[18px] [&_svg]:shrink-0";

function Group({ label, children }: { label?: MessageKey; children: ReactNode }) {
  const t = useT();
  return (
    <div className="flex gap-0.5 md:flex-col">
      {label && (
        <div className="hidden px-3 pt-4 pb-1 text-xs font-semibold text-muted-foreground md:block">
          {t(label)}
        </div>
      )}
      {children}
    </div>
  );
}

type ProjectPath = `/projects/$projectId${"" | `/${string}`}`;

/** The sections of a project, in the order of the mockup: what we hold, what waits, the tools. */
function ProjectNav({ projectId, external }: { projectId: string; external: boolean }) {
  const t = useT();
  const params = { projectId };
  const link = (to: ProjectPath, label: MessageKey, Icon: LucideIcon, exact = false) => (
    <Link
      // Every project section takes the project id only: typed as the project page for that.
      to={to as "/projects/$projectId"}
      params={params}
      activeOptions={{ exact, includeSearch: false }}
      className={item}
    >
      <Icon aria-hidden />
      {t(label)}
    </Link>
  );
  const holder = (holder: "design_office" | "project_manager", label: MessageKey) => {
    const Icon = PARTY_ICON[holder];
    return (
      <Link
        to="/projects/$projectId/register"
        params={params}
        search={{ holder }}
        activeOptions={{ includeSearch: true }}
        className={item}
      >
        <Icon aria-hidden style={{ color: partyColor(holder) }} />
        {t(label)}
      </Link>
    );
  };
  // R12: a design office sees its deliverables, the contract, search and the parties.
  if (external)
    return (
      <Group>
        {link("/projects/$projectId/office", "register.open", FileText)}
        {link("/projects/$projectId/notes", "notes.open", Calculator)}
        {link("/projects/$projectId/questions", "questions.open", MessageCircleQuestionMark)}
        {link("/projects/$projectId/refusals", "refusals.open", Ban)}
        {link("/projects/$projectId/contract", "contract.open", Landmark)}
        {link("/projects/$projectId/search", "search.open", Search)}
        {link("/projects/$projectId/assistant", "assistant.open", BotMessageSquare)}
        {link("/projects/$projectId/parties", "parties.open", Users)}
      </Group>
    );
  return (
    <>
      <Group>
        {link("/projects/$projectId/today", "today.open", Sun)}
        {link("/projects/$projectId/register", "register.open", FileText)}
        {link("/projects/$projectId/as-built", "asBuilt.open", Archive)}
        {link("/projects/$projectId/links", "links.open", Link2)}
        {link("/projects/$projectId/contract", "contract.open", Landmark)}
        {link("/projects/$projectId/change-orders", "changeOrders.open", FilePen)}
        {link("/projects/$projectId/requirements", "requirements.open", ListChecks)}
        {link("/projects/$projectId/datasheets", "datasheets.open", FileSearch)}
        {link("/projects/$projectId/references", "references.open", Library)}
        {link("/projects/$projectId/precedence", "precedence.open", Layers)}
        {link("/projects/$projectId", "nav.project", FolderUp, true)}
      </Group>
      <Group label="nav.groups.ours">
        {link("/projects/$projectId/checks", "checks.open", ClipboardCheck)}
        {link("/projects/$projectId/notes", "notes.open", Calculator)}
        {link("/projects/$projectId/tags", "tags.open", Tags)}
        {link("/projects/$projectId/smoke", "smoke.open", Wind)}
        {link("/projects/$projectId/lighting", "lighting.open", Lightbulb)}
        {link("/projects/$projectId/equipment", "equipment.open", Fan)}
        {link("/projects/$projectId/review", "review.open", MessageSquare)}
        {link("/projects/$projectId/follow-up", "followUp.open", ListTodo)}
        {link("/projects/$projectId/across", "across.open", Repeat)}
        {link("/projects/$projectId/interfaces", "interfaces.open", Network)}
      </Group>
      <Group label="nav.groups.waiting">
        {holder("design_office", "nav.withDesignOffice")}
        {holder("project_manager", "nav.withProjectManager")}
        {link("/projects/$projectId/orders", "orders.open", Send)}
        {link("/projects/$projectId/questions", "questions.open", MessageCircleQuestionMark)}
      </Group>
      <Group label="nav.groups.tools">
        {link("/projects/$projectId/search", "search.open", Search)}
        {link("/projects/$projectId/assistant", "assistant.open", BotMessageSquare)}
        {link("/projects/$projectId/steering", "steering.open", Compass)}
        {link("/projects/$projectId/dashboard", "dashboard.open", Gauge)}
        {link("/projects/$projectId/refusals", "refusals.open", Ban)}
        {link("/projects/$projectId/feedback", "feedbackAdmin.open", Flag)}
        {link("/projects/$projectId/audit", "sampledAudit.open", BookCheck)}
        {link("/projects/$projectId/parties", "parties.open", Users)}
      </Group>
    </>
  );
}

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
  const { deploymentAdmin, external, guide, preferences } = Route.useRouteContext();
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const doSignOut = useServerFn(signOut);
  return (
    <div className="min-h-screen bg-background md:grid md:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="flex flex-col gap-0.5 overflow-x-auto px-2.5 py-3 md:sticky md:top-(--preview-h) md:h-[calc(100vh-var(--preview-h))] md:overflow-y-auto md:py-4">
        <Link
          to="/projects"
          className="mb-2 flex items-center gap-2 rounded-lg px-3 py-1 text-[1.0625rem] focus-visible:outline-2 focus-visible:outline-ring md:mb-4"
        >
          <Logo />
          <Wordmark />
        </Link>
        <nav aria-label={t("nav.main")} className="flex gap-0.5 md:flex-col">
          {projectId && <ProjectNav projectId={projectId} external={external} />}
        </nav>
        <div className="flex flex-wrap gap-0.5 md:mt-auto md:flex-col md:pt-4">
          <Link to="/projects" activeOptions={{ exact: true }} className={item}>
            <LayoutGrid aria-hidden />
            {t("nav.projects")}
          </Link>
          <Link to="/deadlines" className={item}>
            <CalendarClock aria-hidden />
            {t("deadlines.open")}
          </Link>
          {!external && (
            <Link to="/recurring" className={item}>
              <Repeat2 aria-hidden />
              {t("nav.recurring")}
            </Link>
          )}
          {!external && (
            <Link to="/settings/validations" className={item}>
              <BadgeCheck aria-hidden />
              {t("validations.open")}
            </Link>
          )}
          {deploymentAdmin && (
            <Link to="/settings/model" className={item}>
              <Settings aria-hidden />
              {t("nav.modelSettings")}
            </Link>
          )}
          {deploymentAdmin && (
            <Link to="/settings/references" className={item}>
              <Scale aria-hidden />
              {t("nav.referenceSettings")}
            </Link>
          )}
          {deploymentAdmin && (
            <Link to="/settings/accounts" className={item}>
              <UserCog aria-hidden />
              {t("nav.accounts")}
            </Link>
          )}
          {deploymentAdmin && (
            <Link to="/settings/status" className={item}>
              <Stethoscope aria-hidden />
              {t("nav.status")}
            </Link>
          )}
          <Link to="/settings/appearance" className={item}>
            <Palette aria-hidden />
            {t("nav.appearance")}
          </Link>
          <Link to="/settings/notifications" className={item}>
            <Mail aria-hidden />
            {t("nav.notifications")}
          </Link>
          <button type="button" className={item} onClick={() => void doSignOut()}>
            <LogOut aria-hidden />
            {t("auth.signOut")}
          </button>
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
          <main>
            <Outlet />
          </main>
        </SourceProvider>
      </div>
    </div>
  );
}
