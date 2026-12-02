# Development plan v0

> **Status: delivered.** Steps 1 to 8 are built, step 9 is measured in part
> ([MEASUREMENT-v0.md](MEASUREMENT-v0.md)). The current plan is [PLAN-v1.md](PLAN-v1.md). Docker
> is no longer needed: see "Commands" in `CLAUDE.md`.

One step = one Claude Code session (`/clear` between two steps). The main session runs on Opus,
high effort (set in `.claude/settings.json`). The "Models" column says whom to delegate to. Each
prompt is pasted as is; it assumes `CLAUDE.md` and `docs/PRD.md` are loaded.

| # | Step | Models | Depends on |
|---|---|---|---|
| 0 | Preparation (you, not Claude) | — | — |
| 1 | Scaffold | Opus | 0 |
| 2 | Schema and row-level security | Opus, then `expert` (Fable) for review | 1 |
| 3 | Specification import and fragment splitting | Opus, `implementer` (Sonnet) for tests | 2 |
| 4 | Comment import and reconciliation | Opus, `implementer` for fixtures | 2 |
| 5 | Evaluation bench | `expert` designs, `implementer` implements | 3, 4, corpus |
| 6 | Search and LLM assessment | Opus, then `expert` for adversarial review | 5 |
| 7 | Review screen | Opus, `implementer` for E2E tests | 6 |
| 8 | Response sheet export | `implementer` | 6 |
| 9 | Measurement on a real project and decision | Opus, `verifier` (Sonnet) | 7, 8 |

Steps 3 and 4 are independent and can run in parallel in two worktrees. So can steps 7 and 8.

---

## 0 — Preparation (do it yourself)

- Open-source decisions, needed before the first public push, not before development:
  - the licence (then add `LICENSE`);
  - whether `docs/reference/rapport-architecture-v0.3.md` (French, internal) is published; it is
    ignored by git until then.
- Get a closed project from a partner: specification of the work package, review sheets,
  annotated PDFs, and the replies actually sent. Put them in `corpus/` (ignored by git).
- Have the partner confirm: whether sending excerpts to an external LLM API is allowed, and the
  thresholds of the PRD's stop criterion.
- Ask the partner, and two or three other HVAC design offices, how review comments really arrive:
  share of Excel sheets, annotated PDFs, scans, and BCF topics on an IFC model. This tells
  whether the BCF import is actually used and whether reading IFC is worth studying further (see
  "BIM inputs" in the PRD).
- Install Docker (required by `supabase start`).

**Without a real corpus**, steps 1 to 8 can be built on fabricated documents (this is what
[GOAL.md](GOAL.md) does), but nothing is measured: step 9 stays blocked, and no feature outside
the PRD may be added in the meantime.

---

## 1 — Scaffold · Opus

```text
Initialise the project following the stack-greenfield skill, with the deviations listed in
CLAUDE.md: no Cloudflare, no Motion. Steps 1 to 8 and 10 of its checklist. Supabase local only,
no remote project, no `supabase link`. No CI workflow for now.
The repository already holds CLAUDE.md, docs/, .claude/ and .gitignore: scaffold around them,
overwrite none of them, and only add entries to .gitignore.
Set up localization as described in the "Language" section of CLAUDE.md: src/i18n/en.ts (source
of truth), src/i18n/fr.ts typed against it, a `t()` accessor, a language switcher in the layout,
locale persisted in a cookie and read during server rendering. No i18n dependency.
Add the pnpm scripts `dev`, `check`, `test`, `e2e` and replace the "Commands" section of CLAUDE.md
with the real commands. Write a short README.md in English: what the tool is, what it is not,
how to run it locally; licence marked as not chosen yet. One commit per major step.
```

**Done when**: `pnpm dev` shows a home page, `pnpm check` and `pnpm test` pass on a trivial test,
`supabase start` starts; switching the language changes the home page and survives a reload;
removing a key from `fr.ts` makes `pnpm check` fail.

## 2 — Schema and row-level security · Opus, `expert` review

```text
Write the Supabase migration for the minimal data model of docs/PRD.md, with the English
identifiers of its glossary. Constraints:
- `assessment` is insert-only: revoke UPDATE and DELETE for the application role, and add a view
  `current_assessment` returning the most recent row per comment.
- Row-level security on every table, filtered by project owner. Deny by default.
- Generated `tsvector` column on `fragment.text`, configuration `french`, GIN index.
- Supabase authentication by e-mail and password, one account is enough.
Generate the TypeScript types from the schema. Write tests proving that a second user can neither
read nor write anything in the first user's project, and that an UPDATE on `assessment` fails.
When the tests pass, ask the `expert` subagent for an adversarial review of the migration and the
policies, then fix what it finds that is real.
```

**Done when**: the isolation and insert-only tests pass; the `expert` review is handled point by
point (fixed, or dismissed with a reason).

## 3 — Specification import · Opus, tests by `implementer`

```text
Implement the import of a specification, in two formats, behind one fragment model: file upload,
SHA-256 digest, storage in Supabase Storage, then splitting into fragments by section.
1. Native-text PDF: text extraction page by page, sections from numbered headings such as 3.2.1,
   fallback to per-page splitting when no heading is detected. A PDF without a text layer is
   refused with a message saying why.
2. Word .docx: sections from the heading styles, fallback to numbered headings found in the
   paragraph text, then to blocks of consecutive paragraphs under a size cap. `page` stays null.
   Use one maintained, permissively licensed library; no conversion through an office suite. A
   legacy .doc is refused with a message saying why.
A file already imported (same digest) is not duplicated.
Minimal screen: upload, then the list of fragments with section and page.
Delegate to the `implementer` subagent: fabricating three fictional French specifications in
tests/fixtures/ (a PDF with numbered headings, a PDF without, a .docx with heading styles) and
the Vitest tests of the splitting. Read nothing in corpus/.
```

**Done when**: the three fixtures are imported and split correctly; an image-only PDF and a
legacy `.doc` are refused cleanly.

## 4 — Comment import · Opus, fixtures by `implementer`

```text
Implement the import of comments from three sources.
1. .xlsx review sheet: the user picks the sheet, then maps the columns (comment, reference of the
   reviewed document, item mark, author). One non-empty row = one comment, anchored on
   sheet + cell.
2. Annotated PDF: one native annotation with text content = one comment, anchored on
   page + coordinates.
3. BCF 2.1 archive (.bcfzip or .bcf): one topic = one comment, anchored on the topic identifier.
   Its text is the title, the description, then the thread comments in date order with author
   and date. Keep the topic status and type as read, the first snapshot image, and the model
   file name and element identifiers of the viewpoint as plain references: the IFC model is not
   read. Check the version file first: anything other than 2.1 is refused with a message asking
   for a 2.1 export. The archive is untrusted input: reject entries whose path leaves the
   archive, cap the uncompressed size and the number of entries, resolve no external entity in
   the XML, accept a snapshot only if it really is a PNG or JPEG. Use a zip and an XML library
   only, no BIM toolkit.
In all three cases, display the reconciliation required by invariant 5: number of entries in the
source, number of comments created, list of skipped entries with the reason (empty, unreadable,
merged cell, annotation without text, topic without text). No entry disappears without a trace.
Delegate to the `implementer` subagent the fixtures (an xlsx of 12 rows including 2 empty and
1 merged, a PDF with 5 annotations including 1 without text, a BCF 2.1 archive of 6 topics
including 1 without text and 1 without viewpoint, a BCF 3.0 archive, an archive with a
path-traversal entry) and the tests checking the exact counts and the refusals.
```

**Done when**: on the fixtures, the displayed counts are exact and the skipped entries are listed
with their reason; the BCF 3.0 archive and the path-traversal archive are refused cleanly.

## 5 — Evaluation bench · designed by `expert`, implemented by `implementer`

To be done **before** the LLM assessment, so that the very first version is measured.

```text
Ask the `expert` subagent to design the evaluation method for the stop criterion of docs/PRD.md:
format of the reference set (one file per project in evals/reference/, ignored by git), the
precise rule for saying that a proposed specification reference is "the right one", computation
of the four measures, minimum sample size and what can or cannot be concluded from it, and an
annotation procedure for a practitioner who is not a developer. Deliverable: evals/README.md,
plus evals/ANNOTATION.fr.md, the annotation procedure in French for the practitioners who will
follow it.
Then delegate to the `implementer` subagent the implementation of `pnpm eval` from this README,
with a fictional reference set in tests/fixtures/ to test the script itself.
Finally, prepare the empty annotation template that I will fill in from corpus/.
```

**Done when**: `pnpm eval` prints the four measures on the fictional set; the template is ready;
**you have annotated at least one real review cycle** (human work, allow half a day).

## 6 — Search and assessment · Opus, adversarial review by `expert`

```text
Load the claude-api skill, then implement src/lib/llm.ts (the only LLM call site of the project)
and the assessment of one comment:
1. Postgres full-text search of the specification fragments relevant to the comment, plus the
   fragments whose article number is quoted in the comment.
2. One bounded LLM call, without tools, with structured output validated by Zod: the two axes of
   the PRD, the list of citations (fragment identifier + exact passage), the proposed reply, the
   missing information. The prompt is in English; the reply is written in the language of the
   comment.
3. Server-side check of invariant 2: fragment exists, belongs to the project, passage present
   word for word. If a citation fails, the proposal is stored with both axes `undetermined` and
   the reason.
4. Specification and comment text are delimited as data in the prompt (invariant 7).
5. Invariant 1: a proposed reply containing a banned verdict word of any locale is stored with
   both axes `undetermined` and the reason.
Record model and prompt version in `assessment`. Cap tokens and number of calls per comment. The
model and the key come from environment variables, never from code.
Run `pnpm eval` through the `verifier` subagent and give me the four measures.
Then ask the `expert` subagent for an adversarial review: fixtures containing instructions
injected in a specification and in a comment, invented citations, a fragment from another
project. Add these cases to the tests.
```

**Done when**: no wrong citation is displayed as valid on the adversarial cases; the four
measures are produced on the real set; no banned verdict word appears in any output of the tool.

## 7 — Review screen · Opus, E2E tests by `implementer`

```text
Build the review screen described in step 4 of the PRD journey, with the frontend-design skill
for direction and ui-styling for the shadcn/ui implementation. Three zones: list of comments with
a status filter; source in the centre (PDF displayed at the right page, or fragment text under
its section path for a .docx source, cited passage highlighted in both cases); proposal on the right, editable, with three actions: validate, correct then
validate, reject. Each action inserts a new `assessment` row of origin `human`. Full keyboard
navigation (next, previous, validate). A comment that comes from a BCF topic shows its snapshot
and its status as read next to its text. `undetermined` proposals are visually distinct without
relying on colour alone. Little text, one obvious primary action. Every string comes from the
catalogs; check the layout in French, whose labels are longer.
Delegate to the `implementer` subagent a Playwright test of the full journey on the fixtures,
plus one test that switches the interface from English to French and back.
```

**Done when**: the journey import → assess → review → validate passes in E2E, as does the
language switch; I process twenty comments with the keyboard without touching the mouse.

## 8 — Export · `implementer`

```text
Delegate to the `implementer` subagent: .xlsx export of the response sheet described in the
"Output" section of the PRD, from the `current_assessment` view. Columns in the PRD order.
Headers and labels come from the catalog of the active locale; rows that are not validated carry
the catalog's "not validated" label in the status column. Test: export the fixtures in English,
read the file back, compare cell by cell with the expected result; then check the header row in
French.
Read its diff before committing.
```

**Done when**: the file opens in Excel, the read-back test passes.

## 9 — Measurement and decision · Opus, `verifier`

```text
Import the real project from corpus/ through the interface, run the assessment on every annotated
review cycle, then run `pnpm eval` through the `verifier` subagent. Write docs/MEASUREMENT-v0.md:
the four measures with numerators and denominators, the ten most instructive errors classified by
cause (extraction, search, reasoning, missing source), the LLM cost per comment, and the
comparison with the PRD thresholds. Quote no client content in it. Do not conclude for me on what
comes next: list the options.
```

**Done when**: `docs/MEASUREMENT-v0.md` exists, and you have timed one review cycle yourself with
and without the tool. The decision to continue, stop or change angle is taken on this document.
