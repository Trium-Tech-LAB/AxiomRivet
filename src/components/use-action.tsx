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
  const act = async <T extends Outcome<E>>(call: () => Promise<T>) => {
    setPending(true);
    setError(null);
    try {
      const outcome = await call();
      if (!outcome.ok) setError(outcome.error);
      else await router.invalidate();
      return outcome;
    } finally {
      setPending(false);
    }
  };
  const run = async (call: () => Promise<Outcome<E>>) => (await act(call)).ok;
  const errorAlert = error && messageKey && (
    <Alert variant="destructive">
      <AlertDescription>{t(messageKey(error))}</AlertDescription>
    </Alert>
  );
  return { act, run, error, pending, busy: pending || !hydrated, errorAlert };
}
