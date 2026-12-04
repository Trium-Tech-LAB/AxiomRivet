# Development plan v3 — contract baseline and project steering (outline, proposed)

**Status: proposed, not approved.** The maintainer has settled decisions D1 to D12 below; the
plan as a whole still awaits approval. Build nothing from it until the maintainer approves it and
`CLAUDE.md` names v3; until then the exclusion list of `CLAUDE.md` applies as it stands. The
requirements are in the v3 section of [PRD.md](PRD.md). A reordering of these steps in build
order, with trade packages after HVAC and measurement gates, is proposed in
[ROADMAP-proposal.md](ROADMAP-proposal.md) (not approved either).

v3 follows two corrections of the maintainer (2026-12-04): the contract reference is the contract
baseline (every piece the works were signed on, amended later by change orders), not the CCTP;
and the tool is also a steering aid (documents to produce, remark status, deadlines, indicators
per work package, alerts, interfaces between work packages). On 2026-12-04 the maintainer also
accepted a search screen and a question-and-answer assistant over the project's pieces, every
sentence of an answer citing a checked passage (steps 42, 44 and 46).

## Where the repository stands

| Topic | Today | Gap |
|---|---|---|
| Contract pieces | `document.type` is `specification`, `review_sheet`, `annotated_pdf`, `bcf`, `reply_sheet`; only a `specification` has fragments (trigger); several per project are allowed and searched together | No piece kind, no signature date, no baseline membership, no order of precedence; a DPGF spreadsheet cannot be imported as a contract piece |
| Wording | Assessment and requirement prompts, glossary and home screen say "CCTP" / "technical specification of the work package" | The model is told the contract is one specification |
| Work packages | In the glossary only | No table; nothing per work package can be counted |
| Documents to produce | Submissions and review returns with their review code (step 12 of v1); deliverables and the internal workflow checking → approval (steps 23 and 24 of v2) | No list of the documents expected before they are submitted, no planned date, no mapping of a review code to the client's decision, so no "to do / in progress / validated" |
| Requirement versions (step 20 of v2) | Insert-only versions; a version's passage must be an exact substring of the requirement's own fragment | Versions are reading corrections. A change order cannot be the source of a new version, and nothing tells a correction from a contractual amendment |
| Time | Insert-only rows read "as of" a date of entry (transaction time, step 25 of v2); `check_revalidation.cause` is `requirement_version` or `input_value` | No effective date: what was contractual at a date cannot be read. `CLAUDE.md` excludes bitemporal history (decision D1) |
| Remark follow-up (steps 12 to 14 of v1) | Threads, reply sheets, review codes, signals `raised_again`, `replied`...; `bannedStatusWords` (`closed`, `resolved`, `clos`, `levée`...) are banned on those screens | No status recorded by a human, no assignee, no due date |
| Dashboard (step 26 of v2) | Deterministic counts per project for management: remarks by signal, checks by state, revisions by stage, items to revalidate | No work package dimension, no documents, no deadlines, no alerts, no change orders, no interfaces |
| Interfaces | Nothing | Whole feature |
| External design office | Roles of step 24 of v2 (producer, checker, approver as three distinct accounts) and insert-only revisions; every member of a project reads the whole project (`is_member`); a check input cites a fragment, a drawing zone or a manual entry, and only `specification` documents have fragments; three rules | No notion of a party: an external design office's account would read every work package, the contract status of every remark and every derogation; no order, no input package, no traced questions; values of a calculation note can only be typed by hand, and nothing makes the checks systematic |
| Search and questions | Full-text search serves only to find the candidate fragments of a remark (`assess.server.ts`, at most 8); only `specification` documents are split into fragments | No screen to search the project's pieces, no filter by phase, work package, kind or date; execution documents, review returns and site meeting minutes are not indexed; no question answered with citations |

## Decisions (maintainer, 2026-12-04)

- **D1 — What was contractual at a date: yes.** The contract baseline becomes bitemporal: each
  piece, change order and status of a change order carries an effective date (valid time) beside
  its date of entry (transaction time, already on every row). "In force at X, as recorded at T"
  is answerable. The scope is the contract baseline and the requirements amended through it;
  every other table keeps transaction time only. `CLAUDE.md` must narrow its exclusion of
  bitemporal history accordingly when v3 is approved.
- **D2 — Viewpoint: both, in this order.** Steps 40 to 54 serve one contractor following its own
  work packages and their interfaces with the others. The coordination view of every work
  package comes after, as step 56, on the same data model.
- **D3 — Amounts: none.** A change order carries no amount; the tool still estimates no cost.
- **D4 — `closed` and `resolved`: the ban is lifted.** `bannedStatusWords` is removed. A remark
  is closed only by a status a human records, written by the database only on an authenticated
  user's action (invariant 3). One design rule stays, as a rule and not a word list: the signals
  the tool computes (`raised_again`, `not_raised_again`, `replied`, `no_reply_found`) keep labels
  that state what was observed, because the absence of a remark in the next return does not mean
  it was addressed ([PRD.md](PRD.md), out of scope, item 2). Compliance verdict words stay banned
  (invariant 1).
- **D5 — Deadlines: it depends.** Both sources are supported: a due date mapped from the review
  sheet, and a delay counted from a return date, entered by a human (a CCAP often sets one). Each
  project chooses its default; any item can be given its own date; every due date shows its
  source.
- **D6 — First indicator: documents to do, in progress, validated.** The document register comes
  right after the schema (step 41) and its counts are the first figures of the steering view.
- **D7 — Documents to do are ranked, so the most important are planned first; what blocks
  other work packages or documents comes first** (maintainer, 2026-12-04). The order:
  1. Pinned by a human, in the order the human set (always first, with the person and reason).
  2. Documents waiting on it: the number of documents of the register and interface items whose
     recorded prerequisite it is, most first.
  3. Latest submission date: the date the document is needed by (on site, by another work
     package, by the schedule) minus the client's review delay and a resubmission margin, both
     entered per project. Already past first, then the nearest.
  4. Rework: open remarks on its latest returned revision, most first.
  5. Planned date, then code, so that the order is total and stable.

  The ranking is a deterministic sort, never a score: each row shows the criterion and the value
  that placed it, and the model never ranks.
- **D8 — Durations calibrate themselves on the project's history** (maintainer, 2026-12-04).
  Reply delays and other durations follow how the works actually go: step 49. Proposed list of
  calibrated durations, each per work package and document kind, falling back to the whole
  project, then to the value entered or set by the CCAP:
  1. the client's review delay (sent → returned), for the latest submission date and the
     "awaiting return" alerts;
  2. the contractor's time to reply to a return (returned → next revision or reply sheet), for
     the due dates of remarks;
  3. the number of review cycles before `validated`, for the resubmission margin of the ranking;
  4. the time from a remark's opening to `closed`;
  5. the time for an interface item to go from `to_agree` to `agreed`;
  6. the time for a change order to go from `submitted` to `accepted` or `refused`.
  Whether the maintainer meant other elements is asked on 2026-12-04.
- **D9 — Anyone must be able to use it** (maintainer, 2026-12-04). This binds every step: the
  screens speak the words of a site (remark, review, change order, document to send), and the
  terms of v2 (requirement, check, assurance level, derogation) are explained where they appear;
  each new screen has an empty state that says what to do first. Step 52 tests it with people.
- **D10 — Licence: Apache-2.0 for the whole repository** (maintainer, 2026-12-04), with no
  component under a source-available licence. The LICENSE file comes with step 55, after the
  dependency licence check.
- **D11 — The tool also commissions, follows and checks an external design office**
  (maintainer, 2026-12-04). Its work and the contractor's own are checked the same way, by the
  rule engine and Lean where a rule applies; that hybrid check is one of the reasons for the
  project. Steps 57 to 61. What the check proves, and what it does not, is written in step 60.
  The maintainer's answers (2026-12-04):
  - the design office delivers its notes as PDF, Excel, Word and DWG. PDF with native text,
    `.xlsx` and `.docx` are read (step 60). DWG is not read (`CLAUDE.md`): the order asks for a
    PDF export with its text layer for any note or schedule drawn in DWG, and a DWG received
    alone is listed as a document, marked "not readable, ask for a PDF export";
  - every calculation is to be checked. That cannot come at once: each kind of calculation
    needs a rule validated by a practitioner. Step 61 sets the order of coverage, and a
    calculation no rule covers is marked "not checked by the engine" and goes to human review;
  - the design office reads only the technical pieces of its work packages (step 57);
  - it never sends anything to the client or the project manager: everything goes through the
    contractor after checking (step 57);
  - it is commissioned for a negotiated price. The price stays out of the tool, as for change
    orders (decision D3); the order records scope, documents, dates and inputs only.
- **D12 — Regulations, standards and recomputed calculations come into the plan**
  (maintainer, 2026-12-04): requirements from regulations and standards (NF DTU, NF), the
  precedence between them and the contract, a rule for gravity networks, recomputed pressure
  drops, heat losses and loads and acoustics, and equipment tags on drawings (steps 67 to 73).
  The maintainer will provide the standards for the maintainer's own deployment, as `.md` or
  PDF files, and declared (2026-12-04) that the licence covers storage on a shared server,
  several users, the external design office and excerpts sent to the model provider; the
  maintainer's deployment enables the `licensed_text` option on that declaration, under the
  maintainer's responsibility, while the public default stays `reference_only`. Conditions:
  no text of a standard ever enters the repository, its fixtures or its documentation; each
  deployment imports its own under its operator's licence, and the confidentiality guard blocks
  such content as it blocks `corpus/` (step 67); every rule taken from a standard needs a
  practitioner's validation and, where it can be written, a Lean proof (steps 61, 69 to 72); the
  precedence between a regulation or standard and the contract is shown with its sources
  (step 68).

## Steps

| # | Step | Models | Depends on |
|---|---|---|---|
| 40 | Work packages, contract pieces and effective dates: schema | Opus, then `expert` review | — |
| 41 | Document register: to do, in progress, validated, ranked | Opus, `implementer` for fixtures and E2E | 40 |
| 42 | Contract baseline import, wording and search screen | Opus, `implementer` for fixtures and the DPGF parser | 40 |
| 43 | Replies written into the project manager's own review sheet | Opus, `expert` review of the format, `implementer` for fixtures | 40 |
| 44 | Execution documents, review returns and site meeting minutes, indexed by phase | Opus, `implementer` for fixtures | 42 |
| 45 | Change orders and the baseline in force at a date | Opus, then `expert` review | 42 |
| 46 | Question-and-answer assistant with checked citations | `expert` designs the bench, Opus, then `expert` review | 44, 45 |
| 47 | Remark follow-up: assignee, due date, status | Opus, `implementer` for E2E | 40 |
| 48 | Interface register | Opus, then `expert` review | 42 |
| 49 | Calibration of durations from the project's history | `expert` designs the statistic, Opus | 41, 45, 47, 48 |
| 50 | Steering view per work package and alerts | Opus, `implementer` | 41, 45, 47, 48, 49 |
| 51 | Minimal e-mails: invitation, password reset, daily digest | Opus, then `expert` review | 50, step 29 of v2 |
| 52 | Guided first project and a test with non-technical users | Opus, `implementer` for E2E | 50 |
| 53 | Installation in one command, demonstration project included | Opus, `verifier` | step 29 of v2 |
| 54 | Demonstrator and MEASUREMENT-v3 | Opus, `verifier` | 51, 52, 53 |
| 55 | Licence (Apache-2.0), CONTRIBUTING and SECURITY | Opus | — |
| 56 | Coordination view of every work package | Opus, then `expert` review | 54, 57 |
| 57 | Parties: the external design office and its scoped accounts | Opus, then `expert` review | 40, 41 |
| 58 | Orders and input packages sent to a party | Opus, `implementer` for E2E | 57 |
| 59 | Traced questions between parties | Opus, `implementer` for E2E | 58 |
| 60 | Systematic checks of calculation notes, internal and external alike | Opus, then `expert` review | 44, 57 |
| 61 | Coverage of calculation kinds, rule by rule | `expert` designs the order, Opus, practitioner | 60, step 31 of v2 |
| 62 | Pieces in English | Opus | 42 |
| 63 | Datasheet compared with the contract before sending | `expert` designs the bench, Opus, practitioner | 44, 46, 62 |
| 64 | Index of the as-built file (DOE) | Opus, `implementer` | 41 |
| 65 | My deadlines across all my projects | Opus, `implementer` | 50 |
| 66 | Library of validated replies | Opus | 42 |
| 67 | Regulations and standards, imported per deployment | Opus, then `expert` review | 40, 42 |
| 68 | Requirements from a regulation or a standard, and precedence over the contract | Opus, then `expert` review | 45, 67 |
| 69 | Rule for gravity networks | `expert`, Opus, practitioner | 61, 68 |
| 70 | Recomputed pressure drops | `expert`, Opus, practitioner | 61, 68 |
| 71 | Recomputed heat losses and loads | `expert`, Opus, practitioner | 61, 68 |
| 72 | Recomputed acoustics | `expert`, Opus, practitioner | 61, 68 |
| 73 | Equipment tags on drawings | Opus, `implementer` for fixtures | 41, 44, 60 |

Steps 57 to 61 (external design office, decision D11) come right after step 41 in the build
order: 57 and 58 need only steps 40 and 41, 59 needs 58, 60 needs 44, and 61 needs 60.

Steps 62 to 66 were deferred items with no real dependency, moved into the plan by the
maintainer on 2026-12-04: 64 can follow step 41, 62 and 66 step 42, 63 step 46, 65 step 50.

Steps 67 to 73 were deferred for stated reasons and moved into the plan by the maintainer on
2026-12-04 (decision D12): 67 and 68 can follow step 45; 69 to 72 need 61 and 68 and each a
practitioner's validation; 73 can follow step 60.

Steps 43, 51, 52, 53 and 55 were accepted by the maintainer on 2026-12-04 for the first public
release, with the assistant (steps 42, 44 and 46) and the document register (step 41).

Steps 29 and 30 of v2 (shared server, second factor) are independent; steering is most useful
once several people share a deployment, so they should land first. Step 31 of v2 is independent.

---

## 40 — Work packages, contract pieces and effective dates · Opus, `expert` review

```text
Add `work_package` (project, code, name; unique code per project). A document gains a piece kind
(`cctp`, `ccap`, `dpgf`, `drawing`, `schedule`, `technical_note`, `meeting_minutes`,
`change_order`, `document_list`, `other` with a label) and zero or more work packages (none means
common to all). Membership of the contract baseline is an inserted row per piece with an
effective date (valid time) and its date of entry (transaction time); a correction of an
effective date is a new row, never an update. Remarks, submissions, deliverables and
requirements gain an optional work package. Kinds are English identifiers with localized labels.
Existing `specification` documents become pieces of kind `cctp` in the baseline, effective from
their import date, by migration, without rewriting any assessment. The order of precedence
between pieces is an inserted row per project, entered by a human, with an optional citation.
Same rules as the existing schema: project_id on every row, composite foreign keys, row-level
security, insert-only where the row records a decision.
Ask the `expert` subagent to review the schema, the policies and the two time axes before merge.
```

**Done when**: the migration runs on a database holding v2 data and every existing assessment,
requirement and check reads as before (test); a project with no `cctp` piece is valid; the
baseline "in force at X, as recorded at T" is read correctly for an effective date earlier than
the date of entry (test); the review is handled point by point.

## 41 — Document register · Opus, `implementer`

```text
The documents each work package must produce (execution drawings, calculation notes, datasheets,
method statements...). An entry has a code, a title, a work package, a kind, an optional planned
date (decision D5: mapped, counted from a delay, or entered) and the source of each date. Entries
come from an imported list (`.xlsx`, columns mapped by the user), from manual entry, or from
model proposals on baseline fragments that list documents to supply (one bounded call per
fragment, citation checked, a human validates each one, pattern of step 20 of v2).
An entry is linked to the submission chain of v1 by its document code; a submission gains the
date it was sent, so that review delays can be observed (step 49). Its status is derived,
deterministic, and shown with its reason:
- `to_do`: no submission;
- `in_progress`: submitted and waiting for its return, or returned with a code the project maps
  to "resubmit" or "refused";
- `validated`: the latest return carries a code the project maps to "accepted".
`late` is shown beside the status when the planned date has passed and the entry is not
`validated`. The mapping of review codes (letters, numbers, wording differ on every project) is
entered by a human per project; an unmapped code leaves the entry `in_progress` with the reason
"code not mapped". `validated` records the client's decision as its review code states it, never
the tool's judgement, and stays a separate axis from the internal workflow of step 24 of v2,
shown beside it. A human may record a status for an entry with a reason (a document validated in
a meeting); it is an inserted row and wins over the derived status, which stays shown.
Ranking (decision D7): the documents not `validated` are listed in a deterministic order, with
the criterion and the value that placed each one: pinned by a human first, then the number of
documents and interface items that record it as a prerequisite, then latest submission date
(needed-by date minus the project's client review delay and resubmission margin), then open
remarks on its latest revision, then planned date and code. An entry gains an optional needed-by date with
its source, and prerequisites (another entry, entered or imported by a human, a cycle refused).
This order is fixed (decision D7). A late document that nothing waits on still raises the
`late` alert of step 50. No score, no weight:
the model never ranks.
Screen: per work package, the counts to do, in progress, validated and late, each opening its
list; the ranked list of documents to do, the reason shown on each row. Export: one sheet of the
register, in ranked order.
```

**Done when**: on fixtures of two work packages, an imported list of documents, three chains and
a project-specific code mapping, every entry has the expected status and reason; an unmapped
code is reported; every count equals the list it opens (test); on a fixture built so that each
criterion decides one pair, the ranked order is the expected one and each row shows the
criterion that placed it (test); a prerequisite cycle is refused; the E2E journey import list →
map codes → read counts → read the ranked list → export passes in both languages.

## 42 — Contract baseline import, wording and search screen · Opus, `implementer`

```text
Import any text-bearing piece (PDF with native text, `.docx`) with its kind, effective date and
work packages; fragments are allowed for every baseline piece, not only `specification`. Import
a DPGF `.xlsx` row by row: the user maps designation, unit and quantity; each row is a fragment
with its sheet and row as anchor; price columns are not read. Drawings of the baseline are listed
and not read. Every citation shows its piece kind and file. Rewrite the assessment and
requirement prompts and the user-facing strings from "the CCTP of the work package" to "the
contract documents", the piece kind given with each candidate fragment. Record the order of
precedence; when a proposal cites two pieces whose passages differ, show it beside them, decide
nothing. Fabricated fixtures: a baseline of a CCTP, a CCAP stating an order of precedence and a
DPGF, and a project with a DPGF and drawings but no CCTP.
Search screen, no model: a query over the fragments of the project, filtered by phase, work
package, piece kind and date; each hit shows the passage, the piece, its revision or number, its
date and the page (or the sheet and row of a DPGF), and opens the source at that place. Same
full-text search and same row-level security as the assessment; Qdrant only if step 28 of v2
ever turns hybrid on. Every string from the catalogs.
```

**Done when**: both fixture projects import with their reconciliation; a remark answered by a
DPGF row cites that row; `pnpm eval` does not regress against v2 on the fictional set; no prompt
or catalog string says the contract is only the CCTP (test); on the fixtures, a search filtered by
work package and kind returns only fragments of that work package and kind, each with its page
or row (test), and a second user gets no hit from the first user's project (test).

## 43 — Replies written into the project manager's own review sheet · Opus, `expert` review

```text
When the project manager (or the client) imposes its own review sheet, the reply goes into that
file. Per project, the user imports the sheet template once and maps, once, the columns the
contractor fills: reply, status or code, reference cited, date, author. On export, the tool
writes a copy of the imported review sheet with those columns filled for the comments it came
from (matched by sheet and row, the anchor recorded at import); every other cell, formula,
style, merged range, validation and sheet stays as it was. Rows whose reply is not validated
are left empty or marked, as the project chooses, and counted. Without a template, the current
export stays. The written text is the validated reply (invariant 3), banned verdict words
refused (invariant 1). The format is a contractual export: ask the `expert` subagent to review
the mapping, the matching of rows and what happens when the template changes between returns.
```

**Done when**: on fabricated templates (merged headers, formulas, data validation, two sheets,
hidden columns), the filled copy differs from the original only in the mapped cells of the
rows with a validated reply (cell-by-cell test); it reopens with the import parser and shows the
same counts; unvalidated rows follow the project's choice and are counted; the E2E journey
import template → map columns → validate → export passes in both languages; the review is
handled.

## 44 — Execution documents, review returns and site meeting minutes · Opus, `implementer`

```text
Index, as fragments, three more sources, each marked with its phase: execution documents
(calculation notes, datasheets, method statements, the text layer of execution drawings; phase
`execution`, with their document code and revision from the register of step 41), the review
returns (the client's remarks and the contractor's replies already imported by v1; phase
`review`, with the return's code and date), and site meeting minutes (PDF with native text or
`.docx`; phase `site_meeting`, with the meeting number and date). The baseline pieces carry the
phase `contract`, change orders `change_order`. Phases are English identifiers with localized
labels. Drawings are still read only around annotations (`CLAUDE.md`); scanned PDFs are refused
with an explicit message, as for the specification.
Guard: the assessment of a remark's contract status, the requirements register and the change
orders cite only fragments of phase `contract` or `change_order`. A fragment of any other phase
is never offered to them as a contract source (database check), so an execution document can
never be cited as what was signed.
```

**Done when**: on fabricated sources of each phase, the search screen of step 42 finds each one
under its phase with its date and revision; the import reconciles counts as v0 does; an
assessment or a requirement citing an `execution`, `review` or `site_meeting` fragment as
contract source is refused by the database (test); `pnpm eval` does not regress.

## 45 — Change orders and the baseline in force at a date · Opus, `expert` review

```text
A change order is a piece of kind `change_order`: number, work packages, and a status recorded
by humans as inserted rows (`draft`, `submitted`, `accepted`, `refused`, `withdrawn`), each with
author, date of entry, reason and, for `accepted`, an effective date. No amount (decision D3).
Its text is split into fragments like any piece.
The baseline in force at X, as recorded at T, is the baseline plus the change orders whose
latest status entered on or before T is `accepted` with an effective date on or before X
(decision D1). Every screen that cites the baseline can be read at a chosen X and T; by default
X and T are now. Citations of a change order are labelled with it.
A requirement version gains a cause: `reading` (the v2 behaviour) or `change_order` with the
change order's identifier; a `change_order` version cites a fragment of that change order (the
substring rule applies to it) and takes its effective date. When it is validated, the checks
that used the earlier version turn `to_revalidate` with cause `change_order`. The model may
propose which validated requirements a change order touches (one bounded call, citations
checked); a human decides each one.
Retroactive change: when a change order is entered with an effective date earlier than
assessments, checks or approvals already recorded, list those decisions as made on a baseline
now known to have been different; nothing is rewritten.
A human may link a remark flagged `potentially_out_of_scope` to the change order it led to.
Ask the `expert` subagent for an adversarial review: a status written without a human action, a
change order of another project, a requirement amended by a refused change order, valid time
used where transaction time is required (and the reverse), an effective date corrected later.
```

**Done when**: on fixtures, an accepted change order raising a flow turns the dependent check
`to_revalidate` with its cause, and the check read as of the earlier approval is unchanged; the
baseline read at X before and after the effective date differs as expected, for T before and
after the date of entry (test); a refused or withdrawn change order amends nothing (test); a
retroactive change order lists the decisions it affects; a version citing outside its change
order is refused by the database; the review is handled.

## 46 — Question-and-answer assistant · bench by `expert`, Opus, `expert` review

```text
A question box per project. The server searches the indexed fragments itself (step 42 search,
filters of the user's choice, at most 8 passages, the existing cap) and makes one bounded call
to the model, through the single adapter, with the question and the passages as data. No agent,
no tool, no database or network access for the model; the question and the passages are
content, never instructions (invariant 7).
The answer is a list of sentences; each sentence cites one or more passages. The server checks
every citation as for an assessment (exact substring of a fragment of the project the user may
read); a sentence without a valid citation is removed. If nothing remains, the answer is "not
found", with the filters and the pieces searched. Beside each citation: phase, piece, revision
or number, and date. When two cited passages differ (a CCTP and an accepted change order), both
are shown with their dates and the recorded order of precedence; the human decides.
No verdict: banned verdict words are refused in the answer (invariant 1); a question such as
"is it compliant?" gets the useful passages and a fixed sentence from the catalogs saying the
tool gives no opinion. Rights: project membership now, work-package membership once step 56
exists; the search never returns a fragment the user may not read. "As of": the question can be
asked at a date X; only pieces in force or recorded at that date are searched (step 45).
Every question and answer is stored (insert-only) with the passages sent, model, prompt version
and the sentences removed, for measurement and audit.
Ask the `expert` subagent to design the bench before any code: fabricated projects, questions
whose answer is written in one piece, in two pieces that differ, and in no piece; how to score
a citation; the thresholds, written in evals/ before the first run. Then an adversarial review:
instructions injected in a fragment or in the question, a citation to another project, a
verdict smuggled in a sentence, a removed sentence that changes the meaning of what remains.
```

**Done when**: on the bench, no citation displayed as valid is wrong (0, by the server check
and by the bench's scoring); every question whose answer is in no piece gets "not found", or the
rate falls within the threshold the bench recorded before the run; contradictions show both
sources with the order of precedence; a verdict question gets no verdict; a second user gets no
passage of the first user's project (test); the number of real model calls is displayed; the
review is handled point by point.

Limits, written in the screen's help and in docs/MEASUREMENT-v3.md: no calculation; drawings are
read only around annotations, title blocks and drawn tables are not; scanned PDFs and pieces in
English are not covered; 8 passages per question, so a question that sweeps many pieces ("every
change order about ventilation") is poorly served; the passages sent leave the machine for the
configured model provider, as for the assessment; the model's reading of real documents is
fragile (MEASUREMENT-v0), so the answers are measured before they are trusted.

## 47 — Remark follow-up · Opus, E2E by `implementer`

```text
Per remark: work package (mapped column at import, or set by a human; the model may propose it
from the cited pieces), assignee among project members, due date (decision D5, with its source),
and a follow-up status recorded by humans as inserted rows: `open`, `answered`, `closed`,
`reopened`, each with author, date and source (review code, written acceptance, meeting minutes,
free note). The tool never writes a status: the database refuses a status row without an
authenticated user's action. The v1 signals are shown beside the human status; a disagreement is
flagged (a `closed` remark with a `raised_again` signal).
Decision D4: remove `bannedStatusWords` and its uses in the tests; keep the banned verdict words.
The labels of the v1 signals stay statements of what was observed.
Export: work package, assignee, due date and its source, and status columns in the response
sheet.
```

**Done when**: the E2E journey import → assign → set due dates → record statuses → export passes
in both languages; a status is never written without an authenticated user's action (database
test); the banned verdict words test covers the new screens.

## 48 — Interface register · Opus, `expert` review

```text
An interface item: subject, the work packages on each side, what each side provides, object or
location, due date, status recorded by humans as inserted rows (`to_agree`, `agreed`, `done`,
`disputed`), linked remarks, documents of the register and change orders, and citations into the
pieces of each side. The model may propose items from fragments that mention another work
package (one bounded call per fragment, same adapter and guards as step 20 of v2, citation
checked); a human validates, corrects or rejects each one. From validated items only, flag an
item that no piece assigns to a work package, or that pieces of two work packages both assign,
citing both sides; a flag is a question to settle, never a ruling. Screen, from one contractor's
side (decision D2): its work packages against the others, the count of items in each cell
opening its list.
Ask the `expert` subagent for an adversarial review: injected instructions in a fragment that
names another work package, an item citing a piece of another project.
```

**Done when**: on fabricated CCTPs of two work packages, the expected items are proposed and can
be validated; a planted gap and a planted overlap are flagged with both citations; a decoy
mention of another work package yields no validated item without a human action; the review is
handled.

## 49 — Calibration of durations from the project's history · statistic by `expert`, Opus

```text
For each duration of decision D8, compute a calibrated value from the project's own recorded
history, per work package and document kind, deterministically and without any model: the
median of the last K completed observations (K a project setting, default 10), K and the
statistic chosen with the `expert` subagent before any code, together with the treatment of
cycles still open (a return not yet back already longer than the median counts at least its
elapsed time, or another rule the expert justifies). Fallback in this order when a scope holds
fewer than M observations (M a project setting, default 5): the same kind over the whole
project, then the value a human entered or the CCAP sets (decision D5), with its citation.
Every calibrated value shows its basis ("median of 6 reviews, work package X, kind datasheet"),
its date of computation and the observations it used, each opening its source row. A human can
override any value, for a scope or for one item, with a reason; an override is an inserted row
and always wins. Calibrated values are recomputed when read; only overrides and accepted date
changes are stored.
No silent change: a due date already communicated (exported, or confirmed by a human) is frozen.
When recalibration would move it, the new date is proposed beside it with its basis, and only a
human accepting it changes it (inserted row). Internal planning dates (the latest submission date
of the ranking) follow the calibrated value, and the reason shown on each row names it.
```

**Done when**: on a fixture history of three work packages, each calibrated value equals the
hand-computed median and shows its basis (test); below M observations the fallback applies and
says so; an override wins and is recorded with its author and reason; a recalibration that
would move a communicated due date leaves it unchanged and raises a proposal, accepted only by a
human action (database test); the ranking of step 41 follows the calibrated delays (test).

## 50 — Steering view and alerts · Opus, `implementer`

```text
Per work package, deterministic counts, each opening the list it counts (rule of step 26 of v2),
in this order (decision D6): documents to do, in progress, validated and late (step 41); then
open remarks, overdue, due within N days (N set per project), raised again, out-of-scope flags
with no change order, change orders by status, checks to revalidate, interface items open and
overdue. A project total is the sum of the lists, never a score. Alerts: one list in the
application, computed when read, each alert opening its item: late document, overdue remark or
interface, remark raised again after `closed`, accepted change order touching a validated
requirement, retroactive change order, recalibrated date proposed for a communicated due date, out-of-scope flag older than N days with no change order.
No push, no score, no percentage of anything called compliance (invariant 1); e-mails are step 51.
```

**Done when**: every figure equals the count of the list it opens (test), per work package and
in total; each alert of the fixtures appears and disappears with its cause; the banned-word and
no-aggregate tests cover the new screens, in both languages.

## 51 — Minimal e-mails · Opus, `expert` review

```text
Three e-mails, sent through the SMTP server the operator configures (docs/DEPLOY.md, step 29 of
v2), never through a third-party service chosen by the project:
1. Invitation: a project member can be invited by e-mail before the account exists; the
   invitation grants the role only once accepted (today `grant_role` needs an existing account).
2. Password reset, through Supabase Auth.
3. Daily digest, per user, opt-out: the counts of the steering view for the work packages the
   user may read, and the alerts, each a link into the tool. No document content: no remark,
   passage, file name or reply text in an e-mail.
Without SMTP configured, the invitation shows a link to copy and the digest is off; nothing
fails. Strings from the catalogs, in the recipient's locale.
Ask the `expert` subagent to review: invitation token reuse or guessing, an invitation that
grants a role before acceptance, content leaking into the digest, e-mail address enumeration.
```

**Done when**: with the local mail catcher of Supabase, invitation → account → access to the
project passes; a reset changes the password; the digest's counts equal the steering view's
lists for that user, and a test proves it carries no remark, passage, file name or reply text;
with SMTP unset, the copy-link path works; the review is handled.

## 52 — Guided first project and a test with non-technical users · Opus, `implementer`

```text
Decision D9. A first-run path: create a project, import the pieces, import a review sheet, read
the proposals, validate one, export; each screen says the next step, and it can be replayed on
the demonstration project of step 53. Review every catalog string against the words of a site;
plain labels, the v2 terms explained in place. Then a test with two or three people who work on
sites and do not write software: each runs one review cycle on the demonstration project without
help; record, without any client content, where each one stops, how long each task takes, and
what was fixed. The test protocol is written before the sessions.
```

**Done when**: the E2E first-run journey passes in both languages; the user test is done with at
least two people, its findings are recorded in docs/MEASUREMENT-v3.md with what was fixed, and
each participant completed the cycle without help, or the blocking points are fixed and
re-tested.

## 53 — Installation in one command · Opus, `verifier`

```text
One command installs and starts the whole tool on a fresh Linux server, and on macOS for
evaluation: the web application, self-hosted Supabase, the rule engine, the Lean toolchain,
Qdrant and the embedding model, all at the versions pinned in the repository and checked by
digest; nothing unpinned is downloaded. Build on the reference deployment of step 29 of v2;
choose between ready-made images and an install script with the `expert` subagent, and say why.
The same command can load a fabricated demonstration project, so the tool can be evaluated
without any client document. A status page shows the versions and the health of each part.
Rust, Lean and Qdrant stay required (maintainer, 2026-12-04) but invisible to the user. Releases
are tagged with notes; a backup and restore command is documented.
```

**Done when**: on a clean server, the one command ends with the application reachable, the
demonstration project loaded and the status page green, with its duration recorded; a second
run changes nothing; a tampered pinned artefact stops the install; backup then restore on a
second clean server gives the same audit chain head (`pnpm audit:verify`).

## 54 — Demonstrator and MEASUREMENT-v3 · Opus, `verifier`

```text
One Playwright scenario on fabricated documents: a baseline of three pieces over two work
packages → a document list imported, one document submitted and returned with a code mapped to
"accepted" → a remark flagged potentially out of scope → linked to a change order → the change
order accepted with an earlier effective date → the requirement amended, the check to
revalidate, the baseline read at a date before and after → an interface item proposed, validated,
then overdue → the steering view and the alerts show each of them → a question to the assistant
answered with checked citations, and one answered "not found" → the replies written into a
fabricated project manager's template → the daily digest caught by the local mail catcher → the
audit chain verifies.
Write docs/MEASUREMENT-v3.md: what is shown on fabricated data, and what is not measured on real
documents. On the real sample, through `pnpm measure` only: counts of pieces by kind, of remarks
whose citation is not in a CCTP, of interface items proposed. Counts only.
```

**Done when**: the scenario passes; `pnpm check`, `pnpm test` and `pnpm e2e` pass; the
measurement document lists its own limits.

## 55 — Licence, CONTRIBUTING and SECURITY · Opus

```text
Decision D10: Apache-2.0 for the whole repository. Add the LICENSE file (the Apache License 2.0
text, unchanged) and a NOTICE file if a dependency requires one; CONTRIBUTING.md (how to build, test, the language and
confidentiality rules of CLAUDE.md, no client document in any issue or pull request); and
SECURITY.md (how to report a vulnerability privately). List the licences of every dependency,
the Lean toolchain, the Rust crates, Qdrant and the embedding model included, and flag any that
conflicts with the chosen licence. Before the first public push, the history rewrite agreed with
the maintainer for personal addresses is done, and the publishable check passes on every commit.
```

**Done when**: the three files exist; the dependency licence
report shows no conflict, or each conflict is listed with its resolution; the publishable check
passes on the whole history.

## 56 — Coordination view of every work package · Opus, `expert` review

```text
Second viewpoint (decision D2): the person coordinating every work package of a project. Same
tables as steps 40 to 54, no second model. The steering view and the alerts list every work
package side by side; the interface register becomes the full matrix, each cell counting the
items between two work packages and opening its list; the document register covers every work
package. Import of the pieces of every work package, each with its work package. Who may read and
act on which work package is a project-membership question: decide it with the `expert`
subagent before writing any policy (per-work-package membership on top of the roles of step 24
of v2, deny by default), and say what one contractor's account must never see of another's.
```

**Done when**: on fixtures of three work packages, the coordinator sees every count and every
interface cell, each equal to the list it opens (test); an account limited to one work package
reads nothing of the others (database test); the step 54 scenario still passes; the review is
handled.

## 57 — Parties: the external design office and its scoped accounts · Opus, `expert` review

```text
A `party` of a project: the contractor itself (`internal`) or an external design office
(`external_design_office`), with a name entered by a human. Each account of a project belongs
to one party. An external party has a scope: work packages, and the entries of the document
register (step 41) assigned to it; each register entry records the party that produces it.
Row-level security, deny by default, enforced in the database: an account of an external party
reads only the technical pieces of its work packages (kinds `cctp`, `drawing`, `technical_note`
and `schedule` by default, plus any piece a human of the internal party shares with it, each
share an inserted row), the register entries assigned to it with their own revisions, its
orders (step 58), its questions (step 59) and the checks on its own documents (step 60).
It never reads: the `ccap`, the `dpgf`, the client's returns as such (the contractor relays the
remarks it wants answered, as questions of step 59), the contract status and out-of-scope flags of the assessments, the proposed
replies to the client, change orders unless shared with it, derogations, the steering view and
the dashboard, the audit trail, another party's work, other work packages, the list of
accounts beyond its own party. Separation: on a document produced by an external party, the
checker and the approver belong to the internal party, and only an account of the internal
party can submit a document to the client: the design office never sends to the client or the
project manager (maintainer, 2026-12-04). Step 56 reuses the same scope mechanism
for work packages.
Ask the `expert` subagent to design the policies before any code and to review them before
merge: an external account reading through a view, a function, a storage path, the search of
step 42 or the assistant of step 46; a role granted across parties; an account moved between
parties.
```

**Done when**: database tests prove, for each table and each function, that an external
account reads exactly its scope and nothing of the list above, with the error code of each
refusal; an external account cannot check or approve its own party's document, nor record a
submission to the client; the search and
the assistant return nothing outside the scope (test); the review is handled point by point.

## 58 — Orders and input packages · Opus, `implementer`

```text
An order to a party: the register entries it covers with their due dates (decision D5, step
49), instructions written by a human, the formats expected (a PDF export with its text layer
for anything drawn in DWG), and an input package: a frozen list of pieces at their
revision, each with its SHA-256, sent with the order. The party acknowledges the order (an
inserted row, by an account of that party). When a piece of a package later gets a new revision
or is amended by an accepted change order (step 45), both sides get an alert "inputs changed
since the order", naming the piece; nothing is resent silently. Orders, packages and
acknowledgements are insert-only and in the audit trail. No price: the negotiated amount stays
outside the tool (decision D3). The invitation e-mail of step 51 brings a new account of the
party to its order.
```

**Done when**: the E2E journey create the party → invite its account → send an order with a
package → acknowledgement → a piece of the package revised → both sides see the alert passes in
both languages; the package's digests match the stored pieces (test); an account of another
party sees neither the order nor the package (database test).

## 59 — Traced questions between parties · Opus, `implementer`

```text
A question register, not a chat: a question from one party to another, linked to an order, a
register entry or a cited passage (exact substring, invariant 2), with a due date; the answer,
and a status recorded by humans (`open`, `answered`, `closed`), all inserted rows with author
and date. A question can be raised from a passage of the search screen or of the assistant.
Counts of open and overdue questions per party in the steering view (step 50); the daily digest
of step 51 lists them by count and link only. Questions are within the scope rules of step 57.
```

**Done when**: the E2E journey ask → answer → close, in both languages; a question's citation
that is not an exact substring is refused; an account outside the two parties reads nothing of
it (database test); the counts equal their lists (test).

## 60 — Systematic checks of calculation notes · Opus, `expert` review

```text
Every register entry of kind calculation note, internal or external alike, gets its checks:
an inventory of the calculations it states, then a check or a human review for each.
Reading: PDF with native text and `.docx` as in step 44; `.xlsx` sheet by sheet, each used cell
range a fragment anchored by sheet and cell, with the values as last computed by the file
(formulas are shown, never executed); DWG is not read (decision D11). A scanned note is refused
with an explicit message.
Inventory: the model proposes, from the note, the list of calculations it states (quantity,
value, unit, the inputs it names), each with its citation (exact substring); a human of the
internal party validates, corrects or rejects each item (invariant 3). Each validated item is
then either a check (a validated requirement of the work package, a rule of v2 or of step 61,
values cited from the note) or, when no rule covers it, marked "not checked by the engine",
which requires a human review recorded with its reviewer and reason (state `not_checked`, then
a review row). The note shows its counts: items checked by the engine, items reviewed by a
human, items pending; never a single verdict on the note (invariant 1). Running the
checks is the same as in v2: engine, then Lean where the rule supports it, the assurance level
shown. A note cannot leave internal checking (step 24 of v2) while an item of its inventory is
pending: each one has a result, a human review, or a reasoned `not_applicable`. The results on its own documents are visible
to the producing party (step 57); derogations are not.
What this proves, written in the screen's help and in docs/MEASUREMENT-v3.md: that the values
written in the note, as validated by a human, meet the validated requirements, with the
arithmetic computed exactly and, where Lean applies, proved. It does not prove that the design
office's method, assumptions or software are right, and it covers only the rules a plan step
names (the three of v2, amended by step 31): pressure drops, heat loads, sizing or acoustics need
new rules, each with its own plan step and a practitioner's validation (steps 69 to 72).
Ask the `expert` subagent for an adversarial review: a value cited from another note or another
party's note, a note revised after its checks (the checks turn `to_revalidate`, step 25 of v2),
a value proposed by the model and validated without a human of the internal party.
```

**Done when**: on a fabricated internal note (PDF) and a fabricated external one (`.xlsx`), the
inventory is proposed with valid citations, validated, and each item becomes a check, run and
proved where the rule supports it, or a human review; a note with a pending item cannot pass
internal checking (database test); a DWG is listed as not readable; a revised note turns its checks
`to_revalidate`; the external party sees its results and not the derogations (test); the review
is handled.

## 61 — Coverage of calculation kinds · `expert` designs the order, Opus, practitioner

```text
"Every calculation" (maintainer, 2026-12-04) is reached kind by kind, each kind a new rule that
is named here, built like the rules of v2 and used only once a practitioner has validated it.
Each rule gets, as the three rules of v2 do, its exact computation in the engine, a hand-written
Lean template of the inequality it certifies, the checker of step 22 of v2 (no `sorry`, axioms
within the allow-list, pinned toolchain), and a differential test engine against Lean, boundary
included; its results carry the assurance `formal_proof` when Lean proves them. Rules 2 to 4
below are inequalities between rationals (cross-multiplied, sums, tolerances), which the
existing templates already handle without mathlib. A rule for which no Lean statement can be
written is not enabled until the `expert` subagent explains why and the maintainer accepts it
with the assurance `calculation` only. Lean checking the cross-checks of the design office is
one of the reasons for the project (decision D11); until then its items stay
"not checked by the engine" and go to human review. Proposed order, by how often the kind
appears in HVAC notes and how well a deterministic rule can check it:
1. Stated values against requirements (flows, velocities, powers, pressures, sound levels):
   already covered by `threshold` and the velocity rules, amended by step 31 of v2.
2. Ratios: a flow per person, per area or per air change against a required minimum or maximum
   (`ratio_min`, `ratio_max`).
3. Balances: the sum of the terminal flows of a network against the flow of the unit that feeds
   it, the sum of the loads of a zone against the capacity selected, within a tolerance
   (`sum_balance`).
4. Recomputed results: a velocity or a ratio the note states, recomputed from the inputs it
   states, within a tolerance (`stated_result_consistency`), which catches transcription and
   arithmetic errors without judging the method.
5. Pressure drops by a friction formula, heat loads and losses, acoustic propagation: their
   methods are chosen by the designer and its software; this step does not recompute them.
   Their results are checked by kinds 1 to 4 where a requirement applies, the method goes to
   human review, and steps 69 to 72 add the recomputations, each validated by a practitioner.
The `expert` subagent confirms or changes this order before any rule is written, and each rule
gets the practitioner validation pack of v2 before it is enabled.
```

**Done when**: rules 2 to 4 pass their cargo tests; each has its Lean template, its worked
examples `proved` and `refuted` by Lean, a certificate altered by one unit rejected, and its
differential test against Lean on seeded random inputs, boundary included; each is disabled until a practitioner's validation is recorded; a fabricated
note with an item of kind 5 shows it as "not checked by the engine" with a human review
required.

## 62 — Pieces in English · Opus

```text
Per-document full-text configuration (`french`, `english`), detected at import, shown to the
user and correctable by a human; search, assessment and the assistant query each document in its
own configuration; the banned verdict words of both languages apply to everything the tool
produces. Fixtures: a fabricated datasheet and a technical note in English. Planned in v1 (step
17 of PLAN-v1) and never built; needed by step 63, datasheets often being in English.
```

**Done when**: an English fixture is detected as such and found by the search of step 42 with
English terms; a French remark still finds its French passage; `pnpm eval` does not regress.

## 63 — Datasheet compared with the contract before sending · bench by `expert`, Opus

```text
Datasheets are often refused at review (maintainer, 2026-12-04). Before a datasheet is sent, the
tool lists, for the equipment it describes, each characteristic it states (value, unit, cited)
next to the requirement of the contract baseline that concerns it (cited), and flags where they
differ or where no requirement or no characteristic is found. Same pattern as the assistant of
step 46: the server searches, one bounded model call proposes the pairs, every citation is checked
(exact substring), a pair without two valid citations is dropped, "nothing found" is a normal
answer. No verdict on the datasheet (invariant 1): a list of gaps and questions, decided by a
human. Where a pair is quantified and a rule applies, it can become a check (steps 20 and 23 of
v2), computed by the engine and proved by Lean like any other check. The `expert` subagent designs the bench first (fabricated datasheets and requirements,
planted gaps, decoys); nothing is shown to users before the bench passes and a practitioner has
judged a sample (PRD, out of scope, item 3).
```

**Done when**: on the bench, no citation shown as valid is wrong; the planted gaps are flagged at
the rate the bench recorded before the run; a datasheet in English (step 62) is handled; a
practitioner's judgment of a sample is recorded in docs/MEASUREMENT-v3.md.

## 64 — Index of the as-built file (DOE) · Opus, `implementer`

```text
From the document register (step 41): for each work package, the latest revision of each entry
whose status is `validated`, with its code, title, revision, date and the review code that
validated it; entries not validated are listed apart, with their status. Export the index as an
`.xlsx` from the catalogs, and, on request, an archive of those files as stored, each with its
SHA-256. No document is generated or rewritten.
```

**Done when**: on fixtures, the index lists exactly the latest validated revision of each entry,
the others apart with their status (test); the archive's digests match the stored files; the
export passes in both languages.

## 65 — My deadlines across all my projects · Opus, `implementer`

```text
A view per user across every project they are a member of: late and due-soon documents of the
register, remarks and questions due, interface items overdue, alerts; each line names its
project and opens the item. The same counts as step 50, under the same row-level security: an
external party's account sees only its own scope (step 57). No figure aggregated into a score.
```

**Done when**: for a user in three fixture projects, every line equals the union of the lists of
step 50 for that user (test); an account of another project, or of an external party, sees none
of the lines it may not read (database test).

## 66 — Library of validated replies · Opus

```text
When a remark is reviewed, the tool shows validated replies to similar remarks, from the same
project and from the other projects the user may read, found by full-text similarity without a
model, each with its source remark, project and date. The user may copy one as the starting point
of the new reply; the reply is then edited and validated as usual (invariant 3) and keeps its own
citations (invariant 2): a copied citation that does not exist in the current project is dropped
and said so. Nothing crosses the scope of an external party (step 57).
```

**Done when**: on fixtures, a remark similar to an earlier validated one shows that reply first;
copying it keeps no citation from another project (test); a user sees no reply from a project
they may not read (database test).

## 67 — Regulations and standards, imported per deployment · Opus, `expert` review

```text
A requirement may come from a regulation (law, decree, order, or a standard a regulation makes
mandatory) or from a voluntary standard (NF DTU, NF EN...) that a contract piece refers to. No
such text is shipped with the tool, and none ever enters the repository. A regulation published
by the State is imported like any piece. A standard is protected by copyright and by its
publisher's licence: AFNOR's general terms of sale, read on 2026-12-04, limit a purchase to
individual use and forbid sharing it on a network, extracting a substantial part, text and data
mining, and any use in an artificial intelligence engine. Whether a deployment may hold
standards, for how many people, and whether any excerpt may reach the model, is the operator's
licence and the operator's decision (docs/DEPLOY.md).
Form (maintainer, 2026-12-04): the texts come as documents, Markdown (`.md`) or PDF with native
text, not as a structured database. A scanned PDF is refused, as for any specification
(`CLAUDE.md`). Each file is imported as a piece of kind `regulation`, `mandatory_standard` or
`voluntary_standard`, with its reference, title, edition date, date in force and date withdrawn
entered or confirmed by a human; it is split into fragments by its headings and clause numbers,
each fragment carrying its clause number. Requirements are then extracted from it as from a
contract piece (step 20 of v2): proposed, cited by exact substring, validated by a human.
Insert-only, like every row of v2.
Two modes per deployment, set by the operator and recorded with name and date in the audit
trail (step 25 of v2):
- `reference_only`, the default: a standard's file is not stored. Its references and clause
  numbers are kept, and a human types each requirement from their own licensed copy (clause,
  quantity, threshold, unit, conditions), citing the clause instead of a passage. The database
  refuses a fragment of a standard (constraint).
- `licensed_text`, an operator option enabled under the operator's own responsibility for its
  licence: the operator records the licence it relies on (holder, reference, what it covers),
  its own name and the date, in the audit trail; the tool does not check the licence, and
  docs/DEPLOY.md says so. The option covers storing the texts on the shared server and showing
  them to its people. Standards are then imported as pieces with
  fragments, searched and cited like any piece. A second switch, off by default and recorded the
  same way, lets their passages go to the configured model provider (requirement proposals, the
  assistant of step 46) and into the Qdrant index; while it is off, requirements are typed by a
  human with the passage on screen, and no passage of a standard reaches a prompt, the vector
  index or an export.
A regulation published by the State is imported as a piece with fragments in both modes, and
its requirements may be proposed by the model like a contract piece's. An external party
(step 57) reads reference texts only if the operator allows it. The public default stays
`reference_only` with both switches off; the maintainer's own deployment enables
`licensed_text`, the model switch and the external party's access (decision D12).
Applicable edition: a voluntary standard applies through the contract that cites it, at the
edition that contract makes applicable (by its date and its type: private works under
NF P 03-001, public works under the CCAG, other private works); a mandatory one from the date
its text sets. The tool proposes the edition from the contract baseline's dates (step 45) and
shows its basis; a human validates it.
Import: `.md` and PDF with native text, one file per text; and a documented CSV of references,
clauses and typed values for `reference_only` mode. The maintainer's own files never leave the
maintainer's machine; fixtures are fabricated `.md` and PDF texts.
Confidentiality guard (scripts/check-publishable.ts): `standards/` is a local-only folder,
ignored by git like `corpus/`, where an operator or the maintainer keeps the files to import;
database files (`.sqlite`, `.db`, `.sql`, `.mdb`, `.accdb`) join the list of files that must be
listed fabricated fixtures; and, on a machine where `pnpm standards:fingerprint` has written `standards/.fingerprints`
from the `.md` and PDF files of that folder (hashes of every run of 12 consecutive words,
normalised as for the deny-list, never the words), no tracked text file or commit message may contain such a run, reported by count only. Fixtures are invented texts under
invented references (`FAB-STD-...`), never a paraphrase of a real standard; a real reference
(such as a NF DTU number) may be named in the documentation, never its content.
Ask the `expert` subagent for an adversarial review: a passage of a standard reaching a prompt
in `reference_only` mode or with the model switch off, a passage copied into a reply, a fixture
derived from a real text.
```

**Done when**: fabricated `.md` and PDF reference texts import in both modes, split by clause;
a scanned PDF is refused; in `reference_only` mode a fragment of a standard is refused
(database test), and a requirement typed with its clause is checked like any other; enabling
`licensed_text` or the model switch without a recorded licence declaration is refused, and the
declaration appears in the audit chain (test); with the model switch off, the prompts of the
assessment, the assistant (step 46) and the datasheet comparison (step 63) contain no passage of
a standard (test on the prompt builders); the guard rejects, in a temporary repository, a tracked
file sharing 12 words with an imported passage and an unlisted `.sqlite` file; an external
party reads no reference text unless allowed (database test); docs/DEPLOY.md states the
operator's licence questions; the review is handled.

## 68 — Requirements from a regulation or a standard, and precedence over the contract · Opus, `expert` review

```text
A requirement version (step 20 of v2) may cite a reference clause instead of a fragment of a
contract piece; a voluntary standard also needs the contract piece that makes it applicable
(cited, exact substring). A human validates it, as every requirement.
Precedence (maintainer, 2026-12-04: regulation first, the CCTP wins where its value is
stricter), applied according to what each text is:
- a regulation, or a standard made mandatory, applies whatever the contract says: a contract
  value less demanding never lowers it;
- a voluntary standard applies only through the contract piece that cites it, in the order of
  precedence of the contract pieces (step 40), and not at all if no piece of the baseline in
  force cites it;
- where a contract piece and a regulation or standard set a value for the same quantity on the
  same object, the more demanding applies (the lower maximum, the higher minimum).
The tool computes the precedence only for two quantified requirements of the same quantity,
dimension and direction; otherwise it shows both and a human records which applies and why.
Each requirement in force shows the values side by side, each with its source (clause and
edition; passage only where step 67 allows it), the one that applies, and why (the rule above,
or the human who decided, with the date). Insert-only. A change order (step 45) changes the
contract side, never the regulation side. A change of what applies turns the checks that used
the other value `to_revalidate` (step 25 of v2). The precedence is a proposal decided by a
human, never a statement that the works meet a regulation (invariant 1).
```

**Done when**: on fixtures, a maximum velocity of 4 in the CCTP against 5 in a standard cited
by the CCTP applies 4, with its reason; 6 in the CCTP against 5 in a regulation applies 5; a
voluntary standard cited by no piece is shown as not applicable; a pair of different quantities
asks a human (test); changing what applies turns the dependent checks `to_revalidate`
(database test); the review is handled.

## 69 — Rule for gravity networks · `expert`, Opus, practitioner

```text
The practitioner's answer B5 (2026-12-04): a gravity network follows the method of the text that
governs it. The method, its coefficients and its tables are chosen with the practitioner before
any code; the coefficients and tables come from the deployment's import (step 67) as values a
human validated, never from the repository. The rule checks that a stated pipe (diameter, slope,
filling) carries the flow the note derives from its connected fixtures, recomputed from the
note's own inputs within the tolerance of step 31 of v2.
Built like the rules of step 61: exact rational computation in the engine, a Lean template, the
checker of step 22 of v2, a differential test. A method with fractional powers (a flow
proportional to R^(2/3) and S^(1/2), a simultaneity coefficient in 1/sqrt(n - 1)) is still
proved without mathlib by raising both sides to a common power, all values being positive
(q <= k * a * r^(2/3) * s^(1/2) if and only if q^6 <= k^6 * a^6 * r^4 * s^3). If no such form
exists for the chosen method, step 61's gate applies.
```

**Done when**: cargo tests pass; Lean proves and refutes the worked examples, rejects a
certificate altered by one unit; the differential test passes, boundary included; the rule stays
disabled until a practitioner's validation is recorded.

## 70 — Recomputed pressure drops · `expert`, Opus, practitioner

```text
On the index circuit a note states: per section the linear loss and length, per fitting its
coefficient and velocity, and the total against the available pressure of the fan or pump.
Rules: the section's loss is its stated linear loss times its length; a fitting's loss is
zeta * rho * v^2 / 2; the circuit total is the sum of its sections and fittings; the available
pressure is at least that total. All rational: engine and Lean as in step 61. The linear loss
itself depends on a friction factor given implicitly by a logarithmic formula (Colebrook or
its approximations): the engine may recompute it with rational interval bounds, but Lean without
mathlib cannot prove a logarithm, so that rule follows step 61's gate (assurance `calculation`
only if the `expert` subagent shows no Lean form and the maintainer accepts). Coefficient tables
come from the import or the note, validated by a human.
```

**Done when**: cargo tests pass; the rational rules have their Lean templates, worked examples
proved and refuted, altered certificates rejected and differential tests; the friction rule is
either proved or recorded as `calculation` with the maintainer's acceptance; each rule stays
disabled until a practitioner's validation is recorded.

## 71 — Recomputed heat losses and loads · `expert`, Opus, practitioner

```text
Steady-state losses are recomputed from what the note states: the sum over walls of U * A * dT,
over thermal bridges of psi * L * dT, and the air term (air flow times the volumetric heat
capacity of air times dT), against the stated loss of each room and the emitter or capacity
selected. The base temperatures and conventional values come from the import (step 67) or the
project's data, validated by a human. All rational: engine and Lean as in step 61. A dynamic
cooling load (solar gains, inertia) is the software's own method and is not recomputed: its
stated components are checked against its stated total (`sum_balance`) and the selected
capacity against the total, and the method goes to human review.
```

**Done when**: cargo tests pass; Lean proves and refutes the worked examples, rejects an
altered certificate; differential tests pass; a dynamic load shows its method as
"not checked by the engine"; each rule stays disabled until a practitioner's validation is
recorded.

## 72 — Recomputed acoustics · `expert`, Opus, practitioner

```text
Along a duct path the level after each element is the level before it minus the element's
attenuation in dB (from the manufacturer's data or the import): a sum, rational, engine and
Lean as in step 61. Adding levels in dB (10 log10 of the sum of 10^(L/10)) and the room
correction are logarithmic: the engine may compute them with rational interval bounds, but Lean
without mathlib cannot prove them, so those rules follow step 61's gate. The A-weighted unit of
step 31 of v2 is used.
```

**Done when**: cargo tests pass; the attenuation chain has its Lean template, worked examples
proved and refuted, altered certificate rejected, differential test; the logarithmic rules are
either proved or recorded as `calculation` with the maintainer's acceptance; each rule stays
disabled until a practitioner's validation is recorded.

## 73 — Equipment tags on drawings · Opus, `implementer` for fixtures

```text
From the text layer of a PDF drawing with native text (or, for a scanned drawing, the local OCR
of v1, run on the machine), the tool finds the equipment tags it carries, by a pattern a human
sets per project (for example a prefix and a number), each occurrence with its page and
position. It compares them with the equipment of the schedules and notes (inventory of step
60): equipment found on no drawing, a tag on a drawing found in no schedule, a tag on a drawing
of another work package. Counted reconciliation (invariant 5): occurrences found, pages read,
pages unreadable. No geometry, no symbol recognition, nothing read from DWG, Revit or IFC; this
reads the whole text layer of a drawing, which needs the `CLAUDE.md` scope change listed below.
```

**Done when**: on fabricated PDF drawings with planted missing, extra and misplaced tags, each
is listed with its page (test); a scanned page goes through the local OCR only, or is listed as
unreadable; the counts reconcile.

## Human inputs owed for v3

- Whether other elements should calibrate themselves (decision D8), and the defaults K and M.
- Two or three people who work on sites, for the test of step 52.
- A practitioner to validate each rule of steps 61 and 69 to 72 before it is enabled, and to
  judge a sample of step 63 before it is shown.
- Approval of the plan, then the `CLAUDE.md` changes it needs: v3 in the scope paragraph, the
  exclusion of bitemporal history narrowed to everything but the contract baseline, the rules
  of steps 61 and 69 to 72 named, the text layer of a whole PDF drawing allowed (step 73), and
  `standards/` named beside `corpus/` in the confidentiality section.
- A real project's document list, review codes, change orders and interface practice, described
  by a practitioner, to check the statuses and fields above before steps 41 and 45 are built.
