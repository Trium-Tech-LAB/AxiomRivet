# Full text against hybrid search on a deployment's own documents

Written on 2026-12-14, before any run, from an `expert` review of the method (CLAUDE.md, model
split, case 4). It decides, for one deployment, whether `SEARCH_MODE=hybrid` is worth turning on.

Step 28 compared the two modes on the maintainer's real remarks (docs/MEASUREMENT-v2.md): no gain,
on a proxy that favours full text. It left two things unmeasured (evals/RETRIEVAL.md, section 9):
the search screen on real documents, and questions instead of remarks. This measurement covers
the search screen. The assistant never uses the vector index (`assistant_search`); its figures
here are descriptive.

## Question sets

- **A person's sheet** (`questions-recherche.xlsx`, sheet `Questions`): per row a question as the
  person would ask the assistant, the 2 to 4 words they would type on the search screen, and up to
  three locations of the answer: the file name as the tool shows it, then the page of the PDF (the
  viewer's page, not the printed folio), the article number, or the sheet and row of a
  spreadsheet. Each question is written before reading the passage again and never tried in the
  tool first. A location that matches no fragment is returned to the author with its row number;
  question and words are never edited by anyone else.
- **The machine set** (maintainer's choice, 2026-12-14, when no sheet is given): the deployment's
  model writes questions with the unchanged prompt of R116 (`src/lib/search/questions-prompt.ts`)
  for 60 contract-phase passages of at least 80 characters, drawn with seed 20261214: documents in
  a seeded order, one passage of each per round. For each passage the first question written is
  kept; a passage without one is counted, never replaced. The screen's words are the question's
  first four words of four letters or more, question and link words and inverted subjects left
  out. The expected location is the passage alone. **Its figures are indicative**: the questions
  are written while reading the passage, and the prompt asks for words the passage does not use,
  which leans towards vectors, as the screen's rule (every word must match) does.

Both are frozen once written: the machine set and the variants are stored on the server, root
only (`/etc/axiomrivet/measure`), and replayed by every later run. A reformulation call that
failed is not frozen: it is written again on the next run, and the search refuses while any text
has no variants. These files hold text derived from the documents; they are not removed with the
project and are kept by a backup of `/etc/axiomrivet`: delete them once the measurement is done.

## What is run

As the project's owner, through a client that can only read (`readOnlyFetch`, the read functions
of `MEASURE_READS`), with the search arms in force on the deployment, the reformulation's variants
written once and replayed:

- **Screen** (`searchProjectWith`, no filter), each mode twice. Found: a fragment of an expected
  location among the first 10 hits. Not the whole list: the fused list keeps every full-text hit,
  so full text could never lose there.
- **Assistant** (`gatherQuestion` and `questionPassages`, stopped before the answer call): arms
  none, glossary, and as in force; an expected location among the passages sent, and every
  location sent. Verdict questions are counted apart.
- **Headroom**: among the questions the assistant as in force misses, those whose expected passage
  is in the vector index's own first hits. An upper bound for a fusion no plan step names.

## Decision (screen)

Paired per question: b = found by full text only, c = by hybrid only; exact one-sided McNemar.

- `passes`: c > b and p <= 0.025 (with b = 0, c >= 6; b = 1, c >= 8; b = 2, c >= 10).
- `blocked`: b > c.
- `no_room`: full text misses fewer questions than the smallest c that could pass; not evidence
  against hybrid.
- `inconclusive` otherwise. Nothing changes unless it passes; one run, no tuning on these
  questions.

A machine-set result that passes is still indicative; the maintainer decides. Switching hybrid on
also changes the remark candidates and the recurring themes, which this measurement does not
cover; step 28 measured 7 lost for 4 gained on remarks.

## Refusals (no figure)

A sheet row incomplete or a location not found (exit 1, row numbers listed); an index that does
not hold exactly the project's contract-phase fragments (exit 3; `axr` rebuilds it once); a hybrid
search that falls back; a text without variants while the reformulation is on; two runs of the
same search giving different lists (only the repeat counts are printed); a simulated model writing
the machine set or the variants; a machine set whose passages are no longer contract passages of
the project; the machine set while the reverse questions are on, since the index would then hold
questions of the same model and prompt (exit 2). Errors print a class, never a message.

## Running it on a server

```bash
sudo axr measure-questions PROJECT_ID                      # the machine set
sudo axr measure-questions PROJECT_ID questions.xlsx       # a person's sheet
```

As `axr digest` does, the command passes the database's signing secret to a one-shot container
alone (`measure` in `deploy/compose.yml`, on the application's image, in its network namespace for
Qdrant), never to the running application; the command mints 60-second tokens of the project's
owner. The first run rebuilds the vector index if needed (`pnpm search:reindex` in the same
one-shot container, 1 CPU and 2 GB by default, `AXR_MEASURE_CPUS` and `AXR_MEASURE_MEMORY`; about
70 ms per contract fragment on the maintainer's machine at step 28). Writing the machine set and the
variants calls the deployment's model (about 8 and 120 calls): the drawn passages and the
questions go to its provider, as the assistant's do. The report (counts only) is printed and kept
in a new file of `/tmp` whose path is printed last.

## What it can and cannot claim

It can say whether, on these questions and this deployment's arms, hybrid put an expected location
in the first 10 hits more often. It cannot speak for other people, projects or languages, for an
effect smaller than about 6 recovered questions in 40 to 60, nor for a location outside the
contract phases, which the vector index never returns.

Code: `evals/lib/questions-measure.ts`, `evals/lib/questions-machine.ts`,
`scripts/measure-questions.ts`, `deploy/axr` (`measure-questions`). Tests:
`tests/db/questions-measure.test.ts`, `tests/unit/questions-machine.test.ts`.
