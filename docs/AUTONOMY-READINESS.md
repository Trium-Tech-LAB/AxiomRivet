# Autonomy readiness — can versions 0.5 to 1.2 be built unattended?

**Status: proposed (2026-12-04), revised the same day for continuous improvement** (section of
that name in [ROADMAP.md](ROADMAP.md)). Docs only; builds nothing. It answers one question from the
maintainer: can steps R1 to R48 of [ROADMAP.md](ROADMAP.md) be built continuously and fully
autonomously, stopping before 1.3?

**Short answer: almost, but not fully, and nothing in this plan pretends otherwise.** With
continuous improvement, 43 of the 50 steps (R1 to R48, with R5a and R5b) can reach their "Done
when" without anyone, and no practitioner review blocks the build any more. What remains: three
inputs to give once (the server, a model budget; the copyright holder is now given), human reviews that run
beside the build without blocking it (M0, the sampled audits), and two things only people can
do before the repository is published after 1.2 (M0, the user test), plus one merge OK per release. It never fakes a
gate: a step whose gate is pending is reported as "built, gate pending", never as done.

## Verdicts

- **Auto**: can reach its "Done when" with no person, given the environment below.
- **Input**: needs a one-time input, given up front; then Auto.
- **Human**: its "Done when" or its release gate needs a person by nature. The code can still be
  built; the step stays "built, gate pending" until that person acts.

Every release also needs the maintainer's explicit OK to merge into `main` (`CLAUDE.md`); that
gate is not repeated per step.

| R | Step | Verdict | What it needs, exactly |
|---|---|---|---|
| R1 | Shared server | Input | A VPS (fresh Linux, SSH key access from the Mac, sudo), a domain name with its DNS record, the place where audit anchors are written off the server |
| R2 | Second factor | Auto | After R1 |
| R3 | Rule amendments | Auto | Ships `not_validated`; a practitioner's review comes later, on feedback and audit |
| R4 | Licence, CONTRIBUTING, SECURITY | Human | Copyright holder given: `Barbonymous` (maintainer, 2026-12-04). Human: the OK to prepare a cleaned copy of the history (personal e-mail addresses replaced) for the new public repository, needed only at publication |
| R5 | Measurement M0 | Human, not blocking | A real closed project, a practitioner's annotated references, one review cycle timed by the person doing it, real calculation notes for the replay, then the maintainer's decision; needed before publication (after 1.2), no longer before R8 |
| R5a | Validation status, indicative results, feedback | Auto | — |
| R5b | Sampled audit | Auto, review Human, not blocking | Drawing and scoring the sample is automatic; a competent person reviews each audit when it runs |
| R6 | Schema with trades | Auto | `expert` review by subagent |
| R7 | Replies in the project manager's sheet | Auto | Fabricated templates |
| R8 | Contract baseline import | Auto | `pnpm eval` on the fictional set, on the Mac |
| R9 | Search screen | Auto | — |
| R10 | Document register | Auto | Built on fabricated fixtures; each project maps its own codes; a description of a real project's practice helps but no longer blocks |
| R11 | Access model | Auto | `expert` design and review by subagent; the maintainer should still read the policy summary at the 0.7 merge |
| R12 | Design office deposits and remarks | Auto | — |
| R13 | Orders and input packages | Auto | — |
| R14 | Traced questions | Auto | — |
| R15 | Execution documents indexed by phase | Auto | — |
| R16 | Pieces in English | Auto | — |
| R17 | Standards imported per deployment | Auto | Fabricated texts only. Importing the maintainer's own standards and recording the `licensed_text` declaration on his deployment is an operator act (Human, outside the step) |
| R18 | Precedence, contract side | Auto | — |
| R19 | Calculation-note inventory and checks | Auto | Fabricated notes; real model calls on the Mac |
| R20 | Generic rule kinds | Auto | Built, tested, proved, shipped `not_validated` |
| R21 | Equipment tags on drawings | Auto | Feasibility measured on the real drawings already on the Mac, counts only |
| R22 | Datasheet compared with the contract | Auto | Shown `not_validated` once its automatic bench with planted gaps passes; the practitioner's sample becomes part of the audit |
| R23 | CVCD dictionary | Auto | Drafted from public knowledge, no normative value; validated with the rules of R24 to R29 |
| R24 | Ventilation rules | Auto | Built, proved, shipped `not_validated` |
| R25 | Pressure drops and fan duty | Auto | Same; the Colebrook part ships with assurance `calculation` shown, the maintainer's acceptance recorded later |
| R26 | Acoustics | Auto | Same; logarithmic parts need the same acceptance |
| R27 | Smoke control | Auto | Built, proved, shipped showing **possible gaps only** until a competent fire safety person validates it |
| R28 | CVCD datasheets | Auto | Same as R22 |
| R29 | Heat losses and loads | Auto | Kept in the CVCD package unless the maintainer moves it |
| R30 | Measurement M-CVCD | Auto, review Human, not blocking | Becomes the first sampled audit of CVCD: scripts automatic; real CVCD notes in `corpus/` and a reviewer when it runs |
| R31 | Invitation and reset e-mails | Auto | Tested with the local mail catcher; the server's SMTP settings are an operator input for production |
| R32 | Guided first project and user test | Human | Two or three site users, each running one real review cycle, timed |
| R33 | Installation in one command | Auto | Clean Linux machines for the install and restore tests: Lima virtual machines on the Mac |
| R34 | Demonstrator and MEASUREMENT-v3 | Auto | Written once R32 has run; until then its user-test section says "pending" |
| R35 | Change orders and baseline at a date | Auto | — |
| R36 | Precedence, change-order side | Auto | — |
| R37 | Remark follow-up | Auto | — |
| R38 | Interface register | Auto | — |
| R39 | Ranking criteria 2 and 3 | Auto | — |
| R40 | Calibration of durations | Auto | Ships with the six proposed durations and K = 10, M = 5; overrides and reports correct them |
| R41 | Steering view and alerts | Auto | — |
| R42 | Daily digest | Auto | Local mail catcher |
| R43 | Question-and-answer assistant | Input | A model budget for the bench's real calls (the API key already on the Mac and a spending cap the maintainer sets) |
| R44 | Coordination view | Auto | — |
| R45 | DOE index | Auto | — |
| R46 | My deadlines | Auto | — |
| R47 | Library of validated replies | Auto | — |
| R48 | Steering demonstrator | Auto | — |

Count over 50 steps: 43 Auto, 2 Auto with a human review that runs beside the build (R5b, R30),
2 Input (R1, R43), 3 Human (R4 for the history-rewrite OK before the public push; R5 and R32 before publication only). On top: one merge OK per release, and the
practitioner reviews that move rules from `not_validated` to `validated`, which no longer block
anything. "Auto" means reaching "Done when"; it never means a rule is validated.

Before any of this, the steps this roadmap added or changed need "Done when" criteria that are
not yet written: R20 (`classification_match`), R23, R24, R27, R28, R30, and the changes to R13,
R32 and R41. Writing them is the first task of the build (Auto), in a docs pull request the
maintainer merges.

## M0 no longer stops the build, and the risk that remains

With continuous improvement, [ROADMAP.md](ROADMAP.md) moves M0 from "before R8" to "before the
publication", which comes after 1.2. The build therefore runs through to 1.2 without waiting for it. What this costs: the
weeks of build happen before anyone knows whether the core value holds on real documents
(the only real figures today are a 38 % proxy for the right reference and no measured human
time). Feedback cannot answer that question, because nothing in it compares with the work done
without the tool. So M0 still has to be run, by people, and its result is stated in the
publication's release notes whatever it is. Running it early remains the cheaper choice.

## Where each kind of work runs

Measured on 2026-12-04: the cloud container has `cargo`, `pnpm` and npm, but cannot reach GitHub
release downloads, the Lean release server or Hugging Face, and has no Supabase CLI or Lean.

| Work | Where | Why |
|---|---|---|
| Writing code, docs, fixtures; `pnpm check`; unit tests without a database; `cargo test` of the engine; pull requests; `expert` reviews | Cloud | No local dependency |
| Migrations and database tests, Lean (`lake build`, checker tests), Qdrant, `pnpm test`, `pnpm e2e` | Mac | Supabase CLI, Lean and Qdrant are installed there |
| `pnpm eval` and benches with real model calls | Mac | The API key lives there |
| `pnpm measure` on real documents (R5, R21, R30, R34) | Mac | `corpus/` never leaves the Mac; counts only come back |
| R1 deployment, R2 checks against the server | Mac, over SSH to the VPS | The cloud cannot open SSH connections |
| R33 clean-install and restore tests | Lima virtual machines on the Mac | Two clean Linux machines are needed |

Every step therefore has the same shape: write and check in the cloud, push, then run the
database, Lean and end-to-end suites on the Mac through a Remote Control session, then fix and
re-run only what failed.

## Order and parallel work

One build stream follows the roadmap order. One side stream takes steps that touch few shared
files, so that a side step never blocks the main stream:

| Main stream | Side stream, in parallel |
|---|---|
| Write the missing "Done when" criteria | R4 dependency licence report (without the rewrite) |
| R1, R2 (as soon as the VPS exists), R3, R5a, R5b | R33 install script, once R1's layout is known |
| R6, R7 | R16 English pieces |
| R8, R9, R10, R11 to R15 | R17, R18 standards; R31 e-mails |
| R19, R20, R21, R22 | — |
| R23 to R29 | R30 audit scripts, ready for the notes |
| R32 guided first project (the user test waits), R34 | — |
| R35 to R43 | R44 to R47 after R41 |
| R48 | — |

There is only one Mac: its database and end-to-end runs are serialized (one local Supabase stack;
`SUPABASE_STACK` reused), so two streams at most. More would only queue on the Mac.

## Checkpoints: where the build waits, and where it goes around

| Checkpoint | Blocks | What the build does meanwhile |
|---|---|---|
| VPS and domain (R1) | R1, R2, the server half of R31 and R33 | Continues with R3, R6, R7 and the rest, none of which needs the server |
| M0 (R5) | Publication only | Nothing up to 1.2 |
| Practitioner reviews | Nothing | Rules ship `not_validated`; a review moves them to `validated` whenever it happens |
| Fire safety review (R27) | Showing no-gap results of smoke control | Shows possible gaps only, as designed |
| Real CVCD notes and a reviewer (R30) | Nothing | The first audit runs when they exist; its result goes into the 0.9 measurement |
| Site users (R32) | Publication only | Nothing up to 1.2; the test runs on 1.0 or later, when people are available |
| Merge OK per release | `main` | Next release on a branch stacked on the previous one; at most two releases waiting, then the build pauses so that review stays possible |
| Cleaned history published into a new public repository | Publication | Nothing: the build prepares the cleaned copy with the maintainer's OK; only he creates the repository and pushes |

**Merging is not shipping.** A release may be merged into `main` with its measurements marked
"pending" and its rules `not_validated`; it is tagged and announced only when its gates pass.

## Never fake a gate

The build continues around a pending gate only by these rules:

- No practitioner answer, user test result, measurement or maintainer decision is written by
  the build. The model is never used as a stand-in practitioner or user.
- A rule waiting for validation is `not_validated` in the database and labelled on every result
  and export; a fire safety rule in that state shows possible gaps only. Feedback never sets
  `validated`.
- A measurement run on fabricated data is never named M0, M-CVCD, an audit or a user test.
- `docs/BUILD-STATUS.md` (created by the first build step) lists every step R1 to R48 with its
  state: to do, in progress, built, built with gate pending (and which gate), done. A step is
  "done" only when every "Done when" item is demonstrated.
- A step that fails twice is handed to the `expert` subagent (`CLAUDE.md`, case 3); after a
  third failure the build stops that step, reports it, and continues with what does not depend
  on it.

## What keeps the build running

A single conversation cannot run for weeks: its machine is reclaimed when idle and its context is
summarised. The build is driven step by step:

- the state lives in the repository (`docs/BUILD-STATUS.md`, branches, pull requests) and in
  project memory, so any new session can resume;
- each session ends by scheduling the next one, and a daily check catches a stalled run;
- the Mac must stay on, awake and connected, with the local Supabase stack and Qdrant running;
- the Remote Control permissions on the Mac must allow the project's own commands (resetting the
  local database, creating and stopping Lima machines) without a prompt each time; anything
  outside the project folder still asks.

## Inputs to give up front

So that the build does not stop on an input, the maintainer gives, once:

1. **Server**: the VPS address, SSH access by key from the Mac, a domain name and its DNS
   record, and where audit anchors go (another machine or write-once storage).
2. **E-mail**: the SMTP settings for the server, or "copy-link invitations only for now".
3. **Licence**: given on 2026-12-04, the copyright holder is `Barbonymous`; LICENSE and NOTICE
   read "Copyright 2026 Barbonymous".
4. **Commits**: GitHub's private e-mail setting turned on, and the OK to commit from the Mac
   with the GitHub no-reply address; the date of the history rewrite (before the public push).
5. **Mac**: kept on and awake; Remote Control allowed for the project's commands; the model API
   key present, with a spending cap for evaluations and benches.
6. **Merges**: one OK per release (eight up to 1.2), and whether at most two releases may wait
    stacked.

Needed later, not to start (they no longer stop the build):

7. **M0**, before publication: the closed project to use, its calculation notes in `corpus/`, who
   annotates, when the timed cycle happens.
8. **Audits**: real CVCD notes in `corpus/`, and who reviews the samples; for smoke control, a
   competent fire safety person.
9. **The user test**, before publication: two or three site users.
10. **Optional corrections**: a real project's document practice (R10), where heat losses and
    loads go (R29), the answer to D8 (R40). Defaults apply until then.

## Human gates that remain whatever is given up front

- The M0 annotations, the timed review cycle and the decision that follows (before publication).
- The review of each sampled audit, and the review that moves a rule to `validated`; for smoke
  control, by a competent fire safety person.
- The user test with site users (before publication).
- The maintainer's OK for each merge into `main` and for the cleaned copy of the history; only
  he creates the new public repository and publishes it.
- The operator's own acts on the maintainer's deployment: importing standards and recording the
  licence declaration.

## What continuous improvement does not remove

- Silent misses: a gap the tool did not flag is reported by nobody. Only the sampled audit
  estimates them; until an audit has run, the miss rate is unknown and the screens say so.
- No validation by silence: a rule nobody complained about is still `not_validated`.
- Fire safety: no feedback and no audit lets the tool promise anything about a smoke control
  installation; the statements of [ROADMAP.md](ROADMAP.md) stay on every screen.
- Feedback can hold client content: it stays in the deployment, and only counts and reviewed
  comments leave it.

## Estimated duration

An estimate, not a measurement. Basis: by commit dates, steps 1 to 28 (v0 to v2) were committed
between 2026-12-01 and 2026-12-04, about seven steps a day, with the maintainer present. Steps R1
to R48 are larger on average (row-level security across parties, the bitemporal baseline,
`expert` reviews before each merge, new Lean templates), and every database, Lean and end-to-end
run is serialized on one Mac. Assuming half that pace, three to four steps a day:

| Part | Steps | Build days |
|---|---|---|
| 0.5 (with R5a, R5b) | 7 | 2 to 3, once the VPS exists |
| 0.6 to 0.8 | 17 | 5 to 6 |
| 0.9 | 8 | 2 to 3 |
| 1.0 | 4 | 1 to 2 |
| 1.1 and 1.2 | 14 | 4 to 5 |
| **Total** | **50** | **14 to 19** |

Calendar time: **about three to five weeks**, if the up-front inputs are given at the start,
the Mac stays available, and each release's merge is answered within a day. Continuous
improvement takes practitioner reviews off the critical path; what stays on it is the VPS (for
0.5 only) and the merges; M0 and the user test gate only the publication, after 1.2. The real pace is
tracked in `docs/BUILD-STATUS.md`, and this estimate is revised after 0.6.
