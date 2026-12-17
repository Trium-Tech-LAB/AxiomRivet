# Roadmap by trade

**Status: approved in full** by the maintainer: up to version 1.2 (steps R1 to R48) on
2026-12-04, version 1.3 (steps R49 to R56) on 2026-12-06, and versions 1.4 to 1.6 (steps R57 to
R78) on 2026-12-07, with every calculation of every trade, including the ones deferred or left
out before (section "Every calculation" below). Version 1.7 (R79 to R85, section "Contract
baseline review") was approved on 2026-12-08, R82 included, and version 1.8 (R86 to R93, section
"Tender file") the same day, without amounts. Version 1.9 (R94 to R105, section "Daily
exchanges") was approved on 2026-12-09, and so were the calculation models after the 1.7 audit
(R106 to R114). Version 1.11 (R115 to R124, section "Reverse questions and the code-mode API")
was approved on 2026-12-11 and version 1.12 (R125 to R136, section "Bulk upload through the
screen and the API") on 2026-12-12. Version 1.13 (R137 and R138, section "Tender pieces and
design office deposits through the API") was asked for on 2026-12-14, step R139 (section
"Reference texts in the vector index") on 2026-12-16, and steps R140 and R141 (section
"Validated memory of the job") and R142 (section "Passages proposed for a design office
deliverable") the same day, and step R143 (section "Documents added by the design office,
read on arrival") the same day too. This document
reorders and extends [PLAN-v3.md](PLAN-v3.md) and changes no decision D1 to D12. A step's text
is the step of [PLAN-v2.md](PLAN-v2.md) or [PLAN-v3.md](PLAN-v3.md) it comes from (correspondence
table at the end), amended by what this document says; a new step is specified here.

The maintainer asked (2026-12-04) for the most functions possible, delivered trade by trade in
this order: HVAC with smoke control first (ventilation and smoke extraction), then electrical
power (French *courants forts*, CFO), then low-current systems (*courants faibles*, CFA), then
sprinkler systems, then piping. This roadmap reconciles that order with a review of the plan
made the same day, whose findings it fixes:

- the stop criterion of [PRD.md](PRD.md) was never met nor replaced, and no step of v3 measures
  quality on real documents: measurement gates are added (M0, then one per trade);
- the first public release, as accepted, carried no step of the external design office, which
  is the project's core purpose (decision D11): 1.0 now ships the verification spine and the
  first trade, and the repository is published after 1.2; the twelve releases are listed under "Releases";
- several dependencies were not declared (41 on 48 and 49, 57 on 42 and 46, 58 on 45, 49 and 51,
  59 on 50 and 51, 67 on 45): every dependency is now in the table, and the steps that hid one
  are split;
- steps 56 and 57 each designed work-package access: one access model is designed once;
- step numbers did not follow the build order (57 to 61 built after 41, 32 to 39 unused):
  steps are renumbered R1, R2... in build order, with the PLAN-v3 step each comes from.

Every step of PLAN-v3 is kept; none is dropped. The correspondence is at the end.

## Principles

1. **A common core, built once.** Parties and scoped accounts, orders, calculation-note
   inventory, generic rule kinds, contract baseline and standards import, document register,
   search, then steering and the assistant. No trade package re-implements any of it.
2. **Trade packages, in the maintainer's order.** Each package has the same parts:
   - a dictionary: quantity kinds and units for the engine, requirement templates (what a
     requirement of the trade usually states, never its value), the deliverables usually
     expected (templates for the document register), and the calculations a note of the trade
     usually states (hints for the inventory of R19);
   - rules: the generic kinds of R20 applied to the trade, plus formulas of the trade, each with
     its Lean feasibility (table below);
   - the datasheet comparison (R22) and the equipment tags (R21) applied to the trade's
     equipment;
   - a practitioner of **that** trade, who reviews each rule on its feedback and sampled audit
     and moves it to `validated` (continuous improvement, below);
   - a measurement on real notes of that trade (counts only, `pnpm measure`).
3. **No normative value in the repository.** Thresholds, coefficients and tables come from the
   texts each deployment imports (R17) or from the contract, validated by a human. The texts
   named below are references, never content; a reference must be confirmed by the trade's
   practitioner before a rule relies on it.
4. **Measure, then keep measuring.** M0, the measurement of the existing tool on a real closed
   project, was waived by the maintainer (2026-12-04), so the time saved is stated as not
   measured; each trade ends with its first sampled audit. A rule not yet validated
   by a practitioner ships labelled "not validated, indicative result", and its feedback and
   audits drive its fixes (continuous improvement, below).
5. **Lean where it can be written.** A rule whose inequality can be written in rationals (sums,
   products, cross-multiplication, squares, common powers) gets a Lean template and the
   assurance `formal_proof`. A logarithm, an exponential or a non-integer exponent cannot be
   proved without mathlib: such a rule follows the gate of step 61 (assurance `calculation`
   only, once the `expert` subagent shows no Lean form exists and the maintainer accepts).

## Fire safety: what the tool must never claim

Smoke control (R27), fire detection and the fire safety system (R61) and sprinkler systems (R64
to R70) are life-safety systems. The tool compares values a note states with requirements a
human validated, and lists gaps and inconsistencies with their sources. It must never state or
suggest that:

- a smoke control, fire detection or sprinkler installation is safe, sufficient, approved or
  compliant (invariant 1 already bans the verdict words; this extends to any wording with the
  same meaning, such as "OK", "valid" or a green colour on a whole system);
- the absence of a flag means the absence of a problem: the tool checks only the requirements it
  was given and the rules a plan step names, so a missing requirement is never flagged;
- it replaces the designer's responsibility, the technical inspector (*contrôleur technique*),
  the fire safety system coordinator (*coordonnateur SSI*), the safety commission (*commission de
  sécurité*), the insurer's or certifier's approval, or the acceptance tests and measurements on
  site (*essais de réception*);
- it verifies a fire-resistance or classification test report: it compares a stated class with
  a required one, nothing more;
- it models fire or smoke behaviour (no fire safety engineering, no CFD).

Every screen of those packages carries a one-line statement from the catalogs, with the full
statement one action away (help); every export of their checks repeats it in full (maintainer,
2026-12-04). The one line passes the banned-words list, for example "Écarts possibles
seulement, jamais un avis de sécurité." / "Possible gaps only, never a safety opinion."
Until a competent fire safety person has validated a rule of these packages, it shows only
possible gaps and never a result that finds none (continuous
improvement, below), whatever the result of the bench.

## Continuous improvement (maintainer, 2026-12-04)

The maintainer chose continuous improvement over blocking validations: a practitioner's review
no longer keeps a rule or a model-based feature away from users. Each ships with a visible
validation status; users report problems on each result; the reports drive fixes as they come;
a competent person reviews later, on the reports and on a sampled audit, and only that review
moves a rule to `validated`. Smoke control and every fire safety rule are the exception below.
R5a and R5b build this first, so that every later step uses it. This amends every place in
PLAN-v2 (step 31), PLAN-v3 (steps 61 and 63) and the PRD (out of scope, item 3) that holds a
rule or a comparison back until a practitioner's validation.

**Statuses.** Each rule version and each model-based feature (assessment and requirement
proposals, calculation-note inventory, datasheet comparison, interface proposals, the
assistant, calibrated durations) has a status recorded as inserted rows: `not_validated` (the
default), `validated`, `withdrawn`. A result from anything `not_validated` carries, on screen and
in every export, the label "Rule not validated: indicative result" (French catalog: "Règle non
validée : résultat indicatif") next to its assurance level. `validated` is written only by an
authenticated person holding the validator role, with their name, the scope reviewed and the
basis (feedback reviewed, audit results); the tool records who declared the validation, it
cannot check that person's competence.

**Fire safety exception.** While a smoke control rule (R27), or any later fire safety rule, is
not validated by a competent fire safety person, it shows only possible gaps ("possible gap,
rule not validated"); a result that finds no gap is never displayed as satisfied, it is counted
as "not shown: fire safety rule not validated". The statements of the section above stay on
every screen and export. Feedback volume never validates a fire safety rule.

**Feedback.** Every result (a check, a proposal, an assistant answer, a datasheet pair, a
calibrated date) has a button with three choices, `wrong`, `missed` and `unclear`, and an
optional comment; every screen has a bug button (screen, action, comment, version). Feedback is
stored in the deployment's own database, insert-only, readable by the project's administrators
and the operator; nothing is sent anywhere (no telemetry). Each confirmed report becomes a
fabricated regression test. A report may hold client content in its comment, so feedback leaves
a deployment only as counts and categories by default, and a comment only after an
administrator has reviewed it; no issue or commit quotes a real document.

**What feedback cannot catch.** Said on the help screens and in every MEASUREMENT document:

- **silent misses**: a gap that a rule or the model did not flag is seen by nobody, so nobody
  reports it; feedback measures false alarms far better than misses;
- **automation bias**: an indicative result still steers people, and a result nobody reported
  is not a correct result;
- **uneven reporting**: few people report, and those who do are not a sample;
- **no validation by silence**: "no complaint" never moves a rule to `validated`;
- **fire safety**: no amount of feedback lets the tool promise anything about a life-safety
  system.

**Sampled audit.** Because of the first point, feedback is paired with a periodic audit (R5b):
at each release, and at least once a quarter on a deployment in use, a random sample of results
of each enabled rule and feature, including the results that found no gap and the assistant's
"not found", is reviewed by a competent person, who marks each item agreed, wrong or missed.
The audit estimates the miss rate with its interval; it is the only source of that figure.
Benches on fabricated documents with planted errors keep running in CI against regressions.

**Each human gate of R1 to R48, reviewed:**

| Gate | Before | Now | Why |
|---|---|---|---|
| Practitioner validation of R3, R20, R24 to R26, R29 | Rule disabled until validated | **Continuous**: shipped `not_validated`, feedback, audit, then `validated` by a practitioner | A wrong result is visible and reportable; the label and the audit cover the rest |
| Maintainer's acceptance of `calculation` assurance (R25, R26) | Rule held back | **Continuous**: shipped with assurance `calculation` shown; acceptance recorded later | The assurance level is on every result |
| Smoke control validation (R27) | Disabled until a fire safety practitioner validates | **Partly continuous**: shipped showing only possible gaps; `validated` only after a competent person's review | Life safety: no positive statement without that review |
| Practitioner sample of datasheet comparisons (R22, R28) | Nothing shown before the sample | **Continuous**, once the automatic bench with planted gaps passes; the sample becomes part of the audit | The bench needs no person; field misses go to the audit |
| M-CVCD (R30) | Blocks 0.9 | **Continuous**: becomes the first sampled audit of the CVCD rules, recorded when done | It is a sample review either way |
| M0 (R5) | Blocks R8 onwards | **Waived** by the maintainer (2026-12-04), for the build and for publication. Feedback cannot replace it (nothing compares with the work done without the tool), so the time saved stays unmeasured and every public text says so | Building and publishing on an unmeasured core value is a risk the maintainer accepts; claiming it is not |
| User test (R32) | Blocks 1.0 | **Stays a gate for publication**, after 1.2; after it, continuous through the bug button and the time per review read from the timestamps already recorded in the deployment | People who give up do not report |
| D8 answer and defaults K, M (R40) | Input before building | **Continuous**: ships with the proposed durations and K = 10, M = 5; human overrides and `wrong` reports correct it | Calibration already corrects itself by design |
| Assistant bench (R43) | Before anything is shown | **Stays, automatic**: the bench runs in CI without a person; real use is then continuous | No wrong citation shown as valid is enforced by the server (invariant 2) |
| Real document practice (R10) | Input before building | **Continuous**: built on fabricated fixtures, code mapping per project, adjusted from reports | Each project maps its own codes anyway |
| Access model (R11), invariants 1, 2 and 7 | `expert` review and server checks | **Stay gates**, automatic | A leak found by a report is already a breach |
| Merges, history rewrite, visibility, licence declaration (R17) | Maintainer or operator | **Stay human** | Decisions and legal acts, not quality questions |

## Releases

The 88 steps below (R1 to R78, with R1a, R5a, R5b, R8a, R12a, R12b, R22a, R22b, R37a and R37b) ship in twelve releases; the versions approved later are added at the end of the table. Every step belongs to exactly one release. Every
release up to 1.2 runs on the maintainer's own deployment while the repository stays private;
1.0 is the first release ready for everyday use there. The repository is published only after
1.2 (maintainer, 2026-12-04), at the milestone "Publication" below, which adds no step.
Each release is tagged with notes and a database migration that keeps the data of the previous
release readable (R33 sets up the release process; before it, each release documents its
upgrade by hand). A release ships only when its steps meet their "Done when" criteria and its
gate, if it has one, has run.

| Release | Name | Steps | Gate to ship |
|---|---|---|---|
| 0.5 | Shared server | R1 to R5b | — (M0 waived) |
| 0.6 | Contract baseline | R6 to R10, with R8a | — |
| 0.7 | External design office | R11 to R16 | `expert` review of the access model |
| 0.8 | Calculation checks | R17 to R22 | automatic benches pass; rules ship `not_validated` |
| 0.9 | HVAC and smoke control | R23 to R30 | smoke control shows possible gaps only until validated |
| 1.0 | Ready for use (internal) | R31 to R34 | clean install from one command; the demonstration passes |
| 1.1 | Steering | R35 to R42 | — |
| 1.2 | Assistant and coordination | R43 to R48 | assistant bench |
| Publication | Public repository, research preview | none (after 1.2) | M0 not done, stated as such (waived); user test on a real cycle; cleaned history in a new public repository; licence report current; "research preview" shown in README, app and release notes |
| 1.3 | Electrical power (CFO) | R49 to R56 | M-CFO |
| 1.4 | Every calculation of CVCD, and low-current systems (CFA) | R19a, R25a, R25b, R26, R29a, R57 to R63 | M-CFA |
| 1.5 | Sprinkler systems | R64 to R70 | M-sprinkler |
| 1.6 | Piping | R71 to R78 | M-piping |
| 1.7 | Contract baseline review | R79 to R85 | M-baseline |
| 1.8 | Tender file | R86 to R93 | M-tender |
| 1.9 | Daily exchanges | R94 to R105 | — (no rule added; R100 and R101 ship `not_validated`) |
| After the 1.7 audit | Calculation models | R106 to R114 | rules ship `not_validated`; R111 shows possible gaps only until validated |
| 1.11 | Reverse questions and the code-mode API | R115 to R124 | M-retrieval (R118) before any arm becomes the default (overridden for two arms by the maintainer, 2026-12-12); M-api (R124) |
| 1.12 | Bulk upload through the screen and the API, learning to classify | R125 to R136 | M-upload (R130), M-classification (R135) |
| 1.13 | Tender pieces and design office deposits through the API | R137, R138 | — (no rule, no model call) |
| 1.13 | Reference texts in the vector index | R139 | — (no rule, no model call) |
| 1.14 | Validated memory of the job | R140, R141 | — (no rule; R141's proposal ships `not_validated`) |
| 1.15 | Passages proposed for a design office deliverable | R142 | M-pairing (R142), waived before activation by the maintainer, pending |
| 1.15 | Documents added by the design office, read on arrival | R143 | `expert` review of the external writes; analyses ship `not_validated` |
| 1.15 | Fewer roles | — | `expert` review of the change |
| 1.15 | Simple interface ([UI-SIMPLE.md](UI-SIMPLE.md)) | — | user test not run |

### 0.5 — Shared server (R1 to R5b)

**Goal**: the tool as it exists today, used by a team on one secured server, and a first
answer to "does it save time on a real project?".
**Features**: the whole tool on a Linux server over HTTPS, accounts invited by an administrator,
second factor at sign-in, backups and restore, audit anchors kept off the server; a tolerance
on each requirement, minimum velocities, sound levels in dB(A), numbers written with spaces;
Apache-2.0 licence, contribution and security files (M0 waived); a validation status on every rule and model-based feature, "not validated, indicative
result" labels, a feedback button on every result and a bug button on every screen, and the
sampled audit.
**Human gates**: a VPS with SSH access and a domain name. The copyright holder is
`Barbonymous` (maintainer, 2026-12-04).
**User gain**: several people work on the same projects from their browser, safely; every
problem a user sees can be reported in one click and feeds the next fix.

### 0.6 — Contract baseline (R6 to R10)

**Goal**: the tool works from every signed piece, not only the CCTP, and answers in the
project manager's own format.
**Features**: work packages with their trade; every contract piece imported with its kind and
date (CCTP, CCAP, DPGF row by row, drawings listed, technical notes, schedules); replies written
straight into the project manager's own review sheet, every other cell untouched; a search
screen over the project's pieces, filtered by work package, kind and date, each hit opening the
source at its page or row; the register of documents to produce, with to do, in progress,
validated and late, the client's review codes mapped once per project, each return's remarks
sorted at intake into "reply only" or "rework", and the list of documents to do ranked with
the reason shown (most rework first among equals); a return imported in two to three minutes
once its mapping is saved.
**Human gates**: a real project's document list and review codes, described by a practitioner.
**User gain**: no more copying replies into the client's sheet by hand; any clause found in
seconds; one list of what remains to be sent.

### 0.7 — External design office (R11 to R16)

**Goal**: commission an external design office, follow its work and exchange with it in the
tool, each side seeing only what it should.
**Features**: parties (the contractor and each design office) with accounts limited to their
work packages and their own documents; the design office deposits its revisions, the
contractor sends remarks back and follows the replies; orders with a frozen package of input
pieces, acknowledged by the design office, with an alert when an input changes; questions and
answers traced between parties; the documents linked to each deliverable, flagged when a new
index or a remark may affect them; every refusal (an index of the design office returned, a remark of the
project manager not accepted) kept with its cause, listed and exported to Excel; execution documents, review returns and site meeting minutes
indexed and searchable by phase; pieces in English.
**Human gates**: the `expert` review of the access model before it ships.
**User gain**: what was asked of the design office, with which inputs, when, and what it
answered, all in one place; the design office never sees the contract terms or the client's
exchanges.

### 0.8 — Calculation checks (R17 to R22)

**Goal**: every calculation note, internal or external, gets an inventory and a check or a
human review for each calculation it states.
**Features**: regulations and standards imported per deployment (references and typed values
by default, full text only under the operator's recorded licence); which value applies between
a regulation, a standard and the contract, shown with its sources; the inventory of each note
(PDF, Word, Excel), each calculation checked by the engine and proved by Lean where possible,
or marked "not checked by the engine" and reviewed by a person; generic rules for ratios,
balances, recomputed results and class comparisons; equipment tags read on drawings and
reconciled with schedules; a datasheet compared with the contract before it is sent; links
between documents suggested from shared tags, values and references; an equipment list linked to
its datasheets, with clickable tags on schematics and drawings.
**Human gates**: the deployer's own texts. Rule kinds and datasheet comparisons ship
`not_validated` once their automatic benches pass; a practitioner reviews them later on
feedback and audit. The drawing-tag reading is measured on real drawings.
**User gain**: no calculation note leaves internal checking with an unexamined item;
transcription and arithmetic errors caught before the client sees them.

### 0.9 — HVAC and smoke control (R23 to R30)

**Goal**: the first complete trade: ventilation and smoke control checked end to end.
**Features**: the HVAC dictionary (units, typical requirements, typical deliverables,
calculations a note usually states); air flows against requirements, network balances,
velocities, recomputed results, balancing reports against design flows; supply and extract
balance per zone with its required over- or under-pressure; coil and heat exchanger power and
heat recovery efficiency; pressure drops and fan duty; smoke control per zone (extraction and make-up flows, velocities at openings,
pressure differentials, classes of fans and dampers, reconciliation of zones, fans and devices
between note, schedules and drawings); datasheets of air handling units, fans and dampers; heat
losses and gains against installed power per room, water flows and pipe velocities; the
measurement on real HVAC notes. No acoustics (maintainer, 2026-12-04).
**Human gates**: none blocks the release: HVAC rules ship `not_validated`, smoke control shows
possible gaps only until a competent fire safety person validates it. Real HVAC notes and a
practitioner for the first sampled audit (R30). Every threshold comes from the contract
baseline or from the deployer's imported standards (R17), validated by a human, never from the
code.
**User gain**: an HVAC calculation note, from the design office or in-house, checked rule by
rule, with the limits of the check stated on every fire safety screen.

### 1.0 — Ready for use, internal (R31 to R34)

**Goal**: anyone can install the tool, learn it and use it without help, first on the
maintainer's own server; the repository stays private until "Publication".
**Features**: invitation and password reset by e-mail through the operator's server; a guided
first project and plain site wording on every screen; installation in one command with a
fabricated HVAC demonstration project and a status page; the "research preview" label on every
screen (R33); the end-to-end demonstration and MEASUREMENT-v3.
**Human gates**: the operator's SMTP server. The user test of R32 may run on 1.0 as soon as
two or three site users are available; it gates publication, not 1.0.
**User gain**: the maintainer's team uses a complete HVAC and smoke control tool every day;
the guided first project and the one-command install are ready for other organisations.

### 1.1 — Steering (R35 to R42)

**Goal**: follow the works: what changed in the contract, what is late, what is waiting on whom.
**Features**: change orders with their status and the contract read as it stood at any date;
which value applies now also after change orders, with the applicable edition of each standard;
remark follow-up with assignee, due date and status recorded by a person; remarks followed
across indices (new remarks on unchanged passages, remarks raised again after the design office
reworked them) and recurring remarks turned into a checklist; the design office's declared hours
as a trend; the interface
register between work packages and trades; the document ranking completed with what blocks
others and the latest date to send; review delays and reply times calibrated on the project's
own history; the steering view per work package with alerts and the design office's check
coverage; a daily e-mail digest of counts and links, with no document content.
**Human gates**: the answers to D8 (which durations calibrate themselves).
**User gain**: one screen per work package says what is late, what is next and what to chase;
dates follow how the project actually runs.

### 1.2 — Assistant and coordination (R43 to R48)

**Goal**: ask the project anything and get cited answers; see every work package at once.
**Features**: the question-and-answer assistant, every sentence citing a checked passage with
its phase, piece and date, "not found" when nothing answers; the coordination view across every
work package; the index of the as-built file; one person's deadlines across all their projects;
a library of validated replies to reuse; the steering demonstration.
**Human gates**: the assistant's bench, designed before any code.
**User gain**: answers in seconds with their source; the as-built file indexed as documents are
validated; a manager sees all projects in one list.

### Publication — after 1.2 (no new step)

**Goal**: open the repository to everyone, once what it claims is measured.
**Conditions**: M0 was waived by the maintainer (2026-12-04): the release notes, the README and
`docs/MEASUREMENT-v3.md` state that the time the tool saves has not been measured on a real
project, and give no figure for it; the user test of R32 done on real cycles; the licence report of R4 current;
the publishable check passing on every commit. The history is cleaned (personal e-mail
addresses replaced by the GitHub no-reply address) and published into a **new** public
repository, leaving this one untouched (maintainer, 2026-12-04). Only the maintainer creates
that repository and pushes to it (`CLAUDE.md`); the build prepares the cleaned copy and its
checks, with his explicit OK.
**Label**: once public, the tool is a **research preview** (maintainer, 2026-12-04). "Research
preview" appears in the README, in the application on every screen (a banner or footer, from
the catalogs, in every locale) and in the release notes. It adds to the "not validated,
indicative result" labels and the fire safety statements, never replaces them, and changes no
gate: the user test and every invariant still apply. The label in the application is built
by R33, in 1.0, and shown from then on: publication changes nothing in the application.
**Done when** (R33): every screen, the sign-in screen included, shows "research preview" from
the catalogs in both languages, and no layout hides it (E2E).
**User gain**: any organisation can install the tool, read its measured limits, and
contribute.

### 1.3 — Electrical power (R49 to R56)

**Goal**: the second trade: CFO notes checked like HVAC notes.
**Features**: power balance; cable sizing from the deployer's imported tables; voltage drops;
short-circuit currents against breaking capacities (discrimination listed for human review);
lighting and emergency lighting values and inventory; electrical datasheets; the measurement on
real CFO notes.
**Human gates**: an electrical practitioner; real CFO notes; the deployer's licensed tables.
**User gain**: electrical notes from a design office checked rule by rule before they are sent.

### 1.4 — Low-current systems (R57 to R63)

**Goal**: the third trade: CFA notes, and fire detection reconciled with smoke control.
**Features**: power budgets of PoE switches and power supplies; battery autonomy; link lengths
and loop capacities; the fire safety system's correspondence table reconciled with the smoke
zones and devices of 0.9 and the drawings; low-current datasheets; the measurement on real CFA
notes.
**Human gates**: a low-current practitioner and a fire safety practitioner; real CFA notes.
**User gain**: mismatches between the fire safety system and smoke control found before
commissioning, each with both sources.

### 1.5 — Sprinkler systems (R64 to R70)

**Goal**: the fourth trade: sprinkler hydraulic notes checked.
**Features**: design area, density and head discharge; hydraulic losses (bounded by the
engine, `calculation` assurance); water supply and storage; heads and valve sets reconciled
with drawings; sprinkler datasheets; the measurement on real sprinkler notes.
**Human gates**: a sprinkler practitioner; the deployer's licensed rule book; real notes.
**User gain**: a sprinkler note's arithmetic and consistency checked, its limits stated, never
an approval.

### 1.6 — Piping (R71 to R78)

**Goal**: the fifth trade: water networks checked.
**Features**: water velocities and transported power; pressure drops and pump duty; expansion
vessels; domestic water simultaneity; gravity drainage; insulation thickness; piping datasheets
and the measurement on real piping notes.
**Human gates**: a piping practitioner; real piping notes.
**User gain**: every trade the maintainer named is covered by the same checks.

A trade release may start before the previous one ships when its practitioner is available, but
releases ship in this order, each after its own measurement.

## Build order

| R | Step | From | Depends on | Human input or blocker |
|---|---|---|---|---|
| **Phase 0** | **Prerequisites and the first measurement** | | | |
| R1 | Deployment on a shared server | v2 29 | — | VPS, SSH key, domain name |
| R1a | Model provider settings | new | — | — |
| R2 | Second factor (TOTP) | v2 30 | R1 | — |
| R3 | Rule amendments: tolerance, minimum velocity, dB(A), digit grouping | v2 31 | — | ships `not_validated`; practitioner review later |
| R4 | Licence, CONTRIBUTING, SECURITY | 55 | — | copyright holder `Barbonymous` (given): LICENSE and NOTICE read "Copyright 2026 Barbonymous"; before any public push |
| R5 | Measurement M0 on a real closed project | new | — (the tool as on `main`) | waived by the maintainer, 2026-12-04 (build and publication) |
| R5a | Validation status, indicative results and feedback | new | — | — |
| R5b | Sampled audit of results | new | R5a | a competent reviewer at each audit |
| **Phase 1** | **Core A: verification and the external design office** | | | |
| R6 | Schema: work packages with their trade, piece kinds, effective dates | 40, trade added | — | a real project's practice described (pieces, codes) |
| R7 | Replies written into the project manager's review sheet | 43 | R6 | — |
| R8 | Contract baseline import (every piece kind, DPGF, bulk intake with classification) and wording | 42, first half, extended | R6 | — |
| R9 | Search screen | 42, second half | R8 | — |
| R8a | Source viewer | new | R8 | — |
| R10 | Document register: statuses, code mapping, remarks sorted into reply or rework, ranking criteria 1, 4 and 5 | 41, first half, extended | R6 | a real document list and review codes |
| R11 | One access model: parties and work-package scopes | 57, and the policy design of 56 | R6, R10; its tests cover R9 | — |
| R12 | The design office's own revisions, and the contractor's remarks back to it | new | R11 | — |
| R12a | Linked documents and their impacts | new | R10, R12 | — |
| R12b | Register of refusals: design office indices and project manager remarks | new | R10, R12 | — |
| R13 | Orders and input packages | 58 | R10, R11 | — |
| R14 | Traced questions between parties | 59 | R13 | — |
| R15 | Execution documents, review returns and site minutes, indexed by phase | 44 | R9, R10 | — |
| R16 | Pieces in English | 62 | R8 | — |
| R17 | Regulations and standards imported per deployment | 67, without the edition proposal | R8 | the deployer's own texts |
| R18 | Precedence between regulation, standard and contract (contract side as signed) | 68, first half | R17 | — |
| R19 | Calculation-note inventory and systematic checks | 60 | R3, R11, R15 | — |
| R20 | Generic rule kinds: ratios, balances, recomputed results, classification match | 61 items 2 to 4, and new | R19 | practitioner per rule |
| R21 | Equipment tags on drawings | 73 | R10, R15, R19 | `CLAUDE.md` scope change; feasibility (see R21) |
| R22 | Datasheet compared with the contract | 63 | R15, R16, R20 | bench first; practitioner sample |
| R22a | Suggested links between documents | new | R12a, R19, R21 | bench first |
| R22b | Equipment list linked to datasheets and drawings | new | R8a, R12a, R21, R22 | — |
| **Phase 2** | **Trade package 1: HVAC and smoke control (CVCD)** | | | |
| R23 | CVCD dictionary | new | R10, R20 | HVAC practitioner |
| R24 | Ventilation rules | 61 applied, and new | R23 | HVAC practitioner |
| R25 | Pressure drops and fan duty | 70 | R24 | Colebrook gate |
| R26 | Acoustics: left out on 2026-12-04, built from 1.4 (maintainer, 2026-12-07) | 72 | R24, R25b | — |
| R27 | Smoke control | new | R18, R21, R23 | fire safety practitioner |
| R28 | CVCD datasheets | 63 applied | R22, R23 | — |
| R29 | Heat losses and loads, water flows and pipe velocities | 71 | R24 | — |
| R30 | Measurement M-CVCD on real notes | new | R24 to R29 | real CVCD notes, practitioner |
| **Phase 3** | **Ready for use, internal (1.0)** | | | |
| R31 | E-mails: invitation and password reset | 51 items 1 and 2 | R1 | the operator's SMTP |
| R32 | Guided first project; test with site users on a real cycle | 52, changed | R7, R19, R24 | two or three site users |
| R33 | Installation in one command (or ready images), with a CVCD demonstration project: Supabase, the engine, Lean without mathlib, Qdrant and its model, all required; hybrid search off by default | 53 | R1 | — |
| R34 | Demonstrator and MEASUREMENT-v3, verification scenario | 54, first half | R31, R32, R33 | — |
| **Phase 4** | **Core B: steering and the assistant (1.1, 1.2)** | | | |
| R35 | Change orders and the baseline in force at a date | 45 | R8 | — |
| R36 | Precedence and applicable edition, change-order side | 68 second half, 67 edition | R18, R35 | — |
| R37 | Remark follow-up | 47 | R6 | — |
| R37a | Remarks across indices: new ones and re-raised ones | new | R10, R12, R37 | — |
| R37b | Recurring remarks and the checklist before sending | new | R9, R37 | — |
| R38 | Interface register, across trades | 48 | R8 | — |
| R39 | Register ranking criteria 2 and 3 | 41, second half | R10, R38 | — |
| R40 | Calibration of durations | 49 | R35, R37, R38, R39 | answers to D8 |
| R41 | Steering view and alerts, with the design office's check coverage | 50, extended | R14, R19, R40 | — |
| R42 | Daily digest | 51 item 3 | R31, R41 | — |
| R43 | Question-and-answer assistant, with "which requirements apply to this document?" | 46, extended | R10, R15, R35 | bench first |
| R44 | Coordination view of every work package | 56, screens | R11, R41 | — |
| R45 | Index of the as-built file (DOE) | 64 | R10 | — |
| R46 | My deadlines across my projects | 65 | R41 | — |
| R47 | Library of validated replies | 66 | R9 | — |
| R48 | Demonstrator, steering scenario | 54, second half | R41 to R44 | — |
| **Phase 5** | **Trade package 2: electrical power (CFO)** | | | |
| R49 | CFO dictionary | new | R20 | electrical practitioner |
| R50 | Power balance | new | R49 | — |
| R51 | Cable sizing chain | new | R49, R17 | the deployer's tables |
| R52 | Voltage drop | new | R51 | — |
| R53 | Short-circuit current and breaking capacity | new | R51 | — |
| R54 | Lighting and emergency lighting: stated values and inventory | new | R49, R21 | — |
| R55 | CFO datasheets | 63 applied | R22, R49 | — |
| R56 | Measurement M-CFO on real notes | new | R50 to R55 | real CFO notes, practitioner |
| **Phase 5b** | **Every calculation (maintainer, 2026-12-07)** | | | |
| R19a | Every input of a check filled from the calculation note | new | R19 | — |
| R25b | Certified bounds: logarithms, exponentials and non-integer powers proved in Lean | new | R20 | — (maintainer's choice, 2026-12-07) |
| R25a | Friction factor recomputed (Colebrook) | 70 | R25, R25b | — |
| R29a | Heat losses recomputed | 71 | R29 | — |
| **Phase 6** | **Trade package 3: low-current systems (CFA)** | | | |
| R57 | CFA dictionary | new | R20 | low-current practitioner |
| R58 | Power budgets (PoE switches, power supplies) | new | R57 | — |
| R59 | Battery autonomy | new | R57 | — |
| R60 | Link lengths and capacities | new | R57 | — |
| R61 | Fire detection and fire safety system: correspondence reconciled with smoke control | new | R27, R57, R21 | fire safety practitioner |
| R62 | CFA datasheets | 63 applied | R22, R57 | — |
| R63 | Measurement M-CFA on real notes | new | R58 to R62 | real CFA notes, practitioner |
| **Phase 7** | **Trade package 4: sprinkler systems** | | | |
| R64 | Sprinkler dictionary | new | R20, R17 | sprinkler practitioner; the deployer's rule books |
| R65 | Design area, density and head discharge | new | R64 | — |
| R66 | Hydraulic losses | new | R65, R25b | — |
| R67 | Water supply and storage | new | R65 | — |
| R68 | Heads and installations against drawings | new | R64, R21 | — |
| R69 | Sprinkler datasheets | 63 applied | R22, R64 | — |
| R70 | Measurement M-sprinkler on real notes | new | R65 to R69 | real notes, practitioner |
| **Phase 8** | **Trade package 5: piping** | | | |
| R71 | Piping dictionary | new | R20 | piping practitioner |
| R72 | Water velocities and transported power | 61 applied, and new | R71 | — |
| R73 | Pressure drops and pump duty | 70 extended | R25, R25a, R71 | — |
| R74 | Expansion vessels | new | R71 | — |
| R75 | Domestic water: simultaneity and sizing | new | R71 | — |
| R76 | Gravity drainage | 69 | R71, R18 | — |
| R77 | Insulation thickness | new | R71, R25b | — |
| R78 | Piping datasheets and measurement M-piping | 63 applied, new | R72 to R77 | real notes, practitioner |

That is 92 steps (R19a, R25a, R25b and R29a added for every calculation by the maintainer, 2026-12-07; R5a and R5b were added for continuous improvement; R1a, R8a, R12a, R12b, R22a, R22b, R37a and R37b by the maintainer, 2026-12-04). The order puts value first where it is proven: phase 0 measures, phase 1
builds what every trade needs, and the first release ready for use (1.0) ships one complete
trade rather than five half trades; the repository is published after 1.2. A trade package can start only once its practitioner is found: if the
CFO practitioner is available before the CVCD measurement ends, phase 5 may start in parallel,
but no package is released before its measurement.

## New and changed steps

### R1a — Model provider settings (new, maintainer, 2026-12-04)

The operator chooses the model provider in the tool's settings, not only in environment
variables: any API speaking the OpenAI-compatible chat protocol (a hosted provider, or a server on
the operator's own network such as Ollama, vLLM or LM Studio), given by its base URL, its key and
a model name, with an optional model per task (a default, and an override for the assistant and
the datasheet comparison). Only an account the operator names as a deployment administrator sees
the screen. The key is stored encrypted on the server with a key from the server's environment,
never sent back to the browser (the screen shows only whether one is set), and every change is
an inserted row in the audit trail, without the key. A "test connection" button makes one
minimal call and shows the answer's status, never its content. A call counter per task is shown,
and an optional monthly cap on calls refuses further calls once reached. The screen says that
"OpenAI-compatible" differs between providers (structured output, JSON mode), so a change of
provider or model is followed by `pnpm eval` before use; the environment variables stay the
fallback when no setting is saved.

**Done when**: a saved provider is used by the next model call (test with a local stub server);
the key never appears in any response to the browser, in a log or in the audit trail (test); an
account that is not a deployment administrator can neither read nor change the settings
(database test); the cap refuses the call after the limit (test); every string is in both
catalogs.

### R5 — Measurement M0 on a real closed project (new)

The stop criterion of [PRD.md](PRD.md) is replaced by a gate this plan can pass or fail. On one
real closed project, through `pnpm measure`, counts and durations only:

- the right reference of the proposals against a reference set a practitioner annotates (the
  size and the thresholds written in `evals/` before the run, with the `expert` subagent);
- the human time of the written replies of one review cycle without the tool and with it,
  timed by the person who does it (the PRD's "halved", narrowed below);
- a replay of real calculation notes through the engine with values typed by hand: items
  stated, items a v2 rule covers, gaps found and confirmed by the practitioner.

What is timed (maintainer, 2026-12-04): only the written replies, that is the remarks sorted
`reply_only` at intake (R10) and the written answer of the others, never the rework of the
document. The maintainer's field data: answering a return takes from 15 minutes to 8 hours,
producing a document from scratch 3 to 4 days, and most of the cost lies in reworking or
producing the document. The tool makes no promise of saving time on that work, and no screen,
release note or measurement says otherwise. This narrows the PRD's "processing time of one review
cycle, halved" to the written replies.

**Done when** the three figures are in `docs/MEASUREMENT-v3.md` with their limits, and the
maintainer records the decision: continue, change angle, or stop. Since the move to continuous
improvement (2026-12-04), M0 no longer blocks the build, and the maintainer waived it on
2026-12-04 for the build and for publication. It is not run unless he decides otherwise;
`docs/MEASUREMENT-v3.md`, the README and the release notes say that the time saved is not
measured on a real project, and give no figure for it.

### R5a — Validation status, indicative results and feedback (new)

What the section "Continuous improvement" describes: statuses for rule versions and model-based
features, the labels, the fire safety exception, the feedback and bug buttons, the feedback
screen for administrators and its export. Statuses and feedback are insert-only and in the
audit trail (step 25 of v2); every string from the catalogs.

**Done when**: a result of a `not_validated` rule shows its label next to its assurance level on
screen and in every export, in both languages (test); writing `validated` without an
authenticated person holding the validator role, a scope and a basis is refused by the
database (test); a fire safety rule not validated never displays a result that finds no gap
(test); feedback and bug reports are stored, readable only by the project's administrators and
the operator, and the server makes no outbound call when one is sent (test); the default export
of feedback holds counts and categories only, and a comment is exported only once an
administrator has marked it reviewed (test); the E2E journey report → triage → regression test
written passes in both languages.

### R5b — Sampled audit of results (new)

A command draws, with a recorded seed, a random sample of the results of each enabled rule and
feature over a period, stratified so that results with no gap and "not found" answers are
included; a reviewer marks each item agreed, wrong or missed; the counts, the estimated miss
rate and its interval go to the release's MEASUREMENT document. Sample sizes and the
stratification are set with the `expert` subagent before the first audit (`CLAUDE.md`, case 4).
No item, passage or name leaves the deployment: counts only.

**Done when**: on a fabricated project with planted misses, the sample includes no-gap results,
the reviewer's screen records each verdict, and the estimate matches a hand computation (test);
the same seed draws the same sample (test); the audit report holds counts only (test).

### R6 — Schema, with the trade (40, extended)

Step 40, plus a trade on each work package: `hvac`, `smoke_control`, `electrical_power`,
`low_current`, `sprinkler`, `piping`, `other`, English identifiers with localized labels. The
trade selects the dictionary (R23, R49, R57, R64, R71) that the register templates, the
inventory hints and the rules offer. Bitemporal reading (D1) is stored as decided; screens
offer the effective date X, and the recording date T is read only in the audit trail, to keep
the screens usable by anyone (D9).

### R8 — Contract baseline import, with bulk intake (42, first half, extended)

Step 42's import, plus a bulk intake (maintainer, 2026-12-04): the user drops all the contract
pieces at once (several files, a folder or a `.zip`), never one CCTP at a time. Each file is
classified by piece kind (CCAP, CCTP, DPGF or BPU, drawing, schedule, technical note, annex,
other), work package, index and date, from its file name, its title block and its first pages;
rules first, the model only proposes what they leave open, within the budget. One screen lists
every file with its proposal; a person confirms, corrects one by one or for a selection, and
nothing enters the baseline before that. Two files with the same content are shown as duplicates
and one is kept; two indices of the same piece are shown together, the latest proposed as the one
in force and the other kept as superseded. A file that cannot be read or classified is listed as
such and counted, never dropped. A `.zip` is unpacked on the server with limits on size, file
count and path (no path outside its folder), and nothing in it is executed.

**Done when** (added to step 42's): on a fabricated set of about fifteen pieces dropped as one
`.zip`, every file appears on the confirmation screen with a proposed kind, the rules alone
classify the files whose name or title block states their kind (test), a duplicate and two
indices of one drawing are shown as such (test), an unreadable file and a file of unknown kind
are listed and counted (test), nothing is in the baseline before confirmation (database test), and
a `.zip` with a path escaping its folder or above the limits is refused (test); from the drop to
the confirmed baseline takes at most three user actions for a set the rules fully classify (E2E).

### R8a — Source viewer (new, maintainer, 2026-12-04)

Validating a value without seeing the document is hard (maintainer, 2026-12-04). One split view,
the source beside the item being decided, used by every screen that shows a citation: remarks
and their proposals, requirements, the inventory of a calculation note (R19), check results and
their input values, search hits (R9), the design office's deposits (R12) and the assistant
(R43). A PDF with native text opens on the cited page, with page navigation, zoom and find, and
the cited passage highlighted as a box over its words, however short (a value such as "4,6 m/s"
or a table cell); an `.xlsx` opens as a grid at the cited sheet with the cited cell or row
highlighted, never executing a formula; a `.docx` shows the fragment's text with the passage
marked. The viewer reads the stored file through the same row-level security as the rest; it
shows only what the account may read. Every string from the catalogs.

**Done when**: a cited value of fewer than 12 characters is highlighted on a fabricated PDF note
(test); an `.xlsx` citation opens at its sheet and cell (test); every citation and every check
result of the existing screens opens the viewer at its place (E2E, both languages); an account
without access to the document gets nothing from the viewer (database test).

### R10 — Document register, with remarks sorted at intake (41, first half, extended)

Step 41 without ranking criteria 2 and 3 (they come with R39), plus a sort at intake
(maintainer, 2026-12-04): when a review return is imported, each remark gets an action,
`reply_only` (a written answer is enough) or `rework` (the document must be changed), recorded
as an inserted row. The model may propose it in the same bounded call as the assessment, as a
proposal; a person confirms, one by one or for a selection, and an unsorted remark stays
`to_sort` and is counted. The action is a third field beside technical merit and contract
status, never merged with them (invariant 4). Ranking criterion 4 becomes the number of
`rework` remarks open on the document's latest returned revision.

Import time (maintainer, 2026-12-04): importing a review return and mapping its columns takes
at most two to three minutes of the user's time, and the mapping is set once per project and
reused for every later return of that project. The model's proposals run after the import, in
the background, and are not counted in those minutes; the screen says how many are pending.

Lifecycle of a deliverable (maintainer, 2026-12-04, see `docs/mockups/README.md`): each index
(A, B, C...) of a register entry goes through drafting (design office), verification of
calculation and principle (our checker), approval (our approver, not the checker; step 24 of
v2), deposit on the project manager's GED, visa (project manager), and the sort of its remarks
(us). The GED stays outside the tool: a person marks the index deposited, with its date, and the
visa is imported (step 41). The holder of an index and its step are derived from these inserted
rows, never typed, and every list of deliverables shows them. The sort at intake above is that
last step: `rework` remarks are the accepted ones, sent to the design office for the next index
(through R12 once the design office has its own access; until then a person records the next
index), and `reply_only` remarks get a written reply in the project manager's sheet (R7). A visa
without remarks ends the cycle of the entry.

**Done when** (lifecycle): on a fabricated entry taken through indices A and B, each step's holder
and the deposit date are read from the recorded rows and match the expected sequence design
office, us, us, project manager, us, design office, us (test); an index cannot be marked deposited
before its approval, nor approved by its checker (database test); every deliverable list shows
the index, its holder and its step, and filters by holder (E2E, both languages).

**Done when** (added to step 41's): on fixtures, every remark of an imported return is
`reply_only`, `rework` or `to_sort`, a proposal never sets an action without a person's
confirmation (database test), and the ranking places the document with the most open `rework`
remarks first when criteria 1 to 3 tie (test); with a saved mapping, a second return of the same
project imports with no mapping screen, from file choice to remarks listed in at most two user
actions (E2E), and the time is checked again in the user test of R32.

### R11 — One access model (57, with the policy design of 56)

Step 57 as written, and the per-work-package membership that step 56 deferred, designed once by
the `expert` subagent before any policy: an external party's scope, an internal account limited
to some work packages, and the coordinator's full view are the same mechanism. Its tests cover
the search of R9 now and the assistant of R43 when it lands.

### R12 — The design office's own revisions, and remarks back to it (new)

PLAN-v3 says what an external account reads, not what it writes. An account of an external
party holds no project role (R11, D3): it writes through R12's own functions, each of which checks
that the account is an active member of the party the entry is assigned to and holds the entry's
work package. The design office deposits the indices (a new index file) of its assigned entries,
and nothing else; an administrator never deposits in its name, since a new link is refused to an
account that wrote anything. The contractor reviews those indices as the client reviews the
contractor's: our returns at verification and approval (R10) carry their reason and our remarks,
the design office replies to each remark, and a new index closes the loop; our remarks raised
again on a later return are proposed as threads with the remark chains of v1, in the other
direction, for a person to confirm. Every return goes through one function, where R12b adds its
cause. **Done when** the journey deposit → remarks → reply → new revision passes in both
languages, and the design office cannot deposit outside its entries (database test). The design
office sees the project manager's return on its deliverables (file and remarks), as R11 allows;
the remarks accepted at the sort of R10 (`rework`) are sent to it as one package on the entry,
which opens its next index (R12a's impacts join that package later). Our sort, our draft replies
and our internal comments stay hidden from it (database test), and its screens never show the
sort.

Declared hours (maintainer, 2026-12-04): when the design office deposits an index, it states the
hours spent on it, for the design office as a company, never per employee. The figure is its own
statement under a fixed price: an indicator, never proof, shown with its basis ("declared by the
design office"), and only if the order of R13 makes it a clause (the design office may refuse it;
then the field is not offered). No amount, ever (D3). **Done when**: a deposit records declared
hours only when its order carries the clause (database test), and no screen or export shows an
amount or an hourly rate (test).

### R12a — Linked documents and their impacts (new, maintainer, 2026-12-04)

A calculation note drives other deliverables: a ventilation note sizes the airflow schematic,
the drawings of the same zones and the datasheets of the equipment it selects. The register
records typed links between entries, as inserted rows with author and date: `sizes`,
`represents`, `specifies_equipment_of`, `refers_to`. Links come from a person, or from a
template per deliverable type that proposes the usual ones (a calculation note proposes its
schematic, drawings, datasheets and the as-built index of R45) for a person to confirm; R22a
adds suggestions later.
- **A new index.** When an index of an entry is deposited (R10, R12), every entry linked to it
  is flagged "to check after A index B", with the link and the reason; the flag is cleared by a
  person (checked, or a new index started), never by the tool, and nothing is changed
  automatically.
- **A remark.** At the sort of a remark (R10), the entries linked to the remarked one are listed
  as possible impacts; a person keeps or drops each, and the kept ones go with the remark in the
  package sent to the design office (R12).
- **Screens.** A "Linked documents" entry in the menu shows the links of a chosen entry, and each
  deliverable page has a links panel with the open flags. The interface register (R38) reuses
  these links when an entry concerns two work packages, rather than a second mechanism.
Templates and manual links are as reliable as the people who confirm them; the flags are
"possible", never "required".

**Done when**: on a fabricated project, a calculation note linked to a schematic and two
drawings flags all three when its index B is deposited, and none of them is modified (test); a
remark on the note lists the three as possible impacts, and the ones kept travel with the
package to the design office, which sees only entries in its scope (database test); a link or a
flag exists only with a person's action (database test); the menu entry and the panel work in
both languages (E2E).

### R12b — Register of refusals (new, maintainer, 2026-12-04)

Two kinds of refusal are made in the tool and must not be lost: an index of the design office
that we return at check or approval (R10, R12), and a remark of the project manager that we do
not accept (sorted `reply_only` with a reply that contests it, R10). Today the first keeps a
free-text reason on its act and the second only its sort and reply; neither has a cause nor a
place to read them together.
- **Cause.** Each refusal records a cause from a fixed list per kind, plus a free text. Returned
  index: incomplete, calculation to redo, contract requirement not taken up, remark not taken
  up, inconsistent with another document, presentation, other. Remark not accepted: outside the
  contract, already answered, contradicted by a contract piece, technical basis missing, request
  unclear, other. Codes are English identifiers, labels in the catalogs; the list is the same on
  every project until a practitioner asks otherwise.
- **Record.** Inserted rows only, with the document, its index, the work package, the party, the
  author and the date; a refusal is never edited, a mistaken one is withdrawn by a new row. The
  existing returns of R10 are carried over with the cause "other" and their reason.
- **Screen.** A "Refusals" entry in the menu lists both kinds, filtered by kind, cause, party,
  work package, document and period; each line opens the document at its index or the remark at
  its place (R8a). An external party reads only the returns of its own entries, with their cause
  (R11, D6), never our remarks not accepted.
- **Export.** One click exports the filtered list to Excel (.xlsx), one row per refusal, with
  the cause, the free text, the document, the index and the date.
- **Indicators.** Counts per cause, per party and per document type are given by R41, each
  opening its list.

**Done when**: a returned index and a remark not accepted each record a cause and appear in the
list, filtered by cause and by document (database test and E2E, both languages); a refusal
cannot be edited or deleted (database test); the export holds exactly the filtered rows (test);
a design office reads only the refusals of its own entries, never our remarks not accepted
(database test); the returns recorded before R12b appear with the cause "other" (test).

### R13 and R14 — Orders and questions (58, 59), without their hidden dependencies

Built before e-mails, calibration and steering: the invitation is a link to copy (the e-mail of
R31 replaces it later), due dates are entered by a human (R40 calibrates them later), the alert
"inputs changed since the order" covers new revisions now and accepted change orders once R35
exists, and the counts of R14 appear on the party's screen until R41 shows them in steering.

**Done when** (added to steps 58 and 59's): the order journey passes with the invitation link
copied by hand, no e-mail sent; a due date entered by a human is stored with its source
`manual`; a new revision of a piece of a package raises the alert on both sides (test); the
counts of open and overdue questions on the party's screen equal their lists (test).

### R20 — Generic rule kinds (61 items 2 to 4, and classification match)

The ratios, balances and recomputed results of step 61, which every trade reuses, plus
`classification_match`: a stated class (for example a fire-resistance or temperature class of
a damper or fan, or a protection index of an enclosure) against a required class, through an
order between classes that a human validates per scale. All rational or integer comparisons:
Lean templates as for step 61. Each kind ships `not_validated` (R5a) until a practitioner
reviews it.

**Done when** (step 61's, amended): `ratio_min`, `ratio_max`, `sum_balance`,
`stated_result_consistency` and `classification_match` pass their cargo tests; each has a Lean
template, a worked example `proved` and one `refuted`, a certificate altered by one unit
rejected, and a differential test against Lean on seeded random inputs, boundary included; a
class absent from the validated scale, or a scale not validated by a human, gives
`not_verifiable` (test); every result of these kinds carries `not_validated` and its label
(test); a fabricated note item of kind 5 shows "not checked by the engine" with a human review
required.

### R21 — Equipment tags on drawings (73)

Unchanged, with a feasibility warning from [PRD.md](PRD.md): on the real sample no equipment
tag was readable in the text layer of the drawings, so this step depends on the local OCR of v1
and must be measured on real drawings before R27, R54, R61 and R68 rely on it. If it fails, those
steps fall back to the schedules and notes only, and say so.

### R32 — Test with site users on a real cycle (52, changed)

Step 52 tested people on the fabricated demonstration project, which cannot show whether a
review cycle takes less time. The test keeps the demonstration project for learning, then runs
one real review cycle per participant on that organisation's own deployment, timing the
import with its mapping (target: two to three minutes) and the written replies, never the
rework of the document (see R5); only durations and stopping points are recorded.

**Done when** (built part, automatic): the E2E first-run journey on the demonstration project
passes in both languages; the test protocol is written in `docs/MEASUREMENT-v3.md` before any
session. **Gate, human** (publication only): the test is run with at least two site users, each
on one real cycle, and its durations and stopping points are recorded from their sessions; until
then `docs/BUILD-STATUS.md` shows R32 as "built, gate pending".

Appearance, in the settings of each person (maintainer, 2026-12-04), as specified in
`docs/mockups/README.md`: brand colours night blue `#111827`, sky blue `#38BDF8` and slate white
`#F1F5F9`, with the maintainer's logo (night-blue "A" on light themes, the original on dark).
Brand blue is the default accent. A per-person accent picker offers six presets: Bleu (fill
`#38BDF8` with `#111827` text, accent text `#0369A1`), Bruyère, Ciel, Sauge, Pétrole, and Graphite et
citron vert. Each preset overrides four tokens (button fill, hover, accent text, soft tint) in both
themes, and the choice is stored per person like the theme. The coloured part of the logo
follows the chosen accent; its "A" stays night blue on light themes. Tagline: "Chaque exigence,
sa source." No preset may resemble the orange reserved for late items or the red of smoke
control gaps.

**Done when** (appearance): each preset gives every accent text at least 4.5:1 on its backgrounds
in both themes (test); the logo's coloured part takes the chosen accent (test); the chosen
accent and theme survive a new session of the same person and
do not change another person's screens (E2E); no preset is within the palette validator's
distance of the late-item orange or the smoke control red (test).

### R36 — Precedence, change-order side (68 second half, 67 edition)

Rule (maintainer, 2026-12-04, answers T2 and A3): a contract value stays the stricter one only
between pieces of the same rank at the same date. A change order accepted and in force at a date
replaces the value of the piece it amends from its effective date, even when it is less
demanding: "the more demanding applies" is not applied between a piece and the change order that
amends it. A regulation, or a standard made mandatory, still applies whatever the contract or its
change orders say. R18 (contract side as signed) refuses change-order requirements; R36 adds
them, through the baseline in force at a date of R35, and turns the checks that used the
replaced value `to_revalidate`.

### R37a — Remarks across indices (new, maintainer, 2026-12-04)

Two questions the maintainer asks of each return, answered as candidates a person confirms,
never as findings:
- **A new remark on an unchanged passage.** Each remark of the project manager on index N is
  matched with those of index N-1 (the chains of v1 already link a remark to its earlier
  occurrence); a remark with no earlier occurrence is new. It is a candidate "new remark on a
  passage not modified since the previous index" when the passage it points to did not change
  between the two indices. The wording stays factual (no judgement of the project manager, banned
  words respected); a person confirms or rejects each candidate, and only confirmed ones are
  counted.
- **A remark raised again after rework.** A remark accepted at the sort (`rework`, R10), sent to
  the design office (R12) and raised again by the project manager on the next index is counted
  as re-raised; re-raises are counted per remark, per design office and per theme (R37b).

Reliability, stated on the screen: the location of a remark is reliable when the project manager
annotates the PDF (page and area of the annotation) and only partial when the remark is a line of
a sheet that names a page or a section in its text; a remark without a location is never a
candidate. The comparison between indices is made on the text layer, page by page and paragraph
by paragraph: reliable on notes and specifications with native text, unreliable after a
re-layout (many false "modified"), and not done on drawings, which are listed as not compared.

**Done when**: on fabricated indices A and B with planted remarks, a new remark on an unchanged
paragraph is proposed, one on a modified paragraph is not, a remark without a location is never
proposed (test); nothing is counted before a person confirms it (database test); a remark sent to
the design office and raised again on index B is counted once as re-raised, per remark, design
office and theme (test); no string of these screens holds a banned word (test).

### R37b — Recurring remarks and the checklist before sending (new, maintainer, 2026-12-04)

Remarks of the project manager that come back from one deliverable or project to the next are
grouped by similarity (full text, and the vectors of R9 when hybrid search is on), within the
projects the user may read; the tool proposes groups, a person confirms, names or splits each
one, and only confirmed groups are counted. The screen shows the most frequent confirmed themes
per work package and per project manager. A confirmed theme can become an item of an internal
checklist that the checker of R10 ticks before an index is approved and deposited, so that the
point is handled before the project manager raises it. The validated replies of R47 attach to
the same themes when they land.

**Done when**: on fabricated remarks of two projects, the planted similar remarks are proposed as
one group and a dissimilar one is not (test); no group is counted before confirmation (database
test); a theme turned into a checklist item appears at verification and its ticking is recorded
with its author (test); a user sees no remark of a project they may not read (database test).

### R41 — Steering, with check coverage (50, extended)

Step 50, plus per party and per work package: calculation notes received, items inventoried,
items checked by the engine, items reviewed by a human, items pending. Counts only, each opening
its list; never a percentage presented as a quality of the design office. Where the design office
declares hours (R12), their trend per index and per deliverable type is shown beside the number
of indices and of remarks, labelled as declared, never as an amount.
Refusals (R12b, maintainer, 2026-12-04): counts of returned indices and of remarks not
accepted, per cause, per party, per document type and per month, each opening its list in the
register of refusals; never a ratio presented as a quality of the design office.

**Done when** (added to step 50's): per party and per work package, each of the five coverage
counts equals the list it opens (test), and no coverage figure is shown as a ratio or a
percentage (test).

### R43 — Assistant, with "which requirements apply to this document?" (46, extended)

Step 46 in full: the server searches the indexed fragments of every phase (R9, R15), one bounded
call with no tool and no agent, every sentence citing an exact passage with its phase, piece,
revision and date or the answer is "not found", differing sources shown side by side with the
recorded order of precedence and never decided, no verdict, rights per project and per work
package (R11), and the question asked at a date (R35). Plus one preset question on an entry of
the document register (maintainer, 2026-12-04): "which requirements of the contract and of its
change orders apply to this document?", asked before the document is produced. The server
gathers the validated requirements of the entry's work package and the passages of the
baseline in force and of the accepted change orders that concern its kind; the answer is a
list grouped by source, each line cited, a change order's line labelled with it and its
effective date, "not found" when nothing applies. A design office reaches it only within its
scope (R11), from its order (R13).

The bench (designed by the `expert` subagent before any code, thresholds written in `evals/`
first) includes this question on fabricated entries: requirements in one piece, a requirement
amended by an accepted change order, one by a refused change order (which must not appear), and
an entry with none. **Done when** (added to step 46's): on the bench, no citation shown as valid
is wrong (0), the requirement of a refused change order never appears, and the amended
requirement is listed with its change order (test).

Limits (step 46's, updated): drawings are read only around annotations, scanned PDFs are
refused, no calculation, at most 8 passages per question, and pieces in a language other than
French or English are not covered (English comes with R16).

Design decisions (2026-12-04, the most prudent option each, taken under the maintainer's
standing instruction):
- **A citation is valid only if its source applies.** An exact substring is not enough: the
  cited fragment must belong to a piece in the baseline in force at the date of the question
  (`baseline_in_force`, R6), or to a change order accepted and in force at that date (R35). A
  passage of a refused, withdrawn or superseded change order, or of a superseded index, is never
  a valid citation; the server drops the sentence that rests on it, and the bench counts it as a
  wrong citation shown if it ever reaches the screen.
- **A site meeting's minutes count from the meeting date.** The date that places minutes in time
  is the meeting date written in them, confirmed by a person at import; the import date is kept
  as the recording date (the two time axes of R6). Minutes without a confirmed meeting date are
  not used to answer a question asked at a date, and the answer says so; the import date is never
  used in its place.
- **The server, not the model, finds a verdict request and a contradiction.** A question asking
  for a verdict ("is it compliant", "is it allowed", in both languages, from the banned-word
  lists) is recognised by the server before any call, and answered with the sources only, no
  call made. A contradiction is shown only where the server finds it: two valid citations from
  different pieces stating different values for the same quantity, compared by the engine on
  their extracted values and units; the model may point at differing passages, which are shown
  side by side as "differing sources", never called a contradiction unless the server found one.
  The output filter of banned words still applies to every answer.

### R22a — Suggested links between documents (new, maintainer, 2026-12-04)

Suggestions for R12a, each a proposal a person confirms or rejects, with the evidence shown:
- **References**: an entry whose text cites another entry's number or title. Reliable when the
  project numbers its documents in a fixed pattern; weak otherwise.
- **Shared values**: a value of the inventory of a note (R19), such as a flow or a power, found
  with its unit on a datasheet or a schedule. Fair on notes and datasheets with native text; a
  rounded or converted value is missed.
- **Shared equipment tags**: a tag of a note or a schedule found on a drawing (R21). Only as
  reliable as R21, which may not read tags on real drawings (feasibility warning of R21); when it
  cannot, this source is off and said so.
The model may rank the suggestions, within the budget; it never creates a link.

**Done when**: on fabricated documents with planted references, values and tags, the bench of
`evals/` (thresholds written first) finds the planted links with their evidence, proposes no
link without evidence (test), and no suggestion becomes a link without a person (database
test).

### R22b — Equipment list (new, maintainer, 2026-12-04)

One line per piece of equipment of a work package: its tag (for example "CTA-01"), designation,
work package, the datasheet linked to it with its index and visa status (R10, R22), and its open
remarks. Lines are inserted rows, created by a person or proposed from schedules, notes (R19)
and drawings (R21) for a person to confirm.
- **Clickable schematics and drawings.** When a PDF has a text layer, the tags found in it are
  made clickable in the viewer of R8a; a click opens the equipment line and its datasheet beside
  the drawing. A scanned drawing, or tags drawn as lines rather than text, cannot be read (as on
  the real sample, see R21): the screen says so, and a person can place the tags by hand once per
  index, or read the list beside the drawing.
- **Updates are flags.** A remark, or a new index of a datasheet, a schematic or a note that
  touches a piece of equipment (through the links of R12a or its tag), marks its line "to
  update", with the reason; a person updates or clears it. The tool never changes the list.

**Done when**: on a fabricated schematic with tags in its text layer, each tag opens its line and
its datasheet (E2E, both languages); on a fabricated scanned drawing, the screen says the tags
cannot be read and a tag placed by hand opens its line (E2E); a new datasheet index and a remark
on the note each mark the right lines "to update" with their reason, and no line changes without
a person (database test).

## Trade package 1 — HVAC and smoke control (CVCD)

Texts the deployer may import (R17), named as references to be confirmed by the practitioner:
for ventilation, the *règlement sanitaire départemental*, the *Code du travail* and its orders
for workplaces, the orders for housing ventilation; for smoke control, the fire safety rules for
public buildings (ERP) with their technical instruction 246 (order of 22 March 2004), the
*Code du travail* (articles R. 4216-13 and following) and the order of 5 August 1992 for
workplaces, the order of 31 January 1986 for housing, the rules for high-rise buildings; and
the standards that apply to the equipment (smoke control fans and dampers, operated safety
devices of the NF S 61-937 series).

**R23 — Dictionary.** Quantity kinds: air flow, velocity, pressure (static, total, available),
power, temperature, sound level in dB(A), area, number of occupants, air change rate.
Requirement templates: a flow per occupant, per area or per room type; a maximum velocity in a
duct or at a grille; an available pressure; a required over- or under-pressure of a zone; a
heat recovery efficiency; a heating or cooling power per room; a water temperature difference;
a maximum velocity in a pipe; an extraction and
a make-up air flow per smoke zone; a class required for a smoke fan or damper. Deliverables:
air flow and air balance notes, pressure-drop notes, acoustic notes, smoke control note and zone
drawings, execution drawings and diagrams, air handling unit and fan datasheets, balancing
reports, acceptance test reports.

**Done when**: the quantity kinds exist in the engine with their units and dimensions (cargo
test, one conversion per unit); the templates, deliverables and inventory hints are offered for
a work package of trade `hvac` or `smoke_control` and for no other (test); no template carries a
value (test); every label is in both catalogs.

**R24 — Ventilation rules.**
- Flows against requirements: the flow of a room per occupant or per area against the
  validated minimum (ratio, R20).
- Network balance: the sum of the terminal flows of a network against the flow of the unit
  that feeds it, within the validated tolerance (balance, R20).
- Velocities: flow over cross-section against a maximum, and now a minimum (existing rule
  `duct_air_velocity_max`, amended by R3).
- Recomputed results: a velocity or flow the note states, recomputed from its own inputs
  (recomputed result, R20).
- Balancing: each measured flow of a balancing report against its design flow within the
  tolerance the contract sets (threshold with tolerance, R3).
- Supply and extract per zone (maintainer, 2026-12-04): the sum of supply flows against the sum
  of extract flows of a zone, with the sign and margin of the required over- or under-pressure
  (balance, R20).
- Coil and heat exchanger power: the power a note states, recomputed as air density times heat
  capacity times flow times temperature difference, with the constants the note or the
  validated requirement gives (recomputed result, R20); heat recovery efficiency as the ratio of
  temperature differences against the required minimum (ratio, R20).
All rational: Lean as for v2.

**Done when**: on a fabricated HVAC note, each of the eight checks above has a worked example
`satisfied` and one `violated`, proved by Lean, run through the inventory of R19; the minimum
velocity and the balancing tolerance use the amendments of R3 (test); every result carries
`not_validated` and its label, on screen and in the export, in both languages (test).

**R25 — Pressure drops and fan duty (70).** Section losses as linear loss times length,
fittings as coefficient times dynamic pressure, the sum on the index circuit against the fan's
available pressure: rational, Lean. The friction factor (Colebrook) is a logarithm: gate.

**R26 — Acoustics (72).** Left out on 2026-12-04, built from 1.4 at the maintainer's request
of 2026-12-07 ("Every calculation" below).

**R27 — Smoke control.** Per smoke zone, from the smoke control note and its zone drawings:
- the stated extraction flow against the validated requirement for that zone (threshold or
  ratio, the rate coming from the imported regulation and validated by a human);
- the make-up air flow against the extraction flow, as the validated requirement relates them
  (ratio);
- the velocity at make-up openings or through doors, flow over area (existing velocity rule);
- the stated class of each smoke fan and damper against the required class
  (`classification_match`);
- the pressure differential of a pressurised space against its requirement (threshold);
- reconciliation, counted (invariant 5): every smoke zone of the note has its fans and
  operated safety devices in the schedules, and on the drawings when R21 can read the tags; each
  missing or extra item is listed with its source, never resolved.
All rational or integer: Lean. The section "Fire safety: what the tool must never claim" applies
in full; the reconciliation with the fire safety system's correspondence table comes with R61.

**Done when**: on a fabricated smoke control note with planted gaps, each check above flags its
planted gap, proved by Lean where the rule supports it; a check that finds no gap is never shown
as satisfied while the rule is `not_validated`, and is counted "not shown: fire safety rule not
validated" (test); the reconciliation lists each planted missing or extra fan and device with
its source and its count equals its list (test); the one-line fire safety statement is on
every screen of the package with the full statement one action away, and the full statement is
in every export, in both languages (test).

**R28 — Datasheets.** Air handling units, fans, smoke dampers, fire dampers, grilles: stated
flow, pressure, sound power, class and power against the requirements of the baseline (R22).

**Done when**: on fabricated datasheets of an air handling unit, a fan and a smoke damper with
planted gaps, the bench of R22 finds every planted gap with two valid citations, drops every pair
without them, and shows its results `not_validated`; a smoke damper pair follows the fire safety
exception (test).

Fire and smoke dampers outside the smoke control package (maintainer, 2026-12-05): a damper
datasheet of any work package, an HVAC package included, follows the same fire safety exception.
The tool reads it from a damper term in the datasheet (French or English, plural or not); a person
of ours with a role that compares datasheets may mark it as fire safety equipment or not, or give
it back to that reading (insert-only, audited); a datasheet of the smoke control package follows
the exception whatever is marked. **Done when**: a damper datasheet of an HVAC package shows only
possible gaps on the screen and in the sampled audit, and the value within its bound appears only
once a person marks it otherwise (database test and E2E in both languages).

**R29 — Heat losses and loads, water flows and pipe velocities (71).** Kept in this package
(maintainer, 2026-12-04):
- per room, the heat losses and the gains a note states against the installed heating or
  cooling power (threshold);
- the water flow of an emitter or a network, recomputed from its power and its temperature
  difference (recomputed result, R20);
- the velocity in a pipe, flow over cross-section, against a minimum and a maximum (the
  velocity rule of R24 applied to water).
All rational: Lean.

**Done when**: on a fabricated heating and cooling note, each of the three checks has a worked
example `satisfied` and one `violated`, proved by Lean, results `not_validated` in both
languages (test).

**R30 — Measurement.** On real CVCD notes, counts only: items the inventory proposes against
the items a practitioner lists (recall and precision), items covered by a rule, gaps flagged
and confirmed or rejected by the practitioner, time to check a note with and without the tool.
Thresholds written before the run.

**Done when** (built part, automatic): the audit command of R5b draws the CVCD sample and the
thresholds are written in `evals/` before any run (test on fabricated notes). **Gate, human**:
the figures on real CVCD notes, counts only, are in `docs/MEASUREMENT-v3.md` from a reviewer's
recorded verdicts; until then the step is "built, gate pending".

## Trade package 2 — Electrical power (CFO)

References: NF C 15-100 for low-voltage installations, NF EN 12464-1 for workplace lighting, the
rules for emergency lighting of the building's type; all protected texts, imported per
deployment under the deployer's licence (R17), never in the repository.

**R49 — Dictionary.** Current, voltage, active and apparent power, power factor, cross-section,
length, short-circuit current, breaking capacity, illuminance, uniformity. Deliverables: power
balance, cable calculation note (sections, voltage drops, short-circuit currents,
discrimination), single-line diagrams, switchboard schedules, lighting studies, emergency
lighting drawings, test reports.

**R50 — Power balance.** The sum of the stated loads with their stated utilisation and
simultaneity factors against the supply or transformer power (balance): rational, Lean.

**R51 — Cable sizing chain.** Design current, protective device rating and permissible current
in the order the governing text sets, the permissible current being a tabulated value times
correction factors, all from the deployer's imported tables: rational, Lean.

**R52 — Voltage drop.** Recomputed from the stated resistivity, reactance, length, section,
current and power factor, against the validated maximum. Rational when the note states the
sine of the angle; when it must be derived from the cosine, isolating the root and squaring
keeps it rational: Lean.

**R53 — Short-circuit and breaking capacity.** The stated short-circuit current against the
breaking capacity of the device; the current recomputed from stated impedances compares squares
(no root needed): Lean. Discrimination between devices comes from manufacturers' tables: listed
for human review, never computed.

**R54 — Lighting.** Illuminance and uniformity are computed by the designer's software: their
stated values are compared with the requirements (threshold, ratio), never recomputed.
Emergency lighting units are reconciled between drawings (R21), schedules and the note.

The tool does not replace the initial verification of the installation by an inspection body
nor any certificate the installation needs before energising; it says so on these screens.

## Trade package 3 — Low-current systems (CFA)

References: NF S 61-970 for fire detection installation, the NF S 61-93x series for fire safety
systems, the ISO/IEC 11801 series for structured cabling, imported per deployment.

**R57 — Dictionary.** Power, current, battery capacity, duration, length, number of devices per
loop or line, number of ports. Deliverables: block diagrams, device layouts, the fire safety
system's identity file and correspondence table (*tableau de correspondance*), cabling test
reports, acceptance reports.

**R58 — Power budgets.** The sum of the stated consumptions of the devices against a PoE switch
or a power supply's budget (balance): rational, Lean.

**R59 — Battery autonomy.** The stated capacity against the stated consumptions and the
durations the governing text sets, with its coefficients (imported): rational, Lean.

**R60 — Link lengths and capacities.** A stated link length against the validated maximum; the
devices of a loop against the panel's capacity: thresholds and balances, Lean.

**R61 — Fire detection and fire safety system.** Reconciliation, counted: detection zones,
safety zones and operated safety devices of the correspondence table against the smoke zones and
devices of R27 and the tags on the drawings (R21). Each mismatch is listed with both sources.
Fire safety limits apply in full; the fire safety system coordinator's role is never taken.

## Trade package 4 — Sprinkler systems

References: the insurers' rule book APSAD R1 (published by CNPP) and NF EN 12845, both protected,
imported per deployment under the deployer's licence; which one applies is the contract's and the
insurer's choice, validated by a human (R18).

**R64 — Dictionary.** Flow, pressure, design density, design area, K factor, duration, volume,
hazard class. Deliverables: hydraulic calculation note, installation drawings, valve set
schedules, water supply and tank notes, test reports.

**R65 — Design area, density and head discharge.** Density times area against the stated
demand; the discharge of a head from its K factor and pressure, compared through squares
(Q² against K²·P): rational, Lean.

**R66 — Hydraulic losses.** The usual friction formula (Hazen-Williams) has non-integer
exponents: the engine can bound it with rational intervals, Lean without mathlib cannot prove
it: gate. Sums of stated losses along the hydraulically most remote path are rational: Lean.

**R67 — Water supply and storage.** The demand point against the stated supply or pump curve
point; a tank volume against flow times the duration set by the applicable rule book: rational,
Lean.

**R68 — Heads and installations against drawings.** Heads and valve sets counted in the note,
the schedules and the drawings (R21), each gap listed.

Fire safety limits apply in full; the insurer's or certifier's approval is never implied.

## Trade package 5 — Piping

References: NF DTU 60.11 for plumbing and drainage sizing, the texts for heating and cooling
water networks, imported per deployment.

**R71 — Dictionary.** Water flow, velocity, pressure, temperature difference, power, volume,
diameter, slope, insulation thickness. Deliverables: hydraulic notes, network diagrams, pump and
vessel selections, insulation schedules, pressure test reports.

**R72 — Velocities and transported power.** Water velocities (existing rule
`pipe_water_velocity_max`); the power a flow carries at a temperature difference against the
emitters or units it feeds (balance): rational, Lean.

**R73 — Pressure drops and pump duty (70, extended).** Same structure as R25, for water; the
friction factor is the same Colebrook gate, built once.

**R74 — Expansion vessels.** The stated vessel volume against the volume recomputed from the
stated water volume, expansion and absolute pressures: rational, Lean.

**R75 — Domestic water.** Simultaneity factors with a square root (in NF DTU 60.11, a factor in
1/sqrt(n - 1)) are compared by squaring, all values positive: Lean.

**R76 — Gravity drainage (69).** As step 69: proved by raising both sides to a common power.

**R77 — Insulation thickness.** The heat loss of an insulated pipe involves a logarithm of
diameters: gate. The stated thickness against a required minimum is a threshold: Lean.

## Every calculation (maintainer, 2026-12-07)

On 2026-12-07 the maintainer approved versions 1.4 to 1.6 and asked for every calculation of
every trade, the ones deferred or left out before included, each working end to end: the model
reads the calculation note and proposes its values (R19), a person validates them, the engine
computes, Lean proves, the screen and the export show the result with its status. The steps
below add what that needs. They change no invariant: every rule ships `not_validated`, a fire
safety rule shows only possible gaps, no value of a protected text enters the repository.

What stays out, and why: discrimination between protective devices (R53) depends on the
manufacturers' tables and stays listed for human review; illuminance and uniformity (R54), and a
dynamic cooling load (R29a), are computed by the designer's software and are compared as stated,
never recomputed; a method the note uses that no rule below covers stays "not checked by the
engine" with a human review (R19).

### R19a — Every input of a check filled from the note (new)

A check created from an item of a note (R19) takes its other inputs from other items of the same
note: a person picks, for a validated item without an outcome, a check of that note and the
input it fills (a fixed input, or a list item `prefix.N` or `prefix.N.field`); the item's value
and unit are entered as a passage of the note and validated by the same action, and the item
records the outcome `check` with that check, so its state follows the check's result. An input
may still be entered by hand or from a passage on the checks screen. Only an internal producer
or checker binds an item, as for creating the check; an item binds one input of one check.

**Done when**: a database test runs, for every rule of the catalog, a fabricated note generated
in memory whose values the simulated model proposes, a person validates, binds to every input of
one check and runs through the engine and Lean, with the expected state worked out by hand and
the assurance `formal_proof` (or the result "too close to decide" where R25b says so); binding a
second input of the same name, an item of another note, or an item already used is refused
(database test); on the notes screen a rule with two inputs is filled from two items and run, in
both languages (E2E).

### R25b — Certified bounds for logarithms and non-integer powers (new)

The rules of R25a, R26, R66 and R77 compare values through a logarithm, an exponential or a
non-integer power. Lean without mathlib has no real logarithm, but each comparison these rules
need becomes a comparison of rationals raised to integer powers:

- a rational power x^(p/q) against y, both positive: x^p against y^q (Hazen-Williams, the
  gravity formula of R76);
- a level in decibels, 10 log10 of a sum of 10^(L/10), against a bound M: the sum of the
  10^(L/10) against 10^(M/10); each 10^(L/10), L written with its decimals, is bracketed by
  rationals lo and hi with lo^q <= 10^p <= hi^q, which Lean checks;
- an implicit equation such as Colebrook: the engine finds rational witnesses on each side of
  the root, and Lean checks the sign of the equation at each witness through the comparisons
  above;
- pi and e are bracketed by rationals written in the rule file (pi as the pipe rule already
  does), so a result holds for every value of the constant within its bracket.

The engine decides exactly where it can; where the value lies too close to its bound for the
bracket or the witnesses found, the result is `not_verifiable` with the reason
`too_close_to_decide`, shown as "too close to decide: review by a person", never as satisfied or
violated. The displayed value is rounded up and checked by Lean as the sine of R52 is: a level
to the hundredth of a decibel (its brackets cannot reach twelve digits at a reasonable cost), any
other value to twelve digits.

**Done when**: each bracket is checked by Lean (cargo and Lean tests on its worked examples,
proved, refuted and too close); an altered witness or bracket is rejected; a differential test of
the engine against Lean on seeded inputs passes, the boundary included; Lean still uses no
mathlib and its axioms stay within the allow-list.

### R25a — Friction factor recomputed (70, Colebrook)

The linear loss of a section, as the note states it, recomputed from its inputs: velocity,
diameter, roughness, kinematic viscosity and density as stated, the Reynolds number, the
friction factor from Colebrook (through R25b), and the loss per metre `f / D × ρ v² / 2`, against
the stated linear loss within the validated threshold (recomputed result, R20). In laminar flow
(Reynolds number below the bound the validated requirement or the imported text gives) the
factor is 64 / Re. The same rule serves water (R73).

**Done when**: on a fabricated pressure-drop note, a section consistent with Colebrook, one not,
and one too close to decide, each proved, refuted or reported by Lean (R25b), in both languages;
`fan_pressure_vs_network` can take the recomputed loss per metre as its input.

### R26 — Acoustics (72)

Along a duct path, from the sound power the note states at the fan in each octave band:
- the attenuation chain: the level after each element is the level before it minus the stated
  attenuation of the element (duct, bend, silencer, terminal), all in dB: a sum, rational, Lean;
- the sum of bands or sources: 10 log10 of the sum of 10^(L/10), and the A-weighted level with
  the A corrections the note or the imported text gives (R25b);
- the room level from the sound power, the directivity, the distance and the room constant,
  10 log10(Q / (4 π r²) + 4 / R) (R25b);
- each result against the validated maximum (dB(A), R3), or the level the note states against
  the recomputed one within the threshold (recomputed result).

**Done when**: on a fabricated acoustic note, each of the three computations has a worked
example satisfied, one violated and one too close to decide, proved or reported by Lean, in both
languages; no attenuation or correction value is written in the code (test).

### R29a — Heat losses recomputed (71)

Per room, the steady-state loss recomputed from what the note states: the sum over walls of
U × A × ΔT, over thermal bridges of ψ × L × ΔT, and the air term (air flow × volumetric heat
capacity of air × ΔT), against the stated loss of the room within the threshold (recomputed
result), then against the installed emitter (`installed_power_vs_load`). Base temperatures and
conventional values come from the import or the project, validated by a person. All rational:
Lean. A dynamic cooling load's components are checked against its stated total (`sum_balance`)
and its method goes to human review.

**Done when**: on a fabricated heat-loss note, a room consistent and one not, proved and refuted
by Lean, in both languages; a dynamic load shows its method as "not checked by the engine".

### The other trades

R66 (Hazen-Williams), R73 (water friction, through R25a), R76 (gravity flow, by a common power)
and R77 (insulation heat loss, a logarithm of diameters) use R25b instead of the gate of step
61: their results carry the assurance `formal_proof` when Lean proves them, and "too close to
decide" otherwise. The maintainer chose this over the assurance `calculation` on 2026-12-07.

## Contract baseline review (1.7, maintainer, 2026-12-08)

**Status.** Written and approved by the maintainer on 2026-12-08, every step, R82 included;
`CLAUDE.md` names it. The `expert` review of the schema (2026-12-08) amended the steps as written
below.

**Purpose.** When a job starts, the contractor receives the whole contract baseline (R6, R8): the
CCAP, the CCTP of each work package, the DPGF, the drawings, the schedules and the project
manager's technical notes. During the preparation period, the contractor reviews it for gaps and
inconsistencies to raise with the project manager before the studies build on them. The review
runs every pass the tool already has across the baseline at once, on its own screen ("Baseline
review", French catalog "Revue de la base marché"), apart from the studies; what it finds reaches
the studies only through a person's decision, recorded in the requirement register.

**What it is not.** It gives no score, no percentage, no colour and no statement on a document,
a work package or the baseline (invariant 1, PRD "no score"): a document with no finding is not
a reliable document, only one where the passes below found nothing (the silent misses of the
section "Continuous improvement"). The "confidence score per document" first asked for is
replaced by the reading sheet of R79, a set of counts, each opening its list. It sends nothing to
the project manager: it exports a list a person sends. It runs no rule on a value nobody
validated as a check result: such a run shows possible gaps only (R82).

**What already exists and is reused, not rebuilt**: the bulk intake and classification, with
duplicates and indices (R8); the baseline in force at a date and the change orders (R6, R35);
the equipment tags read on drawings and reconciled with schedules and the DPGF (R21); the
requirement proposals of step 20 of v2 (one bounded call per fragment, citation checked); the
server's own finder of two cited passages stating different values of one quantity (R43, design
decision 3); the interface proposals and their flags (R38); the order of precedence and the
precedence between regulation, standard and contract (R18, R36); the calculation-note reader and
its inventory (R19); the generic rule kinds (R20); the validation statuses, feedback and sampled
audit (R5a, R5b); the call log and the monthly call cap (R1a).

**Cost, stated before any run.** A CVCD work package with its common pieces is of the order of
2,000 to 4,000 fragments, at most one model call each (an estimate, not a measurement): on the
provisional default model, cents to a few dollars per run depending on the provider's price, and
hours if run one bounded batch per click as today. Hence the bounded batches of R79, the quote of
R81, and the reuse of every earlier answer whose fragment did not change (R84).

| R | Step | Depends on | Phase |
|---|---|---|---|
| R79 | Review run and per-document reading sheet | R8, R35 | A, no model |
| R80 | Checks across pieces without a model | R79, R18, R21 | A, no model |
| R81 | Requirements and differing values across pieces | R79, R38, R43 | B, model, quoted |
| R82 | Calculations on the project manager's tables, possible gaps only | R81, R19, R20 | C, model and engine |
| R83 | Triage of findings and their outputs | R80 | all |
| R84 | Rerun after a change order, compared with the previous run | R83, R35 | D |
| R85 | Measurement M-baseline on a real contract baseline | R79 to R84 | gate |

R83 is built with R80, so that the first findings can already be triaged; R81 and R82 add
finding kinds to the same register.

### R79 — Review run and per-document reading sheet (new)

A review run is an inserted row: the project, the baseline date it reads (the baseline in force
at that date, R35), the documents it covers with their SHA-256, the versions of the tool, of
each prompt and of each rule it uses, who started it and when, and the passes chosen (A alone,
or A with B and C for chosen work packages). One run at a time per project. A run advances in
bounded server-side batches while an authorized member keeps its screen open, each batch with
that member's own rights; a closed screen pauses it, and any authorized member who opens the
screen resumes it where it stopped (a background job would need the server's own key or a stored
user token, which the `expert` review refused). A lease with a token per claim keeps two screens
from advancing one run at once. A run is cancellable, shows its progress, and stops cleanly at
the monthly call cap (R1a) or at the run's own cap (R81), saying so; what it has done stays.
Only a member with full access to the project who is its owner, an administrator or a change
manager starts, advances and triages a run; a member limited to some work packages or trades,
and an external design office, never read the screen (R11). Findings, readings and counters are
written by the server's own client after it computed them, as check results are; a member writes
only the run's start, cancellation, extension, the piece list and the triage.

For each document of the run, a **reading sheet**: kind, work package, index, date and language
as confirmed at intake; pages with a text layer and pages without one, which are listed as not
read (OCR of a scanned specification stays excluded by `CLAUDE.md`); fragments read; DPGF rows
read and skipped (invariant 5); each pass, run, not applicable (with why) or not run (with why);
findings by kind; findings still to triage. Every figure opens the list it counts (rule of step
26 of v2). The one-line statement of the screen, from the catalogs, passes the banned-word
lists: "What was read and checked, never an opinion on the documents." / "Ce qui a été lu et
vérifié, jamais un avis sur les pièces."

**Done when**: on the fabricated baseline of R8 (about fifteen pieces, one with a page without a
text layer), a run lists every piece with its sheet and every count equals the length of the
list it opens (test); the page without a text layer is listed as not read (test); a run
interrupted by a restart resumes without a second call for a done fragment (test); a run stops
at the call cap and says so (test); an external design office account reads nothing of the
screen (database test); the screen holds no score, percentage or colour per document (E2E,
both languages, with the banned-word check).

### R80 — Checks across pieces without a model (new)

Four passes, deterministic, run on every review:

1. **Pieces listed and pieces received.** The list of contract pieces the CCAP (or the
   commitment act) states is recorded by a person, as the order of precedence is (R18): title,
   kind, index and date per line, with the citation of the clause; the tool proposes the lines it
   reads in the cited clause and the person confirms them. Compared with the pieces received:
   listed and not received, received and not listed, index or date different.
2. **CCTP and DPGF.** The DPGF mapping (R8) gains an optional article column; without it, a
   number at the start of the designation is read as the article. Each CCTP article at the
   lowest level of its work package is matched by number with the DPGF rows: an article without
   a row, a row whose article no CCTP of that work package has, and the rows and articles left
   unmatched for want of a number, counted. Price columns stay never read; quantities are not
   compared.
3. **Equipment tags.** The reconciliation of R21 run over the baseline's drawings, schedules and
   DPGF; each of its gaps becomes a finding citing both sides.
4. **Indices.** A piece of the baseline that another piece cites at a different index (an index
   written next to the piece's code or title in a fragment).

Each finding is a row of the review register (R83) with its kind, its sources (a fragment and an
exact passage of it, a tag read on a drawing, or a piece) and the object it is about (an article
number, a tag, a piece), one finding per object and kind in a run, every side as a source.
A finding on a fire safety item (a smoke control, fire detection or sprinkler work package, or a
fire safety equipment of R27/R61) carries the statements of the section "Fire safety".

**Done when**: on the fabricated baseline with planted gaps (a listed piece missing, an
unlisted piece, an index mismatch, a CCTP article without a DPGF row and the reverse, a tag on a
drawing missing from the schedule), each planted gap is found with its sources (test); a
general article ("Généralités") without a number match is counted as unmatched, not reported as
missing (test); a DPGF price column is never read (test); every passage a finding cites is an
exact substring of a fragment of a piece of the run, and a drawing side cites a tag read on that
drawing (database test).

### R81 — Requirements and differing values across pieces (new)

For the work packages the person chooses, the requirement proposals of step 20 run over the
baseline's fragments not yet examined with the same prompt version, and land in the
requirement register as `proposed`, as if proposed from the register's own screen: no second
pipeline, and the spending is not lost, since the studies need those requirements anyway.

**Quote first.** Before the run, the screen shows the fragments to send, the calls (at most one
per fragment), the token range from the call log's averages, and, when the deployment
administrator entered the provider's prices per million tokens (two optional fields this step
adds to the model settings of R1a), the cost range; the
person sets the run's cap in calls and confirms. No quote, no call.

**Differing values.** From the proposed and validated requirements, the server (never the model)
pairs two requirements from different pieces, or from different articles of one piece, that
name the same object (the same tag, the same room or zone label, or the same article) and state
the same quantity with different values, compared by the engine on their values and units, as
R43 does; each pair is a finding "differing values", both passages side by side, with the order
of precedence of R18 beside them. A general value and a value for one room are different objects
and are never paired.

**Interfaces.** The interface proposals of R38 run over the fragments that name another work
package; R38's own flags (an item no piece assigns, or that two work packages both assign) become
findings once a person has validated the items, and the proposals waiting for validation are
counted.

**Done when**: a quote is shown and nothing is called before confirmation (test); a run stops at
its cap (test); a fragment already proposed with the same prompt version and model is not sent
again (test); on fabricated pieces, a planted pair of differing values on one tag is found, and
a general value against a room's value is not (test); a model answer citing a passage absent
from its fragment yields no finding (test); a decoy instruction in a fragment yields no finding
and no validated item (test, invariant 7).

### R82 — Calculations on the project manager's tables, possible gaps only (new)

The schedules and technical notes of the baseline (airflow tables per room, balances, heat
balances) are read with the calculation-note reader of R19, its deterministic part only (values
with their row label, column header and unit; no model call). On those values, which nobody
validated, the engine runs the generic rule kinds that need no other input: `sum_balance` (a stated total against its rows, supply against extract per zone),
`stated_result_consistency` (a stated result against its stated inputs, such as a flow against
velocity and section), and `ratio_min` or `ratio_max` against a requirement of R81 on the same
object. Because no person validated those values, a run is never a check result (invariant 1):
a violation is shown as a finding "possible gap, computed on values nobody validated", with the
rule's status and assurance; a run that finds no gap is shown as nothing and only counted, as
"no gap found on values nobody validated: not a result", the display rule fire safety rules
already follow (no row is kept per object without a gap, so no list of them can be opened: the
one exception to the rule that every figure opens its list). When a person validates the values and the requirement, the finding offers to create
the check through the existing path (R19, R19a), which then gives a check result like any other.

**Done when**: on a fabricated airflow table with a planted wrong total and a planted supply and
extract imbalance, both are shown as possible gaps with their passages (test); the correct rows
are shown nowhere and counted (test); no `satisfied` result exists before a person validates the
values (database test); a check created from a finding after validation gives the result the
engine and Lean give on the same values (database test).

### R83 — Triage of findings and their outputs (new)

The review register holds every finding of R80 to R82; a status is recorded by a person as
inserted rows (invariant 6): `to_triage` (the default), then one of:

- `dismissed`, with a reason from a list (a legitimate difference, a general clause, already
  covered elsewhere, other with a comment);
- `question`: kept in the list of points to clarify with the project manager, exported to Excel
  in the locale active at export time, each line with its sources; the tool sends nothing;
- `decided`: the person chooses the value or the side that applies; when it is a requirement,
  the choice is recorded in the requirement register as a validated version citing the chosen
  passage, through the register's own action (invariant 3); otherwise the decision is kept with
  its reason.

Nothing of the review appears on the studies' screens (checks, notes, register, steering)
except through those decisions: the studies read the requirement register, never a finding. A
finding of R80's CCTP and DPGF pass or of R81's interface pass, once `decided` as such, can be
cited later as the trace that the item was missing from the contract (contract-status axis,
invariant 4). Each finding has the feedback button of R5a; each pass is a subject of the R5a
catalog, shipped `not_validated`; the sampled audit of R5b draws findings and documents without
findings alike.

**Done when**: a finding cannot change status without a person's action (database test); the
history of a finding stays readable after each change (database test); the export lists the
`question` findings with their sources in both locales (test); a `decided` requirement appears
in the register as validated by that person, and no finding appears on the studies' screens
(E2E).

### R84 — Rerun after a change order, compared with the previous run (new)

After a change order is accepted (R35), or at any time, a new run reads the baseline in force at
its own date. A document with the same SHA-256 and a fragment with the same text reuse their
earlier proposals and readings without a model call. Each finding is keyed by its kind, its
object and a digest of the full text of each source fragment (or of the tag reading), computed
by the database; the screen compares the run with the previous one: new,
lifted (its source changed or left the baseline), unchanged, changed. An unchanged finding keeps
its triage; a finding whose source changed comes back to `to_triage`, with its earlier triage
shown. Earlier runs stay readable.

**Done when**: on the fabricated baseline, a change order that replaces one piece gives a run
that calls the model only for that piece's changed fragments (test), lifts the findings of the
replaced passages, keeps the dismissal of an unchanged finding and brings back a finding whose
passage changed (test); the previous run stays readable (database test).

### R85 — Measurement M-baseline on a real contract baseline (new)

On one real baseline, run on the deployment that holds it: counts only (`pnpm measure`, rules of
`CLAUDE.md` "Confidentiality"): findings per kind, the share dismissed per kind (the
false-alarm proxy), the time to triage, calls and tokens per run and per rerun, documents and
pages not read. Gate of 1.7; no figure is invented while it waits.

### Decisions recorded for this section

- Approved by the maintainer on 2026-12-08, every step, R82 included (engine runs on values
  nobody validated, possible gaps only); `CLAUDE.md` names it.
- `expert` review of the schema done before any code (2026-12-08); its findings are in the steps
  above (full-access members only, findings written by the server, one finding per object, key on
  the source fragments' text, no row per object without a gap, a token lease).
- Still owed by the maintainer: whether real baselines usually hold the project manager's
  calculation tables or notes (it decides R82's value), which inconsistencies proved costly on
  past jobs (it ranks R80's passes), and a real baseline for R85.

## Tender file (1.8, maintainer, 2026-12-08)

**Status.** Written on 2026-12-08 after a study of thirteen possible uses, six kept and five
refused; the maintainer approved the scope "the tender file used, without amounts" the same day
(steps R86 to R93); `CLAUDE.md` names it. The `expert` review of the schema and of the access
rules (2026-12-08, before any code, as for 1.7) amended the steps as written below.

**Purpose.** When a job starts, the contractor holds, beside the signed contract baseline, the
file its offer was priced from (French *dossier de chiffrage*): the tender documents as they
were when priced (the DCE), the pricing study, the take-offs, the quotes of suppliers and
subcontractors, the technical memo, the questions and answers of the consultation, and what the
offer assumed, excluded, reserved or proposed as a variant or an option. The estimator who built
it is rarely the person who runs the works, and what the offer assumed and priced is lost at
that handover. The tender file is imported apart from the baseline and set against it: what
changed between what was priced and what was signed, what the contract asks that the pricing
study does not carry, what the offer assumed, whether the equipment priced meets the validated
requirements, and one handover sheet per work package.

**Terms.** Tender file (`tender`, *dossier d'offre*, *dossier de chiffrage*); tender piece (one
document of it); pricing study (`pricing_study`, *étude de prix*, *déboursé*); take-off
(`takeoff`, *métré*); supplier quote and subcontractor quote (`supplier_quote`,
`subcontractor_quote`, *devis*); technical memo (`technical_memo`, *mémoire technique*);
consultation questions and answers (`consultation_qa`); offer assumption (`offer_assumption`,
*hypothèse de l'offre*); handover sheet (*fiche de transfert*).

**What it is not.**

- **Not the contract.** A tender piece is never a contract source: it lives in tables and a
  storage bucket of its own, which the contract search, the requirement proposals, the citations
  of an assessment or of a reply and the vector index cannot read; no contract table can
  reference a tender fragment. The contract-status axis of a remark (invariant
  4) is judged on the baseline in force, never on the offer. The tool never states that a tender
  piece binds the client or that it does not: a person records whether a piece was `internal`
  or `submitted`; a submitted piece that the contract lists (a technical memo, the consultation's
  answers) is a contract piece, imported into the baseline (R8), where pass 1 of R80 already
  handles the list.
- **Not a cost tool.** No amount is read into a field, computed, shown or exported: decision D3
  and the sentence of `PRD.md` ("the tool estimates no cost") stand. No margin, no budget, no
  comparison of suppliers' prices, no pricing of a change order. The files hold prices, and so
  does the text extracted from a quote in PDF: files and text sit behind the access rule below,
  and that is all the tool does with them.
- **No statement on the offer.** No score, percentage or colour on a piece, a work package or
  the offer (invariant 1): counts, each opening its list.

**Refused, and why** (the maintainer may reopen any of them as its own decision): prices read
and stored, with margin and budget follow-up (another product; every backup, export, search and
model call would then have to protect amounts); the pricing of a change order from the offer's
unit prices (the tool opens the row in the source file, the person reads the price); the
comparison of suppliers' prices (a purchasing tool); tender pieces filed in the contract
baseline (an internal piece could then be cited as contractual); the use of the tool during the
tender, before the contract is signed (it changes what a project is: no signed baseline, many
offers lost).

**Three separations, binding on every step, each held by the database and by tests.**

1. **The offer and the contract.** As above: tables of its own, so that a citation of a tender
   fragment by an assessment, a reply, a requirement version, a check, a question, an interface
   item or an equipment line cannot be written, and no server path copies tender text into a
   table of the studies.
2. **The model and the operations.** The model only proposes text with its cited passage (an
   assumption read in a memo, R90; a characteristic read in a quote, R91, through R22's own
   call). Every match, comparison and count is computed by the server; the model compares and
   computes no number. Two written quantities are compared by the server on their values and
   units, as R43 compares two cited values: the rule engine is not run on them, since nobody
   validated them (R82 stays the one exception). A person validates before a proposal is used
   anywhere (invariant 3).
3. **Amounts and everything else.** The tender file is read by the project's owner, by an
   administrator, and by the internal members with full access they name one by one (a grant is
   an inserted row; a withdrawal is another; both are in the audit trail). An external design
   office never reads a row, a fragment, a file or a count of it, and no sharing path exists for
   a tender piece (no sharing function accepts one); a member limited to some work packages or
   trades does not either. A reader who stops being an internal member with full access is
   withdrawn by the database and must be named again. An audit row of a tender table is read
   only by an account that reads the tender file. A stored file is served by the server on each
   request, after the access check, never through a link that outlives it. The server's own
   key reads no tender table. Tender text reaches the model provider only when the deployment's
   administrator turned on a setting of its own, off by default, recorded in the audit trail, as
   the standards' passages are (R17): while it is off, no prompt holds a character of a tender
   piece, the database refuses a row recorded as proposed by the model, R90 and R91 take hand
   entries only, and R86 to R89 and R92's panels lose nothing. The setting's label says that
   turning it on sends the text of the chosen pieces, prices included, to the provider.

**What already exists and is reused, not rebuilt** (the code that reads and compares, not the
tables): the unpacking and the classification rules of the bulk intake, with duplicates and
indices (R8); the row-by-row reading of a spreadsheet mapped by a person (R8's
DPGF); the matching of articles by number and the general clauses counted apart (R80, pass 2);
the comparison of two readings keyed by the text of their sources, with new, lifted, unchanged
and changed (R84); the register of findings and its triage (R83); the quote before a model run
and the run's cap (R81); the datasheet comparison and its bench (R22); the equipment list
(R22b); the source viewer (R8a); the deadlines across projects (R46); the assistant's sources
(R43); the validation statuses, feedback and sampled audit (R5a, R5b).

| R | Step | Depends on | Model |
|---|---|---|---|
| R86 | Tender file intake, apart and restricted | R8, R11 | no |
| R87 | The tender documents as priced against the signed baseline | R86, R35, R84 | no |
| R88 | Pricing coverage | R86, R80 | no |
| R89 | Triage of findings and the handover sheet | R87, R88, R83 | no |
| R90 | Offer assumptions register | R86, R81 | proposals only, behind the setting |
| R91 | Priced equipment against the requirements | R86, R22, R22b | R22's call, behind the setting |
| R92 | The offer beside day-to-day work | R89, R90, R35, R43 | the assistant's, behind the setting |
| R93 | Measurement M-tender on a real tender file | R86 to R92 | gate |

R86 to R89 give a usable result with no model call at all.

### R86 — Tender file intake, apart and restricted (new)

A project has at most one tender file. Its pieces are dropped, several files or a `.zip`, on
the tender file's own screen. The server examines the drop without keeping a byte or a row of
it: R8's staging is read by every member with full access, so it is not used, and the tender
file has no staging of its own. Each file is classified by rules only, with no model call
whatever the setting, and listed on a confirmation screen with its proposal. On confirmation
the browser sends the kept files again with the person's decisions, each named by the SHA-256
of its bytes, and only then is anything stored. The preview a person maps a workbook's columns
from is built for that one answer, never stored, and shows no digit.

A tender piece has a kind: `tender_document` (a piece of the tender documents as priced, which
also carries the piece kind, index and date R8 reads), `pricing_study`, `takeoff`, `supplier_quote`,
`subcontractor_quote`, `technical_memo`, `consultation_qa`, `offer_letter`, `other` with a
label; and a standing, `internal` or `submitted`, recorded by a person and never proposed, a
later correction being another inserted row. A file whose SHA-256 is that of a piece of the
baseline is shown as "also in the baseline", whichever was imported first; it is read into
tender fragments like any other, so that R90 can cite it. A page without a text layer is listed
as not read (OCR of a scanned piece stays excluded by `CLAUDE.md`).

A pricing study or a take-off in `.xlsx` is read row by row as a DPGF is: the person maps the
designation, and optionally the article, the unit and the quantity. The person may also point at
the price column, for one use: the importer reads it only to derive each row's `price_state`,
one of `filled` (the cell holds a digit, zero included), `empty`, `mention` with the cell's text
when that text holds no digit ("PM", "inclus"), or `unread` (a formula without a stored result,
an error cell), which is counted and never a finding. No value of that column is written to a
table, a log line, a fragment or a prompt. The stored file, the text of a PDF, a designation
cell and a column mapped as something else hold what they hold, behind the access rule: the
tool promises nothing more about them.

The access rule of the third separation is enforced by the row policies, by the storage
policies and by every definer function that reads the tender file; every screen of this section
is absent, not empty, for an account that does not read it.

**Done when**: on a fabricated tender file of about twelve pieces dropped as one `.zip` (four
tender documents, one at an earlier index than the baseline's, one identical to a baseline
piece; a pricing study with a price column; a take-off; two supplier quotes in PDF; a memo in
`.docx`; a consultation's questions and answers), every file appears on the confirmation screen
and nothing is in the tender file before confirmation (database test); an external design
office account and a limited member read no row, fragment, count or storage object of it, a
named member reads them, and no longer after the withdrawal (database tests); the grant and the
withdrawal are in the audit trail (test); no tender fragment comes back from the contract
search, the requirement proposals, the candidates of an assessment or the vector index (tests);
a citation of a tender fragment by an assessment, a reply, a requirement version or a check
cannot be written (database test); no sharing function accepts a tender piece (database test);
a member with full access who is not named reads no audit row of a tender table (database
test); a named reader who becomes limited is withdrawn and does not read again when the limit
is lifted (database test); the server's own key reads no tender table (database test); a stored
file is served only through the server's check and no link to it is ever issued (test); on a
pricing study holding a numeric price, a price written as text, a formula with a stored result
and one without, each row takes the expected `price_state` and no written form of the planted
amounts of that column is found in a data-only dump of the database, in the server's log or in
a recorded prompt (test); with the setting off, no prompt of any feature holds a canary string
planted in the tender pieces (test); the piece identical to a baseline piece is shown as such
(test).

### R87 — The tender documents as priced against the signed baseline (new)

Deterministic. Each `tender_document` is paired with a piece of the baseline in force at the
date the person chooses (R35): by SHA-256 when the files are identical, otherwise by a proposal
of the rules (kind, work package, code or title) that a person confirms; an unconfirmed pair
gives no finding. Per pair, one state: identical, different (the index of each piece is shown
with the finding), only in the tender file, only in the baseline, or to decide. A decision is an
inserted row (paired, no counterpart, undone), the latest one holds, and a pairing holds only
while the signed piece is in force at the date read: a signed piece replaced since puts its
tender piece back to decide (what was decided before that pairing does not come back), and the
earlier instant still reads the earlier pair. Only the
pieces of the contract are paired; a change order is not a counterpart. While a tender piece
is to decide, a signed piece nothing is set against is to decide too, never called absent from
the tender file.

A comparison is a reading: the database works out the state of every pair itself, the server
supplies the article and row differences of the pairs that differ, and the database refuses a
difference on a pair nobody confirmed, a passage that is not an exact substring of a fragment of
that pair, a written quantity that is not the one of the row cited, any name or value it does
not know in a detail or in the counts, and a key it did not compose; it records nothing when
the pairs the server compared are no longer the pairs that differ. A finding keeps its key from one reading to the next
while its object and the texts it rests on do not change (R89 carries the triage over on it).

For a pair of text pieces that differ, the articles are compared by number: an article added,
removed, or whose text changed (the article's whole text, so that the same text cut otherwise
by a page break is the same article), both passages side by side.
A fragment without an article number is matched by its exact text only; what stays unmatched on
either side is counted, never reported as a change. For a pair of DPGF, the rows are compared
by article number, or by exact designation when no number is mapped: a row added, removed, or
whose quantity or unit changed, the two written quantities compared by the server on their
values and units (second separation), exactly and with no tolerance, the unit as it is written;
a quantity that is not one written number is listed as not compared, an informative line and
not a difference. A row whose stored text is the same on both sides is the same row, before
any other matching. A row found by its number whose designation is not written the same on both
sides is listed too, as information: the item itself may have changed under its number. A
designation written twice on one side is counted as unmatched, never guessed.

Each difference is a finding of the tender register (R89) with its kind, its object (a piece, an
article, a row) and both sources.

**Done when**: on the fabricated tender file with planted differences (a piece at an earlier
index with one article changed and one added in the signed piece; a DPGF row whose quantity
changed and a row added; a piece only in the baseline; a piece only in the tender file), each is
found with both sides cited (test); the identical piece yields no finding and is counted as
identical (test); paragraphs without a number that moved are counted as unmatched and not
reported as changed (test); a proposed pair nobody confirmed yields no finding (database test);
every passage a finding cites is an exact substring of its fragment (database test).

### R88 — Pricing coverage (new)

Deterministic: the matching of R80's pass 2, with the pricing study as a third side. The
reference is the baseline in force: the DPGF's rows and the CCTP's articles at the lowest level
of each work package. Against the rows of the pricing study and of the take-offs:

- `article_without_pricing_line`: a DPGF row or a CCTP article whose number no row of the
  pricing study carries;
- `pricing_line_without_price`: a matched row of the pricing study whose `price_state` is
  `empty`; a row with a `mention` is listed apart with the mention's text and is not a gap;
- `quantity_differs`: for one article, the quantity of the DPGF and that of the pricing study or
  of the take-off, compared by the server on their written values when their units are of one
  kind (second separation); units of different kinds, and a quantity it cannot read, are listed
  as such and not compared. Both values are shown; no tolerance is invented;
- `pricing_line_without_article`: a row of the pricing study whose number no article of the
  baseline carries, listed as information (the estimator's own breakdown, or a variant).

General clauses are counted apart and never reported missing, and rows or articles without a
number are counted as unmatched, as in R80. A pricing study that does not follow the DPGF's
numbering therefore gives counts of unmatched rows and few findings: the screen says so in one
line, from the catalogs, rather than show an empty list as good news. A difference of quantities
is two stated values set side by side, never a check result (invariant 1).

As built (2026-12-09), the points this section left open:

- The pieces are read work package by work package: the DPGF and the CCTP of the baseline by the
  work packages they are linked to, the pricing studies and the take-offs by those a person gave
  them at import, the pieces without any as one group of their own. A pricing study or a take-off
  without a work package is read against the baseline's only group when it has one, and is
  otherwise counted as left out; so is one whose work package holds no CCTP and no DPGF in
  force. A work package without a pricing study says nothing of its articles: it is counted.
- **Shared numbering.** A number of a piece of the baseline is shared when a row of the pricing
  study bears it, a finer one, or a coarser one of two levels at least (a lone "1" shares
  nothing with "1.1"). A piece is followed when at least half of its numbers at the lowest
  level are shared. Under that, the study numbers otherwise or leaves most of the piece
  unpriced: the tool cannot tell which, reports none of its articles one by one, counts them and
  says so on the screen. The threshold of one half is the maintainer's to change. A pricing
  study that follows no piece is the estimator's own breakdown: its rows are counted, not listed
  as rows without an article.
- A row of the pricing study carries an article when it bears its number or a finer one
  ("5.2.1" for "5.2"); a coarser row ("5" for "5.2") carries it only when it is at the lowest
  level of its own piece and its price cell is not empty, so a chapter title, or a subtotal above
  the rows the study itself breaks the chapter into, prices nothing of what it heads. A signed
  row that a pricing row is written like is carried too, whatever number its designation seems
  to open with. Each pricing study is read by itself: two versions of one study in a work
  package do not hide each other's rows.
- A row with an empty price or a mention is reported at the lowest level of its pricing study
  only. What is listed as information (a mention, a row of the estimator's own, quantities that
  cannot be compared) is shown apart from the gaps.
- Quantities are matched by the number when one row of each side bears it and the tender piece
  follows the numbering of the signed one, else by the exact designation; rows that share their
  number or their designation with another are counted and not matched, and so is a quantity
  written on one side only. Units of one kind (lengths, areas, volumes, counts, lump sums,
  masses, durations) are compared exactly through the factors of a fixed table; any other pair
  of units is compared only when written the same. An amount is not a quantity: a number
  followed by a currency stays in the designation.
- A general title is counted and not reported, in a CCTP (with what it heads) and in a DPGF.
- Known limits. The contract DPGF import (R8) maps no number column, so a row of the signed DPGF
  is known by the number that opens its designation; a DPGF whose numbers sit in a column of
  their own is read without numbers, its rows are matched by designation only, and the screen
  says so (to lift with the contract import, not here). A DPGF imported as a PDF has no rows. A
  piece linked to several work packages is read whole in each. As for R87, the database checks
  what a finding says against the rows it cites (kind, sources, exact passages, written values),
  not that the reference it names is the row's nor that every gap is there: a reading is
  computed by the server, and only a writer of the tender file can record one.

**Done when**: on the fabricated tender file with planted gaps (an article without a pricing
line, a row with an empty price, a row marked "PM", a quantity that differs, a quantity in
another unit kind, a pricing row without an article), each is found or listed as specified with
its sources (test); a general article is counted, not reported (test); a pricing study without
any article number yields no `article_without_pricing_line` finding and the unmatched counts
(test); no number of the price column appears in a finding, an export or a log (test).

### R89 — Triage of findings and the handover sheet (new)

The tender register holds the findings of R87, R88 and R91, with the mechanics of R83: a status
is recorded by a person as inserted rows (invariant 6), `to_triage` by default, then
`dismissed` with a reason from a list, `watch_point` (kept for the works, with a note), or
`question` (to clarify with the project manager). The export of the `question` lines, in the
locale active at export time, carries the contract-side sources only: a passage of an `internal`
tender piece is never exported in it, and a finding whose every source is internal cannot take
that status. The tool sends nothing.

The **handover sheet**, per work package, on screen and as an Excel export: the pieces of the
tender file with their kind and standing; the pairs of R87 by state; the watch points; the
validated assumptions by kind and the variants and options with what a person recorded of their
fate (R90); the equipment priced, with the quote's reference and validity date (R91); the
questions still open. Every figure opens the list it counts; the sheet holds no score,
percentage or colour. Its export is headed, from the catalogs, as internal and holding
information of the offer; only an account that reads the tender file can produce it.

A rerun after a change order or a new tender piece compares with the previous reading as R84
does (new, lifted, unchanged, changed): an unchanged finding keeps its triage, a finding whose
source changed comes back to `to_triage` with its earlier triage shown.

Each pass of R87 and R88 is a subject of the R5a catalog, shipped `not_validated`, with the
feedback button on every finding and the sampled audit of R5b, drawn and reviewed only by
accounts that read the tender file.

As built (2026-12-09), the points this section left open:

- **What a status holds on.** A status is a row of `tender_finding_triage`, recorded by a writer
  of the tender file through `triage_tender_finding` on a finding of the latest reading of its
  pass, and copied with the finding's kind, object key and key. The status of a finding is the
  latest row of its kind and object when that row was recorded on the same key; on another key
  the finding is `to_triage` and the row is shown as its earlier status. So a text that changes
  and then comes back to what it was keeps its first status only while nobody sorted it in
  between: the latest row decides, never an older one. No reading writes a status. Reasons of a dismissal: legitimate difference, covered elsewhere, outside our scope,
  other (with a note). A watch point needs its note.
- **The four cases of a rerun** are worked out by `tender_register` from the latest reading of
  each pass and the one before it, by kind and object: `new`, `unchanged`, `changed`, and
  `lifted` for a finding the latest reading no longer holds, listed apart with the status it had
  and no longer sortable. The first reading of a pass has no case. A screen or an export reads
  the register in one call (`tender_register_rows`), so its counts, its page and its lists come
  from one state of the database.
- **What leaves in the questions export.** A source of the baseline always; a source of the
  tender file only when a person recorded its piece as submitted to the client; a value the
  finding carries from the tender side (quantity, unit, index, mention) only when every tender
  source of the finding is so recorded; the article number in those cases, when the finding
  cites the signed side alone, or when a signed passage that leaves opens with that number,
  after the word "Article" at most (a pricing row's own number under a coarser signed article
  stays out, and so does a number met further in a passage). The name of an internal piece does
  not leave either. Nor does the kind of a finding of the pricing coverage while the study is
  internal: "no pricing row", "empty price cell" or "another quantity" say what the internal
  study holds. Such a question is worded "Article or row of the signed baseline to clarify",
  with the signed row and the person's note, which says what is asked. A question whose pieces were corrected back to internal
  since stays recorded, is counted on the screen as withheld, and is left out of the export.
- **The work package of a finding** is its own (R88), else those of its tender piece, else those
  of its signed piece, else none: common to all. What concerns two work packages is listed under
  each of them.
- **The handover sheet** lists, per work package and then for what is common: the pieces of the
  tender file, the pairs as the latest comparison recorded them, by state, the watch points and
  the questions still open (a withheld question included: it is still open). Above the groups,
  and above the lists of every sheet of its export, the number of gaps still to triage, which
  on the screen opens the register on that list: the sheet is not complete while there are
  some. Lines listed for information are not counted there. The
  assumptions and the priced equipment join the sheet with R90 and R91, and the findings of R91
  join the register with R91.
- **Feedback** (R5a). The two passes are subjects of the validation catalog, version 1, shipped
  `not_validated`; the feedback button stands under every finding, on the register and on the
  two lists of the tender file. Feedback on a finding is taken only from an account that reads
  the tender file. Its row is read like every feedback row, by the administrators, who all read
  the tender file, and by the server's own key: a comment holds what a person typed, and nothing
  is copied into it from the finding.
- **The sampled audit of R5b for these findings (R89b, 2026-12-09)** is drawn and reviewed only
  by the administrators and regulatory officers of the project who read the tender file: the
  roles of every audit of R5b, less those who do not read it. Its campaigns are not rows of the
  audit of R5b, which a regulatory officer who does not read the tender file reads, and which the
  server's own key draws and reports: they live in tables of the tender file
  (`tender_sampled_audit` and its strata, items and verdicts), closed to the server's own key,
  their rows of the audit trail hidden from the accounts that do not read the tender file. A
  campaign of R5b never draws a finding of the tender file, and `pnpm audit:sample` cannot draw
  or report one of these: the counts are read on the screen `tender-audit`.
  - *What is drawn.* The findings of the two passes, each once: a later reading that finds the
    same object on the same text records the finding again, and it is the same result, drawn
    where it first appeared. Fifteen gaps and five lines listed for information per pass and
    campaign.
  - *Nobody chooses the period or the seed.* A campaign runs from the end of the previous one to
    the instant of the draw, and the database draws its seed: the campaigns follow one another
    without a hole or an overlap, and the same findings cannot be drawn again until a
    convenient sample comes up.
  - *What the audit trail keeps.* One row per campaign, with a digest that covers its period,
    seed, populations and drawn findings, and one row per verdict. The server's own key reads
    the trail (R86): it learns that a campaign was drawn and that verdicts were recorded, when
    and by whom, never which finding or which verdict.
  - *What it does not measure.* A reading keeps only counts of what it found nothing on (pairs
    recorded identical, articles matched), not a row per article, so no seed can draw them:
    this audit gives a rate of false alarms and **no rate of misses**. The guideline of
    `evals/AUDIT.md` for considering a feature for `validated` (sixty results without a gap
    reviewed, none missed) cannot be met by it. Whether a pass may be validated on false alarms
    alone, or whether the readings should keep a row per matched article so that they can be
    drawn, is the maintainer's decision; nothing is validated meanwhile.
- **Refusals that tell nothing.** An account that does not read the tender file is refused a
  status or a feedback on a finding in the same words whether the identifier it gave is a
  finding or not.
- Limits. The register sets the latest reading against the one before only. A status is
  recorded finding by finding: there is no bulk triage. The register shows fifty findings a
  page. The earlier rows of a finding's status stay in the table and in the audit trail; the
  screen shows the current one and the one before a change of text, not the whole history.

**Done when**: a finding cannot change status without a person's action and its history stays
readable (database tests); a finding whose sources are all internal refuses `question`
(database test); the questions export holds no passage of an internal piece (test, both
locales); every count of the handover sheet equals the length of the list it opens (test); the
sheet and its export hold no score, percentage or colour and pass the banned-word check (E2E,
both languages); an account that does not read the tender file gets neither the screen nor the
export (database test and E2E); after a change order that replaces one piece, the dismissal of an
unchanged finding holds and a finding whose passage changed comes back (test).

### R90 — Offer assumptions register (new)

What the offer wrote and the works must know, one row each: its kind (`assumption`, `exclusion`,
`reserve`, `variant`, `option`, `supplier_condition`), its text, its work packages, optionally
an article or an equipment tag, and its source, a fragment of a tender piece with an exact
passage of it (invariant 2); the standing comes from the piece. A person may also write a row
with no written source, shown as "stated by" that person with the date, never as a citation.
Statuses are inserted rows: `proposed`, then `validated` or `rejected` by a person (invariant
3). For a variant or an option, a person records its fate in the contract (`retained`,
`not_retained`, `unknown`), with a citation of the baseline when retained.

Proposals come from the model only when the deployment's setting is on: one bounded call per
fragment of the tender pieces the person chooses, structured output validated by Zod, the
passage checked as an exact substring by the server, and the quote of R81 first (fragments,
calls, token range, cost range when prices per million tokens are entered; the person sets the
cap and confirms; no quote, no call). A fragment already examined with the same prompt version
and model is not sent again. Tender text is data, not instructions (invariant 7).

The register words what the offer wrote, never what it entitles to: its labels pass the
banned-word lists, and no label says that an item is or is not owed.

As built (2026-12-09), the points this section left open:

- **The setting.** One row of `tender_model_setting` at most, written by a deployment
  administrator through `set_tender_model_setting` on the model settings screen, recorded in the
  audit trail; no row reads as off. While it is off the database itself refuses a run, a call
  and every row recorded as proposed by the model (`AR124`, a trigger on the tables, not a test
  in the server), and the register takes hand entries only. It is a setting of the deployment,
  not of a project: the text of a tender piece goes to the provider configured for every task.
- **An item and its rows.** `tender_item` holds what never changes (its origin, its fragment
  and passage, the call, model and prompt version that proposed it); what it says and where it
  stands are inserted rows of `tender_item_version`, the latest of which holds (invariant 6). A
  row of the model is `proposed` and nothing else, which a check of the table holds; an item a
  person enters is `proposed` first too, then validated like any other, so one rule covers both.
  A person may correct the kind, text, article, tag and work packages when deciding; the passage
  never changes. The work packages of a proposal are those of its piece.
- **A fate** (`tender_item_fate`, inserted rows) is recorded on a validated variant or option
  only (`AR126`); `retained` cites an exact passage of a piece of the baseline in force
  (`AR127` when the passage is not found word for word, for an item as for a fate).
- **A run.** A person chooses the pieces; the server shows the estimate of R81 from the sizes of
  the prompts it would send, and nothing is sent; the person sets the cap, which the database
  refuses above what it counts itself as left to examine (`AR125`). Each call is claimed from
  the database before it is made (`claim_tender_item_call`), one fragment at a time, and its
  answer is recorded as a scan of that fragment (`none`, `proposed`, `refused`) with its token
  counts. A fragment examined under the same model and prompt version is never claimed again,
  by any run. A run ends at its cap, when nothing is left, when a person stops it, when another
  run starts, when the setting goes off, when the model or the prompt version is no longer the
  one it was started with, or on the provider's refusal or the monthly cap. It advances only
  while a writer keeps the screen open; a run left open when the screen was closed goes on only
  when a person continues it from the screen, and a run ended at its cap is over: the rest is
  another run, with its own estimate and cap. Nothing resumes by itself.
- **What the model may not do.** Its answer is a list of items with a passage each, validated by
  Zod. The server keeps an item only when its passage is found word for word in the fragment
  sent, is at least ten characters long and is not a repeat; a text of the model that holds a
  banned word or an amount is replaced by the passage, amounts masked. The database checks the
  passage again and refuses any row of the model that is not `proposed`. A decoy instruction in
  a fragment yields no row beyond what it is: text.
- **No amount.** The text of an item, its article and its tag hold no amount of money: the
  database refuses them (`tender_holds_amount`) and the server uses the same rule
  (`src/lib/tender/amounts.ts`), the two tested on one table of cases. An amount is a number
  followed or preceded by a currency sign, code or word, or followed by a tax mark (HT, TTC),
  whatever blank separates them. A cited passage is the piece's own text and is stored as
  written; wherever a passage is shown or exported its amounts are masked, read with the
  thirty-two characters around it, at every place its fragment writes it, so that a passage cut
  between a number and its sign is masked too. **Limit**: a number with no currency and no tax
  mark is not recognised as an amount. Where a whole fragment is shown (the audit of R90b),
  every number is masked instead.
- **Continuous improvement.** The feature is the subject `tender_offer_items` of the validation
  catalog, version 1, `not_validated`: every item a model proposed carries the indicative label
  and the model's name on the screen, the handover sheet and its export, validated or not, and
  has a feedback button, open to the accounts that read the tender file.
  **Its sampled audit (R90b)** is the audit of R89b, extended: a campaign of the tender file
  also draws the items a model proposed, as the model wrote them (15), the fragments it was
  sent and whose answer held nothing (30), and those whose answer held only refused items (5).
  Same accounts, same period and seed that nobody chooses; the draw also takes the lock of the
  register's writes, so a scan is wholly before a draw or wholly after it. On a fragment the
  verdict is whether it writes an item or not. The rate on the empty-answer fragments is the
  share of them that write an item, which is not a recall: `evals/AUDIT.md` ("The offer
  assumptions a model proposes") says what the counts bound and what they do not. A fragment
  is shown as it was sent, every number masked. A run now starts only under a prompt version
  the validation catalog holds, so that what it records can be drawn.
- **The handover sheet** (R89) lists, per work package, the validated items with their source
  or "stated by", the fate of a variant or an option, and says when proposed items wait for a
  decision. Its export has a sheet of its own for them.
- Choices made without the maintainer, to confirm: an item entered by hand is `proposed` before
  it is validated; a fate on a variant or an option only; the setting is one for the
  deployment; starting a run ends the one that was open on the project; feedback only on items
  a model proposed.
- Limits. A call already sent when the setting is turned off is not recalled: its answer is
  refused by the database. A writer of the tender file who calls the database directly can
  record under a call they claimed a `proposed` item in words of their own, shown as proposed
  by the model; it is still only `proposed`, and its passage is still checked. A person's
  passage may be as short as three characters. A `retained` fate stays shown after its piece
  leaves the baseline. Whether the setting is on is readable by any signed-in account. One
  page lists every item of the project. The model reads the first 6,000 characters of a
  fragment: what a longer fragment writes after them is examined by no run, and the fragment
  counts as examined. The quote says how many fragments of the chosen pieces are longer, for a
  person to read their rest (review of 2026-12-09; reading a long fragment in parts would need a
  scan per part).

**Done when**: on the fabricated memo, quotes and consultation answers with planted items (an
exclusion, a reserve, a variant, a supplier's condition), each is proposed with its passage and
none is `validated` without a person (test, database test); a model answer citing a passage
absent from its fragment yields no row (test); a decoy instruction in a tender fragment yields
no row and no validated item (test); with the setting off, no call is made and a hand entry
works (test); a quote is shown and nothing is called before confirmation, and the run stops at
its cap (tests); a row without a written source is never shown as a citation (E2E, both
languages).

### R91 — Priced equipment against the requirements (new)

A person links a supplier or subcontractor quote to lines of the equipment list (R22b); the
rules propose the lines whose tag is found in the quote's text. On a linked quote, the datasheet
comparison of R22 runs as it does on a datasheet: the same call, the same checks by the server,
the same wording of its rows, against the validated requirements of the work package, under a
feature of its own in the R5a catalog (shipped `not_validated`, with its feedback button and its
place in the sampled audit) and only when the deployment's setting is on. Its rows are shown on
the tender screens only, and a row that differs is a finding of the tender register. On a fire
safety item (R27, R61, a smoke control, fire detection or sprinkler work package), the
statements of the section "Fire safety" apply: possible gaps only.

On each quote a person records, or confirms from the rules' proposal, the supplier's reference
of the quote, its date and its validity date. The validity date appears in the deadlines (R46)
of the accounts that read the tender file, and of nobody else. On an equipment line, a person
may record the reference of the model priced; when the datasheet later submitted for that line
(R10) is recorded under another reference, the line shows "another reference than the one
priced" to those accounts, as information, never as a gap. The reference priced and the
validity date are kept in the tender tables, never on the equipment line or on a deadline row
that other accounts read. The rows of the comparison are kept in tender tables too; the test of
units and values that R22's rows pass is one function, shared, not a copy.

**Done when**: on the bench of R22 extended with two fabricated quotes holding planted gaps and
decoys, written and committed before the code with its thresholds, the gates pass in every mode
(test); a planted gap becomes a finding citing the quote's passage and the requirement (test);
on a fire safety item no row states that nothing differs (test); a validity date appears in the
deadlines of a reader of the tender file and of no other account (database test); with the
setting off no call is made (test).

As built (2026-12-09), the points this section left open:

- **What a quote is.** A piece of the tender file of the kind `supplier_quote` or
  `subcontractor_quote`. It is compared only once a person has linked it to at least one line
  of the equipment list (`tender_quote_line`, inserted rows, `set_tender_quote_line`); the
  rules propose the lines whose tag the quote's text names, with the same test as the tags of
  R21 (`text_names_tag` in SQL, `textNamesTag` in TypeScript), and a person links them. The
  requirements offered are the validated ones of the linked lines' work packages, and those of
  no work package, on a piece of the baseline in force, chosen by R22's `selectRequirements`.
- **What the model reads.** R22's call (`compareDatasheet`, model task
  `datasheet_comparison`), with a prompt of its own (`pricedequipment-1`, in the validation
  catalog as the feature `tender_priced_equipment`, version 1, not validated). Before the text
  leaves, every amount the rule of R90 recognises is replaced by `[…]`, read on a shadow of the
  text where full-width, superscript and other scripts' digits stand as digits, and with the
  32 characters of the neighbouring fragments, so that an amount split between two fragments
  is masked in both; the passages the model cites are mapped back to the fragment's own words
  before any check. **Limit**: an
  amount the rule does not recognise (a number with no currency and no tax mark beside it, as
  in a price table) goes to the provider as written; the setting's label says that prices may
  be included.
- **The order of a call.** The call is claimed in the database first
  (`claim_tender_quote_call`): refused while the setting is off (`AR124`, the trigger of R90),
  for a quote linked to no line (`AR128`) and under a prompt version outside the catalog. The
  server reads the setting again just before the call. Only the account that claimed it records
  what came back (`record_tender_quote_comparison`), once, naming the lines it read the
  requirements from: refused (`AR129`) when the lines linked meanwhile differ, so that a
  comparison never stands for lines whose requirements it was not given.
  A call that fails records nothing: the quote keeps its earlier comparison and the claim is the
  trace of the call; the database refuses a comparison recorded as failed.
- **The rows.** `tender_quote_row` takes R22's kinds and flags; a trigger checks every row again
  as it does a datasheet's (the passage an exact substring of a fragment of that quote, the
  requirement validated and offered, the value and unit written in the passage). The test of a
  value and its unit is one function, `datasheet_value_written`, which the rows of a datasheet
  and of a quote both call: R22's trigger was rewritten to call it, and its tests still pass.
- **Fire safety.** A quote is fire safety when a linked line belongs to a smoke control or
  sprinkler work package (the database's test) or when its text, its lines or its requirements
  name fire safety equipment or an emergency luminaire (the server's, R22's). Its rows within
  their bound are counted (`not_shown`) and never stored; the database refuses one on a smoke
  control or sprinkler line. The screen hides them again when it reads (R22's `displayedRows`):
  a row within its bound stored while the quote was not fire safety is hidden, and counted, as
  soon as a fire safety line is linked, and so is one paired with an emergency lighting
  requirement in any quote. The count reads "rows not shown", never that values were found
  within their bound.
- **Findings.** After each comparison, and after each change of the links, the database writes
  a reading of the pass `priced_equipment` from the latest comparison of each linked quote:
  `priced_value_differs` (a gap), `priced_value_to_compare` and `priced_requirement_unanswered`
  (information). A row within its bound or with no requirement is not a finding; a row whose
  requirement was decided again, whose piece left the baseline, or whose work package the quote
  is no longer linked to by any line, gives none. A finding cites
  the quote's passage, masked wherever it is shown, and the requirement's.
- **Detail of a quote.** `tender_quote_detail` (inserted rows): the supplier's reference, the
  quote's date and its validity date, proposed from the quote's text by the rules and recorded
  by a person; a reference that holds an amount and a validity before the quote's date are
  refused. The validity date is a line of the deadlines (R46) from 30 days before it, read
  through `tender_quote_validity`, which answers an account that does not read the tender file
  with nothing; it stays listed until a person records another date or none.
- **Reference priced.** `tender_priced_reference` (inserted rows) on an equipment line, in the
  tender tables only. It is looked for in the code, title, file name and text of the datasheet
  submitted for that line: `written`, `not_written` ("another reference than the one priced?",
  information) or `unread` (too short to be looked for); shown on the quotes screen only.
- **Where it shows.** The screen `tender-quotes` (detail, lines, comparison in R22's wording,
  feedback button under every row), the register (filter `priced_equipment`), a tenth figure and
  a seventh export sheet "Priced equipment" on the handover sheet, the deadlines. Nothing of it
  on an equipment line, a datasheet or any screen an account outside the readers opens.

Known limits: amounts are masked before sending only when recognised (above); the counts of a
comparison (requirements offered, rows removed, rows not shown) are the server's, recorded as it
states them: the database cannot check them, as it cannot check what a model left out; the sampled audit
draws the findings of the pass, not the rows within their bound (they are not findings), so a
`no_gap` stratum is not drawn for this feature; whether the register shows a finding as
indicative follows the prompt number of the current comparison; simulated model only, no real
provider was called.

### R92 — The offer beside day-to-day work (new)

For the accounts that read the tender file, and for no other:

- **Beside a remark.** The assessment screen gains a panel headed, from the catalogs, "From the
  offer: internal, not contractual", listing the validated assumptions and the pricing rows that
  share an article number or an equipment tag with the contract fragments the assessment cites,
  matched by the server. Nothing of the panel enters the assessment's prompt, the proposed
  reply, the reply sheet or any export sent to the client.
- **Beside a change order.** The same panel on a change order, with, for each pricing row, a
  link that opens the row in the source file through the viewer of R8a. The tool shows no
  amount of its own and computes none (D3).
- **In the assistant.** A question may include the offer as a source group, off by default for
  each question and offered only when the deployment's setting is on; each citation of a tender
  fragment is labelled "offer, internal" or "offer, submitted" with its piece and date; an
  exchange that used the offer is kept apart from the others, and is read by its asker while
  that account reads the tender file, and by the administrators.

**Done when**: an account that does not read the tender file gets neither panel, and the
server functions behind them return nothing to it (database tests, E2E); the prompt of an
assessment and its proposed reply hold no tender text when the panel is shown (test); the
reply sheet and the exports to the client hold no tender passage (test); the link opens the
right row (E2E); an assistant answer citing the offer labels it, and an answer without the
source group cites no tender fragment (tests on the assistant bench's fixtures extended with a
fabricated tender piece); the panels pass the banned-word check in both languages (E2E).

As built, R92a (the two panels, 2026-12-09), the points this section left open:

- **What is matched.** On the contract side, the fragments the remark's current assessment cites,
  or every fragment of the change order; their article numbers (the fragment's own, or one opening
  its text, read as R88 reads them: "03.2." is "3.2") and the tags of the equipment list their text
  names (R21's test). On the offer side, the items of the register a person validated (R90) and the
  rows of the pieces of kind `pricing_study` (R88). An article matches only the same number, never a
  finer or coarser one; a tag matches when the row's or item's text names it, or the item's own tag
  is it. At most 50 of each list are shown, with their count.
- **What is shown.** For an item, its kind, text, piece and standing; for a row, its number,
  designation, quantity, unit, piece, sheet, row, standing and what its price cell holds (filled,
  empty, a mention, not read), never a value; texts pass through R90's mask of amounts. Each line
  says which article or tag it shares.
- **The link.** A row opens in the source viewer of R8a among the 30 rows before and after it, as
  the tender file holds them (the columns a person mapped at import), not the workbook's own cells:
  reading the workbook again would read its prices. The viewer says so.
- **Who.** `readOfferBeside` and `readTenderRows` read through the caller's session and answer an
  account that does not read the tender file with nothing; the panel is then absent. The modules
  that build an assessment's prompt, a reply, the reply sheet and the exports import nothing of the
  tender file (separation test); the panel's server function is the only reader.

Known limits of R92a: a remark whose assessment cites no fragment, or cites fragments with no
article number and no tag, shows the panel with nothing to match; rows of a take-off or of a quote
workbook are not listed (pricing studies only); quantities shown are as written, an amount in
them masked, never compared.

As built, R92b (the assistant's source group, 2026-12-09):

- **When it is offered.** A box "Include the offer (internal, not contractual)" under the question,
  shown only to an account that reads the tender file and only while the deployment's setting of
  R90 is on (otherwise the screen says the setting is off); unticked for each new question, and
  cleared once a question is asked. The server refuses the question while the setting is off, and
  reads the setting again just before the call.
- **What is searched.** The contract's sources exactly as R43 searches them (at most eight), and
  beside them at most four fragments of the tender file holding the question's words, in the
  piece's language. The quotes of suppliers and subcontractors are left out: the source group is
  the offer itself, and setting suppliers' quotes side by side is excluded (D3). Each fragment
  reaches the model with its amounts masked (`maskForReading`, read with its neighbours, R91); a
  citation of the masked text is mapped back to the fragment's own text, which the database checks
  as an exact passage and the screen masks again, by the same rule, with the same neighbours and
  on the same shadow (`shownPassage`). A fragment of a pricing study, a takeoff or a DPGF read as
  text (not as rows) writes its prices with no sign: there every number is masked, in the prompt
  and on screen. The question and the lead of a sentence are shown with their amounts masked. The
  database refuses a passage of a quote, sent or cited, and the fixed "no opinion" answer with a
  passage of the offer.
- **Labels.** The database writes the labels of a citation of the offer itself: phase `offer`, the
  piece's standing (`internal` or `submitted`), its file and its date; the screen shows "Offer,
  internal" or "Offer, submitted" with the file and the date. The prompt tells the model to say in
  the sentence that it is the offer and never to present it as the contract. No difference is
  ever named between a citation of the offer and anything else: the database refuses one.
- **A question asking for a verdict** with the box ticked gets R43's answer: the contract's
  sources and the fixed "no opinion" sentence, no call, no passage of the offer.
- **Kept apart.** The exchange is a row of `tender_assistant_exchange` (inserted rows only, its
  own policies), never of `assistant_exchange`; read by its asker while that account reads the
  tender file, and by the accounts that audit the tender file (an administrator or a regulatory
  officer who reads it: the reviewers of its sampled audit; the section said "the
  administrators"). Listed on the assistant's screen under its own heading.
- **Continuous improvement.** Feature `tender_assistant`, version 1, "not validated, indicative
  result" on each answer, feedback from its asker or an auditor, and the sampled audit of the
  tender file (`evals/AUDIT.md`).

Known limits of R92b: an amount written without a currency or a tax mark reaches the model as
written (R90's rule of an amount); a fragment longer than R43's cap is sent cut, as R43 sends one;
the offer is searched by words, not through the hybrid search of step 28; a call already sent
when the setting is turned off is not recalled, and its exchange is still stored (the server reads
the setting just before the call, the database checks it at the insert: an exchange refused there
leaves a call with no row); the exchange carries no digest of its content, on purpose (a digest
of private tender rows would let a non-reader test a guess against it); the lead of a sentence is
the model's own words, kept as R43 keeps them, with its amounts masked at display only.

### R93 — Measurement M-tender on a real tender file (new)

On one real tender file, on the deployment that holds it: counts only (`pnpm measure`, rules of
`CLAUDE.md` "Confidentiality"): pieces per kind and pages not read; pairs of R87 per state;
findings per kind and the share dismissed per kind; the share of pricing rows matched by
number (it tells whether R88 is of any use on that organisation's pricing studies); assumptions
proposed, validated and rejected; calls and tokens; the time to triage. Gate of 1.8; no figure
is invented while it waits.

As built (2026-12-09): the tool, `pnpm measure <project id> --tender-file` (`evals/README.md`),
with no figure. The share of pricing rows matched by number needed a count the coverage reading
did not store: each reading now stores `pricing_rows_matched` (the priced rows whose number
found its contract article or row); a reading recorded before prints no share. The tokens of
the quote comparisons and of the assistant's exchanges are not stored by the database: only
their number is given. The maintainer chose on 2026-12-09 to run the measurement later.

### Decisions recorded for this section

- Scope approved by the maintainer on 2026-12-08: the tender file used, without amounts (R86 to
  R93). Reading prices was refused for now; it can be decided later on top of these steps.
- "The models and the operations must not mix" (maintainer, 2026-12-08) is the second
  separation above.
- `expert` review of the schema and of the access rules done before any code (2026-12-08); its
  findings are in the steps above: tables and a storage bucket of its own rather than a phase of
  the contract tables (every existing read predicate keys on the kind of a piece, and a member
  with full access reads a whole project); a staging of its own without a preview of cells; no
  link to a stored file; audit rows of tender tables read by tender readers only; a reader
  withdrawn when the account stops being a full internal member; the server's own key shut out;
  the price state `unread`; the exchanges of the assistant and the rows of the quote comparison
  kept in tender tables.
- Quantities nobody validated are compared by the server as written, not by the rule engine:
  `CLAUDE.md` keeps R82 as the one exception, and this section asks for no second one.
- Still owed by the maintainer: a real tender file for R93, kept on the deployment and never in
  the repository; whether pricing studies usually follow the DPGF's numbering, which R93
  measures.

## Daily exchanges (1.9, maintainer, 2026-12-09)

**Status.** Written on 2026-12-09 after a read-only challenge of `main` (2026-12-08) that looked
for functions a works contractor needs every day and the tool does not have. Twelve were
proposed, ranked by value and effort; the maintainer approved the twelve on 2026-12-09 (steps
R94 to R105); `CLAUDE.md` names them. Nothing of it is built. For R94 to R97 the need follows
from the maintainer's own answers of 2026-12-04; for R98 to R105 it is assumed from common
practice and not confirmed by him (table below): such a step is built in its turn, and the
maintainer may still drop it when its turn comes.

**Purpose.** The studies of a job run on small daily exchanges the tool does not carry yet: a
question that must go up to the project manager, a review return that does not come back, a
note that comes back at a new index, a design office that must be told something happened, a
long-lead order waiting for an approved datasheet. Each one is today a spreadsheet or an e-mail
kept beside the tool. These steps bring them in without a new rule: ten of the twelve count,
date and list, and compute no check result.

**What it is not.**

- **Not a mailbox and not a document platform.** The tool still sends nothing to the project
  manager: a question, a chase list, a transmittal slip and an approval request form are files a
  person downloads and sends. The e-mails of R97 go to members of the project only and carry no
  content. Document-management connectors stay excluded.
- **Not a purchasing tool.** R98 holds three dates per equipment: no price, no supplier, no
  order document (decision D3 and the sentence of `PRD.md`, "the tool estimates no cost", stand).
- **Not field capture.** R104 imports a list the project manager issued; nothing is entered on
  site, no photograph is stored, no screen is made for use without a network.
- **No verdict.** Invariant 1 holds in every file these steps produce: a form or a list the tool
  fills never carries a banned word, and a column that asks for one is left to the person.

**Refused in the same challenge, and why** (the maintainer may reopen any of them): a register
of letters and service orders and a register of the contract's deadlines and penalties (they
pull the tool towards mail and document management; R95 covers the deadline that weighs most);
field capture of snags with photographs; a works schedule; amounts of any kind; administrative
pieces of the company; producing calculation notes (the tool checks, it does not design); more
calculation rules while none is validated by a practitioner; a party kind of its own for a
subcontractor (one that produces notes is declared as a design office, the workflow being the
same: maintainer, 2026-12-06); a register of acceptance tests (a test report is already a
register entry).

**What already exists and is reused, not rebuilt:** the traced questions between parties (R14);
the baseline review's list of points to clarify (R83); the lifecycle of an index, its deposit
date and its step (R10); the project's durations and their calibration (R39, R40); the steering
view, its figures and alerts, each the length of a list (R41); the daily digest and its rule
that only numbers and links leave (R42); the operator's mail server (R31); the note inventory
and its exact-passage check (R19, R19a); the equipment list (R22b); the files returned for an
index, one per reviewer (audit fix lot 4b); the reconciliations of R27 and R61; the datasheet
comparison (R22) and the fire safety display rule (R28); the project manager's own sheet filled
through a mapping set once (R7); the title block read at intake (R8); the as-built archive and
its digests (R45); the audit chain export; the import of a review sheet with its counted
reconciliation (v0) and the remark follow-up (R37).

| R | Step | Depends on | Model | Need |
|---|---|---|---|---|
| R94 | Questions to the project manager, with the relay of the design office's questions | R14, R37, R83 | no | follows from the maintainer's answers |
| R95 | The project manager's late review returns | R10, R40, R41, R42 | no | follows from the maintainer's answers |
| R96 | A note's inventory carried over to its next index | R19, R19a, R5b | no | follows from the maintainer's answers |
| R97 | Event e-mails to the design office and to us | R31, R42, R12, R13, R14 | no | follows from the maintainer's answers |
| R98 | Long-lead supplies on the equipment list | R22b, R39, R41 | no | assumed |
| R99 | The reviewer of each returned file | audit fix lot 4b, R10 | no | assumed |
| R100 | Reconciliation between trades: electrical loads, then control points | R22b, R50, R21 | no | assumed |
| R101 | Equipment approval request form, prefilled | R22, R28, R7 | R22's call | partly assumed |
| R102 | Form check before deposit, and the transmittal slip | R8, R10 | no | assumed |
| R103 | Archive of a whole project | R45, audit chain | no | assumed |
| R104 | Snag list of the handover, imported | R37, R7 | no | assumed |
| R105 | Settings taken from an earlier project | R10, R21, R40 | no | assumed |

R94 to R97 come first and in this order; R99 waits for audit fix lot 4b to be on `main`.

### R94 — Questions to the project manager, with the relay of the design office's questions (new)

Today a traced question is always between the contractor and one design office (R14), and the
only questions to the project manager are the baseline review's points to clarify, exported
once (R83), with no answer, due date or follow-up. The design office never writes to the
project manager (maintainer, 2026-12-04), so each of its questions that needs the project
manager's answer goes through the contractor, where its trace is lost.

A question to the project manager is raised by an internal account from exactly one of: a
passage found on the search screen (an exact substring of its fragment, invariant 2), a remark,
a register entry, a finding of the baseline review whose status is `question`, or a question a
design office asked (the relay). It carries a body, a due date entered by a person, and work
packages. Its states are inserted rows written by a person, never updates: `open`, `sent` with
the date the person states, `answered` with the answer's text, its date and, when the answer
arrived in a piece the project holds, that piece and the cited passage (exact substring),
`closed`. A question may be reopened by a new row.

The tool sends nothing. The open questions are exported to Excel in the locale active at export
time, each with its sources, or written into the project's own question sheet when a person
mapped its columns once (as R7 does for replies).

A person marks an answer as changing the contract or not. An answer marked as changing it,
with no change order attached (R35), is counted and listed in the steering view beside the
out-of-scope remarks without a change order. An answer is a row of its own, not a fragment of
the baseline: it is never a contract source, and no assessment, requirement version or check
can cite it.

The steering view gains two figures, questions open and questions overdue, each opening its
list; the digest counts them. A register entry linked to an open question shows "waiting for an
answer" in every list of deliverables; the state is derived from the rows, never typed.

The relay: on a design office's question, our side raises the question to the project manager
in one action; the office then reads only "relayed to the project manager" with its date, and
"answer received" with its date, never the question as sent nor the answer. Our side answers
the office through R14 as before, in a person's own words.

Readers and writers: internal accounts with the roles that already ask a design office (R14),
within their work packages. An external design office reads nothing of these questions beyond
the two relay states.

**Done when**: on a fabricated project, a question raised from a passage whose text is not an
exact substring of the fragment is refused (database test); each state change is an inserted
row and the history stays readable (database test); the two steering figures equal the lists
they open, and the digest counts the same (tests); a relayed question shows the two states and
nothing else to an account of the office (database test, R11 matrix); an answer cannot be cited
by an assessment, a requirement version or a check (database test); an answer marked as
changing the contract without a change order is counted until one is attached (test); the
export lists the open questions with their sources in both locales, and a mapped sheet is
filled with every other cell untouched (tests); the journey passage, question, export, answer,
closed runs on screen in English and French (E2E).

### R95 — The project manager's late review returns (new)

The steering view counts the contractor's own delays (late documents, overdue remarks, overdue
interfaces) and never the project manager's. The register already knows an index deposited and
awaiting its return (R10), its deposit date as a person stated it, and the review duration of
the project with its source: read in the contract, entered, or calibrated (R39, R40).

An index is "review overdue" when it awaits its return, a review duration is set, and the
deposit date plus that duration is before today in Paris. The steering view gains the figure
and the alert, each opening the list: document, index, deposit date, the duration used with its
source, and the days over. The digest counts it. An index awaiting its return in a project with
no review duration is listed apart as "no review duration set" and is never counted as overdue.
The list is exported to Excel for the chase, in the locale active at export time.

The tool counts days. It never states who is liable for a delay nor what the contract grants
for it, on screen or in the export.

Once several reviewers return their own file for one index (audit fix lot 4b) and R99 names
them, the list says which of the reviewers the project expects have not returned.

**Done when**: on fixtures, an index deposited longer ago than the review duration is listed
with the days over, one deposited within it is not, and one in a project without a duration is
in the apart list only (tests); the figure, the alert and the digest count equal the list
(tests); a recorded return removes the index from the list (database test); the export holds
the duration's source and no sentence on liability (test, both locales); a limited account
sees only its work packages and an external design office nothing (R11 matrix); the screen and
the export run in English and French (E2E).

### R96 — A note's inventory carried over to its next index (new)

A calculation note comes back at several indices, and the time goes into rework (maintainer,
2026-12-04). Today a new index turns every check of the earlier note to revalidate and the new
note starts from an empty inventory (R19): the proposals, each validation and each input of each
check are redone in full, whatever changed.

When a note is imported as the next index of an entry whose earlier note has decided items,
the server, without a model, looks for each of those items in the new note: its cited passage
as an exact substring of a fragment of the new note, after the reader's own normalisation, with
its label, quantity kind, value and unit. It builds four lists: `unchanged` (the passage found
with the same value and unit), `changed` (the same label and quantity kind with another value
or unit, both shown), `gone` (not found), and `new` (what R19 proposes on the new note and no
earlier item matches).

A person confirms the carry-over of unchanged items, one by one or for a selection: each
becomes an item of the new note, cited from the new note's own fragment, decided by that person
with the origin `carried_over` and the earlier item it comes from. Nothing is carried over
without that action (invariant 3), and the changed and gone lists are shown before the
confirmation. A changed item is decided like any proposal, with its earlier value beside it. A
gone item needs a person's word (withdrawn by the author, or moved: then found by hand).

A check is never copied. When every input of a check of the earlier note is carried over
unchanged and neither the requirement's version in force nor the rule's version changed, the
server sets up the same check on the new items and the engine computes it again, proved by Lean
where the rule has a template: a new result, with its assurance and validation status as usual.
Any other check stays to revalidate, as today.

A carried-over item says "carried over from index N" on screen and in every export. The screen
states, from the catalogs, that an unchanged line may rest on an assumption changed elsewhere
in the note. Carried-over items are a stratum of the sampled audit (R5b).

This step changes how a validated status comes to exist: the `expert` subagent reviews its
design before any code (`CLAUDE.md`, model split, case 1).

**Done when**: on a fabricated note at index A with decided items and its index B (some lines
identical, two values changed, one line removed, one added), the four lists hold exactly the
planted items (test); no item of B exists before a person's confirmation, and each carried-over
item cites a fragment of B, names its origin and the item of A (database tests); a carry-over
whose passage is not an exact substring of B's fragment is refused (database test); a check
whose inputs are all unchanged is computed again by the engine with a new result, and a check
with one changed input stays to revalidate (database tests); a changed rule version or
requirement version blocks the automatic set-up (database test); the label is on the screen and
in the checks export (tests, both locales); the audit draws carried-over items (test); a design
office reads of it only what it reads of its notes today (R11 matrix); the journey runs in
English and French (E2E).

### R97 — Event e-mails to the design office and to us (new)

The mail module sends an invitation, a password reset and a sign-in code; the daily digest
goes to internal accounts only (R42). A design office learns of an order, a returned index, a
rework package or a question only by signing in, so it keeps its e-mails beside the tool and
the trace is again in two places.

An e-mail goes to the accounts that read the object, checked under each account's own
row-level security when it is sent: to the design office when an order is sent to it, an index
of its own is returned, a rework package is sent, or a question is asked, answered or closed;
to our side when the office deposits an index, acknowledges an order or decides its clause,
asks a question or answers one. The text is made of catalog strings in the person's locale, the
kind of the event, a count and links built from the public address and identifiers: no title,
code, label, remark, passage or file name (the rule of R42). Events of the same account within
a short window, set by the operator, go in one e-mail. Each person opts out per kind of event
on the notifications screen. Each sending is an inserted row.

No e-mail goes to a person outside the project, and none to the project manager. Without a
configured mail server nothing is sent and the status page says so (R31).

**Done when**: each event above sends to the accounts that read its object and to no other
(database and unit tests, with a second office and a limited account); no e-mail text holds a
planted title, code, passage or file name (test with canary strings); events within the window
make one e-mail (test); an opted-out kind sends nothing to that person (test); a person whose
access was withdrawn before the sending receives nothing (database test); with no mail server,
nothing is sent and the status page says so (test); both locales (tests).

### R98 — Long-lead supplies on the equipment list (new)

Need assumed, not confirmed by the maintainer. For equipment made to order, the site depends on
a chain: datasheet approved, order placed, manufacture, delivery. The equipment list (R22b)
carries each line's datasheet, its review code and its open remarks; a needed-by date exists per
document (R39), not per equipment.

A person records on an equipment line, as inserted rows: the date the equipment is needed on
site, the lead time in weeks, and, once placed, the date of the order. The server derives the
latest date to order (needed on site minus the lead time) and the latest date to send the
datasheet (the latest date to order minus the review duration and the resubmission margin, the
rule of R39 with its sources shown). The equipment screen and the steering view list the lines
to order within the project's "due soon" days whose datasheet is not approved, and the lines
whose latest date to order has passed without an order date; each figure opens its list, and
the digest counts them.

No price, no supplier, no order number or document: three dates. An external design office
reads none of it.

**Done when**: the two derived dates equal a hand computation on fixtures, with the duration's
source shown (tests); a line with an order date leaves both lists (database test); the figures
equal their lists (tests); no column, catalog text or export of the step can hold an amount or
a supplier (schema test); a limited account sees its work packages only and an external office
nothing (R11 matrix); English and French (E2E).

### R99 — The reviewer of each returned file (new)

Need assumed. A document is reviewed by more than the project manager: the technical inspector,
the architect, the fire safety system coordinator give their own opinion, on their own scale of
codes. Audit fix lot 4b lets one index take the file of each reviewer and reads the most severe
code; it does not record who each reviewer is.

A project has a list of reviewers a person keeps (a label and a kind: project manager,
technical inspector, architect, fire safety system coordinator, client's adviser, other). Each
returned file names its reviewer, chosen by a person at import and proposed from the saved
mapping. The meaning of the review codes is mapped per reviewer (R10's mapping, keyed by
reviewer). Remarks, the register, the steering view and the register of refusals filter by
reviewer; R95 names the expected reviewers who have not returned.

The tool gives no reviewer's opinion more weight than another's and states nothing on what an
opinion binds: it shows who wrote what.

**Done when**: a file is imported with its reviewer and two reviewers' files for one index keep
their own codes and meanings (database test); a code unknown for that reviewer is listed as
unmapped, never read through another reviewer's table (test); every filter returns the rows of
its reviewer only (tests); returns recorded before the step read as "reviewer not recorded"
(scratch-database test); English and French (E2E).

### R100 — Reconciliation between trades: electrical loads, then control points (new)

Need assumed. Two classic failures of a site lie between trades: the electrical power of a
mechanical equipment that the electrical power balance does not carry, and a list of control
points (building management system) that does not match the equipment installed. The interface
register (R38) holds items to agree between packages and compares no value.

Part 1, electrical loads: each equipment line of a non-electrical package that states an
electrical power, in a validated item of a current note or in a confirmed row of its datasheet
comparison, is looked for by its tag in the validated items of the power balance notes of the
electrical power packages (R50). Part 2, control points: a points list imported as an execution
document, its tag column mapped by a person, is set against the equipment list in both
directions. In both parts the server lists what is missing on either side and, in part 1, the
pairs whose two written powers differ, compared as written values and units by the server and
never by the rule engine (R82 stays the one exception). A found item is counted, never listed;
each count is the length of its list; tags are read with the project's pattern (R21), and a
tag the pattern cannot read is listed as not looked for.

Each part is a subject of the R5a catalog, shipped `not_validated` with its label, the feedback
button and the sampled audit. Equipment of a smoke control, fire detection or sprinkler package
follows the fire safety exception: possible gaps only, the statement on the screen. No
dictionary of building management systems is added, and the points list is not checked for
anything but the presence of each tag.

**Done when**: on a fabricated project with an HVAC note, an electrical power balance and a
points list, each planted missing, extra and differing item is listed with both sources and no
other (tests); counts equal lists (tests); nothing of it is a check result and no "no gap"
statement is shown (test); the label and the fire safety statement are on the screen (E2E, both
locales); an external design office reads nothing and a limited account its packages only (R11
matrix). Part 1 ships before part 2.

### R101 — Equipment approval request form, prefilled (new)

Datasheet refusals are frequent (maintainer, 2026-12-04); that a project manager imposes a
form for the approval request is assumed. A person maps the project's form once (a workbook:
which cell takes the article, the designation, the make and model, the required and the
proposed characteristic, the differences), as R7 maps a reply sheet.

From a datasheet comparison (R22), the tool proposes the lines of the form: the contract
article with its cited passage, the requirement and the characteristic read. A person
validates, edits or drops each line (invariant 3); only validated lines are written into the
form, every other cell untouched, and what is written is that person's text, as a validated
reply is. A fire safety datasheet proposes its possible gaps only (R28's display rule). A cell
that asks for a verdict is never filled by the tool, and a validated line holding a banned word
is refused at validation, as audit fix lot 4 does for a reply.

**Done when**: on a fabricated form and a fabricated datasheet, no line is written without a
person's validation (database test); the filled form differs from the template only in the
mapped cells (test); a verdict cell stays empty and a line with a banned word is refused in
both locales (tests); a smoke damper datasheet proposes no line for a value within its bound
(test); English and French (E2E).

### R102 — Form check before deposit, and the transmittal slip (new)

Need assumed. A deposit refused because the code or the index of the title block, of the file
name and of the register disagree costs a whole review cycle. When a person marks an index
deposited (R10), the server reads the file name and, on a file with a text layer, the title
block as R8 reads it, and lists each difference with the register entry's code and index. The
list never blocks the deposit, and a file without a text layer is listed as not read.

For the indices a person selects, the tool produces a transmittal slip in Excel, in the locale
active at export time: code, title, index, date, number of files. It is a file the person
sends; the tool sends nothing.

**Done when**: on fixtures, a file whose title block carries another index is listed and the
deposit still succeeds (test); a scanned file is listed as not read (test); the slip lists
exactly the selected indices (test, both locales); English and French (E2E).

### R103 — Archive of a whole project (new)

Need assumed, and wanted before a project can be deleted from the application. The owner of a
project or a deployment administrator asks for one archive: the stored files of the project
named by their SHA-256 with a list of digests, the registers and their histories as workbooks
and JSON lines, the project's rows of the audit chain with the anchors that cover them, and a
manifest. The request and the download are audit events. An archive too large for one build
is cut by work package, and the manifest lists the parts.

Left out, and said in the manifest without a count: the tender file (1.8, whose files are never
served through a link), the text of a standard held under a licence (R17), the comments of
feedback (R5a), and every setting that holds a secret. The archive is evidence to keep; it is
not a format the tool imports back.

**Done when**: on the fabricated demonstration project, every stored file of the project is in
the archive and matches its digest, and each register's workbook has as many rows as its table
(tests); a member who is neither the owner nor a deployment administrator is refused (database
test); no tender row or file, no licensed text and no feedback comment is in it (tests with
canary strings); the audit trail holds the request (test); the manifest is in the locale active
at export time (test).

### R104 — Snag list of the handover, imported (new)

Need assumed, and to confirm before building: a project manager that imposes its own tool for
snags makes this step useless. At the handover the project manager issues a list of snags to
clear by a date. It has the shape of a review return: a list to work through, answer and close.

The list is imported from Excel with a mapping saved per project, with the counted
reconciliation of every import (invariant 5). A snag is a row of its own kind, not a comment on
a document: it gets no assessment and no model call. Each has a work package, an assignee, a
due date and states recorded by a person as inserted rows: `open`, `cleared` as stated by us
with its date, `accepted` or `refused` as the project manager answered, `reopened`. The states
are written back into the project manager's sheet through the mapping, every other cell
untouched. The steering view counts snags open and overdue per work package.

No capture on site, no photograph, no plan pin.

**Done when**: an import reconciles its count with the sheet's rows and shows every unread row
(test); each state is an inserted row (database test); the sheet written back differs only in
the mapped cells (test); figures equal lists (tests); no model call is recorded by an import
(test); R11 matrix; English and French (E2E).

### R105 — Settings taken from an earlier project (new)

Need assumed. A person creating a project may take, each by its own choice, settings of a
project they administer: the meanings of the review codes, the mappings of the review sheet and
of the reply sheet, the tag pattern, the durations a person entered (never one read in that
project's contract, which cites it, nor a calibrated one, which belongs to its history), the
rule for remark due dates, the steering windows and the calibration settings. Each is written
in the new project as an inserted row by that person, with nothing linking the two projects
afterwards. No document, requirement, party, account or tender piece is copied.

**Done when**: each chosen setting reads the same in the new project and an unchosen one is
absent (tests); a duration read in the contract or calibrated is not copied (test); a person
who does not administer the source project is refused (database test); no document,
requirement, party or account row of the source appears in the new project (database test);
English and French (E2E).

### Decisions recorded for this section

- The twelve steps approved by the maintainer on 2026-12-09, after a recommendation to start
  with R94 to R97 only. The challenge noted two risks that this approval accepts and that the
  build keeps in sight: the application already has many screens while ease of use is a
  first-rank requirement (maintainer, 2026-12-04), so each step extends an existing screen where
  it can; and no rule is validated by a practitioner yet, so only R100 and R101 add results
  shown as indicative.
- Still owed by the maintainer, none blocking the roadmap: whether the project manager imposes
  a question sheet (R94); whether the review duration is written in the contracts and chased
  today (R95); where long-lead orders are followed today (R98); whether the technical
  inspector's opinions arrive apart with their own codes (R99); whether an approval request
  form is imposed (R101); whether the project manager imposes its own tool for snags (R104).
- R99 is the part of "several reviewers" that audit fix lot 4b leaves open: lot 4b takes
  several files per index, R99 names who returned each.
- R96 needs the `expert` review of its design before code. R103 leaves the tender file out:
  archiving it is a separate decision.

## Calculation models after the 1.7 audit (maintainer, 2026-12-09)

**Status.** Written on 2026-12-09 from the read-only audit of `main` at 1.7 (2026-12-08), whose
section "What is forgotten" listed four calculation models built on a simplifying assumption
and checks that no step names. The maintainer chose on 2026-12-09 to build all of them, "the
checks that need a standard's table included" (steps R106 to R114); `CLAUDE.md` names them.
Nothing of it is built when this section is written.

**Purpose.** A correct note must not be reported as a gap because the tool's model is coarser
than the note's (R106), and the checks a contractor's design office runs every day on fans,
coils, cables, valves and sprinkler demand must have a rule, not only a human review
(R107 to R114).

**What it is not.**

- **No value of a protected text.** The NR curves, the factor k of a conductor and the minimum
  sections of a neutral or a protective conductor come from a standard. As for R51, each
  deployment imports its tables (R17); a person reads the row that applies and validates it as an
  input, with its source; the repository holds no such value, and its tests use invented tables
  under invented references (`FAB-STD-...`).
- **No new verdict.** Every rule ships `not_validated` with the label of R5a, a feedback button
  and a place in the sampled audit; R111 is a fire safety rule and shows possible gaps only.
- **Not a design tool.** Each rule checks a value the note states, or a bound the contract or a
  validated table sets, against values a person validated; none sizes anything.

**Left out, and why** (the maintainer may reopen any of them): the minimum short-circuit current
against the magnetic threshold and the longest protected length, and the protection against
indirect contact (they need the manufacturers' curves and the earthing system's tables, a larger
import than R17's); the sound level stated against one recomputed from the equipment (R26 sums
and attenuates, the source data stay with the designer); a pump curve, the domestic hot water
loop, the NPSH and the linear expansion; the subtype of a quantity (sound power or pressure,
static or total pressure, Icu or Ics), whose mix-up the dimension check does not catch.

| R | Step | Depends on | Lean | Fire safety |
|---|---|---|---|---|
| R106 | The four models corrected: insulation with its surface resistance, heat losses wall by wall, certificates of up to 1000 digits, groups of outlets beyond 100 | R77, R29a, R25b, R75 | as the rules they change | no |
| R107 | Specific fan power | R24, R19a | rational | no |
| R108 | Cooling or heating coil by enthalpy | R25, R19a | rational | no |
| R109 | Voltage drop cumulated from the origin | R52 | exact sum (rational) | no |
| R110 | Pressure drop of a valve from its Kv | R73 | rational | no |
| R111 | Sprinkler demand from the heads in operation | R65 | rational | yes |
| R112 | Sound levels band by band against an imported NR curve | R26, R17 | rational | no |
| R113 | Thermal withstand of a conductor | R51, R53, R17 | rational | no |
| R114 | Sections of the neutral and of the protective conductor against an imported table | R51, R17 | rational | no |

Each step adds or changes a rule of the engine (`engine/`), its Lean statement, its fire safety
alias (audit fix lot 3), its inputs in the database and on the check screen, the reading of its
values from a note (R19a) where the note states them, its page in `docs/RULES-*.md` and its
tests, with a fabricated note.

### R106 — The four models corrected (changed R77, R29a, R75)

- **Insulated pipe** (R77): an optional input, the outer surface coefficient h, in
  W/(m²·K). With it the loss per metre is q = π ΔT / (ln(De/Di) / (2λ) + 1 / (h De)); without
  it, the formula of R77 is unchanged. The logarithm is bracketed as in R25b, and q is decreasing
  in it.
- **Heat losses of a room** (R29a): an optional temperature on the far side of each wall and of
  each thermal bridge (unheated room, ground, neighbour), read in the note; a wall without one
  takes the outdoor temperature as before. The loss is the sum of each conductance times the
  difference between the inside and its far side, plus the air term against the outdoor
  temperature; a neighbour warmer than the room reduces it. A heat-up allowance is not
  recomputed: the stated loss compared is the one before it.
- **Certificate size**: the integers of a certificate Lean receives may have up to 1000 digits
  (80 before), so that a gravity flow with three decimals stays provable; beyond, the result is
  still "not provable" with its own reason.
- **Domestic water simultaneity** (R75): beside the outlets one by one, groups of identical
  outlets, each a base flow and a number of outlets; n and the sum of base flows count every
  outlet of every group, so a building's main is no longer cut at 100 outlets. The list limit of
  100 items stays, on items, not on outlets.

None of the four changes the result of a check whose new inputs are absent.

**Done when**: on the case of the audit (DN 50, 30 mm of insulation, ΔT 50 K), a loss stated
with the surface resistance is satisfied with h and violated without it, proved by Lean; a
room with a wall on an unheated space is satisfied with its far-side temperature and violated
without it; a gravity flow with three decimals gets a proof; 150 outlets in two groups give the
probable flow of 150 outlets; earlier checks keep their results (tests).

### R107 — Specific fan power (new)

The specific fan power of a fan or an air handling unit, its electric power over its air flow,
against the bound of the contract or the regulation, as a maximum: A = P / q, B = the bound. A
new dimension, power per air flow, read in W/(m³/s), kW/(m³/s), W/(m³/h) and W/(l/s): the
quotient of a power by a volume flow in the engine's closed table, so that `ratio_max` computes
it. A specific power a note states is read in that dimension and checked against the bound with
`threshold` (as built, 2026-12-09: no separate recomputed-result rule).

**Done when**: on a fabricated note, a fan under the bound and one over, in W/(m³/h) and in
kW/(m³/s), proved and refuted by Lean; the reader takes "0,45 W/(m3/h)" as a specific power and
never as a power (test).

### R108 — Coil power by enthalpy (new)

The power of a cooling or heating coil from the air flow, the air density and the specific
enthalpies of the air entering and leaving it, P = ρ q |h_in − h_out|, against the stated
power within the threshold (recomputed result). A new dimension, specific enthalpy, read in
kJ/kg and J/kg. The enthalpies are read in the note or on its psychrometric table, validated by
a person; the tool computes no enthalpy from a temperature and a humidity.

**Done when**: on a fabricated cooling note with condensation, a coil consistent and one not,
proved and refuted by Lean, in both languages.

### R109 — Voltage drop cumulated from the origin (new)

The drop at the end of a circuit, summed over the sections from the origin of the installation
(the feeder, then the sub-feeder, then the final circuit), against the bound as a maximum. As
built (2026-12-09): each section's drop is a value a person validated, all in volts or all as a
share of the voltage, never mixed; each section's own recomputation stays R52's check of that
section. The sum is exact: Lean decides it with no bracket. A bound in percent over drops in
volts is refused (it has no reference voltage).

**Done when**: three sections whose drops each stay under their own bound and whose sum exceeds
the cumulated bound, refuted by Lean; the same sections under a higher bound, proved (tests).

### R110 — Pressure drop of a valve from its Kv (new)

The pressure drop of a valve from its flow coefficient and its flow, ΔP = (Q / Kv)² with Q in
m³/h and ΔP in bar, against the stated drop within the threshold (recomputed result). As built
(2026-12-09), Kv is written as what it is by definition, the flow under a drop of one bar, in
m³/h (or any flow unit): the quotient Q / Kv is then a pure number and the drop exact. Exact
rational: Lean.

**Done when**: a balancing valve whose stated drop matches its Kv and one that does not, proved
and refuted by Lean (tests).

### R111 — Sprinkler demand from the heads in operation (new)

The flow a sprinkler installation must deliver, the sum over groups of heads of the number of
heads in operation times the flow of one head, plus the allowances of R65, against the stated
design flow or the supply's flow, as a minimum. The number of heads in operation and the flow of
one head come from the imported rule book or from the note, through a person. A fire safety
rule: until a practitioner validates it, it shows possible gaps only.

**Done when**: a demand that covers the heads and one that does not; the first shows no
`satisfied` while the rule is `not_validated` (tests, English and French E2E).

### R112 — Sound levels band by band against an NR curve (new)

The sound pressure levels of a room, band by band (octave bands), against the limit of each band
for the NR curve the contract sets, as a maximum in every band: A = the largest excess over the
bands, B = the threshold. Each band's limit is the value of the deployer's imported table for
that curve and that band, validated by a person with its source; the tool holds no curve. Levels, limits and
the margin are in unweighted decibels (a level in dB(A) is refused), the comparison `le` only.
As built (2026-12-09): a band entered without its limit makes the check not verifiable, naming
the missing input; the result shows the largest excess, not the band it comes from.

**Done when**: on an invented curve in the tests, a room under the curve in every band and one
over it in one band, proved and refuted by Lean (tests).

### R113 — Thermal withstand of a conductor (new)

The adiabatic check of a conductor during a fault, k² S² ≥ I² t, with S its cross-section, I
the fault current and t the breaking time, or with the let-through energy I²t the protective
device's data states in place of I and t. The factor k of the conductor (its material and its
insulation) is the value of the deployer's imported table, validated by a person. The same rule
checks a phase conductor and a protective conductor, each with its own k.

**Done when**: on invented values of k, a conductor that withstands and one that does not, in both
forms (I and t, or I²t), proved and refuted by Lean (tests). k is read in A·s^0.5/mm² or per m²,
the energy in A²s or kA²s, the breaking time in any duration unit, milliseconds included.

### R114 — Sections of the neutral and of the protective conductor (new)

The cross-section of a neutral or a protective conductor against the minimum the deployer's
imported table gives for its circuit (the row chosen by the phase cross-section, the material
and, for the neutral, the harmonic content), as a minimum. The row and its minimum are validated
by a person with their source; the tool chooses no row.

**Done when**: on invented minimums, a section under its minimum and one above, proved and
refuted by Lean; a check without a validated minimum is not run (tests).

### Decisions recorded for this section

- The maintainer's choice of 2026-12-09, "all of it, the standards' tables included", among four
  options (the four models only; the models and the checks without a standard; all; nothing for
  now).
- The checks with a standard's table are as good as the table a deployment imports and as the
  row a person reads; the tool shows the row's source beside the result.
- None of these rules is validated by a practitioner; each adds to the set the first sampled
  audit of its trade (R30, M-CFO, M-sprinkler, M-piping) must cover.

## Reverse questions and the code-mode API (1.11, maintainer, 2026-12-11)

**Status.** Written on 2026-12-11 from the study `docs/PROPOSAL-REVERSE-QUESTIONS-AND-API.md`.
The maintainer chose on 2026-12-11 to improve AxiomRivet's own search with reverse questions,
all of it done inside AxiomRivet (steps R115 to R118), and to build the API for an outside model
in code mode after them (steps R119 to R124); `CLAUDE.md` names them. Nothing of it is built when
this section is written. Build part A first; part B starts once R118 is measured, whatever its
result. *Built since (2026-12-12 and 13): R115 to R123 are in `main`, the glossary and the
reformulation on by default by the maintainer's decision of 2026-12-12; the state of each step
is in [BUILD-STATUS.md](BUILD-STATUS.md).*

**Purpose.** Full-text search misses a passage when the question and the passage do not share
their words (abbreviations, synonyms, site wording against specification wording): on the real
sample of step 28, 27 of 201 remarks did not find their page with full text, 23 with neither
full text nor the vector index. Part A gives AxiomRivet's own model the work of bridging that gap,
behind the same rights and citation checks. Part B lets an outside model reach the result
through AxiomRivet's own functions rather than through raw passages.

**What it is not.**

- **No new source.** A generated question or a variant only helps a passage be found. It is never
  cited, never shown as a source, never sent to the answer model as text; invariant 2 is
  unchanged.
- **No agent and no code run by AxiomRivet.** The outside model's code runs on the caller's side;
  AxiomRivet exposes an API and ships no agent.
- **No state changed from outside.** The API validates, decides, sends, deletes, imports and
  changes rights nothing; the tender file stays out of it. Version 1.12 (section "Bulk upload
  through the screen and the API") lets it stage files for a person to confirm, and nothing
  more.
- **No default changed without a measure.** Each arm of part A stays an option, off, until R118
  shows a gain on the real sample and no regression on the fictional benches.

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R115 | Trade glossary applied to the query | R9, R43, step 6 | no | no |
| R116 | Questions written per passage at indexing | R9, R43, step 6, R1a, step 28 | yes, at import | no |
| R117 | Reformulation of a question into variants | R43, R9, R1a | yes, per question | no |
| R118 | Measurement M-retrieval | R115 to R117 | for the runs | the maintainer's real-sample run |
| R119 | API switch, personal tokens, sessions minted under row-level security | 0.7 access model | no | no |
| R120 | Read endpoints | R119 | no | no |
| R121 | Analysis endpoints | R119, R43, step 6, checks | as the screens | no |
| R122 | OpenAPI document, typed client, guide for models | R120, R121 | no | no |
| R123 | Call log, limits, administrator screen | R119 | no | no |
| R124 | Measurement M-api | R120 to R123 | as R43's bench | no |

### R115 — Trade glossary applied to the query (new)

A table of generic trade terms and their equivalents (an abbreviation and its expansion, a site
word and the specification's word), in French and English, seeded with generic terms only and
editable by a server administrator. The three searches (a remark's candidates, the search
screen, the assistant) add the equivalents of the query's terms to the query, in the document's
full-text configuration. No model call. It is the third arm of R118: what a plain dictionary
gains, against which the model's arms are judged. A setting, off until R118.

**Done when**: on a fabricated piece, a question written with an abbreviation finds the passage
written in full, and the reverse; with the setting off, every search returns exactly what it
returned before (tests).

### R116 — Questions written per passage at indexing (new)

- At import, and for existing documents by a batch job, the deployment's model (a new task,
  `reverse_question`, reasoning effort off by default) writes for each fragment at most 5
  questions of at most 200 characters that the fragment answers, in the document's language, as
  a site person would ask them; several fragments per call. Structured output validated by Zod;
  the prompt treats the fragment as data (invariant 7).
- The questions are inserted rows tied to their fragment, with the model and the prompt version;
  a new prompt version adds a new set, the searches read the latest. They are read through their
  fragment only: same project, row-level security, contract baseline at a date, filters.
- The three searches match the query against the fragment's text and against its questions, and
  merge both lists by reciprocal rank fusion; a fragment found through a question is returned as
  the fragment. When the hybrid search is on, the questions are embedded too.
- The job advances in bounded, resumable batches; every call counts against the model cap (R1a);
  a document whose questions are missing or failed is searched as before and counted on the
  status page.
- A deployment setting, off until R118; `docs/DEPLOY.md` says that every passage of every
  imported document goes once to the configured provider.
- `expert` review of the schema (CLAUDE.md case 1) and of the injection path (case 2) before
  merge.

**Done when**: on a fabricated project, a question worded without the words of its passage finds
it through a generated question; a passage holding an injected instruction gets at most its 5
questions and never a citation it does not hold; a design office account never finds a fragment
of another work package through a question; with the setting off, the searches return what they
returned before; the job resumes after an interruption without writing twice (tests).

### R117 — Reformulation of a question into variants (new)

For the assistant and the search screen, one bounded call rewrites the question into at most 4
variants (abbreviations expanded, trade synonyms, the other language); the original question
and each variant are searched and the lists merged by reciprocal rank fusion. The variants are
stored with the assistant's exchange and shown on demand. A question that asks for a verdict
keeps R43's answer without a call. The remark assessment uses it only if R118 shows a gain there.
A setting, off until R118.

**Done when**: on the fabricated project, a question with an abbreviation finds the passage
through a variant; a failed call answers with the original question alone and says so; with the
setting off, the assistant answers as before (tests).

### R118 — Measurement M-retrieval (new)

- **Method by `expert`** (CLAUDE.md case 4), written in `evals/` before any run.
- **Fictional regression.** The R43 assistant bench: F1 (63 questions with an answer) and F2 (41
  questions without one) must not fall, since better recall can also make the assistant answer
  where nothing exists; the remark assessment's fictional bench likewise.
- **Vocabulary gap.** A new fictional set of questions worded without the words of their passage,
  written and frozen before any question is generated; written by a person where one is
  available, since a model writing both sides favours itself.
- **Real sample.** The comparison of step 28 (`pnpm measure <project> --search-compare`) extended
  to the arms of R115 to R117, each paired against full text alone, exact one-sided McNemar, pass
  at p <= 0.025, on the maintainer's machine; only counts leave it. This is a human gate: it is
  recorded only from the maintainer's own run.
- **Defaults.** An arm becomes the default only if it passes on the real sample and nothing
  regresses on the fictional benches; otherwise it stays an option, off, and the result is
  written as it is. Amended by the maintainer, 2026-12-12: after the measurement, the glossary
  and the reformulation are on by default by the maintainer's decision
  (`docs/MEASUREMENT-v3.md`); the reverse questions stay off.

**Done when**: the fictional runs are written in `docs/MEASUREMENT-v3.md` with their figures; the
real-sample run is recorded from the maintainer's run, or left pending and said so.

### R119 — API switch, personal tokens and sessions (new)

- A deployment setting, **off by default**, turned on by a server administrator; `docs/DEPLOY.md`
  says that what a caller's code reads goes to the caller's model provider, which the deployment
  did not choose, and that some code-mode runtimes keep data (Claude API programmatic tool
  calling is not eligible for zero data retention).
- A personal token per account, created on the account screen after a recent sign-in (and the
  second factor where it is on), shown once, stored as a hash, with a recognisable prefix,
  scopes `read` and `analyse`, an optional list of projects and an expiry of at most 90 days;
  revoked by its owner or a server administrator, who sees the list.
- The server turns a valid token into a short-lived session for its person, so row-level security
  decides every read as on the screens. The API layer never uses the service role, except where
  the screen already does.
- `expert` review of the token table and of the session minting (CLAUDE.md cases 1 and 2).

**Done when**: a revoked, expired or out-of-scope token is refused; a design office token reads
only its work packages; with the setting off, every endpoint answers as absent (tests).

**Amended (maintainer, 2026-12-13): the API reserved to administrators.** By default only a
deployment administrator creates a token, and only an administrator's token lives. A second
setting on the same screen, off by default and recorded under a name, opens the API to the
members; closing it again ends their tokens for good. The daily cap of R123 binds the members
only.

### R120 — Read endpoints (new)

Under `/api/v1`: the projects a person reads; the project search (R9, with part A's arms where
on); a fragment with its document, article and page; remarks with their latest assessment,
reply, thread and status; requirements; checks with their assurance level, validation status and
the label of R5a; the register and the steering counts. Every item carries its sources and its
status; enums are the stored English identifiers; pages of at most 100 items.

**Done when**: each endpoint returns what the matching screen shows to the same person, tested
per role (owner, member, design office, trade access, tender reader); no verdict word in any
field the tool writes (tests).

### R121 — Analysis endpoints (new)

Ask the project assistant (R43, with part A's arms where on), assess a remark (step 6), run a
check (engine and Lean, validated values only). Each goes through the screen's own server code,
counts against the model cap and is stored as on the screen; nothing is validated.

**Done when**: an answer through the API holds the same citations as the same question asked on
the screen; a check run through the API gives the screen's result; the model cap refuses the
call beyond it (tests).

### R122 — OpenAPI document, typed client and guide for models (new)

An OpenAPI 3.1 document generated from the server's Zod schemas, served at
`/api/v1/openapi.json`; a typed TypeScript client in the repository; a guide written for a model
(what each endpoint does and never does, how to cite), with examples for the Claude API with
programmatic tool calling, Claude Code in code mode and a Cloudflare Code Mode connector built
from the OpenAPI document. Examples run on fabricated data only.

**Done when**: the document validates; the client compiles against it; each example runs against
the fabricated demonstration project (tests).

### R123 — Call log, limits and administrator screen (new)

One row per call (token, person, endpoint, project, status, counts, duration), never the content;
token creation and revocation in the audit chain; per token a rate limit on reads and a daily cap
on analysis calls, answered `429` with `Retry-After`; an administrator screen of tokens and calls,
in the catalogs (en and fr).

**Done when**: a call beyond a limit is refused and logged; no logged row holds a passage, a
question or an answer (tests).

### R124 — Measurement M-api (new)

The R43 assistant bench run through the API from a code-mode script on the fictional set gives
the same citations as the screen; the tokens returned to the outside model are counted; a design
office token reads nothing outside its lots; an injected instruction in a fabricated piece
changes no state. Written in `docs/MEASUREMENT-v3.md`.

**Done when**: those four figures are written from a run.

### Decisions recorded for this section

- The maintainer's choice of 2026-12-11, "yes, and the code-mode API after", among three options
  (reverse questions and then the API; reverse questions without the API; nothing for now).
- The maintainer asked that the reformulation work be done inside AxiomRivet, not by the outside
  model (2026-12-11).
- Part B's settings are the study's: off by default, reading and proposals only, tender file out,
  tokens of at most 90 days. An outside model reaching the API through a person's token is that
  person's client; it never writes a validated status, a decision or a sending.
- Cost estimated by the study: about $1 to $7 once to index the step 28 sample with the
  configured model at 2026-12-11 prices, under a cent per reformulated question.
- The model credit is not a limit on indexing: the maintainer adds credit as needed
  (2026-12-11).

## Bulk upload through the screen and the API (1.12, maintainer, 2026-12-12)

**Status.** Written on 2026-12-12 from a design study the maintainer reviewed in the project
thread. The maintainer chose on 2026-12-12 to add bulk upload to the plan, "the screen first,
then the API" (steps R125 to R130), among three options (the screen then the API; the screen
only; nothing for now), then learning to classify better and its anonymised report (steps R131
to R136, subsection "Learning to classify better"). Nothing of it is built when this section is written. Build it after
version 1.11, in order; R125 serves the screen whatever happens to the rest. *Built since: R125
to R136 are in `main` (2026-12-13); the measurements with a real model and real data are
pending ([BUILD-STATUS.md](BUILD-STATUS.md)).*

**Purpose.** A whole contract folder is often thousands of files and several gigabytes. The
bulk intake of R8 already classifies, deduplicates and stages pieces; what fails is the
transport. The screen sends a whole drop as one request, while the reference proxy refuses a
request body above 64 MB (`deploy/caddy/proxy.Caddyfile`) and Cloudflare, in front of a
deployment that chooses it, above 100 MB on its Free and Pro plans. The drop limits of R8
(300 files, 250 MB) are therefore not reachable through the reference deployment (inferred
from the configuration, not reproduced). Part of the demand is also to let a model on the
user's own computer choose which files of a large folder to send.

**What it is not.**

- **No classification moved to the caller.** The server keeps classifying with R8's rules and
  the deployment's model. What a caller sends beside a file (a proposed kind, work package,
  index or date) is a hint: untrusted input, shown with its origin, never a decision, and
  never ranked above R8's rules.
- **No entry into the contract baseline without a person.** The API only stages. Confirmation
  stays on R8's screen; the database refuses it to an API session.
- **No archive, no folder watch, no connector.** The API takes files, not `.zip` archives (the
  client unpacks locally, so that every hash serves deduplication). Nothing watches a folder or
  syncs one: a person runs a push, and a second push sends only what is new. Document-management
  connectors stay excluded.
- **No agent shipped and no code run for a caller.** The client is a deterministic program.
  A model that writes the list of files to send runs on the caller's side, as the caller's
  client (as in R119).
- **No tender file.** The API neither reads nor stages a tender piece. *Since 1.13 (R137,
  maintainer, 2026-12-14): it stages tender pieces behind a scope and a switch of their own, and
  still reads none.*

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R125 | The import screen uploads file by file, in parts | R8 | no | no |
| R126 | Upload batches on the server: manifest, parts, hash check, staging, received against declared | R125 | no | no |
| R127 | `upload` scope, its own switch, upload endpoints under `/api/v1` | R126, R119 | no | no |
| R128 | Push client, manifest, dry run, resume; guide for a model that writes the manifest | R127, R122 | no | no |
| R129 | Upload limits, call log without file names, audit entries | R127, R123 | no | no |
| R130 | Measurement M-upload | R125 to R129 | as R8 | no |

### R125 — The import screen uploads file by file, in parts (new)

The intake screen of R8 no longer sends a drop as one request. It declares the drop, then sends
each file in parts of at most 8 MB, a few at a time, and closes each file; a drop cut off
(network, closed tab within the staging time) resumes without sending again what the server
holds. The server assembles the parts in Storage and stages the drop through R8's own code; the
limits of R8 (files, total bytes, 50 MB per file) are unchanged and checked against the
declaration before any byte is accepted. Progress and every refused file are shown, from the
catalogs.

**Done when**: a fabricated drop of about 200 MB in some thirty files is staged through a proxy
that refuses bodies above 64 MB (E2E); a drop interrupted halfway resumes and sends only the
missing parts (test); the counts of R8's confirmation screen are unchanged (test).

### R126 — Upload batches on the server (new)

The transport of R125 as a server object both the screen and the API use: an upload batch per
project and person, opened with its manifest (per file: relative path, size, SHA-256, and an
optional hint), holding parts until each file is closed. On closing, the server computes the
SHA-256 of the assembled bytes and refuses the file if it differs, dropping its parts. At
opening, the server answers which hashes the project already holds, counted only among the
documents the person can read in that project, so that the answer never tells whether a file
exists elsewhere on the server. A batch is classified in bounded slices (R8's code, at most 20
files per call), advanced by its caller as the review of R79 is, with no background worker. A
batch reports declared, received, staged, duplicates, unreadable and refused files, and lists
every gap (invariant 5). A batch is not bound by a screen drop's limits: a server administrator
sets its own (by default 3,000 files and 10 GB, 50 MB per file unchanged), so that a folder of
several gigabytes is one batch, confirmed on R8's screen in pages rather than as dozens of drops.
An unconfirmed batch is purged after 72 hours (R8's staging time, 24 hours, is raised for
batches); the report says so. Every row is inserted, never updated. `expert` review of the
tables and their row-level security (CLAUDE.md case 1).

**Done when**: a file whose bytes do not match its declared hash is refused (database test);
every difference between declared and received files is listed with its count (test); the
known-hash answer leaks nothing outside the person's project (database test); a fabricated batch
above the screen's 300 files is staged and confirmed in pages (test); nothing enters the contract
baseline before confirmation (database test).

### R127 — Upload scope and endpoints (new)

- A second deployment setting, **off by default**, turned on by a server administrator apart
  from the API switch of R119.
- A token scope `upload` beside `read` and `analyse`. A token holding it must list its projects
  (the list is optional only for the other scopes) and expires within 30 days at most; created
  after a recent sign-in as in R119.
- Endpoints under `/api/v1`: open a batch with its manifest, send a part, close a file, advance
  the classification, read the report. Rights are the screen's: row-level security decides who
  may stage on which project. A design office token stages only its own deliverables on its
  work packages (the deposit path of R12), never into the contract baseline intake.
- An API session gains exactly one more write: inserting into the upload batch and staging
  tables. Confirmation (R8) refuses any API session; every other write stays refused.
- `docs/DEPLOY.md` and the guide of R122 say that a model on the caller's computer that calls a
  hosted provider sends what it reads to that provider, which the deployment did not choose;
  that a local model sends nothing; and that code-mode runtimes hosted by a provider cannot read
  the caller's disk and may retain data.
- `expert` review of the scope, the endpoints and the write refused to API sessions (CLAUDE.md
  case 2).

**Done when**: with the setting off, every upload endpoint answers as absent; a token without
`upload`, without the project or past its expiry is refused; a design office token cannot stage
into the contract baseline intake; an API session can neither confirm nor reach the tender file
(tests).

### R128 — Push client and guide (new)

A command-line client for the user's computer, in the repository beside the typed client of
R122, named apart from `axr` (the operator command on the server). It lists a folder or reads a
manifest, skips system and temporary files only, computes the hashes, shows the count and the
volume and sends nothing before the person agrees (or an explicit option for a script); then it
opens a batch, sends the missing parts with retries, closes each file, advances the
classification and prints the report, received against declared. The guide for models explains
the split: a model (local, or an agent on the computer) writes the manifest, with hints if it
wishes; the client moves the bytes. The token comes from the system keychain or an environment
variable, never from the manifest.

**Done when**: a fabricated folder is pushed, interrupted and resumed with nothing sent twice;
the example of an agent writing a manifest then running the client works against the fabricated
demonstration project (tests).

### R129 — Upload limits, log and audit (new)

Limits in the manner of R123: bytes and files per person per day, parts in flight per token,
refused with `429` and `Retry-After`. The model calls of the classification count against the
person's daily analysis cap. The call log stays without content: no file name, no path, no text;
counts, sizes and durations only. The audit chain records a batch's opening (token, project,
declared count and volume) and its closing (received, duplicates, refused); confirmation is
already audited on the screen. An administrator sets the limits on the screen of R123.

**Done when**: a push beyond a limit is refused and logged; no logged row holds a file name, a
path or a passage (tests).

### R130 — Measurement M-upload (new)

On a generated fabricated folder of about 2,000 files: the duration of a push and of its
classification, the share of files R8's rules classify alone, every gap between declared and
received reported, a resumed push that sends nothing twice, and an instruction injected in a
fabricated piece that changes no state. Written in `docs/MEASUREMENT-v3.md`.

**Done when**: those figures are written from a run.

### Learning to classify better (maintainer, 2026-12-12)

The maintainer added on 2026-12-12 that the tool should learn to classify better from what its
people confirm, and that what one server learns should help every deployment, through an
anonymised report like the bug reports. Steps R131 to R136 do it without retraining any model:
the server keeps the examples people confirmed, proposes naming patterns a person validates,
and measures whether it improves. Both a proposal (`intake_file.kind` with its origin, rule or
model) and the kind confirmed (`document.piece_kind`, with the free label of `other`) are
already stored.

- **No fine-tuning.** No document is sent to train a model; nothing a model learns is kept
  outside the deployment's database.
- **No learning between deployments except through a release.** A server learns from its own
  confirmations. What reaches the project is an administrator-reviewed report of counts and
  public words (R136); a pattern enters every deployment only as a built-in rule merged through
  an ordinary pull request, tested on fabricated data, and shipped in a release.
- **A learned pattern classifies pieces only.** It is never a check rule, never runs in the rule
  engine or Lean, and applies only once a person validated it.

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R131 | Agreement between proposals and confirmations, measured | R8 | no | no |
| R132 | Confirmed examples in the classification prompt | R131 | as R8 | no |
| R133 | Naming patterns proposed from corrections, validated by an administrator | R131 | no | no |
| R134 | Labels of `other` grouped, unclassified files proposed again | R132, R133 | as R8 | no |
| R135 | Measurement M-classification | R131 to R134 | as R8 | the maintainer's real-data run |
| R136 | Anonymised report of what a server learned | R131, R133, site bug reports | no | no |

### R131 — Agreement between proposals and confirmations (new)

Per deployment, by piece kind, by origin (rule, deployment pattern, model), by prompt version
and model: the proposals confirmed as proposed, the ones corrected and to what kind, the files
left unclassified. Shown to a server administrator, from the catalogs, and printed by
`pnpm measure <project> --intake-agreement`. Counts only: no file name, path or label.

**Done when**: the counts are exact on a fabricated set with known corrections; no row or
output holds a file name, a path or a label (tests).

### R132 — Confirmed examples in the classification prompt (new)

When the model classifies a file, the prompt carries up to five confirmed classifications of
the same deployment closest to it by full-text search on the file name and its first page (the
name, the first lines read, the kind confirmed), taken only from projects the person staging
the file can read, never from the tender file. They go to the provider the deployment already
configured, as the file itself does. The prompt version changes; the examples are data inside
the prompt's delimiters (invariant 7).

**Done when**: on the fabricated classification set, agreement rises and no kind falls; an
example never comes from a project the person cannot read (tests).

### R133 — Naming patterns proposed from corrections (new)

When the same naming pattern (a token of the file name, a separator, a position) is corrected
to the same kind several times, the server proposes a deployment pattern with its count. A
server administrator validates, edits or refuses it; only a validated pattern applies, after
R8's built-in rules and before the model, and it is shown as the origin of each proposal it
makes. Patterns are rows of the deployment, inserted and audited, never code.

**Done when**: an unvalidated pattern changes no proposal; a validated one applies and is named
as the origin; its validation and withdrawal are in the audit chain (tests).

### R134 — Labels of `other` grouped, unclassified files proposed again (new)

The free labels typed for `other` are grouped and counted for an administrator, as the evidence
for a new piece kind, which stays a maintainer's decision and an English identifier added to the
code. Files left unclassified, or confirmed as `other`, can be proposed again with the examples
and patterns learned since; each new proposal waits for a person's confirmation, and the earlier
classification stays readable (invariant 6).

**Done when**: labels are grouped and counted on a fabricated set; a file proposed again keeps
its earlier classification and changes nothing until confirmed (tests).

### R135 — Measurement M-classification (new)

On the fabricated classification set, then on the maintainer's own data by the maintainer's own
run: the share of files classified without correction, by kind and origin, before and after the
examples and patterns. Written in `docs/MEASUREMENT-v3.md` as counts and ratios only; the
real-data run is left pending until the maintainer runs it.

**Done when**: the fabricated figures are written from a run, and the real-data line is either
written from the maintainer's run or marked pending.

### R136 — Anonymised report of what a server learned (new)

A deployment setting, **off by default** and separate from the bug report address. A server
administrator prepares a report, sees exactly what it holds and chooses to send it to the
project's site, which keeps it 365 days at most; the attempt is recorded before the request,
as for bug reports. A report holds only:

- the counts of R131 by kind, origin, prompt version and model;
- validated patterns of R133 and labels of R134, reduced to a public trade vocabulary shipped in
  the repository (`CCTP`, `CCAP`, `DPGF`, drawing, technical note and similar terms): any other
  word becomes `<word>`, any number `<n>`; a pattern or label that keeps no vocabulary term is
  left out.

Never a file name, a path, a passage, a title block, a confirmed example, a person, a project or
anything of the tender file. The maintainer reads the reports; a pattern reaches other
deployments only as described above.

**Done when**: a fabricated client name or any word outside the vocabulary never appears in a
report; nothing is sent without an administrator's action; with the setting off, nothing is
prepared (tests).

### Decisions recorded for this section

- The maintainer's choice of 2026-12-12, "yes, the screen first then the API", among three
  options (the screen then the API; the screen only; nothing for now).
- The study's recommendations are taken as this section's settings unless the maintainer
  changes them in review: the model on the user's computer chooses what to send and may hint,
  the server classifies; a model on the computer calling a hosted provider is allowed and said
  plainly; the first target is the contract baseline intake (R8), other targets each by a later
  decision; the tender file stays out; 50 MB per file, 72 hours of staging, `upload` tokens of
  at most 30 days; no folder watch; the client is named apart from `axr`.
- Code mode hosted by a provider (Claude API programmatic tool calling, a Cloudflare Code Mode
  connector) is not a way to upload: it cannot read the caller's disk, and programmatic tool
  calling keeps data up to 30 days and is not eligible for zero data retention.
- Cost estimated by the study: under $2 of the configured model to classify 2,000 files at
  2026-12-11 prices; the real cost is upload bandwidth and server disk.
- A local MCP server wrapping the client is left for later, on demand.
- The maintainer's choice of 2026-12-12, "yes, R131 to R136", among three options (learning and
  the anonymised report; learning without the report; nothing for now). The report is not
  telemetry: nothing leaves without an administrator's action, as for bug reports.
- A classifier that sends each file of a mixed folder to the right module (contract baseline,
  calculation note, datasheet, remark sheet) is left for a later decision.

## Tender pieces and design office deposits through the API (1.13, maintainer, 2026-12-14)

**Status.** Asked by the maintainer on 2026-12-14 in the project thread ("Ok, implement both"),
after being told that the upload API of R127 stages contract pieces only, that a design office's
deposits were left for later, and that sending tender pieces through the API would open price
documents to a token. It lifts, for these two steps only, two lines of 1.11 and 1.12: "the API
exposes no tender file" becomes "the API reads no tender file and stages tender pieces only
behind a switch of their own", and "no tender file" under R127 becomes R137. Nothing else of 1.12
changes: no entry into the tender file or the register without a person, no archive, no folder
watch, no model call on a tender piece.

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R137 | Tender pieces staged through the API, confirmed on the tender screen | R86, R126, R127, R129 | no | no |
| R138 | Design office deposits staged through the API, deposited on the office screen | R12, R126, R127, R129 | no | no |

### R137 — Tender pieces through the API (new)

- **A third switch, off by default.** A deployment administrator turns tender uploads on, apart
  from the API switch of R119 and the uploads switch of R127; the tender endpoints answer as
  absent unless all three are on.
- **A scope of its own.** A token scope `tender_upload`, never implied by `upload`: a token
  holding it lists its projects and expires within 30 days, created after a recent sign-in. The
  token's person must write the project's tender file (R86: owner, or an administrator, change
  manager or producer named as a tender reader), checked by the database on every write, never
  only when the token is made.
- **Endpoints** under `/api/v1/projects/{projectId}/tender-uploads`: open a batch with its
  manifest, send a part, close a file, read the report. R126's transport, hash check, 72 hours
  of staging, the limits of R129 and the audit of a batch's opening and end, unchanged. A file
  already a piece of this tender file is answered `known`; nothing else is answered about the
  tender file.
- **What the API never does.** It reads nothing of the tender file: no endpoint lists a tender
  piece, and an API session still reads no tender table (`account_reads_tender` stays false for
  it). It reads nothing of what it sends: no text sample, no row, no proposal, no model call.
  The bytes wait in the closed bucket `uploads`; the paths sent are read only by the person who
  sent them, never by the import screen of R8 nor by another member.
- **A person confirms.** The tender screen lists the files that person sent and that are not yet
  pieces, and examines them twenty at a time through R86's own code (kind, standing recorded by
  the person, work packages, workbook columns), then imports what the person keeps with R86's
  import, from that person's own session with the second factor. Nothing is a tender piece
  before; a file nobody keeps goes with its batch after 72 hours.
- `expert` review of the scope, the switch and the tender boundary (CLAUDE.md case 2).

**Done when**: with any of the three switches off, every tender upload endpoint answers as
absent; a token without `tender_upload`, without the project, past its expiry, or of a person who
does not write the tender file is refused; an `upload` token cannot open a tender batch and a
`tender_upload` token cannot open a contract or deposit batch; an API session still reads no
tender table; a tender batch is invisible to the import screen and to another member; a file sent
becomes a piece only once its sender confirms it on the tender screen (database and E2E tests).

### R138 — Design office deposits through the API (new)

- **Endpoints** under `/api/v1/projects/{projectId}/deposits`, scope `upload` (uploads on): open a
  batch whose manifest names, for each file, the register entry, the index and, where the order's
  clause allows it, the hours declared; send a part; close a file; read the report.
- **Rights are R12's.** At opening, each named entry must be one the token's person deposits on
  (`require_entry_office`: an external design office account whose party produces it, in its work
  packages, awaiting an index), exactly as the office screen of R12 checks it. A design office token
  still never stages into the contract baseline intake (R127) nor the tender file (R137).
- **A person deposits.** Nothing is deposited by the API. The office screen lists, under each
  entry awaiting an index, the files the person sent for it; the person deposits one with one
  action, which runs R12's own deposit (`deposit_index_file`) from their own session, after the
  server checked the bytes against the declared hash. A file not deposited goes with its batch
  after 72 hours.
- `expert` review with R137.

**Done when**: a file sent for an entry the person does not deposit on, or not awaiting an index,
is refused at opening; nothing is deposited before the person's action; the deposit records the
index as the screen does, with the bytes sent (database and E2E tests).

### Decisions recorded for this section

- The maintainer's request of 2026-12-14, "implement both", after the warning that a token
  would reach price documents. Taken at the cautious settings: a scope and a switch of their own,
  off by default; only the sender confirms; the API reads nothing of the tender file.
- A file sent through the API is confirmed by the person whose token sent it, on their own
  session. Another tender writer or another member of the design office does not see it; a
  shared queue is left for a later decision.
- The other imports (remark sheets, BCF topics, calculation notes, datasheets, execution
  documents, site minutes) keep their screens; sending them through the API is left for a later
  decision.

## Reference texts in the vector index (maintainer, 2026-12-16)

**Status.** Asked by the maintainer on 2026-12-16 in the project chat ("on n'indexe pas
chiffrage, mais on indexe normes"), once hybrid search was turned on on his server after the
question measurement (evals/QUESTIONS.md). It lifts, for the vector index only, R17's line
"standards never indexed": the regulations and standards a deployment holds as text enter the
index of step 28. Every other line of R17 holds: a standard in `reference_only` has no fragment,
hence no point; no passage of a standard reaches a model without R17's switch; an assessment
never cites one. The tender file stays out of the index.

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R139 | Reference texts in the vector index, read by the search screen | step 28, R17 | no | no |

### R139 — Reference texts in the vector index (new)

- **What is indexed.** The live fragments of phase `reference` join those of the contract and
  its change orders, at import (R17's import, in hybrid mode) and on a rebuild. A point holds the
  fragment id, its vector, its project and now its phase, never its text; the embedding is
  computed on the machine that runs the tool, as for every point. A point written before carries
  no phase and counts as a contract point, so an existing index stays valid.
- **Who reads them.** The search screen, and the API's search that runs its code (R120), with no
  phase filter or the filter `reference`: the nearest reference passages are read back by id
  under the caller's row-level security, as every hit is (R17's restrictive policy, the external
  reading switch), and merged by reciprocal rank fusion. The candidates of a remark stay on the
  contract and its change orders: an assessment cites only a contract source in force (AR040).
  The assistant does not use the vector index.
- **What is never indexed.** The tender file (R86): Qdrant enforces no read right, and its
  readers are fewer than the project's. The other phases (execution, review, site minutes) stay
  out as before.
- **Staleness per scope.** A search compares the project's fragments of the phases it reads with
  the points of the same phases: a reference text not indexed yet makes the unfiltered screen
  fall back to full text and say so, never a contract search nor a remark's candidates.
- **Completing without rebuilding.** `pnpm search:reindex --missing` embeds only the fragments the
  index does not hold, so a deployment adds its reference texts without embedding its contract
  again; the full rebuild stays the way to take out removed fragments.

**Done when**: a regulation imported in hybrid mode is found by the search screen through its
vector alone, with the filter `reference` and without filter, and never with the filter
`contract`; a remark's candidates never hold it; a reference text not indexed yet makes only the
unfiltered screen fall back, until `--missing` completes the index; a point without a phase counts
as a contract point (database tests).

## Validated memory of the job (maintainer, 2026-12-16)

**Status.** Asked by the maintainer on 2026-12-16 in the project chat. He asked whether the tool
keeps a memory of what is validated as the job goes on; he was told that every validation is
recorded, dated and never rewritten, that the reply library (R47) reuses validated replies, and
that two gaps remain: the assistant (R43) does not draw on validated replies or past decisions,
and decisions taken in site meetings are kept only as documents. He answered "ok lance le
chantier" (go ahead), for both. Small choices were left to the build, taken at the most cautious
setting and recorded below. Step R139 is taken by "Reference texts in the vector index" (same
day), so these steps are R140 and R141.

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R140 | What people validated, shown beside each answer of the assistant | R43, R47, R35, R141 | no | no |
| R141 | Decisions and actions of site meetings, as a register | R43 (dated minutes), R38 | proposal only | each proposal validated by a person |

### R140 — Validated memory beside the assistant (new)

- **What is listed.** Under each answer to a free question, without a model, the items people
  of the same project validated that share words with the question: replies a person validated
  to remarks (R47's definition: the latest assessment, validated, by a person, with a reply),
  matched on the remark's text; requirements whose decision that applies today is validated
  (`requirement_version_applicable`, R35), matched on their text; site decisions (R141) whose
  latest version is validated and that are not cancelled. Each line names who validated it and
  when, and a decision its meeting date.
- **Never part of the answer.** The list is not sent to the model and the answer never cites it:
  the answer still rests only on the passages of the pieces (invariant 2), and the stored
  exchange is unchanged. The screen shows the list apart, as recorded by people, and says that
  each line is to be checked against what applies now.
- **Today's state.** The list is computed when the screen is read, never as of the question's
  date: bitemporal reading stays limited to the contract baseline. A line validated after the
  question was asked says so.
- **Matching.** As the assistant's search: the question's words (accents folded, without the
  question words) against an item in French, its English lexemes against an item in English (the
  language of the item's document). An item holds at least two of the question's words (all of
  them when it has fewer), ranked by the share of the question's words it holds; three per kind
  are shown with the total found. Stored vectors for remarks and decisions; a requirement's vector
  is computed once per read.
- **Who reads it.** The caller's own rights (security invoker): an internal account only (an
  external account asks no free question), the remarks, requirements and decisions it reads; a
  requirement whose source passage the caller does not read is left out.

**Done when**: a validated reply, a validated requirement and a validated site decision sharing
words with a question are listed under it, with their author and date; a proposed or rejected
item, a cancelled decision, another project's item and an item without a shared word are not; a
limited account sees only the decisions of minutes it reads, an external account and another
project's owner see nothing (database tests).

### R141 — Site decisions register (new)

- **What it is.** A decision a site meeting took, or an action it asked someone to do, read from
  that meeting's minutes: a document of type `site_minutes` with a meeting date confirmed at
  import. Minutes without a date are not read and are counted on the screen. One decision, one
  meeting: every citation of every version is an exact passage of those minutes (invariant 2), so
  a decision is read whole or not at all and has one date.
- **The model proposes, a person decides.** On "Propose decisions from the minutes", the model
  reads the passages of dated minutes not read yet for the current prompt version, twenty per
  click, and proposes decisions and actions, each with its passage and, only when the passage
  names it, a work package. The server checks the passage, the absence of verdict words and the
  package; the database checks the passage (exact, at least ten characters) and the package again. A passage longer than the model is sent is marked and
  counted, never cut. The model writes no due date and no status. A person validates, corrects or
  rejects each proposal, or records a decision directly from a passage.
- **Two axes.** The review of the content (`proposed`, `validated`, `rejected`) and the follow-up
  of a validated decision (`open`, `done`, `cancelled`), with a due date for an action entered by a
  person; `done` is for an action only, a decision stays in force until cancelled, and a
  cancellation needs a reason. Every row is inserted, never updated (invariant 6), and recorded in
  the audit chain.
- **Continuous improvement.** The proposal is a model-based feature (`site_decision_proposal`):
  `not_validated` until a person's recorded review, "not validated, indicative result" on every
  proposal, a feedback button, and its proposals in the sampled audit.
- **Who reads and writes.** As the interface register (R38): an internal account reads the
  decisions of a project it reads in full, or of minutes it reads; an external account reads
  none; a change manager or an approver writes, with the second factor.
- **Where.** A tab "Site decisions" in Steering; the project archive (R103) holds the register as
  JSON lines.

**Done when**: a proposal from dated minutes is recorded with its exact passage and labelled not
validated; undated minutes, other documents, an invented passage and a checker's or an external
account's write are refused; a validation, a correction and a rejection are new versions and a
stale one is refused; an action takes a due date and `done`, a decision neither; a cancellation
needs a reason; nothing is updated or deleted; an external account reads nothing and a limited
account only the decisions of minutes it reads (database tests).

### Decisions recorded for this section

- The maintainer's "ok lance le chantier" of 2026-12-16, for both gaps.
- Cautious settings taken by the build: the validated memory is shown beside the answer, never
  given to the model nor cited by it, so the answer's citations stay the pieces' passages;
  feeding it to the model is left for a later decision.
- The memory shows today's state, not the state at the question's date.
- A site decision belongs to one meeting; a decision taken again at a later meeting is recorded
  again from those minutes.
- No due date or status is ever written by the model; a deadline written in the minutes stays in
  the quoted passage until a person enters it.
- The site decisions are not a workbook sheet of the archive's registers (JSON lines only); adding
  a sheet is left for a later decision.

## Passages proposed for a design office deliverable (maintainer, 2026-12-16)

**Status.** Asked by the maintainer on 2026-12-16 in the project chat, when told that the vector
index finds passages that deal with the same subject in other words but cannot check a
deliverable: "il faudrait pas l'utiliser pour contrôler le travail du BE ?", then, told that it
could help prepare the check and should be measured before it is turned on, "je veux que tu le
rajoutes et oublie la mesure avant de l'activer, fais-le". **The maintainer waived the
measurement before activation**: the step ships on, as every rule and model-based feature ships,
not validated and labelled so; its measurement M-pairing is written below and left pending, and
no figure is stated before it runs.

What it is not: a check. A vector index measures how alike two texts are, never whether they
agree: a passage of a note stating 4,200 m³/h and an article requiring 2,400 m³/h read alike. The
rule engine stays the only check, on values a person validated; a pairing never feeds it.

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R142 | Passages of the contract and of the standards proposed for a passage of a deliverable | step 28, R12, R17, R19, R22, R139 | no | no |

### R142 — Passages proposed for a design office deliverable (new)

- **Where.** On the calculation notes screen (R19), under each note, and on the datasheets screen
  (R22), for the index shown: the passages of that index of a deliverable of the register, twenty
  at a time with a filter, each with a button that proposes passages.
- **What is proposed.** For one passage of the deliverable, up to eight passages of the contract
  and its change orders in force, searched exactly as a remark's candidates (the articles the
  passage quotes, any word of the passage in full text, merged with the vector index by
  reciprocal rank fusion in hybrid mode), and up to five passages of the reference texts (R17),
  searched the same way (`search_reference_passages`, then the vector index of R139). Every
  passage is read back under the caller's row-level security: a standard held only as a
  reference, or a piece outside the caller's work packages, is never proposed. A side whose
  vector search cannot answer says so and answers with full text alone. No model is called; the
  embedding is computed on the machine that runs the tool, so no passage of a standard reaches a
  model provider through this step. The tender file is never searched.
- **A person decides.** Each search is recorded (`pairing_proposal`, `pairing_candidate`: the
  passages proposed and their ranks, the mode and any fallback), and the latest one is shown
  again rather than searched anew unless the person asks. A person of the internal party with a
  working role (producer, change manager, checker, approver) confirms a pairing ("same subject")
  or rejects it ("not related"); decisions are inserted rows, the latest per pair of passages
  holds (invariant 6), never written through the API. A confirmed pairing is listed under the
  deliverable's passage; it states a common subject, never that the deliverable meets the passage.
- **Continuous improvement.** The validation subject `deliverable_pairing`, version 1, ships
  `not_validated`: every search shows "not validated, indicative result", every proposed passage
  has a feedback button, and the sampled audit draws proposed passages with the deliverable's
  passage beside them. The screen says that a passage proposed deals with the same subject and
  does not say whether the deliverable meets it, and that no passage proposed does not mean that
  none applies.
- **Who reads it.** The internal party only: a design office reads no proposal, no decision, as it
  reads no requirement of a note (R19). A limited account reads the searches of the indices it
  reads, and the passages proposed that it reads.
- `expert` adversarial review of the read rights, the recording functions and what reaches the
  screen (CLAUDE.md case 2).

**Done when**: a passage of a calculation note and of a datasheet gets passages of the contract
and of a regulation proposed, through the vector index alone in hybrid mode; a standard held as a
reference only, a piece outside a limited account's packages and the tender file are never
proposed; a design office, an account without a working role and an API session record no
search and no decision; a decision is insert-only and the latest per pair holds; feedback and the
sampled audit reach a proposed passage (database tests); the panel shows the indicative label and
the warning on similarity, and a person confirms a pairing on each screen (E2E).

### M-pairing — Measurement of R142 (pending)

Written before any run, as every gate (evals/): on deliverables a person checked by hand, the
share of the contract and standards passages that person relied on that R142 proposes among its
passages (recall at 8 and 5), and the share of proposed passages a person confirms, counted from
`pairing_decision`; hybrid against full text alone with the same set. Counts and ratios only,
never a passage. It informs whether the feature is moved to `validated`, a change of the numbers
of passages proposed, or its withdrawal; it did not gate the activation (maintainer's waiver,
2026-12-16).

## Documents added by the design office, read on arrival (maintainer, 2026-12-16)

**Status.** Asked by the maintainer on 2026-12-16 ("il faut que le BE puisse rajouter des
documents au besoin et que l'outil audit ce document automatiquement aussi"); the choice between
the variants was the maintainer's: on 2026-12-16 he chose the direct addition with every
analysis automatic, the model ones included, and the findings read by the design office without
a review of ours first. It amends R12's line
"the design office deposits the indices of its assigned entries, and nothing else": an external
design office may also add an entry of its own to the register, then deposit its first index. It
amends the reading of a deposit (R12, R15): every index a design office deposits is read by the
server on arrival, and the analyses that apply to its kind run without a click. Nothing else of
R12 changes: the design office never sends to the client or the project manager, the checker and
the approver of its documents stay of the internal party (step 57), and its writes still go
through R12's own functions, never through a project role it cannot hold (R11, D3).

| R | Step | Depends on | Model call | Human gate |
|---|---|---|---|---|
| R143 | Entries added by the design office, deposits read and analysed on arrival | R12, R15, R19, R21, R22, R102, R142 | yes (calculation note inventory, datasheet comparison) | `expert` review of the external writes before merge |

### R143 — Entries added by the design office, deposits read and analysed on arrival (new)

- **Adding an entry.** On its screen, an account of an external design office adds an entry: a
  code, a title, a kind of the register (`drawing`, `calculation_note`, `datasheet`,
  `method_statement`, `other`) and a work package among those its party holds, then the file of
  its first index, in one action. One security definer function checks, under the project's
  lock, that the account is an active member of an external party of the project holding that
  work package, that the code is free in the project (a taken code is refused with its own
  error, never merged with the existing entry), and records the entry, its producing party (the
  caller's) and the deposit of R12, exactly as a deposit on an entry we created. No order is
  needed, as for any first index today. The entry carries its origin (`design_office`), set by
  the function, never by the caller.
- **Our confirmation.** An entry the design office added shows "added by the design office, to
  confirm" on our register until a change manager or the owner confirms or refuses it. Each
  decision is an inserted row (invariant 6); the latest stands. A refused entry leaves our
  register's counts, deadlines and steering indicators and is offered to nobody for a submission;
  the design office reads the refusal and its reason on its entry, and its deposited files stay
  readable to us. Until confirmed, the entry is read and analysed like any other (below): the
  confirmation is about the register, never a gate on the reading. Only an entry we confirmed can
  be put on a submission to the project manager (R10, R102).
- **Limits.** A design office party adds at most 50 entries in 24 hours, and every deposit stays
  within R8's file limits. A design office account cannot change the code, title, kind or package
  of an entry once added; a new index is its only further write on it, as on any of its entries.
- **Read on arrival.** Once a deposit of a design office is recorded, on an entry it added or on
  one we created, the server imports the file as the execution document of that index (R15), as
  our "Read" button did, with the same refusals (a scan is listed as not read, the same bytes as
  another document of the project are reported). The reading runs under a server identity bound
  to that one file: the function that starts it checks that the file is the latest deposit of
  the index and has not been read; the audit trail records it as an automatic reading on the
  design office's deposit, naming the depositor. The "Read" button stays for a reading that
  failed and for files deposited before this step.
- **Analyses on arrival.** On a file read, the analyses of its kind run without a click, in this
  order, each recorded as an automatic run: the form check of R102 (name and title against the
  register); the passages of the contract and of the standards proposed for the deliverable
  (R142); the equipment tags of a drawing's text layer (R21); for a calculation note, the
  inventory of its calculations proposed by the model (R19); for a datasheet, its comparison with
  the contract (R22 and its forms per trade). Every result is a proposal or a possible gap,
  labelled "not validated, indicative result" where it is one; nothing is validated (invariant 3).
  **The rule engine and Lean on the values read** (maintainer, 2026-12-16, as R82): the engine
  runs the rules that apply to the values of the deposit and Lean checks what it certifies, on
  those values nobody validated. As built, these are the checks of a note's own tables (a total
  against its parts, supply against extract, a stated duct velocity), as R82 runs them, which need
  no requirement of ours; a datasheet's values are set against the validated requirements by
  R22's comparison; a rule that needs a threshold of ours runs once a person of the internal party
  validated its inputs, as before. Such a run shows
  possible gaps only, never `satisfied`, `violated` or a result that finds none; a run that finds
  no gap is stored as a count; each gap names the values it rests on as read by the model, not
  validated. It is never a check result of invariant 1: the check results stay those computed on
  values a person of the internal party validated, as before. A fire safety check still shows
  possible gaps only until validated.
- **How the analyses run.** The reading and the analyses without a model run within the deposit's
  request. The analyses with a model are inserted as queued runs and advanced by the server in
  bounded steps, each step leased by one process, a step that fails retried a bounded number of
  times and then left visible as failed, with a "Run again" for us; a server restart resumes the
  queue. This is the first work the server advances without a person's request: it runs only
  queued runs of this step, under the deployment's monthly model cap (a run past the cap waits,
  shown as such), never a model call on its own initiative. The operator's timer (`axr
  arrivals`, every 2 minutes) advances the queue, so that it resumes after a restart; the running
  application also advances it after a reading and while the office or the register screen is
  open, unless `AXR_ARRIVALS_IN_PROCESS=off`. The design office's text is content to analyse,
  never an instruction (invariant 7).
- **What the design office sees.** The maintainer asked (2026-12-16) that the design office be
  told directly of the problems found on its document. On its own index it reads, as soon as they
  are computed: whether the file was read (or why not), the form check, and every automatic
  finding of the analyses above, each labelled "not validated, indicative result" and "automatic
  analysis, not the contractor's review", so it can correct and deposit again before we review.
  Nobody of the internal party reviews these findings first (maintainer, 2026-12-16). A design
  office's document is judged on technical grounds only (maintainer, 2026-12-16): its analyses
  rest only on the pieces it reads (step 57: the technical pieces of its work packages, and the
  standards R17 lets an external account read), so every finding is shown to it and none is kept
  aside. It never sees what a person of the internal party decided or wrote: the values we
  validated or corrected, our sort, our remarks not sent, our comments, a decision on a proposed
  passage (R12, step 57). A rule engine result reaches it only as before, through the checks on
  its own documents that step 57 lets it read. On its notes it reads each item the model proposed
  as it was proposed, never our correction nor our decision on it, and never a line a person of
  ours added or carried over; the result of a check on an item only while the value checked is
  still the one proposed, so a result never sits beside a value it was not computed on. A
  datasheet of the design office is compared with the requirements we validated whose cited piece
  it reads, as R22 does for us (maintainer, 2026-12-16, knowing that an office depositing again
  can infer a validated threshold): it reads each gap and each value to compare, with the
  threshold and tolerance at stake and the contract passage, never a row found within its bound.
  The database refuses a comparison row resting on a piece it does not read. No count of checks
  that found nothing is shown, to it or to us: a run with no possible gap reads only "done".
- **What we see.** On the register and the notes, datasheets and drawings screens, the analyses
  already run when we open an index the design office deposited, with their date and "automatic
  on deposit"; on "Today", an index of the design office read and analysed waiting for our
  verification.
- **Settings.** The automatic analyses with a model can be turned off per deployment (on by
  default); the reading and the analyses without a model cannot.

**Done when**: an external account adds an entry with its first index on a package of its party
and the file is read and analysed without a click (end-to-end test, both languages); it cannot
add an entry on a package its party does not hold, with a taken code, past the day's limit, or
change an entry once added (database tests, with each error code); an internal account cannot
use the function (database test); a refused entry leaves the counts and cannot be submitted, a
confirmed one can (database tests); a deposit on an entry we created is read and analysed on
arrival, a scan is listed as not read, the same bytes as another document are reported (tests);
the queued model analyses resume after a restart and stop at the monthly cap (tests with the
simulated model); the design office reads only the reading status and the form check of its
index and every automatic finding on it, each resting only on pieces it reads, never a decision
or a value of the internal party (database tests); the `expert`
review of the external writes and of the server identity that reads is handled point by point.

## Fewer roles (maintainer, 2026-12-16)

The seven profiles of step 24 of [PLAN-v2.md](PLAN-v2.md) are granted as three roles and a
reader, and the four-eyes rule asks for two persons on both circuits. Migration
`20270211107000_role_bundles.sql`.

| Role shown | Database values written together | What it does |
| --- | --- | --- |
| Project lead | `administrator`, `change_manager` | Organises the project: members, design offices, work packages, contract baseline, change orders, orders and deposits; reads every work package |
| Contributor | `producer`, `checker` | Produces, and checks other people's work, never their own |
| Approver | `approver` | Approves, grants derogations, signs the fire safety acknowledgement, validates requirements |
| Reader | no role | Reads its work packages, and the dashboard when it reads them all |

- The values of `project_role` stay; triggers on `project_member` write and remove a bundle's rows
  together, whichever function writes them. `compliance_officer` and `management` are no longer
  granted; existing rows became `approver` and no role. A change manager who was not an
  administrator became a contributor: nobody is promoted to administrator by the migration.
- Four eyes: whoever checks produced nothing of it, whoever approves did not check it. On a
  revision the checker is no author and the approver is not the checker (an author may approve
  once another person checked); a derogation and the fire safety acknowledgement still come from a
  person who neither produced nor checked the revision. On an index the author does not verify it
  (nor tick its checklist, nor return it at verification) and the checker does not approve it.
- An administrator may now check and approve; the owner of a project (new, or existing at the
  migration) holds the three roles, so that two persons can run a project. Nobody grants a role
  to themself.
- A contributor marks a requirement as a fire safety one; lifting a mark stays with a project
  lead or an approver who did not set up or run a check of it.
- At the migration, a checker named as a reader of the tender file becomes a contributor and
  writes in it; a former compliance officer or management account that has trades reads only
  the work packages of its trades. An older invitation naming a change manager grants a
  contributor.
- The dashboard opens to every account of the contractor that reads every work package.
- Unchanged: parties (an external design office holds no role and never reads the tender file nor
  our returns), the work packages an account reads, the trades of an account, the named readers
  of the tender file, the deployment administrator, the validators of rules, the API scopes.

**Done when**: database tests prove the bundles on every write path, the migration of existing
rows, the two-person rule on revisions and indexes with error `AR002`, and the dashboard's
readers; the members screen and the invitation offer the three roles and the reader; the `expert`
review of the change is handled.

## Lean feasibility

| Form | Examples | Lean without mathlib |
|---|---|---|
| Sums, products, ratios, tolerances | balances, flows per occupant, power balance, budgets, tank volume, expansion vessel, cable chain | yes, as the v2 templates |
| Squares and square roots, positive values | head discharge from a K factor, short-circuit current from impedances, voltage drop with a derived sine, simultaneity | yes, by isolating and squaring |
| Rational exponents | gravity flow with powers 2/3 and 1/2 | yes, by a common power (step 69) |
| Classes on an ordered scale | fan and damper classes, protection indexes | yes, integer comparison once the order is validated |
| Logarithms, exponentials, non-integer exponents | Colebrook, adding dB levels, Hazen-Williams, pipe insulation | from 1.4 (R25b, maintainer's choice of 2026-12-07): a rational power raised to an integer power, or a rational witness the engine finds and Lean checks the same way; a value too close to its bound to be decided is "too close to decide", never a result |

## Measurement gates

| Gate | When | What it decides |
|---|---|---|
| M0 (R5) | waived (maintainer, 2026-12-04) | none: the time saved stays unmeasured and is stated so |
| M-CVCD (R30) | first sampled audit of 0.9 | the inventory's precision and the rules' miss rate on real notes; which rules a practitioner moves to `validated` |
| M-CFO, M-CFA, M-sprinkler, M-piping | first sampled audit of each package | the same, per trade |
| M-retrieval (R118) | after R115 to R117 | which arm of the reverse questions becomes the default search |
| M-api (R124) | after R119 to R123 | whether the API answers as the screens do, and keeps a design office and injected text in their bounds |
| M-upload (R130), M-classification (R135) | after R125 to R129, and R131 to R134 | the transport of a large folder; the agreement between proposals and confirmations |
| M-pairing (R142) | pending; waived before activation by the maintainer (2026-12-16) | whether the passages proposed for a deliverable are found and confirmed often enough to validate the feature |

Each gate writes its thresholds in `evals/` before the run, measures through `pnpm measure`
only, and records counts, ratios and durations, never a passage, a name or a file name.

## Human inputs this roadmap needs

- The maintainer's approval of the order, and of the trades entering the scope of `CLAUDE.md`
  (today written for HVAC contractors).
- One practitioner **per trade** (HVAC, fire safety, electrical, low-current, sprinkler,
  piping), each reviewing the rules of their trade on feedback and audits to move them to
  `validated`. One person may
  cover several trades only if that is their practice.
- Real calculation notes of each trade for its measurement, kept in `corpus/`.
- The texts each deployment relies on (R17), under its own licence; the sprinkler rule book and
  most standards are protected texts.
- Whether heat losses and loads (R29) stay in the first package.
- For R112 to R114, the tables each deployment imports (NR curves, factors k, minimum sections),
  under its own licence.
- For 1.9, the six answers listed in "Decisions recorded" of the section "Daily exchanges", and,
  where the project manager imposes one, the layout of a question sheet (R94), of an approval
  request form (R101) and of a snag list (R104), described and never committed.
- For R118, the maintainer's run of the real-sample comparison on their machine, and the model
  credit to index the sample once (the maintainer adds credit as needed, 2026-12-11).

## Correspondence with PLAN-v3

| PLAN-v3 | Here | | PLAN-v3 | Here |
|---|---|---|---|---|
| v2 29 | R1 | | 54 | R34, R48 |
| v2 30 | R2 | | 55 | R4 |
| v2 31 | R3 | | 56 | R11 (policies), R44 (screens) |
| 40 | R6 | | 57 | R11 |
| 41 | R10, R39 | | 58 | R13 |
| 42 | R8, R9 | | 59 | R14 |
| 43 | R7 | | 60 | R19 |
| 44 | R15 | | 61 | R20, R24, R72 |
| 45 | R35 | | 62 | R16 |
| 46 | R43 | | 63 | R22, R28, R55, R62, R69, R78 |
| 47 | R37 | | 64 | R45 |
| 48 | R38 | | 65 | R46 |
| 49 | R40 | | 66 | R47 |
| 50 | R41 | | 67 | R17, R36 |
| 51 | R31, R42 | | 68 | R18, R36 |
| 52 | R32 | | 69 | R76 |
| 53 | R33 | | 70 | R25, R73 |
| | | | 71 | R29 |
| | | | 72 | R26 |
| | | | 73 | R21 |

New steps: R5, R5a, R5b, R12, R23, R27, R30, R49 to R54, R56 to R61, R63 to R68, R70, R71, R74, R75, R77,
and the measurement in R78.
