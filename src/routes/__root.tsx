import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ResearchPreview } from "@/components/ResearchPreview";
import { type Locale, LocaleContext, translate } from "@/i18n";
import { accentStyle, DEFAULT_APPEARANCE } from "@/lib/appearance";
import { getShell, type Shell } from "@/lib/shell";
import appCss from "../styles.css?url";

/**
 * In the browser, the shell a link's preload asked for (on hover), kept for the click that follows
 * so that it does not ask again. Used once, only for the same address and for a few seconds, as
 * the preloaded data of the screen itself (router.tsx); never on the server, where this module
 * outlives the request.
 */
const PRELOAD_REUSE_MS = 10_000;
let preloaded: { href: string; at: number; shell: Promise<Shell> } | undefined;

export const Route = createRootRoute({
  beforeLoad: ({ location, preload }): Promise<Shell> => {
    const projectId = location.pathname.match(/^\/projects\/([0-9a-f-]{36})/)?.[1];
    const ask = () => getShell({ data: { projectId } });
    if (typeof window === "undefined") return ask();
    if (preload) {
      const shell = ask();
      preloaded = { href: location.href, at: Date.now(), shell };
      return shell;
    }
    const reuse =
      preloaded?.href === location.href && Date.now() - preloaded.at < PRELOAD_REUSE_MS
        ? preloaded.shell.catch(ask)
        : undefined;
    preloaded = undefined;
    return reuse ?? ask();
  },
  loader: ({ context }) => ({ locale: context.locale }),
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: translate(loaderData?.locale ?? "en", "app.name") },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: ReactNode }) {
  const loaded = Route.useLoaderData();
  const locale: Locale = loaded?.locale ?? "en";
  // R32: the person's theme and accent, on the root element so that every screen follows them.
  // From the context, which every navigation recomputes (a sign-in changes the person).
  const appearance = Route.useRouteContext()?.preferences ?? DEFAULT_APPEARANCE;
  return (
    <html
      lang={locale}
      className={appearance.theme === "dark" ? "dark" : undefined}
      data-accent={appearance.accent}
      style={accentStyle(appearance)}
    >
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <LocaleContext.Provider value={locale}>
          <ResearchPreview />
          {children}
        </LocaleContext.Provider>
        <Scripts />
      </body>
    </html>
  );
}
