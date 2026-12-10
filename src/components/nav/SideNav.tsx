import { Link, useLocation } from "@tanstack/react-router";
import {
  Archive,
  BadgeCheck,
  Ban,
  BookCheck,
  BotMessageSquare,
  Calculator,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Compass,
  Cpu,
  Droplets,
  Fan,
  FilePen,
  FileSearch,
  FileText,
  Flag,
  FolderLock,
  FolderUp,
  Gauge,
  Handshake,
  Hourglass,
  Landmark,
  Layers,
  Library,
  Lightbulb,
  Link2,
  ListChecks,
  ListFilter,
  ListTodo,
  type LucideIcon,
  Mail,
  MessageCircleQuestionMark,
  MessageSquare,
  MessagesSquare,
  Network,
  NotebookPen,
  PackageSearch,
  Palette,
  PlugZap,
  Repeat,
  Scale,
  ScanSearch,
  Search,
  Send,
  Settings,
  Siren,
  Stethoscope,
  Sun,
  Tags,
  UserCheck,
  UserCog,
  Users,
  Wind,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { PARTY_ICON, partyColor } from "@/components/Party";
import { type MessageKey, useT } from "@/i18n";
import type { Trade } from "@/lib/contract/contract";
import { cn } from "@/lib/utils";

/** A menu line. Labels wrap in the side column rather than being cut. */
export const navItem =
  "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-[0.9375rem] leading-tight font-medium text-foreground hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-link [&_svg]:size-[18px] [&_svg]:shrink-0";

const groupButton =
  "flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm font-semibold text-foreground hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";

type ProjectPath = `/projects/$projectId${"" | `/${string}`}`;
type Holder = "design_office" | "project_manager";

interface ProjectItem {
  to: ProjectPath;
  label: MessageKey;
  icon: LucideIcon;
  /** Active only on this exact path (the project page itself). */
  exact?: boolean;
  /** The register filtered on who holds the deliverable. */
  holder?: Holder;
  /** Shown only to an account that sees a work package of one of these trades. */
  trades?: readonly Trade[];
  /** Shown only to an account that reads the tender file (R86): absent for the others. */
  tender?: boolean;
}

interface ProjectGroup {
  id: string;
  label: MessageKey;
  items: ProjectItem[];
}

const p = (
  segment: string,
  label: MessageKey,
  icon: LucideIcon,
  extra: Partial<ProjectItem> = {},
): ProjectItem => ({
  to: (segment ? `/projects/$projectId/${segment}` : "/projects/$projectId") as ProjectPath,
  label,
  icon,
  ...extra,
});

/**
 * Always shown: the everyday jobs, as the mockup's short menu (audit of simplicity, 2026-12-10).
 * Every other screen stays one click away, under "More tools".
 */
const PROJECT_TOP: ProjectItem[] = [
  p("today", "today.open", Sun),
  p("", "nav.project", FolderUp, { exact: true }),
  p("register", "register.open", FileText),
  p("review", "review.open", MessageSquare),
  p("checks", "checks.open", ClipboardCheck),
  p("questions", "questions.open", MessageCircleQuestionMark),
  p("search", "search.open", Search),
  p("assistant", "assistant.open", BotMessageSquare),
];

/** The other screens of our side, by purpose: headings inside the one folded "More tools" group. */
const PROJECT_GROUPS: ProjectGroup[] = [
  {
    id: "deliverables",
    label: "nav.groups.deliverables",
    items: [
      p("register", "nav.withDesignOffice", PARTY_ICON.design_office, { holder: "design_office" }),
      p("register", "nav.withProjectManager", PARTY_ICON.project_manager, {
        holder: "project_manager",
      }),
      p("orders", "orders.open", Send),
      p("pm-questions", "pmQuestions.open", MessagesSquare),
      p("links", "links.open", Link2),
      p("refusals", "refusals.open", Ban),
      p("reviewers", "reviewers.open", UserCheck),
      p("as-built", "asBuilt.open", Archive),
      p("snags", "snags.open", ClipboardList),
    ],
  },
  {
    id: "remarks",
    label: "nav.groups.remarks",
    items: [p("follow-up", "followUp.open", ListTodo), p("across", "across.open", Repeat)],
  },
  {
    id: "verification",
    label: "nav.groups.verification",
    items: [
      p("notes", "notes.open", Calculator),
      p("tags", "tags.open", Tags),
      p("equipment", "equipment.open", Fan),
      p("smoke", "smoke.open", Wind, { trades: ["hvac", "smoke_control"] }),
      p("lighting", "lighting.open", Lightbulb, { trades: ["electrical_power"] }),
      p("fire-detection", "fireDetection.open", Siren, { trades: ["low_current"] }),
      p("sprinkler", "sprinklerInstallations.open", Droplets, { trades: ["sprinkler"] }),
      p("loads", "loads.open", PlugZap, { trades: ["electrical_power"] }),
      p("points", "points.open", Cpu),
    ],
  },
  {
    id: "contract",
    label: "nav.groups.contract",
    items: [
      p("contract", "contract.open", Landmark),
      p("change-orders", "changeOrders.open", FilePen),
      p("requirements", "requirements.open", ListChecks),
      p("datasheets", "datasheets.open", FileSearch),
      p("references", "references.open", Library),
      p("precedence", "precedence.open", Layers),
      p("baseline-review", "baselineReview.open", ScanSearch),
      p("tender", "tender.open", FolderLock, { tender: true }),
      p("tender-register", "tender.register.open", ListFilter, { tender: true }),
      p("tender-assumptions", "tender.items.open", NotebookPen, { tender: true }),
      p("tender-quotes", "tender.quotes.open", PackageSearch, { tender: true }),
      p("tender-handover", "tender.handover.open", Handshake, { tender: true }),
      p("tender-audit", "tender.audit.open", ListChecks, { tender: true }),
    ],
  },
  {
    id: "steering",
    label: "nav.groups.steering",
    items: [
      p("steering", "steering.open", Compass),
      p("dashboard", "dashboard.open", Gauge),
      p("late-returns", "lateReturns.open", Hourglass),
      p("interfaces", "interfaces.open", Network),
    ],
  },
  {
    id: "access",
    label: "nav.groups.access",
    items: [
      p("parties", "parties.open", Users),
      p("feedback", "feedbackAdmin.open", Flag),
      p("audit", "sampledAudit.open", BookCheck),
    ],
  },
];

/** R12: a design office sees its deliverables, the contract, search and the parties: few enough not to fold. */
const OFFICE_ITEMS: ProjectItem[] = [
  p("office", "register.open", FileText),
  p("notes", "notes.open", Calculator),
  p("questions", "questions.open", MessageCircleQuestionMark),
  p("refusals", "refusals.open", Ban),
  p("contract", "contract.open", Landmark),
  p("search", "search.open", Search),
  p("assistant", "assistant.open", BotMessageSquare),
  p("parties", "parties.open", Users),
];

/** The path segment after the project id: "" on the project page itself. */
const segmentOf = (pathname: string) =>
  pathname.match(/^\/projects\/[0-9a-f-]{36}\/?([^/]*)/)?.[1] ?? null;
const segmentOfItem = (item: ProjectItem) => item.to.split("/")[3] ?? "";

/** The group holding the screen at this path, if any. */
export function projectGroupOf(pathname: string): string | undefined {
  const segment = segmentOf(pathname);
  if (segment === null || PROJECT_TOP.some((i) => segmentOfItem(i) === segment)) return undefined;
  return PROJECT_GROUPS.some((g) => g.items.some((i) => segmentOfItem(i) === segment))
    ? MORE_GROUP
    : undefined;
}

/** The one folded group of the project menu, holding every screen but the everyday ones. */
const MORE_GROUP = "more";

/** Settings and administration, folded under one line. */
const SETTINGS_GROUP = "settings";
const SETTINGS_PATHS = /^\/settings\//;

function ProjectLink({ item, projectId }: { item: ProjectItem; projectId: string }) {
  const t = useT();
  const Icon = item.icon;
  return (
    <li>
      <Link
        // Every project section takes the project id only: typed as the project page for that.
        to={item.to as "/projects/$projectId"}
        params={{ projectId }}
        search={item.holder ? ({ holder: item.holder } as never) : undefined}
        activeOptions={{ exact: item.exact ?? false, includeSearch: !!item.holder }}
        className={navItem}
      >
        <Icon aria-hidden style={item.holder ? { color: partyColor(item.holder) } : undefined} />
        {t(item.label)}
      </Link>
    </li>
  );
}

/**
 * A folding group: a real button announcing whether it is expanded (WAI-ARIA disclosure), and the
 * list it controls. No menu role: these are links, read and walked with Tab like any other.
 */
export function NavGroup({
  id,
  label,
  open,
  onToggle,
  children,
}: {
  id: string;
  label: MessageKey;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const panel = `nav-group-${id}`;
  return (
    <li>
      <button
        type="button"
        className={groupButton}
        aria-expanded={open}
        aria-controls={panel}
        data-nav-group={id}
        onClick={onToggle}
      >
        <span className="flex-1">{t(label)}</span>
        <ChevronRight
          aria-hidden
          className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-90")}
        />
      </button>
      <ul id={panel} hidden={!open} className="ml-3 flex flex-col gap-0.5 border-l pl-1.5">
        {children}
      </ul>
    </li>
  );
}

/** Which groups are open: the one holding the current screen opens on each navigation. */
export function useOpenGroups(current: string | undefined) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(current ? [current] : []));
  useEffect(() => {
    if (current) setOpen((s) => (s.has(current) ? s : new Set([...s, current])));
  }, [current]);
  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return { isOpen: (id: string) => open.has(id), toggle };
}

/** The sections of a project: the everyday screens, then every other one under "More tools". */
export function ProjectNav({
  projectId,
  external,
  trades,
  tender,
}: {
  projectId: string;
  external: boolean;
  /** The trades of the work packages the account sees; null when the project has none yet. */
  trades: readonly Trade[] | null;
  /** Whether the account reads the tender file of the project. */
  tender: boolean;
}) {
  const t = useT();
  const { pathname } = useLocation();
  const { isOpen, toggle } = useOpenGroups(projectGroupOf(pathname));
  const shown = (item: ProjectItem) =>
    (!item.tender || tender) &&
    (!item.trades || trades === null || item.trades.some((x) => trades.includes(x)));
  return (
    <nav aria-label={t("nav.main")}>
      <ul className="flex flex-col gap-0.5">
        {(external ? OFFICE_ITEMS : PROJECT_TOP).map((item) => (
          <ProjectLink key={item.label} item={item} projectId={projectId} />
        ))}
        {!external && (
          <NavGroup
            id={MORE_GROUP}
            label="nav.groups.more"
            open={isOpen(MORE_GROUP)}
            onToggle={() => toggle(MORE_GROUP)}
          >
            {PROJECT_GROUPS.map((group) => {
              const items = group.items.filter(shown);
              if (items.length === 0) return null;
              const heading = `nav-heading-${group.id}`;
              return (
                <li key={group.id}>
                  <p
                    id={heading}
                    className="px-3 pt-2 pb-0.5 text-xs font-semibold text-muted-foreground"
                  >
                    {t(group.label)}
                  </p>
                  <ul aria-labelledby={heading} className="flex flex-col gap-0.5">
                    {items.map((item) => (
                      <ProjectLink key={item.label} item={item} projectId={projectId} />
                    ))}
                  </ul>
                </li>
              );
            })}
          </NavGroup>
        )}
      </ul>
    </nav>
  );
}

type GlobalPath =
  | "/settings/validations"
  | "/settings/model"
  | "/settings/references"
  | "/settings/accounts"
  | "/settings/status"
  | "/settings/appearance"
  | "/settings/notifications";

/** Settings and administration of the deployment, folded under one line. */
export function SettingsGroup({
  external,
  deploymentAdmin,
}: {
  external: boolean;
  deploymentAdmin: boolean;
}) {
  const t = useT();
  const { pathname } = useLocation();
  const { isOpen, toggle } = useOpenGroups(
    SETTINGS_PATHS.test(pathname) ? SETTINGS_GROUP : undefined,
  );
  const link = (to: GlobalPath, label: MessageKey, Icon: LucideIcon, when = true) =>
    when && (
      <li>
        <Link to={to} className={navItem}>
          <Icon aria-hidden />
          {t(label)}
        </Link>
      </li>
    );
  return (
    <NavGroup
      id={SETTINGS_GROUP}
      label="nav.groups.settings"
      open={isOpen(SETTINGS_GROUP)}
      onToggle={() => toggle(SETTINGS_GROUP)}
    >
      {link("/settings/validations", "validations.open", BadgeCheck, !external)}
      {link("/settings/model", "nav.modelSettings", Settings, deploymentAdmin)}
      {link("/settings/references", "nav.referenceSettings", Scale, deploymentAdmin)}
      {link("/settings/accounts", "nav.accounts", UserCog, deploymentAdmin)}
      {link("/settings/status", "nav.status", Stethoscope, deploymentAdmin)}
      {link("/settings/appearance", "nav.appearance", Palette)}
      {link("/settings/notifications", "nav.notifications", Mail)}
    </NavGroup>
  );
}
