import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n";
import {
  getCurrentUser,
  invitationToken,
  type SecondFactorErrorCode,
  signOut,
  startEnrolment,
  verifySecondFactor,
} from "@/lib/auth";

export const Route = createFileRoute("/second-factor")({
  // R31: from an invitation, back to it afterwards; only a token, never a free path.
  validateSearch: (search: Record<string, unknown>): { invitation?: string } =>
    invitationToken.safeParse(search.invitation).success
      ? { invitation: search.invitation as string }
      : {},
  beforeLoad: async ({ search }) => {
    const user = await getCurrentUser();
    if (!user) throw redirect({ to: "/login" });
    if (user.secondFactorPassed)
      throw search.invitation
        ? redirect({ to: "/join", search: { token: search.invitation } })
        : redirect({ to: "/projects" });
    return { enrolled: user.enrolled };
  },
  loader: ({ context }) => ({ enrolled: context.enrolled }),
  component: SecondFactor,
});

type Enrolment = { factorId: string; qrCode: string; secret: string };

/** Enrolment at the first sign-in, verification at every later one. */
function SecondFactor() {
  const t = useT();
  const router = useRouter();
  const { enrolled } = Route.useLoaderData();
  const { invitation } = Route.useSearch();
  const enrol = useServerFn(startEnrolment);
  const verify = useServerFn(verifySecondFactor);
  const doSignOut = useServerFn(signOut);
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [error, setError] = useState<SecondFactorErrorCode | null>(null);
  const [pending, setPending] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // Once: a second enrolment would replace the factor whose code is on screen.
    if (enrolled || started.current) return;
    started.current = true;
    void enrol().then((result) => (result.ok ? setEnrolment(result) : setError("enrolFailed")));
  }, [enrolled, enrol]);

  async function submit(form: HTMLFormElement) {
    const code = String(new FormData(form).get("code") ?? "").trim();
    setPending(true);
    const result = await verify({ data: { code, factorId: enrolment?.factorId } });
    setPending(false);
    setError(result.error);
    if (!result.error)
      await (invitation
        ? router.navigate({ to: "/join", search: { token: invitation } })
        : router.navigate({ to: "/projects" }));
  }

  return (
    <div className="relative mx-auto max-w-md px-6 py-16">
      <div className="absolute top-4 right-4 flex items-center gap-2">
        <LanguageSwitcher />
        <Button variant="ghost" size="sm" onClick={() => void doSignOut()}>
          {t("auth.signOut")}
        </Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>{t("secondFactor.title")}</h1>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            {t(enrolled ? "secondFactor.verifyIntro" : "secondFactor.enrolIntro")}
          </p>
          {enrolment && (
            <>
              {/* Auth renders the QR code itself, as an SVG data URI: no dependency, no request. */}
              <img
                src={enrolment.qrCode}
                alt={t("secondFactor.qrAlt")}
                className="size-48 self-center bg-white p-2"
              />
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">{t("secondFactor.secret")}</span>
                <code data-testid="totp-secret" className="break-all text-sm select-all">
                  {enrolment.secret}
                </code>
              </div>
            </>
          )}
          {(enrolled || enrolment) && (
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void submit(event.currentTarget);
              }}
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor="code">{t("secondFactor.code")}</Label>
                <Input
                  id="code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  autoFocus
                />
              </div>
              <Button type="submit" disabled={pending}>
                {t("secondFactor.verify")}
              </Button>
            </form>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{t(`secondFactor.errors.${error}`)}</AlertDescription>
            </Alert>
          )}
          {enrolled && <p className="text-xs text-muted-foreground">{t("secondFactor.lost")}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
