// R90: the deployment's setting that lets the text of tender pieces reach the configured model.
// Off by default; a deployment administrator turns it on or off under a name, and each change
// is recorded in the audit trail.
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { useDateFormat, useT } from "@/i18n";
import type { getTenderModelSetting } from "@/lib/tender/tender";
import { setTenderModelSettingFn } from "@/lib/tender/tender";

type Setting = NonNullable<Awaited<ReturnType<typeof getTenderModelSetting>>>;

export function TenderModelSetting({ setting }: { setting: Setting }) {
  const t = useT();
  const id = useId();
  const date = useDateFormat({ dateStyle: "short", timeStyle: "short" });
  const set = useServerFn(setTenderModelSettingFn);
  const action = useAction<"forbidden" | "failed">(
    (error) => `tender.items.setting.errors.${error}`,
  );
  const [operator, setOperator] = useState("");
  return (
    <section
      className="flex flex-col gap-3 border-t pt-6"
      data-testid="tender-model-setting"
      data-enabled={setting.enabled}
    >
      <h2 className="text-lg font-semibold">{t("tender.items.setting.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("tender.items.setting.intro")}</p>
      <p className="text-sm" data-testid="tender-model-setting-state">
        {setting.setAt
          ? t(setting.enabled ? "tender.items.setting.on" : "tender.items.setting.off", {
              date: date.format(new Date(setting.setAt)),
              name: setting.operatorName ?? "",
            })
          : t("tender.items.setting.never")}
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const ok = await action.run(() =>
            set({ data: { enabled: !setting.enabled, operatorName: operator } }),
          );
          if (ok) setOperator("");
        }}
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-operator`}>{t("tender.items.setting.operator")}</Label>
          <Input
            id={`${id}-operator`}
            value={operator}
            maxLength={200}
            required
            onChange={(event) => setOperator(event.target.value)}
            data-testid="tender-model-setting-operator"
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          disabled={action.busy || operator.trim() === ""}
          data-testid="tender-model-setting-switch"
        >
          {t(setting.enabled ? "tender.items.setting.turnOff" : "tender.items.setting.turnOn")}
        </Button>
      </form>
      {action.errorAlert}
    </section>
  );
}
