import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ResearchPreview } from "@/components/ResearchPreview";
import { type Locale, LocaleContext, translate } from "@/i18n";
import { accentStyle, DEFAULT_APPEARANCE } from "@/lib/appearance";
import { getShell, type Shell } from "@/lib/shell";
import { preloadShell, takeShell } from "@/lib/shell-preload";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  beforeLoad: ({ location, preload }): Promise<Shell> => {
    const projectId = location.pathname.match(/^\/projects\/([0-9a-f-]{36})/)?.[1];
    const ask = () => getShell({ data: { projectId } });
    if (typeof window === "undefined") return ask();
    // A hover's preload is kept for the click that follows (shell-preload.ts).
    return preload ? preloadShell(location.href, ask) : takeShell(location.href, ask);
  },
  loader: ({ context }) => ({ locale: context.locale }),
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      // Follows the text size set in the phone's accessibility settings (sizes are in rem).
      { name: "text-scale", content: "scale" },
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
