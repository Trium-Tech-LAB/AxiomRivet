import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { invitationToken, openSetup } from "@/lib/auth";

export const Route = createFileRoute("/setup")({
  validateSearch: (search: Record<string, unknown>): { token?: string } =>
    invitationToken.safeParse(search.token).success ? { token: search.token as string } : {},
  component: Setup,
});

/** The page the setup link of a new server opens: its first account, the administrator. */
function Setup() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const { token } = Route.useSearch();
  const open = useServerFn(openSetup);
  const [error, setError] = useState<
    Awaited<ReturnType<typeof openSetup>>["error"] | "setupFailed"
  >(token ? null : "setupInvalid");
  const [pending, setPending] = useState(false);
  return (
    <AuthShell>
      <h1 className="text-3xl font-semibold tracking-tight">{t("auth.setup.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("auth.setup.intro")}</p>
      {token && (
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setPending(true);
            const result = await open({
              data: {
                token,
                email: String(fields.get("email")),
                password: String(fields.get("password")),
              },
            }).catch(() => ({ error: "setupFailed" as const }));
            setPending(false);
            setError(result.error);
            if (!result.error) await router.navigate({ to: "/second-factor" });
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">{t("auth.email")}</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              className="h-11"
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">{t("auth.password")}</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              className="h-11"
              minLength={8}
              required
            />
          </div>
          <Button type="submit" size="lg" className="h-11" disabled={pending || !hydrated}>
            {t("auth.setup.create")}
          </Button>
        </form>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`auth.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </AuthShell>
  );
}
