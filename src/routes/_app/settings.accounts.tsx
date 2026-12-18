import { createFileRoute, useHydrated, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ProjectArchiveChoice } from "@/components/archive/ProjectArchive";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { OwnershipTransferChoice } from "@/components/workflow/OwnershipTransfer";
import { useT } from "@/i18n";
import {
  type Account,
  actOnAccount,
  listAccounts,
  setAccountDomains,
  TRADE_DOMAINS,
  type TradeDomain,
} from "@/lib/accounts";
import { listTransferable } from "@/lib/workflow/ownership";

export const Route = createFileRoute("/_app/settings/accounts")({
  loader: async () => {
    const loaded = await listAccounts();
    // For a deployment administrator: every project, by name and owner only (audit lot 2b).
    return loaded.ok ? { ...loaded, projects: await listTransferable() } : loaded;
  },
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
    <section className="flex max-w-4xl flex-col gap-6 px-5 py-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight">
        {t("accounts.title")}
      </h1>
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
                <th className="pr-3">{t("accounts.domains.title")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loaded.accounts.map((account) => (
                <tr key={account.id} className="border-b" data-testid="account-row">
                  <td className="py-2 pr-3">{account.email}</td>
                  <td className="pr-3" data-testid="account-status">
                    {t(account.disabled ? "accounts.disabled" : "accounts.active")}
                    {account.openedFromCopiedLink && (
                      <p
                        className="text-xs text-muted-foreground"
                        data-testid="account-copied-link"
                      >
                        {t("accounts.copiedLink")}
                      </p>
                    )}
                  </td>
                  <td className="py-2 pr-3">
                    <Domains account={account} />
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
          <section aria-labelledby="owners-title" className="flex flex-col gap-3">
            <h2 id="owners-title" className="text-lg font-semibold">
              {t("ownership.adminTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("ownership.adminIntro")}</p>
            {loaded.projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("ownership.noProject")}</p>
            ) : (
              <OwnershipTransferChoice projects={loaded.projects} />
            )}
          </section>
          <section aria-labelledby="archive-admin-title" className="flex flex-col gap-3">
            <h2 id="archive-admin-title" className="text-lg font-semibold">
              {t("archive.adminTitle")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("archive.adminIntro")}</p>
            {loaded.projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("ownership.noProject")}</p>
            ) : (
              <ProjectArchiveChoice projects={loaded.projects} />
            )}
          </section>
        </>
      )}
    </section>
  );
}

/**
 * The trades an account works in. None ticked: every trade. Ticked: on a project where it reads
 * every work package, it reads only those of these trades; the database decides (R11).
 */
function Domains({ account }: { account: Account }) {
  const t = useT();
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useServerFn(setAccountDomains);
  const [chosen, setChosen] = useState<TradeDomain[]>(account.domains);
  const [state, setState] = useState<"idle" | "pending" | "saved" | "failed">("idle");
  if (account.external)
    return <span className="text-muted-foreground">{t("accounts.domains.external")}</span>;
  const changed =
    chosen.length !== account.domains.length || chosen.some((d) => !account.domains.includes(d));
  const legend = t("accounts.domains.legend", { email: account.email });
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={async (event) => {
        event.preventDefault();
        setState("pending");
        const result = await save({ data: { userId: account.id, domains: chosen } });
        setState(result.ok ? "saved" : "failed");
        await router.invalidate();
      }}
    >
      <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
        <legend className="sr-only">{legend}</legend>
        {TRADE_DOMAINS.map((domain) => (
          <label key={domain} className="flex items-center gap-1.5 whitespace-nowrap">
            <input
              type="checkbox"
              className="size-4 accent-(--primary)"
              // A tick before hydration would be lost.
              // Nor is a tick changed while a save is under way.
              disabled={!hydrated || state === "pending"}
              checked={chosen.includes(domain)}
              onChange={(event) => {
                setState("idle");
                setChosen((list) =>
                  event.target.checked ? [...list, domain] : list.filter((d) => d !== domain),
                );
              }}
            />
            {t(`accounts.domains.names.${domain}`)}
          </label>
        ))}
      </fieldset>
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground" data-testid="account-domains">
          {chosen.length === 0 ? t("accounts.domains.all") : t("accounts.domains.only")}
        </span>
        {changed && state !== "saved" && (
          <Button type="submit" size="sm" disabled={!hydrated || state === "pending"}>
            {t("accounts.domains.save")}
          </Button>
        )}
        {/* A live region without the status role: the page's own status stays the only one. */}
        <span aria-live="polite" className="text-xs" data-testid="account-domains-outcome">
          {state === "saved"
            ? t("accounts.done")
            : state === "failed"
              ? t("accounts.domains.failed")
              : ""}
        </span>
      </div>
    </form>
  );
}
