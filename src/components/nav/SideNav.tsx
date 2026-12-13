import { Link, useLocation } from "@tanstack/react-router";
import {
  BadgeCheck,
  Ban,
  BotMessageSquare,
  Calculator,
  ChevronRight,
  ClipboardCheck,
  Compass,
  FileText,
  FolderLock,
  FolderTree,
  FolderUp,
  KeyRound,
  Landmark,
  type LucideIcon,
  Mail,
  MessageCircleQuestionMark,
  MessageSquare,
  Palette,
  Scale,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Stethoscope,
  Sun,
  TextSearch,
  UserCog,
  Users,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type MessageKey, useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { SECTIONS, type Section, sectionOf } from "./sections";

/** A menu line. Labels wrap in the side column rather than being cut. */
export const navItem =
  "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-[0.9375rem] leading-tight font-medium text-foreground hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-link aria-[current=true]:bg-selected aria-[current=true]:font-semibold aria-[current=true]:text-link [&_svg]:size-[18px] [&_svg]:shrink-0";

const groupButton =
  "flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm font-semibold text-foreground hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";

type ProjectPath = `/projects/$projectId${"" | `/${string}`}`;

interface ProjectItem {
  to: ProjectPath;
  label: MessageKey;
  icon: LucideIcon;
  /** Active only on this exact path (the project page itself). */
  exact?: boolean;
  /** The section whose tabs this entry leads to: it stays marked on each of them. */
  section?: Section["id"];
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

/** A menu entry leading to the first tab of a section. */
const s = (id: Section["id"], icon: LucideIcon): ProjectItem => {
  const section = SECTIONS.find((x) => x.id === id);
  const first = section?.tabs[0];
  if (!section || !first) throw new Error(`unknown section ${id}`);
  return p(first.segment, section.label, icon, { section: id });
};

/**
 * The project menu: ten entries, nothing folded (audit of simplicity, 2026-12-10). Every other
 * screen is a tab of the section it belongs to (sections.ts).
 */
const PROJECT_ITEMS: ProjectItem[] = [
  p("today", "today.open", Sun),
  p("", "nav.project", FolderUp, { exact: true }),
  s("deliverables", FileText),
  s("remarks", MessageSquare),
  s("checks", ClipboardCheck),
  s("contract", Landmark),
  s("steering", Compass),
  p("questions", "questions.open", MessageCircleQuestionMark),
  p("search", "search.open", Search),
  p("assistant", "assistant.open", BotMessageSquare),
  s("tender", FolderLock),
  s("settings", SlidersHorizontal),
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

/** Settings and administration, folded under one line. */
const SETTINGS_GROUP = "settings";
const SETTINGS_PATHS = /^\/settings\//;

function ProjectLink({
  item,
  projectId,
  current,
}: {
  item: ProjectItem;
  projectId: string;
  /** The section of the screen shown, if any. */
  current: Section["id"] | undefined;
}) {
  const t = useT();
  const Icon = item.icon;
  const inSection = item.section !== undefined && item.section === current;
  return (
    <li>
      <Link
        // Every project section takes the project id only: typed as the project page for that.
        to={item.to as "/projects/$projectId"}
        params={{ projectId }}
        activeOptions={{ exact: item.exact ?? false }}
        // On another tab of its section, the entry still says where the person is.
        aria-current={inSection ? "true" : undefined}
        data-section={item.section}
        className={navItem}
      >
        <Icon aria-hidden />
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

/** The sections of a project: one entry each, the section's screens are its tabs. */
export function ProjectNav({
  projectId,
  external,
  tender,
}: {
  projectId: string;
  external: boolean;
  /** Whether the account reads the tender file of the project. */
  tender: boolean;
}) {
  const t = useT();
  const { pathname } = useLocation();
  const current = sectionOf(pathname)?.id;
  const items = external
    ? OFFICE_ITEMS
    : PROJECT_ITEMS.filter((item) => item.section !== "tender" || tender);
  return (
    <nav aria-label={t("nav.main")}>
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => (
          <ProjectLink key={item.label} item={item} projectId={projectId} current={current} />
        ))}
      </ul>
    </nav>
  );
}

type GlobalPath =
  | "/settings/validations"
  | "/settings/model"
  | "/settings/mail"
  | "/settings/references"
  | "/settings/search"
  | "/settings/classification"
  | "/settings/accounts"
  | "/settings/status"
  | "/settings/api"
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
      {link("/settings/mail", "nav.mailSettings", Send, deploymentAdmin)}
      {link("/settings/references", "nav.referenceSettings", Scale, deploymentAdmin)}
      {link("/settings/search", "nav.searchSettings", TextSearch, deploymentAdmin)}
      {link("/settings/classification", "nav.classificationSettings", FolderTree, deploymentAdmin)}
      {link("/settings/accounts", "nav.accounts", UserCog, deploymentAdmin)}
      {link("/settings/status", "nav.status", Stethoscope, deploymentAdmin)}
      {link("/settings/api", "nav.apiSettings", KeyRound)}
      {link("/settings/appearance", "nav.appearance", Palette)}
      {link("/settings/notifications", "nav.notifications", Mail)}
    </NavGroup>
  );
}
