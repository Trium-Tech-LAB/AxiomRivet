// R143: the deployment's switch of the analyses with a model on the design office's deposits.
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { useT } from "@/i18n";
import { setArrivalSettingFn } from "@/lib/office/arrival-setting";

export function ArrivalSetting({ enabled }: { enabled: boolean }) {
  const t = useT();
  const router = useRouter();
  const set = useServerFn(setArrivalSettingFn);
  const action = useAction<"forbidden">((error) => `office.arrivalSetting.errors.${error}`);
  return (
    <section
      className="flex flex-col gap-3 border-t pt-6"
      data-testid="arrival-setting"
      data-enabled={enabled}
    >
      <h2 className="text-lg font-semibold">{t("office.arrivalSetting.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("office.arrivalSetting.intro")}</p>
      <p className="text-sm">
        {t(enabled ? "office.arrivalSetting.on" : "office.arrivalSetting.off")}
      </p>
      <div>
        <Button
          variant="outline"
          disabled={action.busy}
          data-testid="arrival-setting-switch"
          onClick={async () => {
            if (await action.run(() => set({ data: { enabled: !enabled } })))
              await router.invalidate();
          }}
        >
          {t(enabled ? "office.arrivalSetting.turnOff" : "office.arrivalSetting.turnOn")}
        </Button>
      </div>
      {action.errorAlert}
    </section>
  );
}
