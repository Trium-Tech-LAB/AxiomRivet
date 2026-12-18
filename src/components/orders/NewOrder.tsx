import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { OrderRefusal } from "@/components/orders/OrderCard";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAction } from "@/components/use-action";
import { useT } from "@/i18n";
import {
  type getOrders,
  ORDER_FORMATS,
  type OrderFormat,
  type OrderRefusal as Refusal,
  sendOrderFn,
} from "@/lib/orders/orders";

type Loaded = Awaited<ReturnType<typeof getOrders>>;

/** A new order: the office, its deliverables with their due dates, instructions, formats, package. */
export function NewOrder({
  choices,
  onDone,
  office,
}: {
  choices: Loaded["choices"];
  onDone: () => void;
  /** The office chosen beforehand (simple interface): no selector of its own. */
  office?: string;
}) {
  const t = useT();
  const id = useId();
  const send = useServerFn(sendOrderFn);
  const { run, error, pending } = useAction<Refusal>();
  const [chosenParty, setPartyId] = useState(choices[0]?.partyId ?? "");
  const partyId = office ?? chosenParty;
  const [due, setDue] = useState<Record<string, string>>({});
  const [entries, setEntries] = useState<string[]>([]);
  const [pieces, setPieces] = useState<string[]>([]);
  const [formats, setFormats] = useState<OrderFormat[]>(["pdf_text_layer"]);
  const [instructions, setInstructions] = useState("");
  const [clause, setClause] = useState(false);
  const choice = choices.find((c) => c.partyId === partyId);
  const toggle = <T,>(list: T[], value: T, on: boolean) =>
    on ? [...list, value] : list.filter((v) => v !== value);
  return (
    <form
      className="flex flex-col gap-4 rounded-xl border bg-muted/40 px-5 py-4"
      aria-label={t("orders.new")}
      onSubmit={async (e) => {
        e.preventDefault();
        const done = await run(() =>
          send({
            data: {
              partyId,
              entries: entries.map((entryId) => ({ entryId, dueOn: due[entryId] ?? "" })),
              instructions,
              formats,
              documentIds: pieces,
              hoursClause: clause,
            },
          }),
        );
        if (done) onDone();
      }}
    >
      {office === undefined && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-party`}>{t("orders.party")}</Label>
          <select
            id={`${id}-party`}
            className="h-9 w-full max-w-72 rounded-md border bg-background px-2 text-sm"
            value={partyId}
            onChange={(e) => {
              setPartyId(e.target.value);
              setEntries([]);
              setPieces([]);
            }}
          >
            {choices.map((c) => (
              <option key={c.partyId} value={c.partyId}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {choice && choice.entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("orders.nothing")}</p>
      ) : (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1 font-medium">{t("orders.entries")}</legend>
          {choice?.entries.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={entries.includes(entry.id)}
                  onChange={(e) => setEntries(toggle(entries, entry.id, e.target.checked))}
                />
                {entry.label}
              </label>
              {entries.includes(entry.id) && (
                <input
                  type="date"
                  required
                  aria-label={t("orders.due", { code: entry.label })}
                  className="h-8 rounded-md border bg-background px-2"
                  value={due[entry.id] ?? ""}
                  onChange={(e) => setDue({ ...due, [entry.id]: e.target.value })}
                />
              )}
            </div>
          ))}
        </fieldset>
      )}
      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1 font-medium">{t("orders.pieces")}</legend>
        {choice && choice.pieces.length === 0 && (
          <p className="text-muted-foreground">{t("orders.noPiece")}</p>
        )}
        {choice?.pieces.map((piece) => (
          <label key={piece.id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={pieces.includes(piece.id)}
              onChange={(e) => setPieces(toggle(pieces, piece.id, e.target.checked))}
            />
            {piece.label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-instructions`}>{t("orders.instructions")}</Label>
        <Textarea
          id={`${id}-instructions`}
          required
          maxLength={8000}
          rows={3}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </div>
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
        <legend className="mb-1 font-medium">{t("orders.formats")}</legend>
        {ORDER_FORMATS.map((f) => (
          <label key={f} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={formats.includes(f)}
              onChange={(e) => {
                const next = toggle(formats, f, e.target.checked);
                // DWG goes with its PDF export, never alone.
                setFormats(
                  f === "dwg" && e.target.checked && !next.includes("pdf_text_layer")
                    ? [...next, "pdf_text_layer"]
                    : f === "pdf_text_layer" && !e.target.checked
                      ? next.filter((x) => x !== "dwg")
                      : next,
                );
              }}
            />
            {t(`orders.formatLabels.${f}`)}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={clause} onChange={(e) => setClause(e.target.checked)} />
        {t("orders.clause")}
      </label>
      <OrderRefusal error={error} />
      <div>
        <Button
          type="submit"
          disabled={pending || entries.length === 0 || pieces.length === 0 || formats.length === 0}
        >
          {t("orders.send")}
        </Button>
      </div>
    </form>
  );
}
