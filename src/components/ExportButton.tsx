import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { RepliesSent } from "@/components/follow-up/RepliesSent";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { exportResponseSheet } from "@/lib/export";

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function ExportButton({ projectId }: { projectId: string }) {
  const t = useT();
  const run = useServerFn(exportResponseSheet);
  const [pending, setPending] = useState(false);
  // The remarks this export wrote a validated reply for, still open in the follow-up.
  const [toRecord, setToRecord] = useState<string[]>([]);
  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="outline"
        disabled={pending}
        onClick={async () => {
          setPending(true);
          try {
            const { fileName, base64, toRecord: open } = await run({ data: { projectId } });
            setToRecord(open);
            const url = URL.createObjectURL(
              new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], {
                type: XLSX_TYPE,
              }),
            );
            const link = document.createElement("a");
            link.href = url;
            link.download = fileName;
            link.click();
            URL.revokeObjectURL(url);
          } finally {
            setPending(false);
          }
        }}
      >
        {t("export.button")}
      </Button>
      <RepliesSent key={toRecord.join()} commentIds={toRecord} />
    </div>
  );
}
