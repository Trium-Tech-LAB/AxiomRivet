import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { FormCheckList } from "@/components/deposit-check/DepositCheck";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import type { FormCheck } from "@/lib/deposit-check/deposit-check.server";
import {
  ADDED_KINDS,
  addDesignOfficeEntry,
  decideAddedEntryFn,
  type getAddedEntries,
} from "@/lib/office/additions";
import { selectClass } from "@/lib/utils";

// R143: a design office adds a document of its own with its first index; the server reads it on
// arrival and the office sees the outcome. We confirm or refuse the entries it added.

/** A refusal of the database, in the register's words, else the import's. */
function refusalKey(error: string): MessageKey {
  return `register.errors.${error}` as MessageKey;
}

export function AddDocumentForm({
  projectId,
  packages,
  heading = true,
}: {
  projectId: string;
  packages: { id: string; code: string; name: string }[];
  /** False under a heading of the screen's own that already names the form. */
  heading?: boolean;
}) {
  const t = useT();
  const id = useId();
  const add = useServerFn(addDesignOfficeEntry);
  const { run, error, busy } = useAction();
  const [done, setDone] = useState(false);
  if (packages.length === 0)
    return <p className="text-sm text-muted-foreground">{t("office.add.noPackage")}</p>;
  const field = (name: string, label: MessageKey, control: React.ReactNode) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${name}`}>{t(label)}</Label>
      {control}
    </div>
  );
  return (
    <form
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
      aria-label={t("office.add.open")}
      data-testid="office-add"
      onSubmit={async (e) => {
        e.preventDefault();
        const formElement = e.currentTarget;
        const form = new FormData(formElement);
        form.set("projectId", projectId);
        setDone(false);
        if (await run(() => add({ data: form }))) {
          formElement.reset();
          setDone(true);
        }
      }}
    >
      {heading && <h2 className="text-lg font-semibold">{t("office.add.open")}</h2>}
      <p className="text-sm text-muted-foreground">{t("office.add.intro")}</p>
      <div className="flex flex-wrap items-end gap-3">
        {field(
          "code",
          "office.add.code",
          <Input id={`${id}-code`} name="code" required maxLength={200} className="w-44" />,
        )}
        {field(
          "title",
          "office.add.title",
          <Input id={`${id}-title`} name="title" required maxLength={500} className="w-72" />,
        )}
        {field(
          "kind",
          "office.add.kind",
          <select id={`${id}-kind`} name="kind" className={selectClass} defaultValue="drawing">
            {ADDED_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`register.kinds.${k}`)}
              </option>
            ))}
          </select>,
        )}
        {field(
          "workPackageId",
          "office.add.workPackage",
          <select id={`${id}-workPackageId`} name="workPackageId" className={selectClass}>
            {packages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} {p.name}
              </option>
            ))}
          </select>,
        )}
        {field(
          "index",
          "office.add.index",
          <Input
            id={`${id}-index`}
            name="index"
            required
            maxLength={50}
            defaultValue="A"
            className="w-20"
          />,
        )}
        {field("file", "office.file", <Input id={`${id}-file`} name="file" type="file" required />)}
        <Button disabled={busy}>{t("office.add.submit")}</Button>
      </div>
      {error && (
        <Alert variant="destructive" role="status">
          <AlertDescription>
            {t(refusalKey(error)) === refusalKey(error)
              ? t(`import.errors.${error}` as MessageKey)
              : t(refusalKey(error))}
          </AlertDescription>
        </Alert>
      )}
      {done && (
        <p role="status" className="text-sm">
          {t("office.add.done")}
        </p>
      )}
    </form>
  );
}

export type Reading = {
  index: string;
  outcome: "read" | "not_read" | "waiting";
  reason: string | null;
  notRead: number | null;
  formCheck: FormCheck | null;
  at: string;
  /** The order of the deposit: the latest deposited file is shown, whenever it was read. */
  order: number;
};

/** The server's reading of the office's latest deposit, and its form check. */
export function ReadingStatus({ readings }: { readings: Reading[] }) {
  const t = useT();
  const latest = [...readings].sort((a, b) => b.order - a.order || b.at.localeCompare(a.at))[0];
  if (!latest) return null;
  const outcome =
    latest.outcome === "read"
      ? latest.notRead
        ? t.plural("office.reading.notReadItems", latest.notRead)
        : t("office.reading.read")
      : latest.outcome === "not_read"
        ? t("office.reading.not_read", {
            reason: t(`import.errors.${latest.reason ?? "invalid"}` as MessageKey),
          })
        : t("office.reading.waiting");
  return (
    <div className="flex flex-col gap-2 rounded-lg border px-4 py-3" data-testid="office-reading">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">
          {t("office.reading.title", { index: latest.index })}
        </h3>
        <Badge variant="outline">{t("office.reading.label")}</Badge>
      </div>
      <p className="text-sm" data-testid="office-reading-outcome" data-outcome={latest.outcome}>
        {outcome}
      </p>
      {latest.formCheck && <FormCheckList check={latest.formCheck} />}
    </div>
  );
}

export function RefusedAdditions({
  refused,
  level = 2,
}: {
  refused: { entryId: string; code: string; title: string; reason: string }[];
  /** The heading level of its title: 3 inside a section that has its own heading. */
  level?: 2 | 3;
}) {
  const t = useT();
  if (refused.length === 0) return null;
  return (
    <section aria-label={t("office.added.refusedTitle")} className="flex flex-col gap-2">
      {level === 3 ? (
        <h3 className="text-lg font-semibold">{t("office.added.refusedTitle")}</h3>
      ) : (
        <h2 className="text-lg font-semibold">{t("office.added.refusedTitle")}</h2>
      )}
      <ul className="flex flex-col gap-1 text-sm" data-testid="office-refused">
        {refused.map((r) => (
          <li key={r.entryId}>{t("office.added.refused", r)}</li>
        ))}
      </ul>
    </section>
  );
}

type Added = Awaited<ReturnType<typeof getAddedEntries>>;

/** Ours: the entries design offices added, to confirm or refuse, and those we refused. */
export function AddedEntriesPanel({ added }: { added: Added }) {
  const t = useT();
  if (added.entries.length === 0) return null;
  return (
    <section
      aria-label={t("register.additions.title")}
      className="flex flex-col gap-3 rounded-xl border px-5 py-4"
      data-testid="register-additions"
    >
      <h2 className="text-lg font-semibold">{t("register.additions.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("register.additions.intro")}</p>
      <ul className="flex flex-col gap-3">
        {added.entries.map((e) => (
          <AddedEntry key={e.entryId} entry={e} canDecide={added.canDecide} />
        ))}
      </ul>
    </section>
  );
}

function AddedEntry({ entry, canDecide }: { entry: Added["entries"][number]; canDecide: boolean }) {
  const t = useT();
  const id = useId();
  const decide = useServerFn(decideAddedEntryFn);
  const { run, busy, errorAlert } = useAction((error) => refusalKey(error));
  const [reason, setReason] = useState("");
  const [refusing, setRefusing] = useState(false);
  return (
    <li className="flex flex-col gap-2 text-sm" data-testid="register-addition">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {t("register.additions.item", {
            code: entry.code,
            title: entry.title,
            kind: t(`register.kinds.${entry.kind}`),
            party: entry.party,
          })}
        </span>
        <Badge variant={entry.decision === "refused" ? "destructive" : "outline"}>
          {entry.decision === "refused"
            ? t("register.additions.refusedBadge", { reason: entry.reason ?? "" })
            : t("register.additions.pending")}
        </Badge>
      </div>
      {canDecide && (
        <div className="flex flex-wrap items-end gap-2">
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              run(() => decide({ data: { entryId: entry.entryId, decision: "confirmed" } }))
            }
          >
            {t("register.additions.confirm")}
          </Button>
          {entry.decision !== "refused" &&
            (refusing ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await run(() =>
                    decide({ data: { entryId: entry.entryId, decision: "refused", reason } }),
                  );
                }}
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`${id}-reason`}>{t("register.additions.reason")}</Label>
                  <Textarea
                    id={`${id}-reason`}
                    required
                    maxLength={2000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-80"
                  />
                </div>
                <Button size="sm" variant="outline" disabled={busy}>
                  {t("register.additions.refuse")}
                </Button>
              </form>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setRefusing(true)}>
                {t("register.additions.refuse")}
              </Button>
            ))}
        </div>
      )}
      {errorAlert}
    </li>
  );
}
