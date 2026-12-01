import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { type Locale, LocaleContext, translate } from "@/i18n";
import { getLocale } from "@/lib/locale";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  beforeLoad: async () => ({ locale: await getLocale() }),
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
  component: RootLayout,
});

function RootDocument({ children }: { children: ReactNode }) {
  const locale: Locale = Route.useLoaderData()?.locale ?? "en";
  return (
    <html lang={locale}>
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
        <Scripts />
      </body>
    </html>
  );
}

function RootLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between border-b px-6 py-3">
        <span className="font-semibold">{translate("en", "app.name")}</span>
        <LanguageSwitcher />
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}
