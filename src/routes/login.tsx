import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { type AuthErrorCode, authenticate } from "@/lib/auth";

export const Route = createFileRoute("/login")({ component: Login });

function Login() {
  const t = useT();
  const router = useRouter();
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
        </div>
      </div>
    </div>
  );
}
