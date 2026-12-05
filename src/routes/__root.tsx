import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ResearchPreview } from "@/components/ResearchPreview";
import { type Locale, LocaleContext, translate } from "@/i18n";
import { getCurrentUser } from "@/lib/auth";
import { getLocale } from "@/lib/locale";
import { getDeploymentAdmin } from "@/lib/model-settings/settings";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  beforeLoad: async () => {
    const [locale, user, deploymentAdmin] = await Promise.all([
      getLocale(),
      getCurrentUser(),
      getDeploymentAdmin(),
    ]);
    return { locale, user, deploymentAdmin };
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
  const locale: Locale = Route.useLoaderData()?.locale ?? "en";
  return (
    <html lang={locale}>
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
