import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { type AuthErrorCode, authenticate, getSignInOptions } from "@/lib/auth";

export const Route = createFileRoute("/login")({
  loader: () => getSignInOptions(),
  component: Login,
});

function Login() {
  const t = useT();
  const router = useRouter();
  const { emailCode } = Route.useLoaderData();
  const [error, setError] = useState<AuthErrorCode | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(form: HTMLFormElement, mode: "signIn" | "signUp") {
    if (!form.reportValidity()) return;
    const fields = new FormData(form);
    setPending(true);
    const result = await authenticate({
      data: { email: String(fields.get("email")), password: String(fields.get("password")), mode },
    });
    setPending(false);
    setError(result.error);
    if (!result.error) await router.navigate({ to: "/second-factor" });
  }

  return (
    <AuthShell>
      <h1 className="text-3xl font-semibold tracking-tight">{t("auth.title")}</h1>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(event.currentTarget, "signIn");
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
            autoComplete="current-password"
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
        <Button type="submit" size="lg" className="h-11" disabled={pending}>
          {t("auth.signIn")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-11"
          disabled={pending}
          onClick={(event) => {
            const form = event.currentTarget.form;
            if (form) void submit(form, "signUp");
          }}
        >
          {t("auth.signUp")}
        </Button>
      </form>
      {emailCode && (
        <Link to="/sign-in-code" className="text-sm underline underline-offset-4">
          {t("auth.withCode")}
        </Link>
      )}
      <Link to="/reset" className="text-sm underline underline-offset-4">
        {t("auth.forgot")}
      </Link>
    </AuthShell>
  );
}
