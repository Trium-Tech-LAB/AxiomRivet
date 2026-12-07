# Measurement v2 — checked rules, roles and audit (steps 20 to 28)

v2 is one end-to-end case on fabricated documents ([PLAN-v2.md](PLAN-v2.md)). This document says
what that case demonstrates, how, and what it does not measure. Every figure below was produced by
a command run on the maintainer's machine (macOS, arm64), on 2026-12-03 for steps 20 to 27, on
2026-12-04 for step 28; only the step 28 search comparison ran on real documents, and it prints
counts only.

## What is demonstrated on fabricated data

| Step | What | How it is shown |
|---|---|---|
| 20 | Requirements proposed from fragments, validated, corrected or rejected; a citation that is not an exact substring is refused; a check cannot bind an unvalidated requirement (`AR001`) | `tests/db/requirements.test.ts`, on `tests/fixtures/files/cctp-quantified.docx` |
| 21 | Rule engine: 2 000 m3/h on 0.20 m2 against 3 m/s is `satisfied` at 25/9; 0.18 m2 is `violated` at 250/81; mixed units and a missing input are `not_verifiable` with their reason | `engine/tests/cli.rs`, `engine/tests/properties.rs` (512 seeded cases per property), `tests/unit/engine.test.ts` |
| 22 | Lean 4 (toolchain `leanprover/lean4:v4.36.0`) proves the first example, refutes the second, rejects a certificate altered by one unit, detects a planted `sorry`, allows only `propext`, `Classical.choice`, `Quot.sound`; without `lean` on PATH the result is `proof_unavailable` | `tests/unit/lean.test.ts` |
| 22 | Differential test engine against Lean: 54 seeded cases (seed 20261203), 6 of them at the boundary (value equal to the threshold for every comparator); 24 satisfied, 30 violated, all agreed | `tests/unit/lean-differential.test.ts` |
| 23 | A check runs only on a validated requirement and validated values; the result is written by the server's role only, on a recomputed snapshot (`AR003` when stale); a required proof that is unavailable shows `not_verifiable`, never `satisfied` | `tests/db/checks.test.ts`, `tests/e2e/checks.spec.ts` (English and French) |
| 24 | Each refusal of the role matrix (`42501`); producer, checker and approver of one revision are three accounts (`AR002`); a stale snapshot is not approved (`AR003`); a blocking result needs a derogation (`AR004`); wrong stage (`AR005`); no update or delete of transitions or revisions, even by the service role | `tests/db/workflow.test.ts` |
| 25 | The report's example: a validated change of the requirement turns the check `to_revalidate`, the new run gives its own result, the state as of the approval date is unchanged | `tests/db/impact.test.ts` |
| 26 | Anchors outside the database: a rewrite of an anchored event with its hash recomputed passes the chain alone and is caught by the anchor; a cut chain is caught | `tests/unit/audit-anchor.test.ts`, `pnpm audit:anchor` then `pnpm audit:verify` |
| 26 | Audit chain recomputed by `pnpm audit:verify`; no role, the service role included, updates, deletes or truncates an audit row; a row rewritten by the database owner with the trigger disabled is detected, then verifies again once restored; every dashboard figure equals the count of the list it opens | `tests/db/audit.test.ts`, `pnpm audit:verify` |
| 27 | Three accounts, English and French: requirement validated, revision A violated and proved, returned by the checker, revision B satisfied and proved, validated, approved, client remark imported and assessed, requirement changed, check to revalidate, dashboard, state as of the approval date, audit chain verified | `tests/e2e/demonstrator.spec.ts` |
| all | No banned verdict word in any screen, export or prompt; no result column on a project, document, deliverable or revision; the export has one row per check and no summary row | `tests/unit/verdict-words.test.ts`, `tests/db/export-checks.test.ts` |

### Real model calls

The test suites and the Playwright scenarios run on the deterministic stand-in
(`LLM_PROVIDER=simulated`). One measure used the configured provider, on the fabricated
quantified specification only:

| Measure | Model | Calls | Proposals | Expected quantified requirements found exactly | Tokens in / out |
|---|---|---|---|---|---|
| Requirement proposal, `cctp-quantified.docx`, 8 fragments | `deepseek-v4.1-flash` (OpenAI-compatible gateway) | 8 | 5 (4 quantified) | 4 of 4 | 4 122 / 1 639 |

Eight real calls in total during the delivery of steps 20 to 27. Four expected requirements on one
fabricated document says the pipeline works end to end; it says nothing about the model's reading
of real specifications.

## Expert reviews and how each point was handled

### Step 20 — requirements register

1. A check bound a requirement, not a version. **Fixed in part**: the guard locks the requirement
   and checks are insert-only; the version a run used is frozen in each result's snapshot (step
   23), which is what change impact needs. A version column on the check was **dismissed**: it
   would force a new check per version.
2. The fragment sat on the requirement only. **Fixed**: each version carries its fragment.
3. Vacuous citations. **Fixed**: at least ten letters or digits.
4. Unanchored threshold. **Fixed**: threshold and unit must be written together on number
   boundaries.
5. Silent loss of refused proposals. **Fixed**: scan outcome stored and refused fragments listed;
   a restatement with a banned word falls back to the quoted passage. Manual entry of a
   requirement without a proposal is **not built** (not asked by the plan).
6. No-op and stale decisions. **Fixed**: decisions apply to the current row only (`AR003`); an
   identical validation inserts nothing.
7. Cross-project oracle. **Fixed**: grant revoked.
8. Provenance and gates for step 24. **Fixed at step 24** (role checks); the caller-chosen
   `origin` of a proposal stays (it only ever yields a proposal, never a validation).

### Step 22 — Lean check

1. Compiled rules were not pinned. **Fixed**: the checker compiles the verified sources in a fresh
   directory at each check and never reads build output.
2. The library shadowed the generated module. **Fixed**: the work directory alone, then the
   toolchain.
3. The manifest sat beside the files it pinned. **Fixed**: digests and toolchain pinned in code,
   compared with `lean/` by a test.
4. `holds` ignored the side of the pi bracket. **Fixed**: `holds` needs the upper velocity,
   `fails` the lower one; only the template of the engine's claim runs.
5. `#eval` not matched; writes allowed. **Fixed**: scanned; Lean may write only its directory.
6. Prototype lookup of units. **Fixed** with `Object.hasOwn`.
7. A crash read as `rejected`. **Fixed**: `proof_unavailable`.
8. Incomplete replay. **Fixed**: the statement stores the rules and the `lean` binary digest.
9. The displayed value was outside the proof. **Fixed**: value and bound must give the
   certificate.

### Step 24 — roles and workflow

1. Separation tied to the submitter only. **Fixed**: authors of checks, values, results and
   requirement versions cannot check, approve or grant a derogation (`AR002`).
2. `not_applicable` could hide a violated result. **Fixed**: it still blocks (`AR004`).
3. Administrator turned approver by removing the creator's role. **Fixed**: that role cannot be
   removed; grants and revocations are audited (step 26).
4. Three accounts are not three persons. **Dismissed as unfixable in the database; stated** here
   and in the interface ("three different accounts").
5. Service role. Direct writes are closed. **Dismissed**: `record_check_result` trusts the actor
   the server passes (the server always passes the session user); a holder of the service key can
   also act through the Auth admin API or delete a whole project. The key is a local server secret.
6. State shown without its assurance. **Fixed** in the decision panel.
7. Matrix gaps. **Stated** below as limits.
8. Derogation without stage or lock; e-mail oracle. **Fixed** for the derogation; the oracle of
   `grant_role` is **stated** below.

### Re-review of the fixes

A second `expert` pass checked each point above against the code: 20 closed or rightly
dismissed, 5 partial, none open, and 4 new issues. Handled:

- 24.1 (authors followed one level only) and N2 (an approver who validated the requirement could
  never approve): **fixed**, the whole chain of a value's rows counts, the requirement's validator
  does not (`tests/db/workflow.test.ts`, re-review 24.1 and N2).
- 24.6 (a computed state shown without its assurance): **fixed**, the content carries it.
- N1 (threshold read inside "1 500 m3/h", unit "m" inside "m/s"): **fixed**
  (`tests/unit/requirements.test.ts`, re-review N1).
- Left as stated limits: 20.7 (`create_check` answers differently for a foreign requirement id,
  which needs its uuid), 22.9 (the displayed value is tied to the certificate by cross-products
  only; a wrong display needs an engine bug), N3 (a change of the shape of a deliverable's content
  makes revisions in flight stale; only test data existed when it happened).

### Maintainer decision on the audit trail

Criteria 5 (no update of audit rows) and 7 (a rewrite detected by `pnpm audit:verify`) cannot
both hold for the service role, which cannot bypass triggers. The maintainer chose the strict
reading: no role updates an audit row; a rewrite needs the database owner to disable the
trigger, and the chain detects it.

## Step 28 — hybrid search with Qdrant

Built: a derived Qdrant index (pinned 1.20.3, native binary, bound to 127.0.0.1, telemetry off),
fed by `Xenova/multilingual-e5-small` run on this machine and pinned by revision and file digests
(`src/lib/search/pins.json`); reciprocal rank fusion (k 60) of 8 full-text and 8 vector hits under
the unchanged cap of 8; every vector hit read back from Postgres under row-level security; a
fallback to full text, reported on the review screen, when Qdrant is down, the model is missing,
or the index misses fragments of the project; `pnpm search:reindex` rebuilds the index from
Postgres. `SEARCH_MODE` selects the search; the default stays `full_text` (measure below).

### Method (expert review)

The `expert` subagent designed the comparison before any run (`pnpm measure <project>
--search-compare`, described in `evals/README.md`):

- Metric: in-scope comments with a candidate on the pinned page, both arms on the same comments,
  every in-scope comment (the census, 201 on the contract project at step 10; the 39 of the
  sample could never show a significant gain: 4 misses at most to recover, p = 0.0625).
- Paired cells b (full text only) and c (hybrid only), exact one-sided McNemar test; hybrid
  passes a project at p <= 0.025 and only if c > b once the annotated document with the most
  hybrid-only hits is set aside (a third of the remarks come from one document). "Beyond its
  interval" is read as the paired difference excluding 0; the literal reading, hybrid above the
  baseline's Wilson bound, ignores the pairing and is not a valid test.
- Hybrid becomes the default only if at least one project passes and no project has b > c. The
  drawings project has no pairable specification: its proxy is undefined and it contributes no
  evidence; overlap figures are printed for it, labelled as not evidence of quality.
- Frozen before the first real run: RRF k, depths, prefixes, model digest. No tuning on the real
  corpus.
- Bias stated in advance: the query holds the pinned text, which comes from the target page, so
  lexical search plays at home; a null result means no gain on this proxy.
- The query is now the assessment's own (stored drawing words included), so the full-text arm
  can differ from the 171 / 201 of step 10; it is its own baseline within the run.

### Adversarial review (expert) and how each point was handled

No leak was found through the vector path: Qdrant only proposes ids, every one is read back from
Postgres as the caller, filtered on the project, under row-level security; text and sections come
from Postgres; invariants 2 and 7 are unchanged; full-text mode returns exactly what it did.

| # | Finding | Handling |
|---|---|---|
| 1 | High: equal scores come back in storage order, so a rebuild changed the order of hits (27 of 30 replays) | Fixed: the fetch widens until the tie at the limit is complete, and equal scores are ordered by id (a later automated review showed a fixed fourfold fetch could still cut a tie of more than 32); tests add duplicated clauses, a rebuild in reverse order and a tie of 100 |
| 2 | Medium: an answer of another shape (an integer id, a missing field) would stop an assessment run | Fixed: every Qdrant answer is validated (uuid ids, bounded length) and an unexpected one is a fallback; tested with three malformed answers. Likewise, a model runtime that fails to load or to embed is a fallback (automated review) |
| 3 | High for a shared server: the non-loopback address accepted with an API key contradicts "bound to localhost"; loopback without key is readable by any local account; storage mode 755 | Fixed: loopback only; `QDRANT_API_KEY` passed to Qdrant and sent by the server, documented for a shared machine; storage created 0700. Open: whether a shared deployment needs Qdrant on another host is a maintainer decision |
| 4 | Medium: the first recording of pins could fall back to trust without a published digest; only the current platform was recorded; the model revision was not cross-checked; an outdated binary counted as installed; the whole archive was unpacked | Fixed: recording is refused without GitHub's digest; all three platforms are recorded; model files are checked against the Hub's git and LFS object ids; the binary's reported version is checked; only the `qdrant` member is unpacked; `onnxruntime-node` and `protobufjs` scripts are listed as ignored. Remaining: the Hub's statement comes from the same publisher as the file, so it guards against corruption, not against a compromised publisher |
| 5 | Medium: no test of two projects of the same user, of mixed hits, that the vector arm answers at all; one shared test collection | Fixed: all three cases tested; each test run uses a collection of its own, dropped at the end |
| 6 | Low: a hung Qdrant costs up to 30 s per comment | Fixed: after a first fallback the rest of the run searches full text and counts every comment as a fallback |
| 6 | Low: the index schema is not in the collection name | Fixed: `fragment_v1_...` |
| 6 | Low: McNemar overflows beyond 1023 pairs | Fixed and tested |
| 6 | Low: import waits for embedding; a duplicate re-import does not re-index; the only repair is a global rebuild; the fallback is not stored with the assessment; orphan points could hide missing ones | Dismissed for this step: fragments are never deleted, the notice and `pnpm search:status` show the state, and storing the search mode on the assessment would change the schema for an option that is off by default |

### Result (maintainer's machine, 2026-12-04, 0 model call)

Pins recorded by `pnpm search:setup --record` (Qdrant archives checked against GitHub's
published digests, model files against the Hub's object ids): Qdrant 1.20.3 running,
`Xenova/multilingual-e5-small` revision `761b726d`, model digest `sha256:32ac7c50c434...`,
dimension 384. The index was rebuilt from Postgres (25 703 fragments, 1 817 s) before the runs;
both projects are the latest import of each set, as in MEASUREMENT-v1. `pnpm check`,
`pnpm test` (691 tests, cargo 39) and `pnpm e2e` (13) pass with no skipped test.

| Figure | Contract set | Drawings set |
|---|---|---|
| In scope / excluded | 201 / 1 unpaired | 0 / 69 unpaired (0 of 17 annotated documents paired) |
| Candidates containing the pinned page, full text | 174 / 201 (86.6 %, [81.2–90.6]) | undefined |
| Same, hybrid | 171 / 201 (85.1 %, [79.5–89.3]) | undefined |
| Paired: both / full text only / hybrid only / neither | 167 / 7 / 4 / 23 | 0 / 0 / 0 / 0 |
| Exact one-sided McNemar p | 0.887 | undefined |
| Without the top document: full text only / hybrid only | 4 / 1 | – |
| First pinned rank among both: hybrid better / equal / worse | 44 / 75 / 48 | – |
| Overlap (not evidence of quality): identical lists, mean shared of 8 | 0 / 202, 4.88 | 0 / 69, 4.07 |
| Hybrid repeated gives the same list | 202 / 202 | 69 / 69 |
| Drawing words stored (used in the query) | 40 / 202 | 40 / 69 |
| Fragments longer than the model's 512 tokens (truncated) | 331 / 948 | 331 / 948 (same specifications) |

**Decision: hybrid does not pass, so it stays an option, off** (`SEARCH_MODE=full_text` by
default). With `SEARCH_MODE=hybrid` the option covers reply proposals, recurring themes and, since
the 1.2 audit fixes (maintainer, 2026-12-06), the search screen, which then says how its hits were
found; nothing here measured the search screen in hybrid mode. It loses 7 comments and gains 4 on the contract set; the drawings set contributes no
evidence. The full-text figure, 174 / 201, differs from the 171 / 201 of step 10 because the query
now holds the stored drawing words, as the assessment's does; the 40 stored readings of each set
are those of the 40-comment sample of step 16.

What this does not show: that vectors are useless. The proxy favours lexical search (the query
holds text of the target page), and a third of the fragments are longer than the model reads,
so their vectors describe only their beginning. Splitting fragments for the index, or another
model, would be a new configuration to tune on the fictional set first, then measured once on the
real corpus; neither is part of step 28.

Costs observed: a full rebuild embeds every fragment on the CPU, about 70 ms each (30 minutes
here, mostly duplicate imports of the two sets); fragments created by `pnpm test` are not indexed,
so `pnpm search:status` shows more fragments than points.

## What is not measured on real documents

- No real specification, review sheet or drawing went through steps 20 to 27: the requirement
  proposal, the checks and the workflow ran on fabricated documents only.
- The model's reading of real specifications into requirements (precision, recall, quantities,
  units) is not measured; 4 of 4 on one fabricated document is not a measure of it.
- The three rules, their units, tolerances and limits of use are not validated by a practitioner;
  the 3 m/s threshold is fictional. On 2026-12-04 the maintainer reviewed them against a
  validation pack of 21 questions and 13 worked cases, every case recomputed with the engine:
  9 cases agreed, 4 disagreed (a tolerance, a minimum air velocity, the dB(A) unit, thousands
  separators), handled by step 31 of [PLAN-v2.md](PLAN-v2.md). The maintainer accepted the three
  rules of version 1 with conditions, the 4 cases excepted:
  - air velocity in a duct: straight sections only; terminal units (vents, grilles, plenums) are
    checked on their final flow, velocity and pressure drop taken from each unit's documentation,
    through `threshold`; net internal section; maximum design flow of the section; one
    requirement per threshold and per kind of section;
  - water velocity in a pipe: internal diameter from the manufacturer's tables, never the nominal
    or the outside diameter; without them, a generic internal diameter entered by hand and marked
    as such in its source; pressurised pipes only, gravity networks excluded; maximum only;
  - value against a threshold: the condition of the value (flow for a pressure, operating point
    for a power) recorded in its source; thresholds of the specification only, regulatory
    thresholds out of scope.

  This is a review by the maintainer, not a practitioner's validation: the reliance on one
  reviewer remains, and no tolerance value is set for any trade or phase.
- No practitioner used the screens; the time of a check, review and approval cycle is not
  measured.
- Input values were typed by hand in the tests; values read from real technical notes or real
  drawing zones are not measured, and the model does not propose values (allowed by the plan,
  not built).
- The dashboard's interpretation by management is not tested with users.

## Limits of what is built

- The database owner can disable the audit trigger and rewrite a row: the chain detects it
  (`pnpm audit:verify`). A rewrite that recomputes every hash after the change passes the chain
  alone; it is caught only for events covered by an anchor (`pnpm audit:anchor` writes the head
  of the chain to `~/.axiomrivet/audit-anchors.jsonl`, or `AUDIT_ANCHOR_FILE`). Anchors are taken
  by hand, not on a schedule, and protect only as well as the place they are kept: on the same
  machine and account, the owner can edit them too.
- The network sandbox and the write restriction of the engine and of Lean rely on macOS
  `sandbox-exec`; on another system they run with the user's network. Lean's `--memory` limit is
  passed but not tested to stop it.
- v0 and v1 actions (imports, assessments, stored files) stay with the project creator; roles
  apply to the v2 actions. Members, management included, read the project's rows, not only
  aggregates.
- `grant_role` tells an administrator whether an e-mail has an account.
- A value can cite a drawing zone in the database, but no screen enters one yet.
- Windows and Linux are not tested.
