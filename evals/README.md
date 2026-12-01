# Evaluation bench

Measures the four stop-criterion thresholds of `docs/PRD.md` on a reference set annotated by a
practitioner. French annotation guide for the practitioner: [ANNOTATION.fr.md](ANNOTATION.fr.md).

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
- `no_reference`: right if an assessment exists with zero citations.
- No partial credit. Parent and child articles are different sections; if both are acceptable,
  the annotator lists both.
- Wrong rows are categorised: `not_extracted`, `no_assessment`, `abstained`, `other_section`,
  `cited_when_none_expected`.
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
`assessProject` and the model configured in the environment (`src/lib/llm.ts`); without an API
key that is the simulated model, and the header says "NOT EVIDENCE".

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
| 1 | measured, and 3a is above 0 |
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
  run-to-run variance.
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

## Files

`eval.ts` (command line), `lib/reference.ts` (workbook reader and writer), `lib/score.ts` (pure
scoring), `lib/run.ts` (database pipeline), `lib/report.ts`, `lib/norm.ts`, `lib/wilson.ts`.
Tests: `tests/unit/eval-score.test.ts`, `tests/db/eval.test.ts`; hand-computed expected values in
`tests/fixtures/expected.ts`.
