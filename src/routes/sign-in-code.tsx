import { createFileRoute, Link, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import { requestSignInCode, type SignInCodeErrorCode, verifySignInCode } from "@/lib/auth";

export const Route = createFileRoute("/sign-in-code")({ component: SignInCode });

// What the code e-mail and this page say; the server enforces it (sign-in-code.server.ts).
const CODE_MINUTES = 10;

/**
 * Sign-in with a code e-mailed by the server: ask for it with the address, then type it. The
 * session it opens goes on to the second factor where the deployment requires one.
 */
function SignInCode() {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const request = useServerFn(requestSignInCode);
  const verify = useServerFn(verifySignInCode);
  const [email, setEmail] = useState<string | null>(null);
  const [mail, setMail] = useState<boolean | null>(null);
  const [error, setError] = useState<SignInCodeErrorCode | null>(null);
  const [pending, setPending] = useState(false);

  async function send(address: string) {
    setPending(true);
    const result = await request({ data: { email: address } });
    setPending(false);
    setMail(result.mail);
    setError(null);
    if (result.mail) setEmail(address);
  }

  return (
    <AuthShell>
      <h1 className="text-3xl font-semibold tracking-tight">{t("auth.code.title")}</h1>
      {email === null ? (
        <>
          <p className="text-sm text-muted-foreground">{t("auth.code.intro")}</p>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void send(String(new FormData(event.currentTarget).get("email")));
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
            <Button type="submit" size="lg" className="h-11" disabled={pending || !hydrated}>
              {t("auth.code.send")}
            </Button>
          </form>
        </>
      ) : (
        <>
          <p role="status" className="text-sm">
            {t("auth.code.sent", { minutes: CODE_MINUTES })}
          </p>
          <form
            className="flex flex-col gap-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const code = String(new FormData(event.currentTarget).get("code")).trim();
              setPending(true);
              const result = await verify({ data: { email, code } });
              setPending(false);
              setError(result.error);
              if (!result.error) await router.navigate({ to: "/second-factor" });
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="code">{t("auth.code.code")}</Label>
              <Input
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6,10}"
                maxLength={10}
                className="h-11"
                required
              />
            </div>
            <Button type="submit" size="lg" className="h-11" disabled={pending || !hydrated}>
              {t("auth.code.signIn")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-11"
              disabled={pending || !hydrated}
              onClick={() => void send(email)}
            >
              {t("auth.code.again")}
            </Button>
          </form>
        </>
      )}
      {mail === false && (
        <p role="status" className="text-sm">
          {t("auth.code.off")}
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{t(`auth.errors.${error}`)}</AlertDescription>
        </Alert>
      )}
      <Link to="/login" className="text-sm underline underline-offset-4">
        {t("auth.code.back")}
      </Link>
    </AuthShell>
  );
}
