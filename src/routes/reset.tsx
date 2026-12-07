import { createFileRoute, Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type MessageKey, useT } from "@/i18n";
import { requestPasswordReset, resetPassword } from "@/lib/auth";

export const Route = createFileRoute("/reset")({
  validateSearch: (search: Record<string, unknown>): { token_hash?: string } =>
    typeof search.token_hash === "string" ? { token_hash: search.token_hash } : {},
  component: Reset,
});

const CODE_ERRORS = ["invalidCode", "codeUsed", "tooManyAttempts", "enrolFailed"];

/**
 * Password reset through Supabase Auth (R31): ask for the e-mail, then, from its link, choose a
 * new password; an account with a second factor gives its code before the password changes.
 */
function Reset() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const { token_hash: tokenHash } = Route.useSearch();
  const request = useServerFn(requestPasswordReset);
  const reset = useServerFn(resetPassword);
  const [status, setStatus] = useState<MessageKey | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, setPending] = useState(false);
  const field = (name: string, label: MessageKey, props: React.ComponentProps<typeof Input>) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name}>{t(label)}</Label>
      <Input id={name} name={name} className="h-11" {...props} />
    </div>
  );
  return (
    <AuthShell>
      <h1 className="text-3xl font-semibold tracking-tight">
        {t(tokenHash ? "auth.reset.newTitle" : "auth.reset.title")}
      </h1>
      <p className="text-sm text-muted-foreground">
        {t(tokenHash ? "auth.reset.newIntro" : "auth.reset.intro")}
      </p>
      {tokenHash ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const code = String(form.get("code") ?? "").trim();
            setPending(true);
            const result = await reset({
              data: { tokenHash, password: String(form.get("password")), code: code || undefined },
            });
            setPending(false);
            setError(
              result.error === null
                ? null
                : CODE_ERRORS.includes(result.error)
                  ? (`secondFactor.errors.${result.error}` as MessageKey)
                  : (`auth.errors.${result.error}` as MessageKey),
            );
            if (!result.error) await router.navigate({ to: "/projects" });
          }}
        >
          {field("password", "auth.reset.password", {
            type: "password",
            autoComplete: "new-password",
            minLength: 8,
            required: true,
          })}
          {field("code", "auth.reset.code", {
            inputMode: "numeric",
            autoComplete: "one-time-code",
            pattern: "[0-9]{6}",
            maxLength: 6,
          })}
          <Button type="submit" size="lg" className="h-11" disabled={pending || !hydrated}>
            {t("auth.reset.save")}
          </Button>
        </form>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const email = String(new FormData(event.currentTarget).get("email"));
            setPending(true);
            const result = await request({ data: { email } });
            setPending(false);
            setStatus(result.mail ? "auth.reset.sent" : "auth.reset.off");
          }}
        >
          {field("email", "auth.email", {
            type: "email",
            autoComplete: "username",
            required: true,
          })}
          <Button type="submit" size="lg" className="h-11" disabled={pending || !hydrated}>
            {t("auth.reset.send")}
          </Button>
        </form>
      )}
      {status && (
        <p role="status" className="text-sm">
          {t(status)}
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(error)}</AlertDescription>
        </Alert>
      )}
      <Link to="/login" className="text-sm underline underline-offset-4">
        {t("auth.reset.back")}
      </Link>
    </AuthShell>
  );
}
