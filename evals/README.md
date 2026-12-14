# Evaluation bench

Measures the four stop-criterion thresholds of `docs/PRD.md` on a reference set annotated by a
practitioner. The bench of the project assistant (R43) is separate: [ASSISTANT.md](ASSISTANT.md); so are the datasheet comparison bench (R22): [DATASHEET.md](DATASHEET.md), and the suggested links bench (R22a): [SUGGESTIONS.md](SUGGESTIONS.md). French annotation guide for the practitioner: [ANNOTATION.fr.md](ANNOTATION.fr.md).

```bash
pnpm eval                     # the fictional set (tests/fixtures/files/eval-reference.xlsx)
pnpm eval <file.xlsx>         # a real reference set, e.g. evals/reference/<project>.xlsx
```

Real reference files live in `evals/reference/`, which git ignores, as does everything written next
to them. The fictional set is fabricated and committed; it tests the bench, not the tool.

## 1. Reference-set format

One `.xlsx` per project, read directly (`exceljs`). Row 1 holds fixed English keys; the empty
template is `evals/reference-template.xlsx` (frozen header, dropdowns for `role`, `no_reference`,
`arm` and the two axes). The template and the fictional set come from the same writer
(`writeReference` in `evals/lib/reference.ts`, called by `tests/fixtures/generate.ts`).

- **`sources`**: `source` (label), `role` (`specification|review_sheet|annotated_pdf|bcf`), `path`
  (from the repo root), `sheet`, `comment_column` (review sheet only), `cycle`.
- **`comments`**, one row per client entry (a sheet row, an annotation, a topic; never split into
  sub-requests): `id`, `source`, `locator`, `comment_text`, `no_reference`, `ref1_article`,
  `ref1_passage`, then `ref2_*` and `ref3_*`, `technical_merit`, `contract_status`, `note`.
- **`timing`**: `cycle`, `arm` (`without_tool|with_tool`), `comment_count`, `minutes`, `operator`,
  `date`, `note`.

A reference is one verbatim sentence of the specification (at least 20 characters after `norm`),
plus the article number for readability. Up to three references, each sufficient alone.
`no_reference=yes` must be explicit. A row with neither is unannotated and counts for measure 1
only; a row with both is an input error. `technical_merit` and `contract_status` may be blank or
`undetermined`.

Definitions used throughout:

- **`norm(s)`**: NFKC, lowercase, keep only `\p{L}\p{N}`. It absorbs line breaks, hyphenation and
  apostrophes (fragments join PDF lines with `\n`).
- **Section of a fragment**: `(document_id, section_path)`; when `section_path` is empty (per-page
  or block fallback), the fragment itself.

## 2. Matching a reference row to an extracted comment

One-to-one. Zero matches is a miss; more than one match, or two rows on the same comment, is an
input error. The extracted comments searched are those of the document whose type is the source
`role` and whose file name is the basename of `path`.

| Source | `locator` | Rule |
|---|---|---|
| Review sheet | cell, e.g. `C4` | equals `anchor.cell` on the declared `sheet` |
| Annotated PDF | page | same `anchor.page`, and `norm(original_text)` starts with `norm(comment_text)` |
| BCF | empty | same prefix rule; the annotator copies the topic title, which `bcf.ts` puts first |

GUIDs and rectangles are invisible to a practitioner, hence text matching for PDF and BCF. A blank
`comment_text` never matches (a text-less highlight is a miss).

Short and repeated comments (about a tenth of real comments are one character long):

- When `norm(comment_text)` is empty (`?`, `-`), the trimmed raw texts are compared for equality
  instead of the norm prefix.
- Extracted comments that a practitioner cannot tell apart (same page, same trimmed text) are
  paired one-to-one with the identical reference rows, rows in sheet order with comments in
  ordinal order. A surplus identical row is a miss; a surplus comment is an extra.
- Any other ambiguity stays an input error, including a short text that is the prefix of a longer
  one on the same page (`1` and `12`): the annotator copies enough of the comment to tell them
  apart.

A passage is resolved at run time to the specification fragments whose `norm(text)` contains
`norm(passage)`. No match is an input error. If `refN_article` differs from the `article` of every
resolved numbered fragment, the row is listed as a splitting discrepancy; the score is unchanged
(a `.docx` fragment has no article, so it is never compared).

## 3. The four measures

**1. Extraction** (threshold: at least 95 % and every miss reported).
Ratio: matched reference rows / reference rows (all rows, annotated or not). A miss is *reported*
when it pairs one-to-one with a `skipped_entries` item of the same document: same cell for a
sheet, same page for a PDF, any item for a BCF archive (count-based, not identity-based), or when
the whole source was refused at import (listed separately). Condition: unreported misses = 0.
Extracted comments with no reference row are printed as extras, outside the ratio.

**2. Right reference** (threshold: at least 80 %).
Denominator: annotated rows, end to end (a missed comment counts as wrong).
- With references: right if the current assessment has at least one citation whose fragment
  section is among the sections of the resolved references.
- `no_reference`: right if an assessment exists with zero citations, and its
  `undetermined_reason` does not contain `modelError` (a failed call is not an abstention).
- No partial credit. Parent and child articles are different sections; if both are acceptable,
  the annotator lists both.
- Wrong rows are categorised: `not_extracted`, `no_assessment`, `abstained`, `model_error`
  (`no_reference` rows only), `other_section`, `cited_when_none_expected`.
- Printed in three figures: overall, rows with references, `no_reference` rows. The two
  populations answer different questions (finding the requirement, knowing there is none) and
  must not be averaged.
- **Citation precision** (rows with references): citations whose fragment section is acceptable,
  over all the citations of those rows. The right/wrong rule above accepts one good citation among
  six; precision shows how many of the others are off target.
- Section-level, because `split.ts` cuts an article at each page break. The limit: with no detected
  heading the rule degrades to same page or block, so the share of fragments with an empty
  `section_path` is printed.

**3. Wrong citation displayed as valid** (threshold: 0).
"Displayed as valid" is every `citation` row of the `current_assessment` rows, whatever the axes.
- *3a, mechanical, every comment*: the fragment is in the project and belongs to a specification;
  `fragment.text.includes(passage)` byte-exact; `norm(passage)` has at least 20 characters. The
  database trigger accepts any non-blank substring; the server check of step 6
  (`src/lib/assessment/verify.ts`) enforces the same 20-character floor before storing.
- *3b, judged, annotated comments*: citations outside the acceptable sections (all of them for a
  `no_reference` row) go to `<set>.citations.xlsx`, next to the reference file. The practitioner
  sets `judgement` to `on_topic` or `wrong`, answering one question: does the passage deal with
  the subject of the comment? Non-membership alone cannot mean wrong, since a legitimate
  supporting citation exists.
- Wrong = 3a failures + judged `wrong`, over all displayed citations. Judgements are keyed on the
  row `id` and `norm(passage)`, so they survive a new run; rows already in the file are kept. While
  any judgement is pending the measure prints as not established, and the file is (re)written.

**4. Processing time** (threshold: halved).
One cycle, not previously annotated by the operator, processed in alternating blocks of 10
comments (without tool, with tool), so that learning the specification is spread over both arms.
Printed: minutes per comment for each arm and the ratio, labelled "one operator, self-reported,
not blinded", with no interval. Empty sheet or a missing arm: "not recorded".

**Diagnostics** (the PRD sets no threshold): agreement per axis on annotated rows that have an
assessment, and precision and recall of `potentially_out_of_scope`. Counts only.

## 4. Execution

The bench goes through the local Supabase (`supabase start`) in a throwaway project, because
"displayed as valid" is a property of stored rows. Each run leaves one project in the local
database (nothing can delete one).

1. Sign up a fresh user (as `newUser` in `tests/db/helpers.ts`), create the project
   `eval-<set>-<timestamp>`.
2. Import with `importSpecificationFile` and `importCommentFile`.
3. Assess every comment, then read back under RLS (no service role).
4. Score with the pure `score(reference, observed, judgements)` of `evals/lib/score.ts`.

For the fictional set, `<set>.proposals.json` is replayed through `record_assessment` (origin
`llm`, model `replay`, prompt version `replay`). Replay is refused when any source path is
outside `tests/fixtures/`. A set without a proposals file is assessed live with
`assessProject` and the model configured in the environment (`src/lib/llm.ts`); without a provider
the run stops with exit code 2.

The replay bypasses search, prompt, model and guards. So on the fictional set, `pnpm eval` runs a
second pass, "pipeline (scripted model)": the same sources in a fresh project, the real
`assessProject`, and `ScriptedModel` (`evals/lib/scripted.ts`), a deterministic reader built from
the reference set. For a comment it finds the reference row, and cites exactly the reference
passage if a candidate fragment holds it, with the row's axes (default `partially_justified` and
`in_scope`) and a reply that quotes nothing; otherwise, or for a `no_reference` row, it answers
`undetermined` with no citation. It is a perfect reader of whatever the search hands it, so its
measure 2 measures the search and the guards, never a model. The pass exits 1 when its measure 2
is below `SCRIPTED_PIPELINE_EXPECTED` (in `evals/lib/scripted.ts`); `tests/db/pipeline-eval.test.ts`
pins the same figure exactly. Change the pinned value only with the fixtures or the search.

Proposals file: `{"proposals": [{"id", "technical_merit", "contract_status", "proposed_reply",
"undetermined_reason", "citations": [{"file", "passage"}]}]}`, `id` being a reference row id and
`file` a specification file name. A row with no proposal gets no assessment.

## 5. Output and exit codes

Header: digests of the reference file, the proposals file and every source; adapter, model, prompt
version. A simulated adapter is stamped "NOT EVIDENCE". Per measure: numerator/denominator,
percentage, Wilson 95 % interval, threshold, then `met`, `not met`, `not measured` (or `not
established` for a measure 3 with pending judgements). Measures 1 and 2 also print `demonstrated`
(lower bound at or above the threshold). Standard output holds ids, counts and anchors only,
never comment or passage text, so it can be pasted into `docs/MEASUREMENT-v0.md`.

| Code | Meaning |
|---|---|
| 0 | measured; thresholds are information |
| 1 | measured, and 3a is above 0, or the scripted pipeline pass is below its pinned expectation |
| 2 | cannot measure (missing file, Supabase down, unresolved passage, ambiguous match, replay refused); names the input, prints no number |

Regression on the real set is compared by hand: a hard gate on a non-deterministic LLM would be
flaky.

## 6. Sample size and what can be concluded

At least 100 comments, taken as whole annotated cycles with every entry listed and no picking.

| n | 80 % observed gives | Lower bound >= 80 % needs | Lower bound >= 95 % needs | 0/n upper bound |
|---|---|---|---|---|
| 60 | 68-88 % | 55/60 | impossible | 6.0 % |
| 100 | 71-87 % | 88/100 | 100/100 | 3.7 % |
| 150 | 73-86 % | 130/150 | 148/150 | 2.5 % |
| 300 | 75-84 % | 254/300 | 293/300 | 1.3 % |

- "Met" is the point estimate at or above the threshold; "demonstrated" is the lower bound at or
  above it. Both are printed.
- 0 out of n never shows zero, only "below roughly 3/n".
- Intervals are optimistic: comments from one reviewer are correlated, and a single LLM run hides
  run-to-run variance. `axisAgreement` (`evals/lib/agreement.ts`) measures that variance: given N
  runs per comment, the comments whose axes are identical in all N runs, per axis and on both,
  over all comments and over those not undetermined in every run. `pnpm eval` does not use it;
  `pnpm measure` does (next section).
- One project supports no claim about other clients.

## 7. Annotation procedure (summary; details in ANNOTATION.fr.md)

1. Fill `sources`.
2. List every entry of the original files in their native viewers, including handwritten or
   flattened ones. Never use the tool's import list.
3. For each comment, find the requirement, copy one body sentence and note the article, or set
   `no_reference`.
4. Fill the two axes; `undetermined` is allowed.
5. Freeze a dated copy before any assessment run.
6. The maintainer runs the bench; only copy errors (unresolved or ambiguous) may be fixed.
7. After the run, judge `<set>.citations.xlsx`. This step is unblinded by necessity.

- **Blindness**: annotation happens before step 6 exists, or before that cycle is assessed.
- **Budget**: about 0.5 min per entry to list and 3-4 min to annotate, so 100 comments is about
  7 hours.
- **Double annotation**: no full second pass. A second person re-annotates the references of 20
  comments; the raw agreement is reported. Below 80 %, measure 2 is not interpretable.

## 8. To settle

- **`docs/PLAN.md` step 9** says to import through the interface; the bench imports by itself.
  Amend the sentence.
- **`docs/PLAN.md` step 5** allows half a day, which covers about 60 comments, not 100.
- **Multi-sheet workbooks**: `importCommentFile` deduplicates by file digest, so a second sheet of
  the same workbook returns `duplicate` and is never imported; its comments would be unreported
  misses. The bench refuses two sources that point to the same file (exit 2) until this is settled.
- **Axes**: the PRD has no threshold on them; they are printed as diagnostics only.
- **Raw agreement** of the double annotation is computed by hand, not by the bench. Suggested
  definition: share of the 20 comments where both annotators designate a common section, or both
  set `no_reference`.
- Not checked: the real corpus's fragment sizes. If per-page fallback dominates there, the section
  rule is too lenient and needs a passage-window rule.

## Measurement on a real project

`pnpm measure` measures the assessment on a project already imported in the local Supabase, in
place, with no copy of the project. It reads and writes under row-level security as the project's
owner: it mints a session of the owner (`evals/lib/owner-session.ts`, no password is touched) and
refuses any Supabase URL that is not `127.0.0.1`, `localhost` or `::1`.

```bash
pnpm measure <project id> [--rows current|legacy|<run id>]               # report, 0 LLM call
pnpm measure <project id> --repeat N [--sample K --seed S] [--max-calls M]   # run, then report
pnpm measure <project id> --search-compare                                # step 28, 0 LLM call
pnpm measure <project id> --contract-counts                               # R34, 0 LLM call
pnpm measure <project id> --baseline-review                               # R85, 0 LLM call
pnpm measure <project id> --tender-file                                   # R93, 0 LLM call
```

- **Row sets.** `current`: the LLM rows of `current_assessment`. `legacy`: the untagged LLM rows
  (`run_id` null), whatever came after. `<run id>`: the rows tagged by one run. A run writes
  tagged rows (`assessment.run_id`, always origin `llm`, and `duration_ms`): they never become the
  current assessment, so the review screen and the export do not change. A comment whose current
  assessment is a human decision is excluded from the run frame and counted in the header
  (`humans_excluded`); it never gets a new row.
- **Run.** `--repeat N` (1 to 5) passes over the frame: the comments without a human decision,
  sorted by (document digest, ordinal), a key that survives a re-import. `--sample K` needs
  `--seed`: Fisher-Yates with mulberry32 on the seed, first K kept. The plan is printed first
  (`planned` = N x the sampled comments that have at least one candidate). Without `--max-calls`
  it stops there (`dry run, no call made`); with a plan above `--max-calls` it exits 2. Otherwise
  it runs with 4 comments in flight, and prints `calls: planned P, made X` whatever happens. The
  budget counts logical calls: one can be up to 3 HTTP requests (adapter retries). Exit code 0:
  measured or dry run; 2: anything else.
- **Output.** One line per figure, `key: k/n p % [lo-hi] | per run: k1 k2 ...`: the headline is the
  first row of each comment (run 1), the per-run counts are the same figure on run 1, 2, ...;
  `[lo-hi]` is Wilson 95 %, given on ratios over comments or rows, never on a census. Only counts,
  ratios and durations are printed: no file name, comment, passage or e-mail; an unexpected error
  prints its class and code only; a reason or a skip reason the tool does not know counts as
  `other`. `adapter: simulated: NOT EVIDENCE` marks the stand-in models.
- **Twin pairing.** A file cannot be imported twice in a project, so an annotated PDF is not also
  a specification: it is paired by content. A comment of annotated document A whose `norm(quote)`
  has at least 20 characters votes for the specification D when the first 40 characters of
  `norm(quote)` occur in the `norm` text of D's fragments on exactly the comment's page (fragments
  in ordinal order). The top D is the twin if it has at least one vote and at least twice the
  runner-up's, else A has none. A comment is **in scope** when it has an integer PDF page and its
  document has a twin; its **pinned pages** are the twin's pages p-1, p, p+1. Counted apart:
  `excluded_no_page` (no PDF page), `excluded_unpaired_document`. With nothing in scope, the two
  proxies print `undefined (...)`, never a ratio.

Figures (n is the number of comments with a row in the set; "run 1" is the first row by `seq`):

| Line | Numerator / denominator |
|---|---|
| `reconciliation` | census: entries E of the sources, comments C, skipped S, `gap = E - C - S` |
| `skipped_by_reason` | skipped entries per known reason; any other reason is `other` |
| `pinned_page` | annotated documents paired / annotated documents; in-scope and excluded comments |
| `candidates_containing_pinned_page` | in-scope comments with a `findCandidates` fragment of the twin on a pinned page / in-scope comments (search recall proxy, no model call): census, then the same restricted to the sample when there is one |
| `determined_at_least_one_axis`, `determined_both_axes` | comments whose run-1 row has at least one / both axes other than `undetermined` / n |
| `citation_on_pinned_page` | proxy for the right reference. Over in-scope comments with a row: (a) with at least one citation in the twin on a pinned page / in scope; (b) the same numerator / in-scope comments that cite; (c) such citations / all citations of those rows; and the count of citing comments none of whose citations is in the twin |
| `outcome` | partition of the rows, sum = n: `determined`; `undetermined_by_model` (both axes undetermined, no reason); `no_candidate`; `model_error`; `rejected_by_guards` (any other reason) |
| `guard_reasons` | rows carrying each reason identifier (not exclusive, `rejectedByDatabase` included) |
| `time_per_call_s` | median and p90 of `duration_ms` over all rows of the set that have one (quantile q = sorted value at index `ceil(q n) - 1`); `not recorded` = rows with a model call and no duration (rows older than the column) |
| `tokens_per_call` | mean input and output tokens over rows with both counts; `calls without usage` = rows with a model call and a missing count |
| `cost_per_comment` | `cost_per_call x calls / rows`, `cost_per_call` = mean of `(in x Pin + out x Pout) / 1e6`; prices from `LLM_PRICE_INPUT_PER_MTOK` and `LLM_PRICE_OUTPUT_PER_MTOK` (environment or `.env.local`), else `not reported: no price configured` |
| `agreement` | `axisAgreement` over the rows of each comment ordered by `seq`, never the current assessment; a comment with fewer rows than the maximum is `incomplete` and left out; a `modelError` row counts as an undetermined run; all and determined, both axes and each, plus `runs 1-2 only` (the v0 definition) |
| `stable_and_determined` | comments whose rows all give the same value other than `undetermined`: per axis, on at least one axis, on both / comments with all their rows |
| `legacy_on_sample` | the first untagged LLM row of the comments of the set, when there is one: the four count figures (determined on one axis, on both, citing, citation on a pinned page) and `same axes as run 1: k/K` |

### Contract baseline and citations (`--contract-counts`, R34)

A report of its own (no `--rows`, no `--repeat`, no model call), the real-sample half of step 54
of `docs/PLAN-v3.md`. Counts only: the pieces of the baseline in force today by piece kind; the
project's comments, those with a current assessment (whoever wrote it), those whose current
assessment cites at least one fragment, and of these the ones that cite no fragment of a CCTP
(`cited_outside_cctp`: a reply that rests on another piece, or on a fragment that is not a
piece). From R48, the interface items (R38) too: all of them, those whose first version the model
proposed, and where each stands now (validated, rejected, undecided). Pure counting
in `lib/contract-counts.ts`, tested in `tests/unit/contract-counts.test.ts`.

### Contract baseline review (`--baseline-review`, R85)

A report of its own (no `--rows`, no `--repeat`, no model call), M-baseline of version 1.7. Counts
only, never a file name, a passage, a tag or an article number: for each review run in order,
whether it is a rerun, its state, the documents it covers, read and not read, pages and pages
without a text layer, model calls and tokens, findings per kind; for each kind, over every finding
key of the project, how many are triaged, dismissed (the false-alarm proxy, with its share of the
triaged ones), sent as questions and decided; the median hours from a finding's first appearance
to its first triage. Pure counting in `lib/baseline-counts.ts`, tested in
`tests/unit/baseline-counts.test.ts`.

### Tender file (`--tender-file`, R93)

A report of its own (no `--rows`, no `--repeat`, no model call), M-tender of version 1.8, read
under the owner's own rights like every screen of the tender file; it stops with a message for
an account that does not read the tender file. Counts only, never a file name, a passage, an
article number, a tag, a designation or an amount:

| Line | Content |
|---|---|
| `pieces <kind>` | pieces, pages, pages without a text layer, entries of the source and entries skipped, the price cells of their rows by state (`filled`, `empty`, `mention`, `unread`: whether a price is written, never what) |
| `readings` | readings per pass |
| `pairs` | the pairs of the latest reading of the documents as priced (R87), per state |
| `counts <pass>` | the counts the pass stored with its latest reading, by name (whole numbers only) |
| `pricing_rows` | of the latest coverage reading (R88), summed over its work package groups (a study in two packages counts twice): rows of the pricing studies, without a number, in a study that follows the numbering of no piece (with their share of all rows), reported without an article, and matched by number: the numbered rows at the lowest level of a study that follows a piece whose number found its contract article or row, with their share of those matched and those reported without an article. Together they tell whether R88 is of use on that organisation's pricing studies. A reading recorded before R93 did not store the matched count: `-`, read the coverage again |
| `findings <pass>/<kind>` (status) | the status of a finding is the one the register shows: the latest set on its object, kept only while it was set on that very text |
| `findings <pass>/<kind>` | over every finding key of the project: findings, informative ones, those of the latest reading, triaged, dismissed (the false-alarm proxy, with its share of the triaged ones and the reasons), watch points, questions |
| `median_hours_to_triage` | from a finding's first appearance to the first status a person set |
| `offer_items <origin>` | items of R90 by their latest status (`proposed`, `validated`, `rejected`) |
| `offer_item_runs`, `offer_item_calls` | model runs by how they ended; calls, scans by outcome, items the model proposed and the ones refused, input and output tokens |
| `quote_calls`, `assistant_exchanges` | counted; the database records no tokens for them |

Pure counting in `lib/tender-counts.ts`, tested in `tests/unit/tender-counts.test.ts`; the read
and the absence of any name or passage in `tests/db/tender-measure.test.ts`.

### Full text against hybrid (`--search-compare`, step 28)

A report of its own (no `--rows`, no `--repeat`), designed by the `expert` review of step 28 and
frozen before any run on real documents: RRF k 60, 8 full-text and 8 vector hits, cap 8, exact
vector search, the pinned model and its prefixes. For every comment of the project, as its owner,
both searches run with the query of the assessment (comment, pinned text, and the stored drawing
words; no drawing is read, `drawing_context_stored` counts the stored readings). It exits 2,
printing no figure, when the model or Qdrant is unavailable, when the index does not hold exactly
the project's fragments, or when any hybrid search falls back: full text is never measured twice.

| Line | Content |
|---|---|
| `candidates_containing_pinned_page` | per arm, in-scope comments with a candidate on a pinned page / in-scope comments, Wilson 95 %; `undefined (...)` with nothing in scope |
| `paired` | both, full_text_only (b), hybrid_only (c), neither; exact one-sided McNemar p = P(X >= c), X ~ Bin(b + c, 1/2) |
| `without_top_document` | b and c once the annotated document with the most hybrid-only hits is set aside |
| `quote_at_least_20_chars`, `quote_shorter` | the four cells per stratum of pinned-text length |
| `first_pinned_rank_among_both` | among comments both arms find, hybrid ranks the first pinned candidate better, equal, worse |
| `decision` | `hybrid passes` when p <= 0.025 and c > b without the top document; else `does not pass`; `undefined` with nothing in scope |
| `overlap (not evidence of quality)` | over all comments: identical candidate lists, mean shared candidates, comments with at least one candidate per arm (a vector arm always has neighbours, so it removes the no-candidate short cut and adds model calls) |
| `vector_repeat_identical` | the hybrid search run twice gives the same list |
| `truncated_by_model` | queries and fragments longer than the model's 512 tokens |

The decision is per project, never pooled: hybrid becomes the default only if at least one project
passes and no project has b > c. A project with nothing in scope contributes no evidence. The
query holds the pinned text, which comes from the target page: lexical search plays at home, so a
null result means no gain on this proxy, not that vectors are useless. Tuning on the real corpus
is excluded: the first frozen run decides.

The search screen, which step 28 did not measure, is measured on a deployment's own documents with
questions instead of remarks by `sudo axr measure-questions` ([QUESTIONS.md](QUESTIONS.md)).

A "model call" is a row without `noCandidate`: assessing a comment with no candidate fragment makes
no call and records no duration.

## Files

`eval.ts` (command line), `lib/reference.ts` (workbook reader and writer), `lib/score.ts` (pure
scoring), `lib/run.ts` (database pipeline), `lib/scripted.ts` (scripted model and its pinned
expectation), `lib/agreement.ts` (run-to-run stability), `lib/report.ts`, `lib/norm.ts`,
`lib/wilson.ts`; `measure.ts` (real-project measurement), `lib/measure.ts` (collection and figures),
`lib/search-compare.ts` (step 28 comparison),
`lib/owner-session.ts`.
Tests: `tests/unit/eval-score.test.ts`, `tests/unit/agreement.test.ts`, `tests/db/eval.test.ts`,
`tests/db/pipeline-eval.test.ts`, `tests/db/measure.test.ts`, `tests/unit/measure.test.ts`; hand-computed expected values in `tests/fixtures/expected.ts`.
