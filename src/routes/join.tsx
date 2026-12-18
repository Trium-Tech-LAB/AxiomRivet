import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { getCurrentUser, invitationToken, joinProject, openInvitation, signOut } from "@/lib/auth";

export const Route = createFileRoute("/join")({
  validateSearch: (search: Record<string, unknown>): { token?: string } =>
    invitationToken.safeParse(search.token).success ? { token: search.token as string } : {},
  loader: () => getCurrentUser(),
  component: Join,
});

type JoinError =
  | "joinInvalid"
  | "passwordRefused"
  | "passwordWrong"
  | "passwordTryLater"
  | "alreadyMember"
  | "invitationInvalid";

/**
 * The page an invitation e-mail or copied link opens (R31): sign in or open an account under the
 * invited address, pass the second factor, then accept. Nothing is granted before the last step.
 */
function Join() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const user = Route.useLoaderData();
  const { token } = Route.useSearch();
  const open = useServerFn(openInvitation);
  const join = useServerFn(joinProject);
  const doSignOut = useServerFn(signOut);
  const [error, setError] = useState<JoinError | null>(token ? null : "joinInvalid");
  const [pending, setPending] = useState(false);
  const toSecondFactor = () =>
    router.navigate({ to: "/second-factor", search: { invitation: token } });
  return (
    <AuthShell>
      <h1 className="text-3xl font-semibold tracking-tight">{t("auth.join.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("auth.join.intro")}</p>
      {token && !user && (
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const password = String(new FormData(event.currentTarget).get("password"));
            setPending(true);
            const result = await open({ data: { token, password } });
            setPending(false);
            setError(result.error === "invitationInvalid" ? "joinInvalid" : result.error);
            if (!result.error) await toSecondFactor();
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">{t("auth.join.password")}</Label>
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
            {t("auth.join.open")}
          </Button>
        </form>
      )}
      {token && user && (
        <div className="flex flex-col gap-4">
          <p className="text-sm">{t("auth.join.signedInAs", { email: user.email })}</p>
          {user.secondFactorPassed ? (
            <Button
              size="lg"
              className="h-11"
              disabled={pending || !hydrated}
              onClick={async () => {
                setPending(true);
                const result = await join({ data: { token } });
                setPending(false);
                setError(result.error === "invitationInvalid" ? "joinInvalid" : result.error);
                if (result.projectId)
                  await router.navigate({
                    to: "/projects/$projectId",
                    params: { projectId: result.projectId },
                  });
              }}
            >
              {t("auth.join.accept")}
            </Button>
          ) : (
            <Button
              size="lg"
              className="h-11"
              disabled={!hydrated}
              onClick={() => void toSecondFactor()}
            >
              {t("auth.join.secondFactor")}
            </Button>
          )}
          <Button variant="outline" disabled={!hydrated} onClick={() => void doSignOut()}>
            {t("auth.signOut")}
          </Button>
        </div>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`auth.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
    </AuthShell>
  );
}
