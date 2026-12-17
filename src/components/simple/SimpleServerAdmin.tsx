// The simple interface's home for the server's administrator (docs/UI-SIMPLE.md, part 7): what the
// server waits for from them, one card each, then a tile per server setting with one line of its
// state. The acts themselves stay on the settings screens the cards open.
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { useT } from "@/i18n";
import { getServerAdminHome, type ServerAdminHome, serverActions } from "@/lib/simple/server-admin";
import { cn } from "@/lib/utils";

const card = "flex flex-wrap items-center gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

type Action = ReturnType<typeof serverActions>[number];

const ACTION_TO = {
  model: "/settings/model",
  cap: "/settings/model",
  mail: "/settings/mail",
  patterns: "/settings/classification",
  update: "/settings/status",
} as const satisfies Record<Action, string>;

function ActionCard({
  action,
  home,
  primary,
}: {
  action: Action;
  home: ServerAdminHome;
  primary: boolean;
}) {
  const t = useT();
  const latest = home.update?.latest ?? "";
  const title =
    action === "patterns"
      ? t.plural("simple.admin.patterns.title", home.patterns ?? 0)
      : action === "update"
        ? t(home.update?.failed ? "simple.admin.update.failedTitle" : "simple.admin.update.title", {
            latest,
          })
        : action === "cap"
          ? t("simple.admin.cap.title", { cap: home.model?.cap ?? 0 })
          : t(`simple.admin.${action}.title`);
  const detail =
    action === "mail" && home.mail?.state === "problem"
      ? t("simple.admin.mail.problem")
      : action === "update" && home.update?.failed
        ? t("simple.admin.update.failedDetail")
        : t(`simple.admin.${action}.detail`);
  return (
    <li className={card} data-testid={`simple-admin-${action}`}>
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1">
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="text-[0.9375rem] text-muted-foreground">{detail}</p>
      </div>
      <Link
        to={ACTION_TO[action]}
        className={cn(
          buttonVariants({ size: "lg", variant: primary ? "default" : "outline" }),
          "min-h-12 px-5 text-base",
        )}
      >
        {t(`simple.admin.${action}.action`)}
        <ArrowRight aria-hidden />
      </Link>
    </li>
  );
}

function Tile({
  to,
  title,
  line,
  testId,
}: {
  to: string;
  title: string;
  line: string;
  testId: string;
}) {
  return (
    <li>
      <Link
        to={to}
        data-testid={testId}
        className="flex min-h-11 flex-col gap-1 rounded-2xl border bg-card p-4 hover:border-foreground/30 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="text-[1.0625rem] font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{line}</span>
      </Link>
    </li>
  );
}

/** The server's state, read once the page shows: the projects never wait for it. */
export function useServerAdminHome(enabled: boolean) {
  const read = useServerFn(getServerAdminHome);
  const [home, setHome] = useState<ServerAdminHome | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    read()
      .then((h) => live && setHome(h))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [read, enabled]);
  return home;
}

/** What the server waits for from its administrator: the page's title, then a card each. */
export function ServerActions({ home }: { home: ServerAdminHome | null }) {
  const t = useT();
  const actions = home ? serverActions(home) : [];
  return (
    <section
      className="flex flex-col gap-5"
      data-testid="simple-admin"
      data-tour="adminActions"
      aria-busy={home === null}
    >
      <div className="flex flex-col gap-1">
        {home?.current && (
          <p className="text-[0.9375rem] text-muted-foreground">
            {t("simple.admin.version", { version: home.current })}
          </p>
        )}
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight sm:text-3xl">
          {actions.length > 0
            ? t.plural("simple.admin.count", actions.length)
            : t("simple.admin.heading")}
        </h1>
      </div>
      {home === null ? (
        <p className="text-[0.9375rem] text-muted-foreground">{t("simple.admin.reading")}</p>
      ) : actions.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {actions.map((a, i) => (
            <ActionCard key={a} action={a} home={home} primary={i === 0} />
          ))}
        </ul>
      ) : (
        <p className="text-[0.9375rem] text-muted-foreground" data-testid="simple-admin-none">
          {t("simple.admin.none")}
        </p>
      )}
    </section>
  );
}

/** A tile per server setting, each with one line of its state. */
export function ServerSettings({
  home,
  external,
}: {
  home: ServerAdminHome | null;
  external: boolean;
}) {
  const t = useT();
  const unknown = home ? t("simple.admin.tiles.unknown") : t("simple.admin.reading");
  const { model, mail, accounts, api, search, patterns } = home ?? {
    model: null,
    mail: null,
    accounts: null,
    api: null,
    search: null,
    patterns: null,
  };
  const tiles = [
    {
      to: "/settings/model",
      title: t("nav.modelSettings"),
      line: !model
        ? unknown
        : !model.configured
          ? t("simple.admin.tiles.modelOff")
          : model.cap !== null
            ? t("simple.admin.tiles.modelCap", { calls: model.calls, cap: model.cap })
            : t("simple.admin.tiles.modelOn", { calls: model.calls }),
    },
    {
      to: "/settings/mail",
      title: t("nav.mailSettings"),
      line: !mail
        ? unknown
        : t(
            mail.state === "screen"
              ? "simple.admin.tiles.mailScreen"
              : mail.state === "environment"
                ? "simple.admin.tiles.mailEnvironment"
                : mail.state === "problem"
                  ? "simple.admin.tiles.mailProblem"
                  : "simple.admin.tiles.mailNone",
          ),
    },
    {
      to: "/settings/accounts",
      title: t("nav.accounts"),
      line: !accounts
        ? unknown
        : [
            t.plural("simple.admin.tiles.accounts", accounts.count),
            accounts.disabled > 0
              ? t.plural("simple.admin.tiles.accountsDisabled", accounts.disabled)
              : null,
          ]
            .filter(Boolean)
            .join(" · "),
    },
    {
      to: "/settings/references",
      title: t("nav.referenceSettings"),
      line: t("simple.admin.tiles.references"),
    },
    {
      to: "/settings/search",
      title: t("nav.searchSettings"),
      line: search ? t.plural("simple.admin.tiles.search", search.arms) : unknown,
    },
    {
      to: "/settings/classification",
      title: t("nav.classificationSettings"),
      line:
        patterns === null
          ? unknown
          : patterns > 0
            ? t.plural("simple.admin.tiles.classification", patterns)
            : t("simple.admin.tiles.classificationNone"),
    },
    {
      to: "/settings/api",
      title: t("nav.apiSettings"),
      line: !api
        ? unknown
        : t(api.enabled ? "simple.admin.tiles.apiOn" : "simple.admin.tiles.apiOff"),
    },
    { to: "/settings/status", title: t("nav.status"), line: t("simple.admin.tiles.status") },
    ...(external
      ? []
      : [
          {
            to: "/settings/validations",
            title: t("validations.open"),
            line: t("simple.admin.tiles.validations"),
          },
        ]),
  ];
  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby="simple-admin-settings"
      data-testid="simple-admin-settings"
      data-tour="adminSettings"
    >
      <h2 id="simple-admin-settings" className="text-xl font-bold">
        {t("simple.admin.settings")}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((tile) => (
          <Tile key={tile.to} testId={`simple-admin-tile-${tile.to.split("/").at(-1)}`} {...tile} />
        ))}
      </ul>
    </section>
  );
}
