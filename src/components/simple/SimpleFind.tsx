// "Documents" in the simple interface (docs/UI-SIMPLE.md, PR 4): one box. "Search" finds the
// documents and passages without a model; the assistant starts only from its own button, with the
// question already written in its box, and the person still asks it.
import { useHydrated, useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";

export function SimpleFind({ projectId, q }: { projectId: string; q?: string }) {
  const t = useT();
  const id = useId();
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const box = useRef<HTMLInputElement>(null);
  const question = () => box.current?.value.trim() ?? "";
  return (
    <search className="w-full">
      <form
        className="flex flex-col gap-3 rounded-2xl border bg-card p-5 sm:p-6"
        data-testid="simple-find"
        onSubmit={(event) => {
          event.preventDefault();
          const q = question();
          void navigate({
            to: "/projects/$projectId/search",
            params: { projectId },
            search: q ? { q } : {},
          });
        }}
      >
        <label htmlFor={`${id}-q`} className="text-lg font-semibold">
          {t("simple.find.label")}
        </label>
        <Input
          id={`${id}-q`}
          name="q"
          type="search"
          maxLength={500}
          ref={box}
          defaultValue={q}
          className="h-14 rounded-xl text-lg"
        />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" size="lg" disabled={!hydrated}>
            <Search aria-hidden />
            {t("simple.find.search")}
          </Button>
          <Button
            type="button"
            size="lg"
            variant="outline"
            disabled={!hydrated}
            data-testid="simple-find-ask"
            onClick={() => {
              const q = question();
              void navigate({
                to: "/projects/$projectId/assistant",
                params: { projectId },
                search: q ? { q } : {},
              });
            }}
          >
            <span className="rounded-full border border-dashed border-amber-500 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
              {t("simple.find.ai")}
            </span>
            {t("simple.find.ask")}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">{t("simple.find.hint")}</p>
      </form>
    </search>
  );
}
