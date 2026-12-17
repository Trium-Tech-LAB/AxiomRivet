# Development plan v2 — checked rules, roles and audit

v1 (steps 10 to 16 of [PLAN-v1.md](PLAN-v1.md)) is delivered and measured in
[MEASUREMENT-v1.md](MEASUREMENT-v1.md). On maintainer decision, v2 builds the vertical slice of
the reference report (its phase P1): requirements, a deterministic rule engine in Rust, a formal
check in Lean 4, the checker and approver workflow, change impact, audit trail and dashboard.

What v2 is, and is not:

- It is one end-to-end case on fabricated documents, with every right and every proof testable.
  It is not the phases P2 to P4 of the report: those need a blind corpus, practitioners and an
  independent security review, which no development session can supply.
- The model's reading is still unreliable ([MEASUREMENT-v1.md](MEASUREMENT-v1.md): a determined
  and stable axis on 8 of 40 remarks). So **no check ever runs on a value or a requirement a human
  has not validated**. The engine and the proof make the arithmetic certain, not the reading.
- Lean proves an inequality between validated numbers. Exact rational arithmetic gives the same
  answer; what Lean adds is an independent second computation and a stored, replayable proof.

## Deviations from the reference report

| Report | v2 | Why |
|---|---|---|
| Rust back end (Axum, SQLx) | Rust rule engine only, a local command called by the server | The TypeScript and Supabase application works and is tested; rewriting it proves nothing |
| Keycloak, RBAC and ABAC | Supabase Auth with a TOTP second factor (step 30); Keycloak deferred; roles and project membership stay enforced in the database | The database is the security boundary; Supabase Auth already gives the second factor; Keycloak only pays for itself when an organisation's directory must be federated; ABAC is not built |
| Qdrant, hybrid search | Qdrant as a derived, rebuildable index beside Postgres full-text search (step 28), default only if it measures better | The baseline already finds the pinned page for 35 of 39 remarks |
| Bitemporal history | Insert-only rows read "as of" a date | Transaction time is enough to reconstitute a decision |
| Tauri desktop applications | Not built: people use a browser against the shared server (step 29) | A shell that only opens the server's address does what a browser does, and adds a WebKit view the tests do not cover, signing and upkeep |
| Temporal, Docling-Graph, connectors | Not built | Still in the exclusion list of `CLAUDE.md` |

Qdrant is in v2 on maintainer decision; each step below says how to tell whether it earned its
place. AxiomRivet is open source: each organisation that adopts it deploys it on its own server,
for its own people, and makes its own choices of hosting, directory, LLM provider and what
documents it puts there. The project ships a reference deployment that is safe by default and
explains those choices to the operator. Nothing up to step 27 provides it: `supabase start` is a development
stack, the sandbox of the engine and of Lean relies on macOS `sandbox-exec`, and the audit anchors
sit on the same machine as the database. Step 29 is that reference deployment; step 30 adds the second factor.
Keycloak and Tauri, once steps 29 and 30, are deferred and dropped: see the end of this plan.

## Steps

| # | Step | Models | Depends on |
|---|---|---|---|
| 20 | Requirements register | Opus, then `expert` review | — |
| 21 | Rule engine in Rust | Opus, `implementer` for tests | — |
| 22 | Formal check in Lean 4 | Opus, then `expert` review | 21 |
| 23 | Checks: validated values, results, assurance | Opus, `implementer` for E2E | 20, 22 |
| 24 | Roles and the three-stage workflow | Opus, then `expert` review | 23 |
| 25 | Change impact and "as of" reading | Opus | 23 |
| 26 | Audit trail and dashboard | Opus, `implementer` | 24, 25 |
| 27 | End-to-end demonstrator | Opus, `verifier` | 26 |
| 28 | Hybrid search with Qdrant | `expert` designs the measure, Opus | 27 |
| 29 | Deployment on a shared server | Opus, then `expert` review | 27 |
| 30 | Second factor with Supabase Auth | Opus, then `expert` review | 29 |
| 31 | Rule amendments from the practitioner's answers | Opus, then `expert` review | 22, 23 |

Steps 28 to 30 come after the demonstrator on purpose: each must leave it passing.

---

## 20 — Requirements register · Opus, `expert` review

```text
A `requirement` is a statement of the specification a human has validated. The model may propose
one from a fragment (one bounded call, same adapter and guards as the assessment): text, exact
citation, and when it is quantified a quantity kind, a comparator, a threshold and its unit as
written. A human validates, corrects or rejects each proposal; only a validated requirement can
be used by a check. Requirements are versioned by inserted rows; a new version never rewrites the
old one. Screen: fragments on the left, proposed requirements on the right, keyboard decisions,
counts of proposed, validated and rejected. Ask the `expert` subagent to review the schema and
the policies before merge.
```

**Done when**: on the fabricated specification, the expected quantified requirements can be
validated; a requirement whose citation is not an exact substring is refused; an unvalidated
requirement cannot be referenced by a check (database test).

## 21 — Rule engine in Rust · Opus, tests by `implementer`

```text
Create the crate `engine/`: a command reading one JSON request on stdin and writing one JSON
result on stdout. No network, no file access beyond stdin and stdout. Exact rational arithmetic,
no floating point in a comparison; quantities carry a unit and a dimension, conversions are
explicit, a dimension mismatch is an error. A rule has a stable identifier, a version, typed
inputs, preconditions and a method. First rules, nothing more:
1. `duct_air_velocity_max`: v = Q / S against a maximum velocity.
2. `pipe_water_velocity_max`: v = Q / (pi d^2 / 4) against a maximum, pi bounded by rationals and
   the bound stated in the result.
3. `threshold`: a validated value against a required bound of the same dimension.
The result carries the state (`satisfied`, `violated`, `not_verifiable` with its reason), the
computed value as a rational and as a rounded decimal, the rule version, and for the rules that
support it a certificate: the integers of the cross-multiplied inequality.
The server calls the command as a child process with a time limit; rules are compiled in, never
loaded from a document or a model. Add `pnpm engine:test` (cargo test) and call it from
`pnpm test`. Property tests on conversions and on the boundary (equal to the threshold).
```

**Done when**: `cargo test` passes; the example of the report (2 000 m3/h, 0.20 m2, maximum
3 m/s) gives `satisfied` with value 25/9; the same flow with 0.18 m2 gives `violated`; mixed
units and a missing input give `not_verifiable`.

## 22 — Formal check in Lean 4 · Opus, `expert` review

```text
Create `lean/`: a Lake project with a pinned toolchain file, no mathlib unless a statement
cannot be written without it (say why). For each supported rule, one hand-written theorem
template over natural numbers: the cross-multiplied inequality the engine certifies. The checker
writes the certificate integers into a generated data file and runs Lean on the controlled
template; no Lean text ever comes from a model or a document. A check is `proved` only if Lean
exits 0, the file holds no `sorry` or `admit`, and the axioms printed for the theorem are within
an explicit allow-list. Run it with no network, no secret in its environment, and limits on time
and memory; a failure, a timeout or a missing toolchain is `proof_unavailable`, never a result
on the requirement. Store statement, inputs, certificate, toolchain version, output and digests.
Differential test: on seeded random inputs, engine and Lean agree, including at the boundary.
If `lean` is missing, install elan with Homebrew and say so; if that fails, stop.
Ask the `expert` subagent for an adversarial review of the chain: certificate that does not match
the stored values, tampered template, injected text in an input, resource exhaustion.
```

**Done when**: the two worked examples are `proved` and `refuted` by Lean; a certificate altered
by one unit is rejected; a `sorry` planted in a copy of the template is detected; the review is
handled point by point.

## 23 — Checks · Opus, E2E by `implementer`

```text
A `check` binds one validated requirement, one rule and its input values. Each value has a
source: a cited passage of a document (exact substring, same rule as invariant 2), a drawing
zone, or a manual entry with its author; the model may propose values from technical notes, a
human validates each one. Running a check freezes a snapshot (digests of the requirement version
and of the values), calls the engine, then the Lean checker when the rule supports it, and
inserts a result row. States: `satisfied`, `violated`, `not_verifiable`, `not_checked`,
`not_applicable` (a reasoned human decision). Assurance level shown next to every result:
`calculation` or `formal_proof`. A result speaks of one requirement and one object only; no
screen and no export aggregates results into a statement on a document or a project, and a
required proof that is unavailable never shows `satisfied`.
Screen: the requirement and its citation, the values with their sources, the computation, the
result and its assurance. Export: one sheet of checks in the response file.
```

**Done when**: the E2E journey validate a requirement → validate values → run → read the result
passes in both languages; a check on an unvalidated value is refused by the database.

## 24 — Roles and workflow · Opus, `expert` review

> Amended (maintainer, 2026-12-16): the profiles are granted as three roles and a reader, and one
> revision needs two persons, not three; administrators may check and approve. See "Fewer roles"
> in [ROADMAP.md](ROADMAP.md).

```text
Project membership with the seven profiles of the report as role identifiers: change manager,
producer, checker, approver, compliance officer, management, administrator. Permissions follow
its indicative matrix, enforced in the database (policies and RPCs), deny by default; the
interface only hides what the database refuses. Workflow of a submitted revision: automatic
controls → human checker → final approver, each transition an inserted row with author, reason,
date and the snapshot digest. The persons who produce, check and approve one revision must be
three distinct accounts. A revision whose content changes goes back to the start. A blocking
result (`violated`, or a required check `not_verifiable`) prevents standard approval; an explicit
derogation is a separate, reasoned, signed row that does not change the result. Management reads
aggregates and approves nothing. Administrators manage accounts and approve nothing.
Ask the `expert` subagent for an adversarial review: privilege escalation, one person holding
two stages, approving a stale snapshot, bypass through the service role.
```

**Done when**: database tests prove each refusal of the matrix with its error code, the
separation of persons, and the refusal to approve a stale snapshot; the review is handled.

## 25 — Change impact · Opus

```text
When a requirement gets a new version or an input value is replaced, every check that used the
old one is marked `to_revalidate` by an inserted row, with the reason; its earlier result stays
readable as it was. List the impacted checks, documents and decisions for a given change. Any
screen of requirements, checks and decisions can be read "as of" a date. The list is a set of
signals to examine, labelled as possibly incomplete.
```

**Done when**: the report's example passes as a test: a validated change of a flow turns the
dependent check to `to_revalidate`, the new run gives its own result, and the state as of the
earlier approval date is unchanged.

## 26 — Audit trail and dashboard · Opus, `implementer`

```text
Audit trail: one append-only table of events (who, what, when, on which row, snapshot digest),
each row carrying the hash of the previous one; a command `pnpm audit:verify` recomputes the
chain. Written by the database, not by the client. Dashboard for the management profile:
deterministic counts only, each one opening the list it counts — remarks by signal, checks by
state and assurance, revisions by workflow stage, items to revalidate. No score, no percentage
of anything called compliance.
```

**Done when**: no role, the service role included, can update, delete or truncate an audit row;
altering one audit row as the database owner, with the trigger disabled, makes `pnpm audit:verify`
fail (maintainer decision, see [MEASUREMENT-v2.md](MEASUREMENT-v2.md)); every dashboard figure
equals the count of the list it opens (test).

## 27 — End-to-end demonstrator · Opus, `verifier`

```text
One Playwright scenario on fabricated documents, three accounts: specification imported and a
requirement validated → revision A submitted → automatic check `violated`, proved → checker
returns it → revision B → check `satisfied`, proved → checker validates → approver approves →
client remark imported and assessed → a change of the requirement is validated → the check turns
`to_revalidate` → the dashboard shows it → the state as of the approval date is still readable →
the audit chain verifies. Update README.md and the "Commands" section of CLAUDE.md. Write
docs/MEASUREMENT-v2.md: what is demonstrated on fabricated data, and the list of what is not
measured on real documents.
```

**Done when**: the scenario passes; the demonstrator document lists its own limits.

## 28 — Hybrid search with Qdrant · measure by `expert`, Opus

```text
Add Qdrant as a second, derived index of the specification fragments. Run it locally at a pinned
version (native binary if one exists for this machine, else a container; say which), bound to
localhost. Embeddings are computed on this machine by a multilingual model downloaded once and
pinned by digest: no fragment text leaves the machine for an embedding. Every point carries its
project identifier and every query filters on it; every hit is read back from Postgres under
row-level security before use, so Qdrant is never a security boundary. The index is rebuildable
from Postgres by one command and holds nothing Postgres does not. Candidates merge full-text and
vector hits by reciprocal rank fusion, the existing cap unchanged. With Qdrant stopped, search
falls back to full text and says so.
Ask the `expert` subagent how to compare the two searches with `pnpm measure` without real model
calls (candidates containing the pinned page, on both real projects, all remarks). Run it.
Hybrid becomes the default only if that figure improves beyond its interval; else it stays an
option, off, and docs/MEASUREMENT-v2.md says so.
```

**Done when**: isolation between two users holds through the vector search (test); the index
rebuilds to the same hits; the comparison is recorded with numerators and denominators; the
default follows the rule above.

## 29 — Deployment on a shared server · Opus, `expert` review

```text
Ship a reference deployment on one Linux server that an organisation controls and its people share,
safe by default, documented in docs/DEPLOY.md for the operator who installs it. Supabase runs from its self-hosting setup at pinned
versions (say which, and whether it uses containers); the application runs from a production
build (`pnpm build`, then a `start` script), behind a reverse proxy with TLS. Only HTTPS is
reachable from the network: Postgres, the Auth admin endpoints, Studio, Storage internals, Qdrant
and the engine are not. Qdrant runs on the same server as the application, bound to the loopback
interface, and requires an API key (`QDRANT_API_KEY`, in the server's environment only), since
every operating-system account on the server can reach the loopback. Sign-up is disabled; an administrator invites accounts. The service key,
the JWT secret and the LLM key live only in the server's environment, never in the repository.
On Linux, the engine and Lean run with no network and may write only their work directory
(bubblewrap, namespaces or an equivalent: say which), with the same time and memory limits as on
macOS; if the sandbox cannot be set up, a check refuses to run rather than run unconfined.
`pnpm audit:anchor` runs on a schedule and writes to a place the database administrator of the
server cannot rewrite (another machine, or write-once storage: say which, and what it protects
against). Backups of Postgres and Storage, and a restore that `pnpm audit:verify` accepts.
docs/DEPLOY.md explains each choice that belongs to the operator, with its consequence and the
safe default: what leaves the server (only calls to the configured LLM provider, and what they
contain), choosing that provider and its retention, whether the organisation's confidentiality
agreements allow client documents on the server, hosting and who administers it, the anchor
location, backups. Directory federation is a documented option through Supabase Auth (OpenID
Connect, or SAML 2.0 where the self-hosted Auth supports it), marked untested unless tested; no
identity provider ships with the deployment.
The demonstration runs on a Linux server (a VPS or a virtual machine) with fabricated documents
only.
Ask the `expert` subagent for an adversarial review: exposed ports and endpoints, the service key
reachable from the browser or the logs, the sandbox escaped or silently missing, anchors the
server administrator can rewrite, a restore that hides a rewrite.
```

**Done when**: on a server built from docs/DEPLOY.md alone, the demonstrator of step 27 passes
over HTTPS against it; a scan from another machine finds only the HTTPS port (and the
administration port, if one is documented); a network call from the engine or Lean is refused on
Linux (test), and a check refuses to run when the sandbox is missing (test); a sign-up is refused
(test); a Qdrant request without the API key is refused on the server (test); a rewrite with
recomputed hashes is caught by the off-server anchor; a backup restored on
a fresh server passes `pnpm audit:verify`; docs/DEPLOY.md covers every operator choice listed
above; the review is handled point by point.

## 30 — Second factor with Supabase Auth · Opus, `expert` review

```text
Every account signs in with e-mail, password and a TOTP second factor, using Supabase Auth's own
MFA: enrolment screen at first sign-in, verification at each sign-in. The database requires the
`aal2` level of the token for every write and every read of project data (policies and RPCs, deny
by default), so a session without the second factor sees nothing; the interface only hides what
the database refuses. An administrator can disable an account (server side, Auth admin API), which
loses access at the next token refresh; resetting someone's factor is an audited action
(step 26). No test-mode bypass: the test suites enrol factors and compute codes from the enrolment
secret. Every user-facing string in src/i18n/.
Ask the `expert` subagent for an adversarial review: an `aal1` session reaching data, a factor
reset turned into an account takeover, replay of a code, the service role used to skip the factor.
```

**Done when**: a read and a write with an `aal1` session are refused by the database, with their
error codes (test); the demonstrator of step 27 passes with three accounts enrolled in TOTP, in
English and French; a disabled account is refused after refresh (test); a factor reset appears
in the audit chain (test); the review is handled point by point.

## 31 — Rule amendments from the practitioner's answers · Opus, `expert` review

The practitioner's answers on the worked cases (2026-12-04) disagree with the engine on four
points; the maintainer chose a tolerance entered per requirement. Nothing else of the answers is
built here: requirements read from regulations and a rule for gravity networks are out of scope
until a plan names them.

```text
1. Tolerance. A quantified requirement version gains a tolerance: a non-negative quantity of the
   threshold's dimension, entered by the human who validates it, zero by default, never proposed
   by the model. It is part of the requirement version, so a change of tolerance is a new version
   and turns existing checks `to_revalidate` (step 25). The rules move to version 2: for `le` and
   `lt` the value is compared with threshold + tolerance, for `ge` and `gt` with threshold -
   tolerance (floored at zero). The result carries the tolerance and the effective bound; the
   certificate is computed on the effective bound. The Lean statement takes the tolerance as an
   input and recomputes the effective bound itself, so a certificate on a bound that does not
   match threshold and tolerance is rejected; update the pinned digests. Results of version 1
   stay readable as they were. The tolerance is shown next to every result, in every locale.
2. Minimum air velocity. `duct_air_velocity_max` accepts `ge` and `gt` (rename only if the
   expert review finds the name misleading; a rename is a new rule identifier, the old one stays
   readable). `pipe_water_velocity_max` stays maximum-only: its bracketing of pi decides `holds`
   on the upper velocity, which a minimum would invert.
3. Sound level. A dimension `sound_level` with the single unit `dB(A)`, no conversion to or from
   any other unit, usable by `threshold` only; quantity kind and catalogs updated.
4. Thousands separators. A value as written may group its integer digits by three with a space,
   a no-break space or a narrow no-break space ("2 000", "12 500,5"); any other grouping stays
   `invalid_value`. The digit limits apply to the digits, not to the separators.
Ask the `expert` subagent to review the schema change and the Lean statement before merge.
```

**Done when**: with tolerance 0.01 m/s, 2 160.2 m3/h in 0.20 m2 against at most 3 m/s is
`satisfied`, and `violated` with tolerance zero; 2 000 m3/h in 0.20 m2 against at least 1 m/s is
`satisfied`; 30 dB(A) against at most 35 dB(A) is `satisfied`, and dB(A) against dB or Pa is
`not_verifiable`; "2 000" m3/h against at most 3 000 m3/h is `satisfied`, "2 00" stays
`invalid_value`; the differential test engine against Lean covers tolerances and minimums,
boundary included, and agrees; a certificate on an altered effective bound is rejected; a check
run under version 1 shows the same result as before.

## Deferred and dropped

- **Keycloak, deferred.** Supabase Auth already gives the second factor (step 30), disables
  accounts, and federates directories over OpenID Connect or SAML 2.0 (step 29 documents it).
  An operator who wants Keycloak, for instance in front of an on-premises Active Directory or
  LDAP, can plug it in as one of those providers by configuration, with no code in this
  repository. Shipping it would make every deployment run and patch a JVM service most of them
  do not need. It reopens only if a common directory cannot be reached that way; the former
  step 29 (in the git history of this file) is then the starting point: Keycloak proves identity
  only, no role claim of its token is trusted.
- **Tauri, dropped.** Against a shared server, a shell that opens the server's address is a
  browser window. It would add a WebKit view the Playwright tests do not cover, macOS signing and
  notarization to distribute it, and a build to maintain. Reopen only if the client must do
  something a browser cannot, on the user's machine.

## Human inputs still owed

- Practitioner judgment of the samples and timing of one review cycle (pending since v0).
- A practitioner validating the three rules, their units, tolerances and limits of use: until
  then they are illustrations, and the report's 3 m/s is a fictional threshold. On 2026-12-04
  the maintainer judged the worked cases (9 agreements, 4 disagreements, handled by step 31)
  and accepted the rules with conditions ([MEASUREMENT-v2.md](MEASUREMENT-v2.md)); a
  practitioner's validation and reference tolerances per trade and phase are still owed.
- Licence, and the licences of the Lean and Rust dependencies, before the first public push.
