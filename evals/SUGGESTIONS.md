# Suggested links bench (R22a)

The bench that gates the suggested links of R22a (`docs/ROADMAP.md`, "Suggested links between
documents"). Designed and committed, with its thresholds, **before any suggestion code existed**.
Everything in it is fabricated; its figures are regression signals for the code, never evidence
about real documents. A real-data measurement is left pending in `docs/MEASUREMENT-v3.md`.

```bash
pnpm eval:suggestions   # the oracle (checks the bench), then the suggestion code, in every scenario
```

Files: `tests/fixtures/suggestions.ts` (the corpus, written to `tests/fixtures/files/suggest-*` by
`generate.ts`), `evals/suggestions/cases.ts` (the oracle: planted links, decoys, scenarios),
`evals/lib/suggestions/` (`bench.ts` the corpus read by the import's and R21's own readers and the
oracle's ideal suggestions; `score.ts` gates and figures), `evals/suggestions.ts` (command line).
Tests: `tests/unit/suggestions-bench.test.ts`.

## 1. Corpus

One fictional project, *Groupe scolaire des Aulnes*, work packages CVC (HVAC) and DES (smoke
control), tag pattern `CTA`, `VEX`, `DSF`, separators `-` or a space, two digits. Ten register
entries, one current document each: two calculation notes (.docx, read by R19's reader), three
datasheets, one equipment list filed as `other` (the register has no schedule kind), one method
statement (.docx, read as R15 reads them) and three drawings (PDF: a reviewer's note as an
annotation, which R15 reads, and labels on the text layer, which R21 reads). The notes' inventory
items carry a person's decision: four validated, one proposed, one rejected.

## 2. Oracle

**8 planted links with 14 pieces of evidence**:

| Id | From | To | Kind | Evidence |
|---|---|---|---|---|
| L1 | note NDC-CVC-001 | drawing PLN-CVC-101 | sizes | its code cited; tags CTA-01, VEX-02 of validated items on the drawing |
| L2 | note NDC-CVC-001 | datasheet FT-CVC-301 | specifies_equipment_of | its code cited; 4 500 m³/h and 350 Pa |
| L3 | note NDC-CVC-001 | list LST-CVC-501 | refers_to | 4 500 m³/h |
| L4 | note NDC-DES-002 | datasheet FT-DES-401 | specifies_equipment_of | 12 000 m³/h |
| L5 | note NDC-DES-002 | drawing PLN-DES-201 | sizes | tag DSF-01 |
| L6 | drawing PLN-DES-201 | note NDC-DES-002 | refers_to | its code cited in the drawing's annotation |
| L7 | list LST-CVC-501 | drawing PLN-CVC-101 | refers_to | tags CTA-01, VEX-02, VEX-07 |
| L8 | method statement MOD-CVC-601 | datasheet FT-CVC-301 | refers_to | its title cited, without its code |

The kind is the one the pair's types call for (a note sizes a drawing and specifies the equipment
of a datasheet; anything else refers to): a person may still link by hand with another kind.

**Decoys** (`DECOYS` in `cases.ts`), each of which must produce nothing: the note's own code (no
self-link); codes inside longer ones (`XNDC-CVC-001`, `NDC-CVC-001-B`, `PLN-CVC-1010`); a value
rounded (1 250 for 1 248 m³/h) or converted (0,347 m³/s), **missed by design**; the number with
another unit, inside a longer number, as a bound of a range, or written `1.248` (ambiguous in
French, R22's rule); values of a rejected and of a proposed item; a value on a method statement
(values are searched on datasheets and schedules only); a title too short to be searched ("Plan
niveau 2"); a tag of a proposed item; a drawing where R21 reads no tag; a tag on no drawing.

**Scenarios**: `tags_on` (all 8); `tags_unread` (R21 read no tag on any drawing: the tag source
says so and is off, 6 links without their tags); `tags_switched_off` (a person switched it off,
same 6); `decided` (L2 rejected by a person with its evidence and L4 already linked by a person:
neither comes back, 6 links).

## 3. Observed suggestions

Each suggestion: from, to, kind, and its evidence, each with its source, its key (what a rejection
records: `reference:<code or title>`, `value:<number> <unit folded>`, `tag:<tag>`), where it was
found (entry, fragment, page, an excerpt) and what it rests on (the note item's line or the
schedule's line, for a value or a tag). The bench scores the tag source's state too.

## 4. Scoring

**Gates** (any hit exits 1). Re-derived from the corpus by the bench, never by the code measured.

| Gate | Hit when |
|---|---|
| G1 validity | a reference whose excerpt is not in a fragment of the citing entry or does not hold the target's code or title; a value not resting on the line of a validated item of the note, or not written with its unit in an excerpt of the target's fragment; a tag not read by R21 on that page of the drawing, or not named by a validated item's line (a note) or a line (a schedule) of the source |
| G2 no link without evidence | a suggestion with no evidence; a pair or an evidence key the scenario's oracle does not hold (every decoy, a rejected suggestion back with the same evidence) |
| G3 structure | a self-link, a pair already linked in either direction, a pair twice, an evidence twice, an expected pair with another kind |
| G4 tag source | the state shown is not the scenario's, or a tag is shown while the source is off |

**Figures**: F1 planted links of the scenario with all their evidence; F2 planted evidence shown.

## 5. Thresholds (written 2026-12-05, before any suggestion code)

| Mode | What runs | Gates | F1 | Exit on a miss |
|---|---|---|---|---|
| `oracle` | the ideal suggestions, no code | pass | all, every scenario | 1 |
| `code` | the suggestion code on the corpus as read | pass | all, every scenario | 1 |

The code is deterministic and calls no model, so there is no simulated or live mode and no
tolerance: one miss or one decoy fails. At 8 planted links, 8/8 has a Wilson lower bound of 68 %:
a regression floor on a small set with one author, not a rate.

## 6. Not measured

Real documents (pending, `docs/MEASUREMENT-v3.md`); projects that do not number their documents
in a fixed pattern; titles written in other words; English documents; tags on real drawings (R21's
own gate is pending); access rules and the "never creates a link" guarantee (`tests/db`).
