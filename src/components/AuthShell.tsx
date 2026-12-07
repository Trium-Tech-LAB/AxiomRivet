import type { ReactNode } from "react";
import { Logo, Wordmark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { useT } from "@/i18n";

/** The two-column frame of the pages before sign-in: the brand, then the form. */
export function AuthShell({ children }: { children: ReactNode }) {
  const t = useT();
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
        <div className="flex w-full max-w-sm flex-col gap-5">{children}</div>
      </div>
    </div>
  );
}
