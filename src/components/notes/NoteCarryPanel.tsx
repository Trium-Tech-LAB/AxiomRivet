import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useAction } from "@/components/use-action";
import { type MessageKey, useT } from "@/i18n";
import type { EarlierItem } from "@/lib/calc-note/carry";
import type { carryRefusal, NoteCarry } from "@/lib/calc-note/carry.server";
import {
  carryNoteLines,
  getNoteCarry,
  recordCarryWord,
  setUpCarriedCheck,
} from "@/lib/calc-note/carry-over";
import { addNoteItem } from "@/lib/calc-note/notes";
import type { RuleId } from "@/lib/checks/rules";
import { selectClass } from "@/lib/utils";

type Refusal = ReturnType<typeof carryRefusal> | "notUnchanged" | "notRun" | "unread";
const refusalKey = (error: Refusal): MessageKey => `notes.carry.errors.${error}`;
/** A refusal of a value proposed by hand, in the panel's own words. */
const addRefusal = (error: string): Refusal =>
  error === "passage" || error === "citation"
    ? "citation"
    : error === "forbidden"
      ? "forbidden"
      : error === "stale"
        ? "stale"
        : "invalid";

type LaterLine = { item_id: string; quantity: string; value: string; unit: string | null };

/**
 * R96: the carry-over of a note's decided lines from its previous index. Read on demand (both
 * files are read again); every action is checked again by the server and the database.
 */
export function NoteCarryPanel({
  documentId,
  earlierIndex,
  lines,
  canCheck,
}: {
  documentId: string;
  /** The previous index's label as the notes list knows it, for the button. */
  earlierIndex: string | null;
  /** The lines of this note, to name one found by hand. */
  lines: LaterLine[];
  canCheck: boolean;
}) {
  const t = useT();
  const { act, busy, errorAlert } = useAction<Refusal>(refusalKey);
  const [carry, setCarry] = useState<NoteCarry | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const [failed, setFailed] = useState(false);
  // Only the latest reading is shown: one started before an action may answer after the one
  // started after it, and would show the action as still to do.
  const latest = useRef(0);
  const load = async () => {
    const reading = ++latest.current;
    setLoading(true);
    setFailed(false);
    try {
      const { carry } = await getNoteCarry({ data: { documentId } });
      if (reading !== latest.current) return;
      setCarry(carry);
      setSelected(new Set());
    } catch {
      if (reading === latest.current) setFailed(true);
    } finally {
      if (reading === latest.current) setLoading(false);
    }
  };
  // No action on lists being read again: they may no longer be what the server holds.
  const locked = busy || loading;
  const after = async (outcome: { ok: boolean; error?: Refusal }) => {
    // A check set up whose run failed is set up all the same: reload to show it.
    if (outcome.ok || outcome.error === "notRun") await load();
  };

  if (!open)
    return (
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setOpen(true);
            void load();
          }}
        >
          {earlierIndex ? t("notes.carry.open", { index: earlierIndex }) : t("notes.carry.openAny")}
        </Button>
      </div>
    );

  const index = carry?.earlierIndex ?? earlierIndex ?? "";
  const lists = carry?.lists;
  const pending = lists
    ? lists.unchanged.length +
      lists.changed.length +
      lists.repeated.length +
      lists.byHand.length +
      lists.gone.length
    : 0;
  const unit = (u: string | null) => (u ? ` ${u}` : "");

  return (
    <section
      aria-label={t("notes.carry.open", { index })}
      data-testid="note-carry"
      className="flex flex-col gap-3 rounded-md border p-3 text-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{t("notes.carry.open", { index })}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          {t("notes.carry.close")}
        </Button>
      </div>
      {loading && <p>{t("notes.carry.loading")}</p>}
      {!loading && failed && (
        <p role="alert" className="text-destructive">
          {t("notes.carry.errors.unread")}
        </p>
      )}
      {carry === null && <p>{t("notes.carry.none")}</p>}
      {errorAlert}
      {carry && lists && (
        <>
          <p className="text-muted-foreground">{t("notes.carry.intro", { index })}</p>
          <p className="text-amber-700 dark:text-amber-400">{t("notes.carry.caution")}</p>
          {pending > 0 && (
            <p data-testid="carry-pending" className="text-amber-700 dark:text-amber-400">
              {t.plural("notes.carry.pending", pending)}
            </p>
          )}

          <h4 className="font-medium">{t("notes.carry.unchanged")}</h4>
          {lists.unchanged.length === 0 ? (
            <p className="text-muted-foreground">{t("notes.carry.unchangedNone")}</p>
          ) : (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void act(() =>
                  carryNoteLines({ data: { documentId, earlierItemIds: [...selected] } }),
                ).then(after);
              }}
            >
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected.size === lists.unchanged.length}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? new Set(lists.unchanged.map((u) => u.earlier.itemId))
                        : new Set(),
                    )
                  }
                />
                {t("notes.carry.selectAll")}
              </label>
              <ul className="flex flex-col gap-2" data-testid="carry-unchanged">
                {lists.unchanged.map((u) => (
                  <li key={u.earlier.itemId} className="flex flex-col gap-1">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        aria-label={u.earlier.quantity}
                        checked={selected.has(u.earlier.itemId)}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(u.earlier.itemId);
                          else next.delete(u.earlier.itemId);
                          setSelected(next);
                        }}
                      />
                      <span>
                        <span className="font-medium">{u.earlier.quantity}</span> {u.earlier.value}
                        {unit(u.earlier.unit)}
                        <blockquote className="border-l-2 pl-3 text-muted-foreground">
                          {u.earlier.passage}
                        </blockquote>
                      </span>
                    </label>
                    {u.proposal && (
                      <p className="text-xs text-muted-foreground">{t("notes.carry.onProposal")}</p>
                    )}
                    {u.overlaps.length > 0 && (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        {t("notes.carry.overlaps")}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              <div>
                <Button type="submit" disabled={locked || selected.size === 0}>
                  {t("notes.carry.carry", { count: selected.size })}
                </Button>
              </div>
            </form>
          )}

          <h4 className="font-medium">{t("notes.carry.changed")}</h4>
          <ul className="flex flex-col gap-2" data-testid="carry-changed">
            {lists.changed.map((c) => (
              <li key={c.earlier.itemId} className="flex flex-col gap-1 rounded border p-2">
                <span>
                  {t("notes.carry.changedLine", {
                    quantity: c.earlier.quantity,
                    before: `${c.earlier.value}${unit(c.earlier.unit)}`,
                    after: `${c.value}${unit(c.unit)}`,
                    index,
                  })}
                  {c.ambiguous && ` (${t("notes.carry.readsTwoWays")})`}
                </span>
                <div className="flex flex-wrap gap-2">
                  {c.later && c.later.status !== "rejected" ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={locked}
                      onClick={() =>
                        void act(() =>
                          recordCarryWord({
                            data: {
                              documentId,
                              earlierItemId: c.earlier.itemId,
                              word: "found",
                              itemId: c.later?.itemId,
                            },
                          }),
                        ).then(after)
                      }
                    >
                      {t("notes.carry.found")}
                    </Button>
                  ) : c.ambiguous ? null : (
                    // A value that reads two ways is proposed only through the inventory, where
                    // the reader's mark makes a person state the value (AR112).
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={locked}
                      onClick={() =>
                        void act(() =>
                          addNoteItem({
                            data: {
                              documentId,
                              quantity: c.earlier.quantity,
                              value: c.value,
                              unit: c.unit ?? "",
                              passage: c.passage,
                            },
                          }).then((o) =>
                            o.ok ? o : { ok: false as const, error: addRefusal(o.error) },
                          ),
                        ).then(after)
                      }
                    >
                      {t("notes.carry.proposeHere")}
                    </Button>
                  )}
                  <WordForm
                    documentId={documentId}
                    item={c.earlier}
                    lines={lines}
                    busy={locked}
                    act={act}
                    after={after}
                  />
                </div>
              </li>
            ))}
          </ul>

          {(
            [
              ["repeated", lists.repeated],
              ["byHand", lists.byHand],
              ["gone", lists.gone],
            ] as const
          ).map(
            ([kind, items]) =>
              items.length > 0 && (
                <div key={kind} className="flex flex-col gap-2" data-testid={`carry-${kind}`}>
                  <h4 className="font-medium">{t(`notes.carry.${kind}`)}</h4>
                  <p className="text-muted-foreground">{t("notes.carry.byHandIntro")}</p>
                  <ul className="flex flex-col gap-2">
                    {items.map((item) => (
                      <li key={item.itemId} className="flex flex-col gap-1 rounded border p-2">
                        <span>
                          <span className="font-medium">{item.quantity}</span> {item.value}
                          {unit(item.unit)}
                        </span>
                        <WordForm
                          documentId={documentId}
                          item={item}
                          lines={lines}
                          busy={locked}
                          act={act}
                          after={after}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ),
          )}

          <h4 className="font-medium">{t("notes.carry.added")}</h4>
          {lists.added.length === 0 ? (
            <p className="text-muted-foreground">{t("notes.carry.addedNone")}</p>
          ) : (
            <ul className="list-disc pl-5" data-testid="carry-added">
              {lists.added.map((l) => (
                <li key={l.itemId}>
                  {l.quantity} {l.value}
                  {unit(l.unit)}
                </li>
              ))}
            </ul>
          )}

          <h4 className="font-medium">{t("notes.carry.checks")}</h4>
          {carry.checks.length === 0 ? (
            <p className="text-muted-foreground">{t("notes.carry.checksNone")}</p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="carry-checks">
              {carry.checks.map((c) => (
                <li key={c.earlierCheckId} className="flex flex-wrap items-center gap-2">
                  <span>
                    {t("notes.checkLabel", {
                      rule: t(`checks.rules.${c.rule as RuleId}`),
                      object: c.objectLabel,
                    })}
                  </span>
                  {c.reason ? (
                    <span className="text-muted-foreground">
                      {t(`notes.carry.checkReasons.${c.reason}`)}
                    </span>
                  ) : (
                    canCheck && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={locked}
                        onClick={() =>
                          void act(() =>
                            setUpCarriedCheck({
                              data: { documentId, earlierCheckId: c.earlierCheckId },
                            }),
                          ).then(after)
                        }
                      >
                        {t("notes.carry.setUp")}
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** A person's word on a line not carried: withdrawn by the author, or found as a line of B. */
function WordForm({
  documentId,
  item,
  lines,
  busy,
  act,
  after,
}: {
  documentId: string;
  item: EarlierItem;
  lines: LaterLine[];
  busy: boolean;
  act: ReturnType<typeof useAction<Refusal>>["act"];
  after: (outcome: { ok: boolean }) => Promise<void>;
}) {
  const t = useT();
  const [found, setFound] = useState("");
  const id = `word-${item.itemId}`;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() =>
          void act(() =>
            recordCarryWord({
              data: { documentId, earlierItemId: item.itemId, word: "withdrawn" },
            }),
          ).then(after)
        }
      >
        {t("notes.carry.withdrawn")}
      </Button>
      {lines.length > 0 && (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={id}>{t("notes.carry.foundAs")}</Label>
            <select
              id={id}
              className={selectClass}
              value={found}
              onChange={(e) => setFound(e.target.value)}
            >
              <option value="">{t("notes.carry.choose")}</option>
              {lines.map((l) => (
                <option key={l.item_id} value={l.item_id}>
                  {l.quantity} {l.value}
                  {l.unit ? ` ${l.unit}` : ""}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || found === ""}
            onClick={() =>
              void act(() =>
                recordCarryWord({
                  data: { documentId, earlierItemId: item.itemId, word: "found", itemId: found },
                }),
              ).then(after)
            }
          >
            {t("notes.carry.record")}
          </Button>
        </>
      )}
    </div>
  );
}
