import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { type Account, actOnAccount, listAccounts } from "@/lib/accounts";

export const Route = createFileRoute("/_app/settings/accounts")({
  loader: () => listAccounts(),
  component: AccountsPage,
});

/** A deployment administrator disables accounts and resets second factors (R2). */
function AccountsPage() {
  const t = useT();
  const loaded = Route.useLoaderData();
  const router = useRouter();
  const act = useServerFn(actOnAccount);
  const [pending, setPending] = useState(false);
  // A click before hydration would be lost.
  const hydrated = useHydrated();
  const [outcome, setOutcome] = useState<"done" | "failed" | null>(null);

  async function run(account: Account, action: "disable" | "reset_factor") {
    const question = action === "disable" ? "accounts.confirmDisable" : "accounts.confirmReset";
    if (!window.confirm(t(question, { email: account.email }))) return;
    setPending(true);
    const result = await act({ data: { userId: account.id, action } });
    setPending(false);
    setOutcome(result.ok ? "done" : "failed");
    await router.invalidate();
  }

  return (
    <section className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t("accounts.title")}</h1>
      {!loaded.ok ? (
        <p className="text-sm">{t("accounts.forbidden")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("accounts.intro")}</p>
          {outcome && (
            <Alert variant={outcome === "failed" ? "destructive" : "default"} role="status">
              <AlertDescription>{t(`accounts.${outcome}`)}</AlertDescription>
            </Alert>
          )}
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="py-2 pr-3">{t("accounts.email")}</th>
                <th className="pr-3">{t("accounts.status")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loaded.accounts.map((account) => (
                <tr key={account.id} className="border-b" data-testid="account-row">
                  <td className="py-2 pr-3">{account.email}</td>
                  <td className="pr-3" data-testid="account-status">
                    {t(account.disabled ? "accounts.disabled" : "accounts.active")}
                  </td>
                  <td className="flex justify-end gap-2 py-2">
                    {account.id === loaded.me ? (
                      <span className="text-muted-foreground">{t("accounts.you")}</span>
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pending || !hydrated}
                          onClick={() => void run(account, "reset_factor")}
                        >
                          {t("accounts.resetFactor")}
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={pending || !hydrated || account.disabled}
                          onClick={() => void run(account, "disable")}
                        >
                          {t("accounts.disable")}
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
