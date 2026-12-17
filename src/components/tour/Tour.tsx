import { useHydrated, useLocation, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { type MessageKey, useLocale, useT } from "@/i18n";
import { en } from "@/i18n/en";
import { saveTourState } from "@/lib/tour/state";
import {
  type Audience,
  audiencesOf,
  mayOffer,
  presentSteps,
  type TourAnchor,
  type TourStep,
  welcomeId,
  welcomeSteps,
  welcomeToOffer,
} from "@/lib/tour/tours";
import { getMyRoles, type ProjectRole } from "@/lib/workflow/workflow";

// The guided tours of the simple interface (docs/UI-SIMPLE.md, "Guided tours"): bubbles of one
// short sentence on the real controls, a help mode that explains any control without running it,
// and the list of the person's guides. Nothing here is required to use the tool: every tour can be
// skipped (Skip, Escape) and replayed from the "?" button. A tour never clicks for the person and
// never waits on a decision.

export type TourState = { seen: string[]; off: boolean; skipped: number };

type Active = {
  steps: TourStep[];
  index: number;
  /** What finishing records as seen. */
  ids: string[];
  /** Offered by the tool (a skip counts toward stopping the offers), or asked for by the person. */
  offered: boolean;
};

type Ctx = {
  audiences: Audience[];
  state: TourState;
  startWelcome: () => void;
  startHelp: () => void;
  openMine: () => void;
  setOff: (off: boolean) => Promise<void>;
};

const TourContext = createContext<Ctx | null>(null);

export function useTour() {
  return useContext(TourContext);
}

/** The first element of an anchor that is shown now (the phone bar and the top bar share some). */
function shownElement(anchor: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${anchor}"]`))
    if (el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden") return el;
  return null;
}

const TODAY = /^\/projects\/[^/]+\/today\/?$/;

export function TourProvider({
  projectId,
  external = false,
  deploymentAdmin,
  initial,
  children,
}: {
  projectId?: string;
  external?: boolean;
  deploymentAdmin: boolean;
  initial: TourState;
  children: ReactNode;
}) {
  const save = useServerFn(saveTourState);
  const readRoles = useServerFn(getMyRoles);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [state, setState] = useState(initial);
  const [roles, setRoles] = useState<{ projectId?: string; roles: ProjectRole[] } | null>(null);
  const [offer, setOffer] = useState<ReturnType<typeof welcomeToOffer>>(null);
  const [active, setActive] = useState<Active | null>(null);
  const [help, setHelp] = useState<{ on: boolean; el: HTMLElement | null; anchor: string | null }>({
    on: false,
    el: null,
    anchor: null,
  });
  const [mine, setMine] = useState(false);
  const [pending, setPending] = useState(false);
  // "Later" hides the offer until the next page load; it never marks the tour seen.
  const declined = useRef(false);
  // The settings screen saves the switch of offers too: the stored state wins once reloaded.
  const stored = `${initial.off}|${initial.skipped}|${initial.seen.join(",")}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the stored state's value.
  useEffect(() => setState(initial), [stored]);

  useEffect(() => {
    let live = true;
    if (!projectId || external) setRoles({ projectId, roles: [] });
    else
      readRoles({ data: { projectId } })
        .then((r) => live && setRoles({ projectId, roles: r }))
        .catch(() => live && setRoles({ projectId, roles: [] }));
    return () => {
      live = false;
    };
  }, [projectId, external, readRoles]);

  const audiences = useMemo(
    () =>
      roles && roles.projectId === projectId
        ? audiencesOf({ roles: roles.roles, external, deploymentAdmin, inProject: !!projectId })
        : [],
    [roles, projectId, deploymentAdmin, external],
  );

  const record = useCallback(
    async (input: { seen?: string[]; outcome?: "skipped" | "finished"; off?: boolean }) => {
      setState((s) => ({
        seen: [...new Set([...s.seen, ...(input.seen ?? [])])],
        off: input.off ?? s.off,
        skipped:
          input.off === false
            ? 0
            : input.outcome === "skipped"
              ? s.skipped + 1
              : input.outcome === "finished"
                ? 0
                : s.skipped,
      }));
      // A preference that fails to save costs at most one more offer: never an error on screen.
      await save({ data: input }).catch(() => undefined);
    },
    [save],
  );

  const begin = useCallback((steps: TourStep[], ids: string[], offered: boolean) => {
    const shown = presentSteps(steps, (a) => shownElement(a) !== null);
    setOffer(null);
    setMine(false);
    setHelp({ on: false, el: null, anchor: null });
    if (shown.length > 0) setActive({ steps: shown, index: 0, ids, offered });
  }, []);

  const end = useCallback(
    (outcome: "skipped" | "finished" | null) => {
      setActive((a) => {
        if (a)
          void record({
            seen: a.ids,
            ...(outcome === "finished" || (outcome === "skipped" && a.offered) ? { outcome } : {}),
          });
        return null;
      });
    },
    [record],
  );

  // The welcome is offered once, on To do, when the roles are known and the person did not stop
  // the offers.
  useEffect(() => {
    if (active || help.on || mine || declined.current || !mayOffer(state)) return setOffer(null);
    const home = projectId ? TODAY.test(pathname) : pathname === "/projects";
    if (!home || audiences.length === 0) return setOffer(null);
    setOffer(welcomeToOffer(audiences, state.seen));
  }, [audiences, state, pathname, projectId, active, help.on, mine]);

  // A replay asked for from another screen starts once To do is shown.
  useEffect(() => {
    if (!pending || !(projectId ? TODAY.test(pathname) : true)) return;
    const timer = setTimeout(() => {
      setPending(false);
      begin(welcomeSteps(audiences), audiences.map(welcomeId), false);
    }, 150);
    return () => clearTimeout(timer);
  }, [pending, pathname, projectId, audiences, begin]);

  // Leaving the screen ends a tour: its anchors are gone.
  const shownOn = useRef(pathname);
  useEffect(() => {
    if (shownOn.current !== pathname) {
      shownOn.current = pathname;
      setHelp({ on: false, el: null, anchor: null });
      setActive((a) => {
        if (a) void record({ seen: a.ids });
        return null;
      });
    }
  }, [pathname, record]);

  const ctx: Ctx = {
    audiences,
    state,
    startWelcome: () => {
      if (projectId && !TODAY.test(pathname)) {
        setPending(true);
        void navigate({ to: "/projects/$projectId/today", params: { projectId } });
      } else begin(welcomeSteps(audiences), audiences.map(welcomeId), false);
    },
    startHelp: () => {
      setActive(null);
      setOffer(null);
      setMine(false);
      setHelp({ on: true, el: null, anchor: null });
    },
    openMine: () => setMine(true),
    setOff: (off) => record({ off }),
  };

  return (
    <TourContext.Provider value={ctx}>
      {children}
      {offer && !active && (
        <Offer
          audiences={offer.audiences}
          count={offer.steps.length}
          delta={offer.delta}
          onStart={() => begin(offer.steps, offer.audiences.concat(audiences).map(welcomeId), true)}
          onLater={() => {
            declined.current = true;
            setOffer(null);
            void record({ outcome: "skipped" });
          }}
        />
      )}
      {active && (
        <StepBubble
          active={active}
          onNext={() =>
            active.index >= active.steps.length - 1
              ? end("finished")
              : setActive({ ...active, index: active.index + 1 })
          }
          onBack={() => setActive({ ...active, index: Math.max(0, active.index - 1) })}
          onSkip={() => end("skipped")}
          onActed={() => end("finished")}
        />
      )}
      {help.on && (
        <HelpMode
          el={help.el}
          anchor={help.anchor}
          onPick={(el, anchor) => setHelp({ on: true, el, anchor })}
          onClose={() => setHelp({ on: true, el: null, anchor: null })}
          onQuit={() => setHelp({ on: false, el: null, anchor: null })}
        />
      )}
      {mine && (
        <MyGuides
          audiences={audiences}
          state={state}
          onStart={ctx.startWelcome}
          onOff={(off) => void ctx.setOff(off)}
          onClose={() => setMine(false)}
        />
      )}
    </TourContext.Provider>
  );
}

/** The names of the person's audiences, joined the way the language joins a list. */
function useRoleNames(audiences: Audience[]) {
  const t = useT();
  const locale = useLocale();
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(
    audiences.map((a) => t(`tour.audience.${a}`)),
  );
}

/** The one-time offer of the welcome tour, at the bottom of the screen, never in the way. */
function Offer({
  audiences,
  count,
  delta,
  onStart,
  onLater,
}: {
  audiences: Audience[];
  count: number;
  delta: boolean;
  onStart: () => void;
  onLater: () => void;
}) {
  const t = useT();
  const roles = useRoleNames(audiences);
  return (
    <aside
      aria-label={t("tour.offer.label")}
      data-tour-ui
      data-testid="tour-offer"
      className="fixed right-4 bottom-24 left-4 z-40 flex flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xl sm:left-auto sm:w-96 lg:right-6 lg:bottom-6"
    >
      <p className="text-lg font-semibold">
        {delta ? t("tour.offer.titleDelta", { roles }) : t("tour.offer.title", { roles })}
      </p>
      <p className="text-[0.9375rem]">{t.plural("tour.offer.length", count)}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={onStart} data-testid="tour-start">
          {t("tour.offer.start")}
        </Button>
        <Button size="lg" variant="outline" onClick={onLater} data-testid="tour-later">
          {t("tour.offer.later")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("tour.offer.keep")}</p>
    </aside>
  );
}

const PHONE = "(max-width: 1023px)";
const GAP = 14;

/**
 * Where the bubble and the spotlight go for an element: below it if there is room, else above;
 * on a phone, at the bottom of the screen above the bar of shortcuts.
 */
function usePlacement(
  el: HTMLElement | null,
  bubble: React.RefObject<HTMLDivElement | null>,
  sheet: boolean,
) {
  const [place, setPlace] = useState<{
    rect: DOMRect | null;
    style: React.CSSProperties;
  }>({ rect: null, style: { visibility: "hidden" } });
  useLayoutEffect(() => {
    if (!el) return;
    const r0 = el.getBoundingClientRect();
    if (r0.top < 0 || r0.bottom > window.innerHeight) el.scrollIntoView({ block: "center" });
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();
        const h = bubble.current?.offsetHeight ?? 160;
        const w = bubble.current?.offsetWidth ?? 320;
        const phone = window.matchMedia(PHONE).matches;
        if (phone && sheet) {
          setPlace({ rect, style: { left: 12, right: 12, bottom: 92 } });
          return;
        }
        // The help mode's bar at the bottom stays visible: the bubble never covers its Quit.
        const bar = document.querySelector("[data-tour-bar]")?.getBoundingClientRect().top;
        const floor = (bar ?? window.innerHeight) - 8;
        const below = rect.bottom + GAP + h <= floor;
        const top = below
          ? rect.bottom + GAP
          : Math.max(12, Math.min(rect.top - GAP - h, floor - h));
        if (phone) {
          setPlace({ rect, style: { top, left: 12, right: 12 } });
          return;
        }
        const left = Math.min(Math.max(12, rect.left), window.innerWidth - w - 12);
        setPlace({ rect, style: { top, left } });
      });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [el, bubble, sheet]);
  return place;
}

/** The ring around the element a bubble explains; the rest of the screen dims, nothing blocks. */
function Spotlight({ rect }: { rect: DOMRect | null }) {
  if (!rect) return null;
  return (
    <div
      aria-hidden
      data-testid="tour-spotlight"
      className="pointer-events-none fixed z-50 rounded-xl"
      style={{
        top: rect.top - 6,
        left: rect.left - 6,
        width: rect.width + 12,
        height: rect.height + 12,
        boxShadow: "0 0 0 3px var(--color-primary), 0 0 0 9999px rgb(15 23 42 / 0.45)",
      }}
    />
  );
}

/** One bubble: a counter, one short sentence, and its buttons. */
function Bubble({
  el,
  label,
  text,
  turn,
  sheet = true,
  children,
}: {
  el: HTMLElement | null;
  label: string;
  text: string;
  turn?: string;
  /** On a phone, sit at the bottom of the screen rather than beside the element. */
  sheet?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { rect, style } = usePlacement(el, ref, sheet);
  const t = useT();
  // Each new sentence takes the keyboard's focus once the bubble is placed (a hidden button takes
  // none), so a screen reader reads it and Enter goes on.
  const placed = rect !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: refocus when the sentence changes.
  useEffect(() => {
    if (placed)
      ref.current
        ?.querySelector<HTMLElement>("[data-tour-primary]")
        ?.focus({ preventScroll: true });
  }, [text, placed]);
  return (
    <>
      <Spotlight rect={rect} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="false"
        aria-label={t("tour.offer.label")}
        aria-describedby="tour-text"
        data-tour-ui
        data-testid="tour-bubble"
        className="fixed z-[60] flex w-80 max-w-[calc(100vw-24px)] flex-col gap-2.5 rounded-2xl bg-slate-900 p-4 text-white shadow-2xl max-lg:w-auto"
        style={style}
      >
        <span className="text-xs font-semibold tracking-wide text-sky-300">{label}</span>
        <p id="tour-text" className="text-[1.0625rem] leading-snug font-medium">
          {text}
        </p>
        {turn && <p className="text-sm text-sky-200">{turn}</p>}
        <div className="flex items-center gap-2 pt-0.5">{children}</div>
      </div>
    </>
  );
}

function StepBubble({
  active,
  onNext,
  onBack,
  onSkip,
  onActed,
}: {
  active: Active;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  onActed: () => void;
}) {
  const t = useT();
  const step = active.steps[active.index];
  const el = useMemo(() => (step ? shownElement(step.anchor) : null), [step]);
  const last = active.index === active.steps.length - 1;

  // A step on an element the person opens waits for their click: the click goes on as usual
  // (it opens the card), and the tour ends there.
  useEffect(() => {
    if (!step?.act || !el) return;
    const acted = () => onActed();
    el.addEventListener("click", acted);
    return () => el.removeEventListener("click", acted);
  }, [step, el, onActed]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSkip();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onSkip]);

  if (!step) return null;
  return (
    <Bubble
      el={el}
      label={t("tour.counter", { step: active.index + 1, total: active.steps.length })}
      text={t(`tour.${step.text}` as MessageKey)}
      turn={step.act ? t("tour.yourTurn") : undefined}
    >
      <button
        type="button"
        onClick={onSkip}
        className="min-h-11 rounded-lg px-1 text-sm text-slate-300 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-300"
        data-testid="tour-skip"
      >
        {t("tour.skip")}
      </button>
      <span className="flex-1" />
      {active.index > 0 && (
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 rounded-lg border border-slate-500 px-3 text-sm hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-sky-300"
          data-testid="tour-back"
        >
          {t("tour.back")}
        </button>
      )}
      <button
        type="button"
        onClick={onNext}
        data-tour-primary
        className="min-h-11 rounded-lg bg-sky-400 px-4 text-[0.9375rem] font-semibold text-slate-950 hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
        data-testid="tour-next"
      >
        {last ? t("tour.done") : t("tour.next")}
      </button>
    </Bubble>
  );
}

/**
 * The help mode: every explained control is outlined; touching one shows its sentence and runs
 * nothing (the click stops here, before the screen's own handlers). Escape or Quit leaves it.
 */
function HelpMode({
  el,
  anchor,
  onPick,
  onClose,
  onQuit,
}: {
  el: HTMLElement | null;
  anchor: string | null;
  onPick: (el: HTMLElement, anchor: string | null) => void;
  onClose: () => void;
  onQuit: () => void;
}) {
  const t = useT();
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-tour-help", "");
    const click = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest("[data-tour-ui]")) return;
      e.preventDefault();
      e.stopPropagation();
      const owner = target.closest<HTMLElement>("[data-tour]");
      onPick(owner ?? (target as HTMLElement), owner?.getAttribute("data-tour") ?? null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onQuit();
    };
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key);
    return () => {
      root.removeAttribute("data-tour-help");
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key);
    };
  }, [onPick, onQuit]);
  const text = anchor && isAnchor(anchor) ? t(`tour.help.${anchor}`) : t("tour.helpMode.none");
  return (
    <>
      <div
        role="status"
        data-tour-ui
        data-tour-bar
        data-testid="tour-help-banner"
        className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[60] flex items-center gap-3 bg-sky-900 px-4 py-2.5 text-[0.9375rem] text-white shadow-lg lg:bottom-0 lg:px-6"
      >
        <span className="flex-1">{t("tour.helpMode.banner")}</span>
        <button
          type="button"
          onClick={onQuit}
          className="min-h-11 rounded-lg bg-white px-3 font-semibold text-sky-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          data-testid="tour-help-quit"
        >
          {t("tour.helpMode.quit")}
        </button>
      </div>
      {el && (
        <Bubble el={el} label={t("tour.helpMode.label")} text={text} sheet={false}>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            data-tour-primary
            className="min-h-11 rounded-lg bg-sky-400 px-4 text-[0.9375rem] font-semibold text-slate-950 hover:bg-sky-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
            data-testid="tour-help-close"
          >
            {t("tour.close")}
          </button>
        </Bubble>
      )}
    </>
  );
}

/** Whether a `data-tour` value has its help sentence in the catalogs. */
function isAnchor(value: string): value is TourAnchor {
  return Object.hasOwn(en.tour.help, value);
}

/** The person's guides: the tours of their roles, each replayable, and the switch for offers. */
function MyGuides({
  audiences,
  state,
  onStart,
  onOff,
  onClose,
}: {
  audiences: Audience[];
  state: TourState;
  onStart: () => void;
  onOff: (off: boolean) => void;
  onClose: () => void;
}) {
  const t = useT();
  const roles = useRoleNames(audiences);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const welcome = welcomeSteps(audiences);
  const seen = audiences.length > 0 && audiences.every((a) => state.seen.includes(welcomeId(a)));
  return (
    <dialog
      ref={ref}
      aria-labelledby="tour-mine-title"
      data-tour-ui
      data-testid="tour-mine"
      onClose={onClose}
      className="m-0 ml-auto h-full max-h-none w-full max-w-md border-l bg-card p-6 text-foreground shadow-2xl backdrop:bg-slate-900/40"
    >
      <div className="flex h-full flex-col gap-4">
        <div className="flex items-center gap-3">
          <h2 id="tour-mine-title" className="flex-1 text-xl font-semibold">
            {t("tour.mine.title")}
          </h2>
          <Button variant="outline" onClick={() => ref.current?.close()}>
            {t("tour.close")}
          </Button>
        </div>
        {audiences.length > 0 && (
          <p className="text-[0.9375rem] text-muted-foreground">
            {t("tour.mine.roles", { roles })}
          </p>
        )}
        {welcome.length === 0 ? (
          <p className="text-[0.9375rem]">{t("tour.mine.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            <li className="flex items-center gap-3 rounded-xl border p-3">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold">{t("tour.titles.welcome")}</span>
                <span className="text-sm text-muted-foreground">
                  {t.plural("tour.mine.steps", welcome.length)}
                  {seen && ` · ${t("tour.mine.seen")}`}
                </span>
              </span>
              <Button
                variant="outline"
                onClick={() => {
                  ref.current?.close();
                  onStart();
                }}
                data-testid="tour-mine-welcome"
              >
                {seen ? t("tour.mine.replay") : t("tour.mine.start")}
              </Button>
            </li>
          </ul>
        )}
        <span className="flex-1" />
        <label className="flex min-h-11 items-center gap-3 text-[0.9375rem]">
          <input
            type="checkbox"
            className="size-5"
            checked={!state.off}
            onChange={(e) => onOff(!e.target.checked)}
            data-testid="tour-offer-setting"
          />
          {t("tour.mine.offerSetting")}
        </label>
        <p className="text-sm text-muted-foreground">{t("tour.mine.note")}</p>
      </div>
    </dialog>
  );
}

const helpItem =
  "flex min-h-11 w-full flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";

/**
 * The "?" button of the simple interface's top bar: explain the buttons of this screen, replay the
 * tour, or open the person's guides.
 */
export function HelpButton() {
  const t = useT();
  const tour = useTour();
  const hydrated = useHydrated();
  const details = useRef<HTMLDetailsElement>(null);
  if (!tour) return null;
  const pick = (run: () => void) => () => {
    details.current?.removeAttribute("open");
    run();
  };
  return (
    <details ref={details} className="relative" data-tour="help">
      <summary
        className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full border-2 border-primary bg-card text-xl font-bold text-link hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
        aria-label={t("tour.button")}
        title={t("tour.button")}
        data-testid="tour-help-button"
      >
        ?
      </summary>
      <div className="absolute top-13 right-0 z-40 flex w-80 flex-col gap-0.5 rounded-xl border bg-popover p-1.5 shadow-lg">
        <button
          type="button"
          className={helpItem}
          onClick={pick(tour.startHelp)}
          data-testid="tour-explain"
          disabled={!hydrated}
        >
          <span className="font-semibold">{t("tour.menu.explain")}</span>
          <span className="text-sm text-muted-foreground">{t("tour.menu.explainHint")}</span>
        </button>
        {tour.audiences.length > 0 && (
          <button
            type="button"
            className={helpItem}
            onClick={pick(tour.startWelcome)}
            data-testid="tour-replay"
            disabled={!hydrated}
          >
            <span className="font-semibold">{t("tour.menu.replay")}</span>
            <span className="text-sm text-muted-foreground">{t("tour.menu.replayHint")}</span>
          </button>
        )}
        <button
          type="button"
          className={helpItem}
          onClick={pick(tour.openMine)}
          data-testid="tour-mine-open"
          disabled={!hydrated}
        >
          <span className="font-semibold">{t("tour.menu.mine")}</span>
          <span className="text-sm text-muted-foreground">{t("tour.menu.mineHint")}</span>
        </button>
      </div>
    </details>
  );
}
