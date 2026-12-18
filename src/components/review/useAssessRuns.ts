// The model's proposals for the remarks of a project that have none, or whose last try failed on
// the model, in bounded runs: one server call per run, the screen reloaded after each. Shared by
// the complete review screen and the simple one. A proposal is never a decision (invariant 3).
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { runAssessment } from "@/lib/assessment/assess";

export type AssessFailure = "noProvider" | "callCap" | "actionFailed";

export function useAssessRuns(projectId: string) {
  const router = useRouter();
  const assess = useServerFn(runAssessment);
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<AssessFailure | null>(null);
  // Remarks of the last run whose hybrid search answered with full text alone.
  const [searchFallback, setSearchFallback] = useState(0);

  async function run() {
    setPending(true);
    setError(null);
    setProgress(null);
    setSearchFallback(0);
    try {
      let done = 0;
      let fallback = 0;
      let total = 0;
      let runs = 0;
      let maxRuns = 1;
      for (;;) {
        const result = await assess({ data: { projectId } });
        if (!result.ok) {
          setError(result.error);
          break;
        }
        done += result.assessed + result.undetermined + result.skippedHuman;
        fallback += result.searchFallback;
        setSearchFallback(fallback);
        if (runs === 0) {
          total = done + result.remaining;
          // A remark that fails again is retried by the next run: bound the number of runs.
          maxRuns = Math.ceil(total / Math.max(done, 1));
        }
        runs++;
        setProgress({ done, total });
        await router.invalidate();
        if (result.remaining === 0 || runs >= maxRuns) break;
      }
    } catch {
      setError("actionFailed");
    } finally {
      setPending(false);
      setProgress(null);
    }
  }

  return { run, pending, progress, error, setError, searchFallback };
}
