# Build status, versions 0.5 to 1.2

State of each step of [ROADMAP.md](ROADMAP.md) up to 1.2, kept current by the build
([AUTONOMY-READINESS.md](AUTONOMY-READINESS.md), "Never fake a gate"). States: `to do`,
`in progress`, `built`, `built, gate pending` (with the gate), `done` (every "Done when" item
demonstrated). One branch and one pull request per release; a release is merged into `main` only
with the maintainer's OK.

| R | Step | State | Notes |
|---|---|---|---|
| — | Missing "Done when" criteria | done | Added to ROADMAP.md for R13, R20, R23, R24, R27, R28, R30, R32, R41 |
| R1 | Deployment on a shared server | built | Deployed 2026-12-04 on the shared server: selftest 15/15, demonstrator over HTTPS in both languages, port scan, audit anchor kept off the server. Loopback ports, reached by SSH tunnel; public TLS needs a domain |
| R1a | Model provider settings | built | Added by the maintainer, 2026-12-04. Any OpenAI-compatible API; key encrypted server-side, never sent to the browser |
| R2 | Second factor (TOTP) | built | TOTP mandatory, aal2 enforced in the database. Not yet demonstrated on the server |
| R3 | Rule amendments | built | Expert review handled; rules at version 2, `not_validated` labels come with R5a |
| R4 | Licence, CONTRIBUTING, SECURITY | built, gate pending | LICENSE, NOTICE, CONTRIBUTING, SECURITY, docs/LICENCES.md (the package without a licence removed by pinning unzipper 0.12.3). Gate: publishable check over the cleaned history, at publication, with the maintainer's OK |
| R5 | Measurement M0 | to do | Gate, human: before publication |
| R5a | Validation status and feedback | built | Expert review handled |
| R5b | Sampled audit | built | Expert review handled; sizes and guideline in evals/AUDIT.md |
| R6 | Schema with trades | built | Expert design and review handled: baseline and precedence digests, monotonic record time |
| R7 | Replies in the project manager's sheet | built | |
| R8 | Contract baseline import | built | With bulk intake of every contract piece and classification (maintainer, 2026-12-04); expert review handled |
| R8a | Source viewer | built | Added by the maintainer, 2026-12-04. Stored files readable by project members, as the rows are; to recheck with R11 |
| R9 | Search screen | built | |
| R10 | Document register | built | Lifecycle per index as described by the maintainer; expert review handled. Proposals by the model to sort the register not built |
| R11 | Access model | built | Gate passed 2026-12-04: expert review of the access model, two must-fix and six should-fix handled, two verification passes with probes, nothing left open. Parties (contractor, external design office), per-account work packages, set-form policies (shared development database, run alone: search on 50,000 fragments 0.4 to 0.8 s per account, 25,000 citations counted in 0.3 s by a full account and 2.7 s by a limited one), activation list before access, invitation links; D3: no project role for external accounts, which departs from ROADMAP R12 "producer role" with the same effect; maintainer correction 2026-12-04: a design office reads the client's returns and remarks on the deliverables it produces; D8 dropped, download links keep one hour; expert review handled (migration 20261207200400): revoking the last role ends access again, a design office reads only the remarks about its entry in its packages and a mixed return file not at all, locks on the writes that change what an external party reads |
| R12 | Design office deposits and remarks | built | Office view of its entries, deposits through its own functions (refused outside its entries, database test), our returns with remarks, its replies, thread proposals, rework package sent from "With the design office"; record_index_event hands returns to return_index (one return path for R12b); a new link is refused to an account that wrote anything; declared hours built with R13: the deposit form offers "hours spent on this index" only when the entry's latest order carries the clause and the office accepted it, the database refuses hours otherwise (AR050, database test), shown as "declared by the design office", no amount or rate in any column or catalog text (tests) |
| R12a | Linked documents and impacts | to do | Added by the maintainer, 2026-12-04 |
| R12b | Register of refusals | built | Added by the maintainer, 2026-12-04. Insert-only `refusal` and `refusal_withdrawal` (withdrawal by a new row, once), in the audit chain, written by functions only: return_index records the cause of a return in the same transaction (callers without a cause, R10's record_index_event, record `other` with their reason), refuse_remark records a remark not accepted only on a remark sorted `reply_only` by a person, and a remark with a refusal in force is not sorted to rework until it is withdrawn. Each row keeps the document code, index, work package and producing party as at its date (the contractor's party when no design office produces it). Earlier returns carried over with `other` and their reason (scratch-database test). A design office reads only the returns recorded while its party produced the entry, never remarks not accepted (database test, access matrix); it has the menu entry too. The list shows refusals in force; period filter on the UTC date. Counts per cause, party and document type left to R41 |
| R13 | Orders and input packages | built | Orders screen (our side) and "Your orders" on the office's view. An order goes to one design office: entries it produces, each with a due date entered by a person (source `manual`, test), instructions, formats (DWG only with its PDF export with a text layer), an input package of pieces the party already reads, frozen with name, kind and SHA-256 (digests equal the stored bytes, test; nothing is shared by sending). The office acknowledges once and accepts or refuses the declared-hours clause. A person records a new revision of a piece (same kind, already imported; `piece_revision`, linear chain); every order holding the earlier piece shows "inputs changed since the order: <piece>" on both sides, nothing resent; accepted change orders join with R35. Invitation by copied link (R31 brings the e-mail). Readers: full internal accounts and the order's party; a limited internal account reads no order; another party reads nothing (database test, R11 matrix). Insert-only, audited, `require_aal2` first, `second_factor` policy, project access lock. E2E journey party → invite (link copied) → order with package → acknowledgement → revised piece → alert on both sides, en and fr |
| R14 | Traced questions | to do | |
| R15 | Execution documents by phase | built | Execution documents filed under a register entry and a recorded index (calculation notes through R19's reader, datasheets and method statements as pieces, drawings read only around their annotations), every remark and reply of a return as a `review` fragment, site minutes with the meeting number and the meeting date a person confirms (none: counted for no date; the import date stays the recording date). Scanned PDFs refused. Search screen shows each hit's phase, code, index and date; at a date, minutes count from their meeting date only. Database guard (AR040): assessments' citations, requirements, requirement scans and the precedence clause take only `contract` or `change_order` fragments; R35 adds the same trigger on its change orders, which have no table yet. External parties read none of the new sources (R11, docs/DEPLOY.md). No new table. The minutes form links no work package (minutes common to the contractor); the language of comment sources stays the default `french` |
| R16 | Pieces in English | built | Per-document `french`/`english` full-text configuration, detected at import by stop words, corrected by an administrator or change manager (audited); the assistant (R43) is not built yet |
| R17 | Standards imported per deployment | built, expert review handled | Regulations and standards as pieces of phase `reference` (kinds `regulation`, `mandatory_standard`, `voluntary_standard`), `.md` and native-text PDF split by clause, scanned PDF refused; `reference_only` by default (a standard keeps reference, dates and clause numbers; the database refuses its fragments and file), `licensed_text` and the model switch refused without a covering licence declaration, both audited; requirements typed from a clause and checked like any other; one rule (`mayReachModel`) in both prompt builders, standards never indexed nor cited by an assessment; external reading only when allowed and shared; guard: `standards/` local-only, database files listed, 12-word fingerprints. Not built: the edition proposal (excluded by ROADMAP), the CSV of references and typed values, correcting a text's reference or dates after import, deleting stored files after a switch back. Expert review handled (migration `20261212100300`): `decide_requirement` gets back R11's scope check; exports and screens withhold a passage whose fragment is not read (fail closed, fragments fetched by id); a standard's stored file is read only in `licensed_text` (storage policy and viewer), external reading needs a covering declaration in every mode; `fragment_held` refuses (AR070) a requirement version or check value citing a standard not held; a requirement version stays on its own document; bulk intake sets aside files that open with a standard's reference; the settings are re-read before each model call on a standard; an import uploads only after the database accepts it; the guard folds NFKD, joins hyphenated line breaks and says when it has no fingerprints; declaration and settings rows carry a content digest |
| R18 | Precedence, contract side | to do | |
| R19 | Calculation-note inventory | to do | |
| R20 | Generic rule kinds | built | Engine and Lean ([RULES-HVAC.md](RULES-HVAC.md)); checks set up on screen with list inputs, labels and required classes (PR 18), adversarial review of the fire safety boundary handled. Not done: "not checked by the engine" for kind 5 items of a note (needs the R19 inventory) |
| R21 | Equipment tags on drawings | to do | |
| R22 | Datasheet compared with the contract | to do | |
| R22a | Suggested links between documents | to do | Added by the maintainer, 2026-12-04 |
| R22b | Equipment list | to do | Added by the maintainer, 2026-12-04 |
| R23 | CVCD dictionary | in progress | Units and dimensions in the engine and Lean; quantity kinds and input labels in both catalogs (PR 18); templates, deliverables and inventory hints per trade to do |
| R24 | Ventilation rules | built | Checks on screen and in the export (PR 18), satisfied and violated proved by Lean through the database. Not done: inputs proposed by the R19 inventory |
| R25 | Pressure drops and fan duty | built | Checks on screen (PR 18). Linear loss per metre taken from the note (Colebrook not recomputed) |
| R26 | Acoustics | not built | Left out by the maintainer, 2026-12-04 |
| R27 | Smoke control | in progress | Five smoke control rules, fire safety subjects: possible gaps only, statement on the checks screen and in the export (PR 18). To do: reconciliation of zones, fans and devices (needs the R19 inventory and R21) |
| R28 | CVCD datasheets | to do | |
| R29 | Heat losses and loads, water flows and pipe velocities | built | Checks on screen (PR 18); pipe velocity version 3 (minimum) in the catalog |
| R30 | Measurement M-CVCD | to do | Gate, human: real notes and a reviewer |
| R31 | Invitation and reset e-mails | to do | No SMTP given: copy-link invitations |
| R32 | Guided first project, user test | to do | Gate, human: user test before publication |
| R33 | Installation in one command | to do | |
| R34 | Demonstrator and MEASUREMENT-v3 | to do | |
| R35 | Change orders, baseline at a date | to do | |
| R36 | Precedence, change-order side | to do | |
| R37 | Remark follow-up | to do | |
| R37a | Remarks across indices | to do | Added by the maintainer, 2026-12-04 |
| R37b | Recurring remarks and checklist | to do | Added by the maintainer, 2026-12-04 |
| R38 | Interface register | to do | |
| R39 | Ranking criteria 2 and 3 | to do | |
| R40 | Calibration of durations | to do | |
| R41 | Steering view and alerts | to do | |
| R42 | Daily digest | to do | |
| R43 | Assistant | to do | Bench designed by `expert` and frozen before any code: evals/ASSISTANT.md, 128 questions on a fabricated project, aligned on the R43 design decisions; oracle and mutants pass, no model run. Input: model budget (5 EUR cap) |
| R44 | Coordination view | to do | |
| R45 | DOE index | to do | |
| R46 | My deadlines | to do | |
| R47 | Library of validated replies | to do | |
| R48 | Steering demonstrator | to do | |

## Model spend

Hard cap set by the maintainer: 5 EUR prepaid on OpenRouter for real model calls during the build
(2026-12-04; the first provider refused applications other than coding agents). Development uses
free models on fabricated data only. Tests and benches
use the simulated model unless a step needs real calls; every real run is logged here with its
call count.

| Date | Step | Calls | Note |
|---|---|---|---|
| 2026-12-05 | Model bench (evals/MODELS.md) | 520 | OpenRouter, zero data retention, fabricated inputs only; 0.44 USD |
