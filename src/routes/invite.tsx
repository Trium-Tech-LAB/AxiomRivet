import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { acceptInvitation } from "@/lib/auth";

export const Route = createFileRoute("/invite")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { token_hash?: string; type?: "recovery" } => ({
    ...(typeof search.token_hash === "string" ? { token_hash: search.token_hash } : {}),
    ...(search.type === "recovery" ? { type: "recovery" as const } : {}),
  }),
  component: Invite,
});

/** The page an invitation link opens: choose a password, then the second factor. */
function Invite() {
  const t = useT();
  const router = useRouter();
  const { token_hash: tokenHash, type = "invite" } = Route.useSearch();
  const [error, setError] = useState<"invitationInvalid" | "passwordRefused" | null>(
    tokenHash ? null : "invitationInvalid",
  );
  const [pending, setPending] = useState(false);
  return (
    <div className="grid min-h-screen bg-card md:grid-cols-2">
      <div className="flex flex-col items-center justify-center gap-4 bg-[#111827] px-6 py-12 text-[#f1f5f9]">
        <Logo onNight className="h-16" />
        <span className="text-4xl">
          <Wordmark onNight />
        </span>
        <p className="text-sm text-[#94a3b8]">{t("app.motto")}</p>
      </div>
      <div className="relative flex items-center justify-center px-6 py-16">
        <div className="absolute top-4 right-4">
          <LanguageSwitcher />
        </div>
        <div className="flex w-full max-w-sm flex-col gap-5">
          <h1 className="text-3xl font-semibold tracking-tight">{t("auth.invitation.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("auth.invitation.intro")}</p>
          <form
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!tokenHash) return;
              const password = String(new FormData(event.currentTarget).get("password"));
              setPending(true);
              const result = await acceptInvitation({ data: { tokenHash, type, password } });
              setPending(false);
              setError(result.error);
              if (!result.error) await router.navigate({ to: "/second-factor" });
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">{t("auth.invitation.password")}</Label>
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
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{t(`auth.errors.${error}`)}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" size="lg" className="h-11" disabled={pending || !tokenHash}>
              {t("auth.invitation.accept")}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
