import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { ReactNode } from "react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Button } from "@/components/ui/button";
import { type Locale, LocaleContext, translate, useT } from "@/i18n";
import { getCurrentUser, signOut } from "@/lib/auth";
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
  loader: ({ context }) => ({
    locale: context.locale,
    signedIn: context.user !== null,
    deploymentAdmin: context.deploymentAdmin,
  }),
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
  const t = useT();
  const signedIn = Route.useLoaderData()?.signedIn ?? false;
  const deploymentAdmin = Route.useLoaderData()?.deploymentAdmin ?? false;
  const doSignOut = useServerFn(signOut);
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-6 border-b px-6 py-3">
        <Link to="/" className="font-semibold">
          {t("app.name")}
        </Link>
        {signedIn && (
          <nav>
            <Link to="/projects" className="text-sm hover:underline">
              {t("nav.projects")}
            </Link>
            {deploymentAdmin && (
              <>
                <Link to="/settings/model" className="ml-4 text-sm hover:underline">
                  {t("nav.modelSettings")}
                </Link>
                <Link to="/settings/accounts" className="ml-4 text-sm hover:underline">
                  {t("nav.accounts")}
                </Link>
              </>
            )}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-4">
          <LanguageSwitcher />
          {signedIn && (
            <Button variant="ghost" size="sm" onClick={() => void doSignOut()}>
              {t("auth.signOut")}
            </Button>
          )}
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}
