# Sampled audit of results (R5b)

**Status: confirmed by expert 2026-12-04** (`CLAUDE.md`, model split, case 4; `docs/ROADMAP.md`,
R5b). Change the defaults here and in `public.create_sampled_audit` together.

## What is drawn

A campaign covers one project and one period `[start, end)`. The start defaults to the end of the
project's previous campaign (the project's creation for the first one), the end to now; an end in
the future is cut at the time of the draw. Its population is every result created in the period
by an **enabled** version of a rule or feature (`validation_subject.enabled`), from
`public.audit_population`:

| Result | Subject | Stratum |
|---|---|---|
| Check result | its rule version | `finding`: violated or possible gap; `no_gap`: satisfied, or not shown under the fire safety exception; `other`: not verifiable |
| Assessment proposal (model) | `assessment`, prompt version | `finding`: possibly outside the contract or open to interpretation; `no_gap`: in the contract; `other`: undetermined |
| Requirement proposal (model) | `requirement_proposal`, prompt version | `finding` |
| Piece classification (model, R8) | `piece_classification`, prompt version | `finding` |
| Datasheet comparison row (model, R22, R28) | `datasheet_comparison`, prompt version | `finding`: a gap; `no_gap`: within its bound (not shown in a fire safety datasheet while not validated); `other`: to compare |
| Interface proposal (model, R38) | `interface_proposal`, prompt version | `finding` |
| Assistant answer to a free question (R43) | `assistant`, prompt version | `not_found`: "not found"; `other`: the fixed "no opinion" sentence; `finding`: an answer |
| Calculation-note item proposed by the model (R19) | `note_inventory`, prompt version | `finding`; only the model's own row, never a person's decision copied from it |
| Precedence decided by the rule (R18, R36) | `precedence`, version 1 | `finding`; a person's decision with a reason is not drawn |
| Tags read on a drawing (R21) | `tag_reading`, engine version | `finding`: tags found; `not_found`: none |
| Proposed sort of a returned remark (audit of 1.2) | `remark_sort`, prompt version | `finding` |

Two results take feedback but are **not drawn**, because they are computed when a screen is read
and never stored, so no seed could draw the same population again: a calibrated duration (R40,
`duration_calibration`) and an item of the smoke control reconciliation (R27,
`smoke_reconciliation`, fire safety) or of the emergency lighting reconciliation (R54,
`lighting_reconciliation`, treated as fire safety). The electrical loads reconciled between
trades (R100, `trade_loads_reconciliation`) and the control points list set against the equipment
list (R100, `trade_points_reconciliation`) are the same: computed when read, reported through
`send_loads_feedback` and `send_points_feedback`, not drawn. Their reports keep what was displayed (`feedback.detail`),
checked again by the server, except the tag of a listing row that no zone names (`schedules_extra`),
kept as the person reported it because the listing is parsed only when the screen reads it.
Measuring the calibrated durations would take a backtest of calibrated against observed delays, a
separate evaluation the maintainer has not decided.

Human decisions (validated assessments, a `not_applicable` decision) are not results of a rule or
feature and are not drawn. Objects nobody ever checked produce no result: they are outside the
population, and no audit says anything about them.

The population of each (subject, stratum) is counted at the draw and stored with the campaign
(`sampled_audit_stratum`): the report never reads the live population, so it stays the same once a
subject is disabled or results are added.

## The tender file (R89b, R90b)

**Status of this section: reviewed by expert 2026-12-09** (method and access boundary; one
blocking finding, a period given by hand, fixed before the step was proposed), and again the
same day for the offer assumptions a model proposes (R90b: access and locks held; one blocking
finding, an amount shown where a fragment longer than what is sent was cut inside it, and six
more, fixed before the step was proposed). The status at the top of this document does not
cover it.

The findings of the tender file (R87, R88) are **not** in this population. A regulatory officer
reads the campaigns above and may not read the tender file, and the operator's key, which draws
and reports them, never does. They have campaigns of their own (`create_tender_sampled_audit`),
in tables of the tender file, drawn and reviewed on the screen `tender-audit` only by the
administrators and regulatory officers who read the tender file. `pnpm audit:sample` neither
draws nor reports them.

| Result | Subject | Stratum |
|---|---|---|
| Finding of the comparison with the signed baseline (R87) | `tender_documents_as_priced`, version 1 | `finding`: a gap; `other`: a line listed for information |
| Finding of the pricing coverage (R88) | `tender_pricing_coverage`, version 1 | the same |

- A reading records its findings again each time it runs. Findings of the same kind, object and
  key (the same object on the same text) are one result, drawn once: the first one recorded, in
  the campaign whose period holds the instant of its reading.
- **Nobody chooses the period or the seed.** A campaign runs from the end of the project's
  previous campaign of the tender file (the project's creation for the first one) to the instant
  of the draw, taken under the lock the readings take. The campaigns of a project follow one
  another without a hole or an overlap, a finding is in the population of one campaign only, and
  the same findings cannot be drawn again until a convenient sample comes up. So every campaign
  counts, and there is no overlap to report.
- Sizes: 15 `finding`, 5 `other`, per pass and campaign, cut in the order of the seed
  (`tests/db/tender-audit.test.ts` works the sample out again from the recorded period and seed).
- **What these sizes can show.** With no false alarm among 15 reviewed gaps, the upper bound of
  the 95 % Wilson interval is 20.4 %; among 5 lines listed for information, 43.4 %. The draw is
  uniform over a pass's findings, so a rare kind of finding may never be drawn. The first
  campaign of a project samples a few of many findings and the later ones review nearly all of
  the few that appeared since: adding their counts up estimates nothing. Read each campaign on
  its own.
- **No `no_gap` stratum for the two passes, so no miss rate for them.** A reading keeps counts of what it found nothing on
  (pairs recorded identical, articles matched to a priced row), not one row per article, and a
  count cannot be drawn. This audit estimates the false-alarm rate of the gaps, and on the lines
  listed for information the share that should have been gaps (the screen words it so, not as
  a rate of misses). A `missed` verdict on a gap is counted and enters no rate, as above. The guideline for the validator below cannot be met by
  this audit: the maintainer decides whether a pass can be considered on false alarms alone, or
  whether the readings must first keep a row per matched article.
- The subject is version 1 of each pass: the readings do not record a version yet. A second
  version of a pass has to be recorded on its readings before its findings can be drawn apart.
- The audit trail holds one row per campaign, with a digest of its period, seed, populations and
  drawn findings, and one row per verdict; never which finding was drawn or what a verdict says.

### The offer assumptions a model proposes (R90b)

The same campaigns also draw, for the feature `tender_offer_items` under the number of its
prompt version (R90), what a model proposed and what it was sent and kept nothing of. A scan is
the record of one fragment sent in one call, with what the server kept of the answer.

| Result | Stratum | Size |
|---|---|---:|
| An item a model proposed, **as the model wrote it** (its kind, its text, its passage) | `finding` | 15 |
| A fragment whose answer held nothing at all | `no_gap` | 30 |
| A fragment whose answer held only items the server refused (passage not found word for word, a field not kept) | `other` | 5 |

Not drawn, and why:

- an item a person entered, and a person's correction of a model's item: a person's decision;
- a fragment in which the model proposed an item, as a fragment: its items are drawn;
- a fragment whose answer held an item the register already had from that passage (proposed by
  an earlier scan under another model, or entered by a person), whether or not the rest of the
  answer was refused: the answer was not empty, and it added no row to judge;
- anything recorded under a version of the feature that is disabled in the validation catalog
  at the draw. A run cannot start under a version the catalog does not hold, nor under one
  written another way (`offeritems-07`): what a run records can always be drawn.

Verdicts. On a proposed item, the three of the section "Verdicts" below: `wrong` is a false alarm (the
passage writes no such item, or one of another kind), `missed` says the item is right and the
same passage writes another one, counted in no rate. On a fragment the question is one, does it
write an assumption, an exclusion, a reserve, a variant, an option or a supplier's condition:
`agreed` (none) or `missed` (at least one); `wrong` is refused by the database.

What the reviewer sees. A proposed item with its passage, amounts masked as in the register. A
fragment as it was sent, that is its first 6000 characters, the rest never having been read by
the model, **with every number masked**: a whole fragment is where a price table is, and its
amounts carry no currency the rule of an amount could see. The model received the text as
written; the masking is the screen's.

**What the rates mean, and what they do not.**

- `finding`: the share of false alarms among the proposed items. With none among 15, the upper
  bound of the 95 % Wilson interval is 20.4 %.
- `no_gap`: the share of the empty-answer fragments that do write an item. With none among 30,
  the upper bound is 11.4 %. **It is not the share of the items the model missed** (it is not a
  recall): an item missed in a fragment where the model proposed another one is never seen,
  since the card of a proposed item shows its passage, not its fragment; and most fragments of
  a file write no item, so a low rate here is compatible with a model that misses half of them.
  Worked example: 1000 fragments, 50 of which write an item, 25 found. The stratum holds 975
  fragments, 2.6 % of which hide an item; a sample of 30 shows no miss nearly one time in two.
  What the counts do bound, from below, is the share of the item-bearing fragments in which the
  model proposed something: at least T / (T + u × N), with T the fragments with a proposed item
  judged right, N the population of `no_gap` and u the upper bound of its rate. In the example,
  with no miss among 30: 25 / (25 + 0.114 × 975), about 18 %. The sizes are small; they tell a
  bad model apart from a usable one, not a good one from a very good one.
- `other`: with none among 5, the upper bound is 43.4 %: a sanity look.
- Each campaign is read on its own, as above. Counts of several campaigns add up to a rate only
  when each campaign drew its whole stratum (a population of at most its size).

Limits.

- **Whose words.** An item is recorded as a model's by the session of the member who ran the
  call: the model has no key of its own, and the server's own key does not write in the tender
  file. A member who writes the tender file and calls the database directly can record, under
  a run they started with a model name of their choice, items and empty answers no model gave;
  they are drawn like the others. The card names the model of each result.
- **What is run is a person's choice.** A person chooses the pieces of a run, and a campaign is
  drawn when a person draws it: what was recorded since the last campaign is in no sample until
  the next one. The screen does not yet say how much waits.
- A second version of the prompt will find in its `finding` stratum only the passages the first
  one never proposed (the others are known): its false-alarm rate will not compare with the
  first one's.
- The masking of a passage reads 32 characters on each side, at every place its fragment
  writes it.

### The answers of the assistant that used the offer (R92b)

The same campaigns draw, for the feature `tender_assistant` under the number of its prompt
version (`assistantoffer-1` is 1), the answers of the assistant to a question that included the
offer as a source group, as the audit of R5b draws R43's answers.

| Result | Stratum | Size |
|---|---|---:|
| An answer with at least one sentence kept | `finding` | 15 |
| An answer that found nothing (no passage, or every sentence removed) | `no_gap` | 30 |
| The fixed "no opinion" answer to a question asking for a verdict | `other` | 5 |

An answer that failed (the provider gave none) is not a result and is not drawn. An answer is
dated by the instant it was asked, under the lock a draw takes before its own instant: it is
wholly before a draw or after it.

Verdicts. On an answer with sentences: `wrong` when a sentence states what its citations do not
state, or presents a passage of the offer as the contract; `missed` when the answer is right but
the passages sent held more of it. On an answer that found nothing the question is one, did the
passages searched hold an answer: `agreed` (no) or `missed` (yes); `wrong` is refused by the
database. The reviewer sees the answer as its asker read it: the question, the sentences, each
citation with its labels, the passages of the offer with their amounts masked.

What the rates mean: on `finding`, the share of false alarms among the answers; on `no_gap`,
the share of the answers that found nothing although the sources held something. It is not a
recall of the assistant: an answer that gave one point and missed another is counted only
through `missed` on `finding`, which enters no rate.

Who reads them: an answer with the offer is read by its asker while that account reads the
tender file, and by the accounts that audit the tender file (an administrator or a regulatory
officer who reads it), the reviewers of these campaigns.

## Sample sizes, per subject and stratum

| Stratum | Default | Why |
|---|---:|---|
| `no_gap` | 30 | Misses hide here, and feedback never sees them |
| `not_found` | 30 | Same, for the assistant |
| `finding` | 15 | Measures false alarms, which feedback already partly reports |
| `other` | 5 | A sanity look at undetermined results |

A stratum smaller than its size is drawn whole: a census, reported with the same interval as a
sample (conservative; no finite-population correction). The command takes other sizes
(`pnpm audit:sample --sizes '{"no_gap": 40}'`); a stratum left out of the sizes is not drawn.

## The draw

Within each (subject, stratum), results are ranked by SHA-256 of `seed:result_id` and the first
*n* are drawn: a seeded pseudo-random permutation, implemented in SQL with no dependency. **The
seed is drawn by the database** (52 bits of a `gen_random_uuid()`); no auditor chooses it, so no
one can draw again until a convenient sample comes up without leaving the trace of every
campaign in the audit trail. The operator alone (`pnpm audit:sample --seed`) may give a seed, to
redraw a recorded campaign: the campaign then records the seed as given, and its report says
"Seed given: not valid for MEASUREMENT". The seed and the sizes are recorded with the campaign,
so the recorded period and seed redraw the recorded sample (`tests/db/sampled-audit.test.ts`).

When campaigns of a project overlap in time, **only the first one counts**; the report prints how
many campaigns overlap its period and how many of them came first. Starting each campaign where
the previous one ended, the default, avoids overlaps.

## Verdicts

A project administrator or regulatory officer marks each item on the project's audit screen
(inserted rows, the latest wins; the report counts the items whose verdict was revised):

| Stratum | `missed` | `wrong` |
|---|---|---|
| `no_gap`, `not_found`, `other` | a gap (or an answer) exists that the result should have reported | the conclusion holds, but a value or the object is wrong |
| `finding` | the gap is real, but another one on the same object was missed: counted, in no rate | a false alarm: there is no such gap |

## The estimate

Rates are given **per stratum only**, never for a subject as a whole: strata are sampled at
different rates, so a sum over them estimates nothing. The subject's "all" line sums the counts.

- **Miss rate** = `missed / reviewed`, on the strata without a finding (`no_gap`, `not_found`,
  `other`).
- **False-alarm rate** = `wrong / reviewed`, on `finding`.
- Each with its 95 % Wilson interval (`evals/lib/wilson.ts`).
- A rate is printed only once every drawn item of the stratum is reviewed; before that the report
  prints "incomplete *k*/*n*".

What the miss rate on `no_gap` estimates: the share of the results that found no gap which hide
one. It is not the tool's sensitivity (the share of real gaps it finds), and objects never checked
are outside it.

Upper bound of the 95 % Wilson interval when no miss is found, as `evals/lib/wilson.ts` computes
it:

| Reviewed `no_gap` | Upper bound at 0 misses |
|---:|---:|
| 20 | 16.1 % |
| 30 | 11.4 % |
| 60 | 6.0 % |
| 73 | 5.0 % |

**Guideline for the validator** (a person decides; nothing is automatic): at least 60 reviewed
`no_gap` results with none missed, cumulated over non-overlapping campaigns of the same subject
version, before a rule or feature is considered for `validated`.

## What leaves the deployment

`pnpm audit:sample --report <campaign>` prints counts, the period, the seed, the overlapping
campaigns and the revised verdicts, for the release's MEASUREMENT document. No result, passage,
name or file name enters it (`tests/db/sampled-audit.test.ts`).

## Cadence

Each release, and at least once a quarter for a deployment in use (`docs/ROADMAP.md`).
