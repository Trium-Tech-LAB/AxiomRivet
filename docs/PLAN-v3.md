# Development plan v3 — contract baseline and project steering (outline, proposed)

**Status: proposed, not approved.** This is an outline for the maintainer to amend. Build nothing
from it until the maintainer approves it and `CLAUDE.md` names v3; until then the exclusion list
of `CLAUDE.md` applies as it stands. The requirements are in the v3 section of [PRD.md](PRD.md).

v3 follows two corrections of the maintainer (2026-12-04): the contract reference is the contract
baseline (every piece the works were signed on, amended later by change orders), not the CCTP;
and the tool is also a steering aid (remark status, deadlines, indicators per work package,
alerts, interfaces between work packages).

## Where the repository stands

| Topic | Today | Gap |
|---|---|---|
| Contract pieces | `document.type` is `specification`, `review_sheet`, `annotated_pdf`, `bcf`, `reply_sheet`; only a `specification` has fragments (trigger); several per project are allowed and searched together | No piece kind, no signature date, no baseline membership, no order of precedence; a DPGF spreadsheet cannot be imported as a contract piece |
| Wording | Assessment and requirement prompts, glossary and home screen say "CCTP" / "technical specification of the work package" | The model is told the contract is one specification |
| Work packages | In the glossary only | No table; nothing per work package can be counted |
| Requirement versions (step 20 of v2) | Insert-only versions; a version's passage must be an exact substring of the requirement's own fragment | Versions are reading corrections. A change order cannot be the source of a new version, and nothing tells a correction from a contractual amendment |
| Change impact (step 25 of v2) | `check_revalidation.cause` is `requirement_version` or `input_value`; "as of" reads transaction time | Reusable for change orders, but needs a cause `change_order`. An effective date that differs from the date of entry is valid time: see decision D1 |
| Remark follow-up (steps 12 to 14 of v1) | Threads, reply sheets, review codes, signals `raised_again`, `replied`...; `closed` and `resolved` are banned words on those screens | No status recorded by a human, no assignee, no due date |
| Dashboard (step 26 of v2) | Deterministic counts per project for management: remarks by signal, checks by state, revisions by stage, items to revalidate | No work package dimension, no deadlines, no alerts, no change orders, no interfaces |
| Interfaces | Nothing | Whole feature |

## Decisions this plan needs from the maintainer

- **D1 — Effective dates.** `CLAUDE.md` excludes bitemporal history. A change order accepted on
  one date and entered later needs its effective date. Proposal: keep "as of" on transaction time
  for every decision, and store the effective date as a plain attribute of the change order; "the
  baseline in force at a date" is a filter on that attribute, not a second time axis on every
  table. This is a narrow exception to the exclusion and needs the maintainer's yes.
- **D2 — Viewpoint. Decided (maintainer, 2026-12-04): both, in this order.** Steps 40 to 46
  serve one contractor following its own work packages and their interfaces with the others.
  The coordination view of every work package (project manager, works coordinator) comes after,
  as step 47, on the same data model.
- **D3 — Amounts.** The PRD says the tool estimates no cost. Proposal: a change order carries no
  amount in v3. Storing an amount as written, without computing anything, is possible if the
  maintainer wants it.
- **D4 — `closed`.** v1 banned `closed` and `resolved` on tracking screens because the tool must
  not say a remark is closed. Proposal: a human may record `closed` as a follow-up status, shown
  with its author and source; the words stay banned in anything the tool produces itself.
- **D5 — Deadlines.** A due date mapped from the review sheet, a reply delay per return entered
  by a human (a CCAP often sets one), or both.
- **D6 — Indicators first.** The list of step 45 is a proposal; the maintainer orders it.

## Steps

| # | Step | Models | Depends on |
|---|---|---|---|
| 40 | Work packages and contract pieces: schema | Opus, then `expert` review | — |
| 41 | Contract baseline import and wording | Opus, `implementer` for fixtures and the DPGF parser | 40 |
| 42 | Change orders | Opus, then `expert` review | 41, D1, D3 |
| 43 | Remark follow-up: assignee, due date, status | Opus, `implementer` for E2E | 40, D4, D5 |
| 44 | Interface register | Opus, then `expert` review | 41 |
| 45 | Steering view per work package and alerts | Opus, `implementer` | 42, 43, 44, D6 |
| 46 | Demonstrator and MEASUREMENT-v3 | Opus, `verifier` | 45 |
| 47 | Coordination view of every work package | Opus, then `expert` review | 46 |

Steps 29 and 30 of v2 (shared server, second factor) are independent; steering is most useful
once several people share a deployment, so they should land first. Step 31 of v2 is independent.

---

## 40 — Work packages and contract pieces · Opus, `expert` review

```text
Add `work_package` (project, code, name; unique code per project). A document gains a piece kind
(`cctp`, `ccap`, `dpgf`, `drawing`, `schedule`, `technical_note`, `meeting_minutes`,
`change_order`, `other` with a label), an optional signature or reference date, a flag "part of
the contract baseline", and zero or more work packages (none means common to all). Remarks,
submissions, deliverables and requirements gain an optional work package. Kinds are English
identifiers with localized labels. Existing `specification` documents become pieces of kind
`cctp` in the baseline, by migration, without rewriting any assessment. The order of precedence
between pieces is an inserted row per project, entered by a human, with an optional citation.
Same rules as the existing schema: project_id on every row, composite foreign keys, row-level
security, insert-only where the row records a decision.
Ask the `expert` subagent to review the schema and the policies before merge.
```

**Done when**: the migration runs on a database holding v2 data and every existing assessment,
requirement and check reads as before (test); a project with no `cctp` piece is valid; the review
is handled point by point.

## 41 — Contract baseline import and wording · Opus, `implementer`

```text
Import any text-bearing piece (PDF with native text, `.docx`) with its kind, date and work
packages; fragments are allowed for every baseline piece, not only `specification`. Import a DPGF
`.xlsx` row by row: the user maps designation, unit and quantity; each row is a fragment with its
sheet and row as anchor; price columns are not read. Drawings of the baseline are listed and not
read. Every citation shows its piece kind and file. Rewrite the assessment and requirement
prompts and the user-facing strings from "the CCTP of the work package" to "the contract
documents", the piece kind given with each candidate fragment. Record the order of precedence;
when a proposal cites two pieces whose passages differ, show it beside them, decide nothing.
Fabricated fixtures: a baseline of a CCTP, a CCAP stating an order of precedence and a DPGF, and
a project with a DPGF and drawings but no CCTP.
```

**Done when**: both fixture projects import with their reconciliation; a remark answered by a
DPGF row cites that row; `pnpm eval` does not regress against v2 on the fictional set; no prompt
or catalog string says the contract is only the CCTP (test).

## 42 — Change orders · Opus, `expert` review

```text
A change order is a piece of kind `change_order`: number, work packages, effective date, and a
status recorded by humans as inserted rows (`draft`, `submitted`, `accepted`, `refused`,
`withdrawn`), each with author, date and reason. Its text is split into fragments like any piece.
The baseline in force at a date is the baseline plus the change orders accepted with an effective
date on or before it (decision D1); citations of a change order are labelled with it.
A requirement version gains a cause: `reading` (the v2 behaviour) or `change_order` with the
change order's identifier; a `change_order` version cites a fragment of that change order, the
substring rule applying to it. When it is validated, the checks that used the earlier version
turn `to_revalidate` with cause `change_order`. The model may propose which validated requirements
a change order touches (one bounded call, citations checked); a human decides each one.
A human may link a remark flagged `potentially_out_of_scope` to the change order it led to.
No amount is stored (decision D3).
Ask the `expert` subagent for an adversarial review: a status written without a human action, a
change order of another project, a requirement amended by a refused change order, the "in force"
filter used where transaction time is required.
```

**Done when**: on fixtures, an accepted change order raising a flow turns the dependent check
`to_revalidate` with its cause, and the check read as of the earlier approval is unchanged; a
refused or withdrawn change order amends nothing (test); a version citing outside its change
order is refused by the database; the review is handled.

## 43 — Remark follow-up · Opus, E2E by `implementer`

```text
Per remark: work package (mapped column at import, or set by a human; the model may propose it
from the cited pieces), assignee among project members, due date (decision D5), and a follow-up
status recorded by humans as inserted rows: `open`, `answered`, `closed`, `reopened`, each with
author, date and source (review code, written acceptance, meeting minutes, free note). The tool
never writes a status; it shows its v1 signals beside the human status, and flags a disagreement
(a `closed` remark with a `raised_again` signal). Banned words (decision D4): `closed` and
`resolved` stay banned in tool-produced text; the label of the human status is the exception.
Export: work package, assignee, due date and status columns in the response sheet.
```

**Done when**: the E2E journey import → assign → set due dates → record statuses → export passes
in both languages; a status is never written without an authenticated user's action (database test);
the banned-word test covers the new screens.

## 44 — Interface register · Opus, `expert` review

```text
An interface item: subject, the work packages on each side, what each side provides, object or
location, due date, status recorded by humans as inserted rows (`to_agree`, `agreed`, `done`,
`disputed`), linked remarks and change orders, and citations into the pieces of each side. The
model may propose items from fragments that mention another work package (one bounded call per
fragment, same adapter and guards as step 20 of v2, citation checked); a human validates,
corrects or rejects each one. From validated items only, flag an item that no piece assigns to a
work package, or that pieces of two work packages both assign, citing both sides; a flag is a
question to settle, never a ruling. Screen: work packages in rows and columns, the count of items
in each cell opening its list.
Ask the `expert` subagent for an adversarial review: injected instructions in a fragment that
names another work package, an item citing a piece of another project.
```

**Done when**: on fabricated CCTPs of two work packages, the expected items are proposed and can
be validated; a planted gap and a planted overlap are flagged with both citations; a decoy
mention of another work package yields no validated item without a human action; the review is
handled.

## 45 — Steering view and alerts · Opus, `implementer`

```text
Per work package, deterministic counts, each opening the list it counts (rule of step 26 of v2):
open remarks, overdue, due within N days (N set per project), raised again, out-of-scope flags
with no change order, change orders by status, checks to revalidate, interface items open and
overdue. A project total is the sum of the lists, never a score. Alerts: one list in the
application, computed when read, each alert opening its item: overdue remark or interface,
remark raised again after `closed`, accepted change order touching a validated requirement,
out-of-scope flag older than N days with no change order. No e-mail, no push, no score, no
percentage of anything called compliance (invariant 1). Order of the indicators: decision D6.
```

**Done when**: every figure equals the count of the list it opens (test), per work package and
in total; each alert of the fixtures appears and disappears with its cause; the banned-word and
no-aggregate tests cover the new screens, in both languages.

## 46 — Demonstrator and MEASUREMENT-v3 · Opus, `verifier`

```text
One Playwright scenario on fabricated documents: a baseline of three pieces over two work
packages → a remark flagged potentially out of scope → linked to a change order → the change
order accepted → the requirement amended, the check to revalidate → an interface item proposed,
validated, then overdue → the steering view and the alerts show each of them → the audit chain
verifies. Write docs/MEASUREMENT-v3.md: what is shown on fabricated data, and what is not
measured on real documents. On the real sample, through `pnpm measure` only: counts of pieces by
kind, of remarks whose citation is not in a CCTP, of interface items proposed. Counts only.
```

**Done when**: the scenario passes; `pnpm check`, `pnpm test` and `pnpm e2e` pass; the
measurement document lists its own limits.

## 47 — Coordination view of every work package · Opus, `expert` review

```text
Second viewpoint (decision D2): the person coordinating every work package of a project. Same
tables as steps 40 to 46, no second model. The steering view and the alerts of step 45 list every
work package side by side; the interface register of step 44 becomes the full matrix, each cell
counting the items between two work packages and opening its list. Import of the pieces of every
work package, each with its work package. Who may read and act on which work package is a
project-membership question: decide it with the `expert` subagent before writing any policy
(per-work-package membership on top of the roles of step 24 of v2, deny by default), and say
what one contractor's account must never see of another's.
```

**Done when**: on fixtures of three work packages, the coordinator sees every count and every
interface cell, each equal to the list it opens (test); an account limited to one work package
reads nothing of the others (database test); the steps 40 to 46 scenario still passes; the
review is handled.

## Human inputs owed for v3

- Decisions D1 and D3 to D6 (D2 is decided).
- A real project's change orders and interface practice, described by a practitioner, to check
  the statuses and fields above before step 42 is built.
