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
| R2 | Second factor (TOTP) | to do | Not in 0.5 as merged: waits for the maintainer's OK to restart the local Supabase stack (Auth reads TOTP settings at startup); lands in a follow-up |
| R3 | Rule amendments | built | Expert review handled; rules at version 2, `not_validated` labels come with R5a |
| R4 | Licence, CONTRIBUTING, SECURITY | built, gate pending | LICENSE, NOTICE, CONTRIBUTING, SECURITY, docs/LICENCES.md (one package states no licence, open). Gate: publishable check over the cleaned history, at publication, with the maintainer's OK |
| R5 | Measurement M0 | to do | Gate, human: before publication |
| R5a | Validation status and feedback | built | Expert review handled |
| R5b | Sampled audit | built | Expert review handled; sizes and guideline in evals/AUDIT.md |
| R6 | Schema with trades | in progress | Expert design done |
| R7 | Replies in the project manager's sheet | to do | |
| R8 | Contract baseline import | to do | |
| R8a | Source viewer | to do | Added by the maintainer, 2026-12-04 |
| R9 | Search screen | to do | |
| R10 | Document register | to do | |
| R11 | Access model | to do | |
| R12 | Design office deposits and remarks | to do | |
| R12a | Linked documents and impacts | to do | Added by the maintainer, 2026-12-04 |
| R13 | Orders and input packages | to do | |
| R14 | Traced questions | to do | |
| R15 | Execution documents by phase | to do | |
| R16 | Pieces in English | to do | |
| R17 | Standards imported per deployment | to do | |
| R18 | Precedence, contract side | to do | |
| R19 | Calculation-note inventory | to do | |
| R20 | Generic rule kinds | to do | |
| R21 | Equipment tags on drawings | to do | |
| R22 | Datasheet compared with the contract | to do | |
| R22a | Suggested links between documents | to do | Added by the maintainer, 2026-12-04 |
| R22b | Equipment list | to do | Added by the maintainer, 2026-12-04 |
| R23 | CVCD dictionary | to do | |
| R24 | Ventilation rules | to do | |
| R25 | Pressure drops and fan duty | to do | |
| R26 | Acoustics | to do | |
| R27 | Smoke control | to do | |
| R28 | CVCD datasheets | to do | |
| R29 | Heat losses and loads | to do | |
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
| R43 | Assistant | to do | Input: model budget (5 EUR cap) |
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
