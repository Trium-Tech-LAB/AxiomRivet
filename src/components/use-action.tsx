import { useHydrated, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { type MessageKey, useT } from "@/i18n";

type Outcome<E> = { ok: true } | { ok: false; error: E };

/**
 * Runs a server action, keeps its refusal, reloads the page data on success. `act` returns the
 * action's answer, `run` whether it went through. With `messageKey`, `errorAlert` shows the refusal.
 */
export function useAction<E extends string = string>(messageKey?: (error: E) => MessageKey) {
  const router = useRouter();
  const t = useT();
  // A click before hydration would be lost.
  const hydrated = useHydrated();
  const [error, setError] = useState<E | null>(null);
  const [pending, setPending] = useState(false);
  // `done` runs on success before the page data reloads: a screen that the reload would replace
  // records the act first.
  const act = async <T extends Outcome<E>>(call: () => Promise<T>, done?: () => void) => {
    setPending(true);
    setError(null);
    try {
      const outcome = await call();
      if (!outcome.ok) setError(outcome.error);
      else {
        done?.();
        await router.invalidate();
      }
      return outcome;
    } finally {
      setPending(false);
    }
  };
  const run = async (call: () => Promise<Outcome<E>>, done?: () => void) =>
    (await act(call, done)).ok;
  const errorAlert = error && messageKey && (
    <Alert variant="destructive">
      <AlertDescription>{t(messageKey(error))}</AlertDescription>
    </Alert>
  );
  return { act, run, error, pending, busy: pending || !hydrated, errorAlert };
}
