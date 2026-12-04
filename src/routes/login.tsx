import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="mx-auto max-w-sm px-6 py-16">
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>{t("auth.title")}</h1>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit(event.currentTarget, "signIn");
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="email">{t("auth.email")}</Label>
              <Input id="email" name="email" type="email" autoComplete="username" required />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">{t("auth.password")}</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                minLength={8}
                required
              />
            </div>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{t(`auth.errors.${error}`)}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" disabled={pending}>
              {t("auth.signIn")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={(event) => {
                const form = event.currentTarget.form;
                if (form) void submit(form, "signUp");
              }}
            >
              {t("auth.signUp")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
