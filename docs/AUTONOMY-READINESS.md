# Autonomy readiness — can versions 0.5 to 1.2 be built unattended?

**Status: proposed (2026-12-04).** Docs only; builds nothing. It answers one question from the
maintainer: can steps R1 to R48 of [ROADMAP.md](ROADMAP.md) be built continuously and fully
autonomously, stopping before 1.3?

**Short answer: no, not fully, and nothing in this plan pretends otherwise.** 38 of the 48
steps can reach their "Done when" without anyone. The rest need either an input that the
maintainer can give once, up front, or a person by nature (a practitioner, site users, a merge
approval). The build can run without stopping only if the up-front inputs below are given and
if the build continues around the human gates instead of waiting at each one. It never fakes a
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
| R3 | Rule amendments | Auto | Built and tested; enabling the amended rules for users waits on a practitioner (Human, outside the step) |
| R4 | Licence, CONTRIBUTING, SECURITY | Input + Human | Input: the copyright holder's name. Human: the OK for the history rewrite of personal e-mail addresses, needed only before the first public push |
| R5 | Measurement M0 | Human | A real closed project, a practitioner's annotated references, one review cycle timed by the person doing it, real calculation notes for the replay, then the maintainer's decision (continue, change angle, stop) |
| R6 | Schema with trades | Auto | `expert` review by subagent |
| R7 | Replies in the project manager's sheet | Auto | Fabricated templates |
| R8 | Contract baseline import | Auto | `pnpm eval` on the fictional set, on the Mac |
| R9 | Search screen | Auto | — |
| R10 | Document register | Input | A description (not the documents) of a real project's document list and review codes and what each code means; without it the step is built on fabricated fixtures and may need rework |
| R11 | Access model | Auto | `expert` design and review by subagent; the maintainer should still read the policy summary at the 0.7 merge |
| R12 | Design office deposits and remarks | Auto | — |
| R13 | Orders and input packages | Auto | — |
| R14 | Traced questions | Auto | — |
| R15 | Execution documents indexed by phase | Auto | — |
| R16 | Pieces in English | Auto | — |
| R17 | Standards imported per deployment | Auto | Fabricated texts only. Importing the maintainer's own standards and recording the `licensed_text` declaration on his deployment is an operator act (Human, outside the step) |
| R18 | Precedence, contract side | Auto | — |
| R19 | Calculation-note inventory and checks | Auto | Fabricated notes; real model calls on the Mac |
| R20 | Generic rule kinds | Auto | Built, tested, proved, **left disabled**; enabling each kind waits on a practitioner (Human) |
| R21 | Equipment tags on drawings | Auto | Feasibility measured on the real drawings already on the Mac, counts only |
| R22 | Datasheet compared with the contract | Human | Built and benched automatically; its "Done when" needs a practitioner's judgment of a sample before anything is shown |
| R23 | CVCD dictionary | Auto | Drafted from public knowledge, no normative value; validated with the rules of R24 to R29 |
| R24 | Ventilation rules | Auto | Built, proved, **left disabled**; HVAC practitioner to enable (Human) |
| R25 | Pressure drops and fan duty | Auto | Same; the Colebrook part also needs the maintainer's acceptance of `calculation` assurance (Human) |
| R26 | Acoustics | Auto | Same; logarithmic parts need the same acceptance |
| R27 | Smoke control | Auto | Built, proved, **left disabled**; a fire safety practitioner to enable (Human) |
| R28 | CVCD datasheets | Auto | Hidden while R22's gate is pending |
| R29 | Heat losses and loads | Input | The maintainer's choice: in this package or moved to piping |
| R30 | Measurement M-CVCD | Human | Real CVCD calculation notes placed in `corpus/` on the Mac (Input), and a practitioner who confirms or rejects each flag (Human) |
| R31 | Invitation and reset e-mails | Auto | Tested with the local mail catcher; the server's SMTP settings are an operator input for production |
| R32 | Guided first project and user test | Human | Two or three site users, each running one real review cycle, timed |
| R33 | Installation in one command | Auto | Clean Linux machines for the install and restore tests: Lima virtual machines on the Mac |
| R34 | Demonstrator and MEASUREMENT-v3 | Auto | Written once R32 has run; until then its user-test section says "pending" |
| R35 | Change orders and baseline at a date | Auto | — |
| R36 | Precedence, change-order side | Auto | — |
| R37 | Remark follow-up | Auto | — |
| R38 | Interface register | Auto | — |
| R39 | Ranking criteria 2 and 3 | Auto | — |
| R40 | Calibration of durations | Input | The answer to D8: are the six proposed durations the right ones, and are K = 10 and M = 5 acceptable defaults |
| R41 | Steering view and alerts | Auto | — |
| R42 | Daily digest | Auto | Local mail catcher |
| R43 | Question-and-answer assistant | Input | A model budget for the bench's real calls (the API key already on the Mac and a spending cap the maintainer sets) |
| R44 | Coordination view | Auto | — |
| R45 | DOE index | Auto | — |
| R46 | My deadlines | Auto | — |
| R47 | Library of validated replies | Auto | — |
| R48 | Steering demonstrator | Auto | — |

Count: 38 Auto, 5 Input (R1, R10, R29, R40, R43), 1 Input and Human (R4), 4 Human by nature
(R5, R22, R30, R32). On top of these verdicts: the practitioner validations that enable the
rules of R3, R20, R24 to R27 and R29 (built and tested autonomously, enabled only by a person),
and one merge OK per release. "Auto" is about reaching "Done when"; it does not make a rule
usable without its validation.

Before any of this, the steps this roadmap added or changed need "Done when" criteria that are
not yet written: R20 (`classification_match`), R23, R24, R27, R28, R30, and the changes to R13,
R32 and R41. Writing them is the first task of the build (Auto), in a docs pull request the
maintainer merges.

## The M0 gate decides how far the build runs unattended

[ROADMAP.md](ROADMAP.md) says that nothing beyond R6 and R7 starts before the M0 decision. M0
needs people (a practitioner's annotations, a timed review cycle) and real calculation notes.
So, as written, **an unattended build stops after R7** until M0 is done. Two honest options,
for the maintainer to choose:

1. **Keep the gate** (recommended by the review that created it): provide the M0 inputs first.
   The build runs R1 to R7 while M0 is being measured, then continues.
2. **Waive the gate explicitly**: the maintainer records, in this file and in ROADMAP.md, that
   R8 to R48 may be built before M0, accepting the risk that M0 later shows the core value does
   not hold. M0 is then still run, as soon as its inputs exist, before 1.0 ships.

The build does not choose between them.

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
| R1, R2 (as soon as the VPS exists), R3 | R33 install script, once R1's layout is known |
| R6, R7 | R16 English pieces |
| — wait for the M0 decision, or the waiver — | R31 e-mails |
| R8, R9, R10, R11 to R15 | R17, R18 standards |
| R19, R20, R21, R22 | — |
| R23 to R29 | R30 measurement scripts, ready for the notes |
| R32 guided first project (the user test waits), R34 | — |
| R35 to R43 | R44 to R47 after R41 |
| R48 | — |

There is only one Mac: its database and end-to-end runs are serialized (one local Supabase stack;
`SUPABASE_STACK` reused), so two streams at most. More would only queue on the Mac.

## Checkpoints: where the build waits, and where it goes around

| Checkpoint | Blocks | What the build does meanwhile |
|---|---|---|
| VPS and domain (R1) | R1, R2, the server half of R31 and R33 | Continues with R3, R6, R7 and the rest, none of which needs the server |
| M0 decision (R5) | R8 onwards, unless waived | R1 to R4, R6, R7, R16, R31 side work; then stops |
| Practitioner for rules | Enabling R3, R20, R24 to R27, R29 | Builds and proves every rule, leaves it disabled, lists it as "built, validation pending" |
| Practitioner sample (R22) | Showing datasheet comparisons (R22, R28) | Builds them hidden behind a disabled setting |
| Real CVCD notes and practitioner (R30) | Shipping 0.9 | Builds 1.0 to 1.2 on top; 0.9 stays untagged |
| Site users (R32) | Shipping 1.0 | Builds 1.1 and 1.2; 1.0 stays untagged |
| Merge OK per release | `main` | Next release on a branch stacked on the previous one; at most two releases waiting, then the build pauses so that review stays possible |
| History rewrite OK and the repository made public | The public 1.0 | Nothing: only the maintainer changes visibility |

**Merging is not shipping.** A release may be merged into `main` with its gates pending, rules
disabled and measurements marked "pending"; it is tagged and announced only when its gates pass.

## Never fake a gate

The build continues around a pending gate only by these rules:

- No practitioner answer, user test result, measurement or maintainer decision is written by
  the build. The model is never used as a stand-in practitioner or user.
- A rule waiting for validation is disabled in the database and says so on screen; no check
  result from it is shown to users.
- A measurement run on fabricated data is never named M0, M-CVCD or a user test.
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
3. **Licence**: the copyright holder's name.
4. **Commits**: GitHub's private e-mail setting turned on, and the OK to commit from the Mac
   with the GitHub no-reply address; the date of the history rewrite (before the public push).
5. **Mac**: kept on and awake; Remote Control allowed for the project's commands; the model API
   key present, with a spending cap for evaluations and benches.
6. **M0**: the closed project to use, its calculation notes in `corpus/`, who annotates, when
   the timed cycle happens; or the explicit waiver of the gate.
7. **R10**: a short description of a real project's document list and review codes.
8. **R29 and R40**: where heat losses and loads go; the answer to D8 and the defaults K and M.
9. **R30**: real CVCD calculation notes in `corpus/`.
10. **People**: who is the HVAC practitioner, who validates smoke control (fire safety), and the
    two or three site users for R32, with rough dates. Whether the maintainer counts as the
    HVAC practitioner is his call, recorded as such.
11. **Merges**: one OK per release (eight up to 1.2), and whether at most two releases may wait
    stacked.

## Human gates that remain whatever is given up front

- The M0 annotations, the timed review cycle and the decision that follows.
- Each practitioner validation that enables a rule, and the practitioner's sample of R22.
- The practitioner's confirmation of the flags of M-CVCD.
- The user test with site users.
- The maintainer's OK for each merge into `main`, for the history rewrite, and making the
  repository public.
- The operator's own acts on the maintainer's deployment: importing standards and recording the
  licence declaration.
