// The simple interface's home for the server's administrator (docs/UI-SIMPLE.md, part 7): what the
// server waits for from them, one card each, then a tile per server setting with one line of its
// state. The acts themselves stay on the settings screens the cards open.
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { type MessageKey, useT } from "@/i18n";
import { type ServerAdminHome, serverActions } from "@/lib/simple/server-admin";
import { cn } from "@/lib/utils";

const card = "flex flex-wrap items-center gap-4 rounded-2xl border bg-card p-5 shadow-xs sm:p-6";

type Action = ReturnType<typeof serverActions>[number];

const ACTION_TO = {
  partsDown: "/settings/status",
  model: "/settings/model",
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
  const down = home.partsDown ?? [];
  const title =
    action === "partsDown"
      ? t.plural("simple.admin.partsDown.title", down.length)
      : action === "patterns"
        ? t.plural("simple.admin.patterns.title", home.patterns ?? 0)
        : action === "update"
          ? t("simple.admin.update.title", { latest: home.update?.latest ?? "" })
          : t(`simple.admin.${action}.title`);
  const detail =
    action === "partsDown"
      ? t("simple.admin.partsDown.detail", {
          parts: down.map((p) => t(`status.parts.${p}` as MessageKey)).join(", "),
        })
      : action === "mail" && home.mail?.state === "problem"
        ? t("simple.admin.mail.problem")
        : t(`simple.admin.${action}.detail`);
  return (
    <li className={card} data-testid={`simple-admin-${action}`}>
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-1">
        <h3 className="text-xl font-semibold">{title}</h3>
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

export function SimpleServerAdmin({ home }: { home: ServerAdminHome }) {
  const t = useT();
  const actions = serverActions(home);
  const unknown = t("simple.admin.tiles.unknown");
  const { model, mail, accounts, api, search, partsDown, patterns } = home;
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
    {
      to: "/settings/status",
      title: t("nav.status"),
      line:
        partsDown === null
          ? unknown
          : partsDown.length === 0
            ? t("simple.admin.tiles.statusOk")
            : t.plural("simple.admin.tiles.statusDown", partsDown.length),
    },
    {
      to: "/settings/validations",
      title: t("validations.open"),
      line: t("simple.admin.tiles.validations"),
    },
  ];
  return (
    <section
      className="flex flex-col gap-5"
      aria-labelledby="simple-admin-heading"
      data-testid="simple-admin"
    >
      <div className="flex flex-col gap-1">
        {home.current && (
          <p className="text-[0.9375rem] text-muted-foreground">
            {t("simple.admin.version", { version: home.current })}
          </p>
        )}
        <h2 id="simple-admin-heading" className="text-2xl font-bold tracking-tight">
          {actions.length > 0
            ? t.plural("simple.admin.count", actions.length)
            : t("simple.admin.heading")}
        </h2>
      </div>
      {actions.length > 0 ? (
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
      <h2 className="text-xl font-bold">{t("simple.admin.settings")}</h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((tile) => (
          <Tile key={tile.to} testId={`simple-admin-tile-${tile.to.split("/").at(-1)}`} {...tile} />
        ))}
      </ul>
    </section>
  );
}
