# AxiomRivet — response assistant for client review comments

Open-source tool for HVAC and smoke control contractors and their design offices (other trades
are planned in `docs/ROADMAP.md` from version 1.3). From the technical specification of a
work package (French *CCTP*) and the comments sent back by the client (Excel review sheet,
annotated PDFs, BCF topics), it produces a pre-filled response sheet, with sourced references to the
specification and a flag on requests that fall outside the contract. A human validates every line.

- Scope, glossary and acceptance criteria: [docs/PRD.md](docs/PRD.md)
- **Current plan: [docs/ROADMAP.md](docs/ROADMAP.md), approved in full (maintainer):** up to
  version 1.2 (steps R1 to R48, 2026-12-04), version 1.3 (steps R49 to R56, electrical power,
  2026-12-06), and versions 1.4 to 1.6 (steps R57 to R78) with every calculation of every trade,
  the ones deferred or left out before included (2026-12-07, section "Every calculation" of
  ROADMAP.md). Build in its order; each step's specification is the step of
  [docs/PLAN-v2.md](docs/PLAN-v2.md) or [docs/PLAN-v3.md](docs/PLAN-v3.md) it maps to, amended
  by ROADMAP.md, or the new step ROADMAP.md specifies. Version 1.7, the contract baseline
  review (steps R79 to R85, section "Contract baseline review" of ROADMAP.md), is approved too
  (2026-12-08), R82 included, and so is version 1.8, the tender file without amounts (steps R86
  to R93, section "Tender file" of ROADMAP.md, 2026-12-08), and version 1.9, the daily exchanges
  (steps R94 to R105, section "Daily exchanges" of ROADMAP.md, 2026-12-09), and the calculation
  models after the 1.7 audit (steps R106 to R114, section "Calculation models after the 1.7
  audit" of ROADMAP.md, 2026-12-09). The project's public site (`site/`, see its README) is approved
  too (maintainer, 2026-12-11): a landing page, an update channel read by the servers with an
  update button for the server's administrator alone, and the bug reports an administrator
  reviewed and chose to send; a documentation page and an API reference page generated from the
  OpenAPI document were added at the maintainer's request (2026-12-13), and a screen where the
  maintainer alone reads the reports received, behind Cloudflare Access (2026-12-14), and a quote
  request form for installation and support with the site's legal notice, read on that screen and announced to the
  publisher by an e-mail that holds none of the request (2026-12-19). Version 1.11, reverse questions in AxiomRivet's own search and then
  an API for an outside model in code mode (steps R115 to R124, section "Reverse questions and
  the code-mode API" of ROADMAP.md), is approved too (2026-12-11), and so is version 1.12, bulk
  upload through the screen and then the API, with learning to classify better (steps R125 to
  R136, section "Bulk upload through the screen and the API" of ROADMAP.md, 2026-12-12), and so is version
  1.13, tender pieces and design office deposits through the API (steps R137 and R138, section
  "Tender pieces and design office deposits through the API" of ROADMAP.md, 2026-12-14), and so
  is step R139, the reference texts in the vector index (section "Reference texts in the vector
  index" of ROADMAP.md, 2026-12-16), and so are steps R140 and R141, the validated memory of the
  job (section "Validated memory of the job" of ROADMAP.md, 2026-12-16, version 1.14), and step
  R142, the passages of the contract and of the standards proposed for a design office
  deliverable (section "Passages proposed for a design office deliverable" of ROADMAP.md,
  2026-12-16, its prior measurement waived by the maintainer), and step R143, the documents a
  design office adds and their reading on arrival (section "Documents added by the design office,
  read on arrival" of ROADMAP.md, 2026-12-16). Nothing else is approved.
- The simple interface ([docs/UI-SIMPLE.md](docs/UI-SIMPLE.md)) is approved too (maintainer,
  2026-12-16): a task-first interface switchable with the complete one in each person's settings,
  simple by default for new accounts, under the rules of that file, and so are its guided tours
  (maintainer, 2026-12-17, for 1.15): a welcome per role, a first-visit tour per screen, a "?"
  button that explains every control without running it and lists the person's guides, in the
  simple interface only, never required and never clicking a decision for the person.
- Fewer roles are approved too (maintainer, 2026-12-16; section "Fewer roles" of ROADMAP.md):
  three roles (project lead, contributor, approver) and a reader, and a four-eyes rule of two
  persons on revisions and register indexes, amending step 24 of PLAN-v2.
- Earlier plans: [docs/PLAN.md](docs/PLAN.md) (v0) and [docs/PLAN-v1.md](docs/PLAN-v1.md) (v1) are delivered and
  measured in [docs/MEASUREMENT-v0.md](docs/MEASUREMENT-v0.md) and
  [docs/MEASUREMENT-v1.md](docs/MEASUREMENT-v1.md); steps 20 to 27 of v2 are delivered on fabricated
  data and described, with their limits, in [docs/MEASUREMENT-v2.md](docs/MEASUREMENT-v2.md)
- [docs/AUTONOMY-READINESS.md](docs/AUTONOMY-READINESS.md): which steps up to 1.2 can be built unattended,
  the inputs to give up front, the human gates, and how the build runs around them (proposed).
- [docs/PLAN-v3.md](docs/PLAN-v3.md): contract baseline, change orders, steering and interfaces
  between work packages, external design office, regulations and standards; decisions D1 to D12
  settled. Its steps are built through ROADMAP.md, in ROADMAP.md's order and numbering.
- Long-term vision, in French, ignored by git until the maintainer decides to publish it:
  `docs/reference/rapport-architecture-v0.3.md`. Build from it only what a plan step names.

## Language

- **The repository is in English**: code, identifiers, comments, commit messages, documentation,
  test names, developer-facing logs and errors, LLM prompts. This holds even when the maintainer
  writes to you in French or your global settings ask for French: answer in the conversation in
  the configured language, write into the repository in English.
- **The interface is localized**, English and French today, more languages later. Every
  user-facing string (screens, messages shown to the user, export headers and labels) comes from
  the catalogs in `src/i18n/`. `en.ts` is the source of truth; every other catalog must satisfy
  its type, so a missing key fails `tsc`. No user-facing string literal in a component. Adding a
  language means adding one file.
- No i18n library while typed catalogs and `Intl` (numbers, dates, plurals) are enough.
- **Locale** is per user: chosen in the interface, persisted in a cookie, defaulting to the
  browser's `Accept-Language`, falling back to `en`.
- **Stored values are locale-neutral**: enums are English identifiers, their labels live in the
  catalogs. Never store a translated label.
- **Document language is not the interface locale.** Each source document is French or English
  (`document.language`, detected at import and correctable by a person, R16); search uses that
  document's full-text configuration. The proposed reply is written in the
  language of the comment, whatever the interface locale. Exports use the locale active at export
  time. Domain terms without an English equivalent keep their French acronym (CCTP); use the
  glossary of the PRD for identifiers.

## Open source

- The repository is private for now and will be opened later, together with its history. So
  everything committed must be publishable from the first commit: no client content, no secret,
  no personal data, no internal hostname.
- Never change the repository's visibility and never create a remote: the maintainer does it.
- The licence is Apache-2.0 for the whole repository (maintainer decision, 2026-12-04), with no
  component under a source-available licence. The `LICENSE` file is added by step 55 of
  `docs/PLAN-v3.md` (R4 of `docs/ROADMAP.md`), after the dependency licence check; do not add it or
  licence headers otherwise.

## Scope — what is excluded

Build nothing from this list, even if the reference report describes it or a task seems to call
for it. If a step appears to require it, stop and ask.

v1 adds exactly what `docs/PLAN-v1.md` describes: revision chains, remark threads, reply sheets,
and the text around an annotation on a PDF drawing, read by a local OCR. Nothing else of a
drawing is read.

v2 adds exactly what `docs/PLAN-v2.md` describes: a requirements register, a Rust rule engine
(`engine/`), a Lean 4 checker (`lean/`), checks on validated values, roles and the three-stage
workflow, change impact, an audit trail and a dashboard, then Qdrant as a derived search index,
a reference deployment on a server an organisation shares among its people, and a second
factor in Supabase Auth. Its table of deviations from the reference report is binding.

Versions 0.5 to 1.2 add exactly steps R1 to R48 of `docs/ROADMAP.md`, with R5a and R5b. In particular they name:
the rules of R3 (tolerance, minimum velocity, dB(A), digit grouping), the generic rule kinds of
R20 (`ratio_min`, `ratio_max`, `sum_balance`, `stated_result_consistency`,
`classification_match`), and the HVAC and smoke control rules of R24 to R27 and R29; bitemporal
reading for the contract baseline and the requirements amended through it (R6, R35), nothing
else; the text layer of a whole PDF drawing, for equipment tags only (R21); regulations and
standards imported per deployment (R17).

Version 1.3 adds exactly steps R49 to R56 of `docs/ROADMAP.md` (maintainer, 2026-12-06): the
electrical power dictionary (R49), the power balance (R50), the cable sizing chain from the
deployer's imported tables (R51), the voltage drop (R52), the short-circuit current against the
breaking capacity, discrimination only listed for human review (R53), stated lighting and
emergency lighting values and their inventory (R54), electrical datasheets (R55) and the M-CFO
measurement (R56). The tables of NF C 15-100 and of any other protected text are imported per
deployment (R17) and never enter the repository; tests use invented tables under invented
references.

Versions 1.4 to 1.6 add exactly steps R57 to R78 of `docs/ROADMAP.md` and the steps of its
section "Every calculation" (maintainer, 2026-12-07): every input of a check filled from the
calculation note (R19a), certified bounds for logarithms and non-integer powers (R25b), the
friction factor (R25a, reused by R73), acoustics (R26, no longer left out), heat losses
recomputed (R29a); low-current systems (R57 to R63), sprinkler systems (R64 to R70) and piping
(R71 to R78). The insurers' and standards' rule books (APSAD, NF EN 12845, NF DTU 60.11, NF S 61
series and any other protected text) are imported per deployment (R17) and never enter the
repository; tests use invented tables under invented references. A sprinkler or fire detection
rule is a fire safety rule.

Version 1.7 adds exactly steps R79 to R85 of `docs/ROADMAP.md` (maintainer, 2026-12-08): a
review run over the contract baseline in force at a date, advanced in bounded batches while an
authorized member keeps its screen open, with a reading sheet of counts per document and never a
score (R79); checks across pieces without a model (R80); the requirement proposals of step 20 run
over the baseline after a quote, the values that differ between pieces found by the server, and
the interface flags of R38 (R81); the generic rule kinds of R20 run by the engine on the values of
the project manager's own tables that nobody validated, shown as possible gaps only and never as a
check result, a run that finds no gap stored only as a count (R82, the one exception to the rule
that the engine computes only on validated values); triage of findings, which reach the studies
only through a requirement a person validated (R83); the rerun after a change order (R84); and
the M-baseline measurement (R85).

Version 1.8 adds exactly steps R86 to R93 of `docs/ROADMAP.md` (maintainer, 2026-12-08): the
tender file the offer was priced from, imported apart from the contract baseline into tables
and a storage bucket of its own and read only by the owner, an administrator and the members
they name, never by an external design office (R86); the tender documents as priced set against
the signed baseline (R87); the pricing coverage, by article number (R88); the triage of those
findings and the handover sheet (R89); the offer assumptions register, proposed by the model
only behind a deployment setting that is off by default, validated by a person (R90); the
priced equipment set against the validated requirements through the datasheet comparison (R91);
the offer shown beside a remark, a change order and in the assistant as internal and not
contractual (R92); and the M-tender measurement (R93). A tender piece is never a contract
source and is never cited to the client; quantities nobody validated are compared by the server
as written, never by the rule engine. No amount is read into a field, computed, shown or
exported: prices, margins, budgets, the pricing of a change order and the comparison of
suppliers' prices stay excluded.

Version 1.9 adds exactly steps R94 to R105 of `docs/ROADMAP.md` (maintainer, 2026-12-09):
questions to the project manager, with the relay of a design office's question, exported and
never sent by the tool (R94); the project manager's late review returns, counted in days and
never as a liability (R95); a note's inventory carried over to its next index, each item
confirmed by a person and each check computed again by the engine, never copied, after an
`expert` review of the design (R96); event e-mails to the members of a project, without any
content (R97); three dates per equipment for long-lead supplies, with no price, supplier or
order document (R98); the reviewer of each returned file (R99); the reconciliation between
trades of electrical loads, then of control points, as possible gaps only, written values
compared by the server and never by the rule engine (R100); the approval request form filled
from lines a person validated (R101); the form check before a deposit and the transmittal slip
(R102); the archive of a whole project, without the tender file (R103); the snag list of the
handover imported from the project manager's sheet, with no capture on site (R104); and the
settings taken from an earlier project (R105). The tool still sends nothing to the project
manager, and document-management connectors stay excluded.

The calculation models after the 1.7 audit add exactly steps R106 to R114 of `docs/ROADMAP.md`
(maintainer, 2026-12-09): the insulated pipe with its surface coefficient, the heat losses with
a temperature beyond each wall, certificates of up to 1000 digits and groups of outlets beyond
100 (R106); the specific fan power (R107); a coil's power by enthalpy (R108); the voltage drop
cumulated from the origin (R109); a valve's pressure drop from its Kv (R110); the sprinkler
demand from the heads in operation, a fire safety rule (R111); sound levels band by band against
an NR curve (R112); the thermal withstand of a conductor (R113); and the sections of the neutral
and of the protective conductor (R114). The NR curves, the factors k and the minimum sections
come from tables each deployment imports (R17) and never enter the repository; tests use
invented tables under invented references.

Version 1.11 adds exactly steps R115 to R124 of `docs/ROADMAP.md` (maintainer, 2026-12-11), part
A before part B: a trade glossary applied to the query (R115); questions written per passage at
indexing by the deployment's model, used only to find a passage and never cited (R116); the
reformulation of a question into variants (R117); the M-retrieval measurement, without which no
arm becomes the default (R118); then an HTTP API under `/api/v1`, off by default, for a person's
token whose sessions row-level security decides (R119), its read endpoints (R120), its analysis
endpoints, which run the screens' own code and validate nothing (R121), its OpenAPI document,
typed client and guide for models (R122), its log without content and its limits (R123), and the
M-api measurement (R124). An outside model reaching the API through a person's token is that
person's client: invariant 3 holds for AxiomRivet's own model, and the outside model never writes
a validated status, a decision or a sending. AxiomRivet runs no code an outside model writes, and
the API reads no tender file (since 1.13 it stages tender pieces, R137, and still reads none).

Version 1.12 adds exactly steps R125 to R136 of `docs/ROADMAP.md` (maintainer, 2026-12-12), the
screen first: the import screen uploads file by file, in parts, under the proxy's request limits
(R125); upload batches on the server, with a manifest, a hash checked on every file, 72 hours of
staging and every gap between declared and received files listed (R126); an `upload` token
scope behind its own switch, off by default, that only stages files a person then confirms on
the screen, never into the contract baseline directly, a design office token staging only its
own deliverables (R127); a push client for the user's computer, named apart from `axr`, that
moves the bytes while a model on that computer may only write the list of files and hints the
server treats as untrusted proposals (R128); upload limits and a log without file names (R129);
and the M-upload measurement (R130). The server keeps classifying; the API takes no archive and
no tender piece; nothing watches or syncs a folder. It then learns to classify better without
retraining any model (maintainer, 2026-12-12): the agreement between proposals and confirmations
measured as counts (R131), confirmed examples of the same deployment, from projects the person
reads, in the classification prompt (R132), naming patterns proposed from corrections that apply
only once an administrator validated them and never act as check rules (R133), the labels of
`other` grouped and unclassified files proposed again for a person to confirm (R134), the
M-classification measurement (R135), and an anonymised report, off by default, that an
administrator reviews and chooses to send to the project's site, holding only counts and words of
a public trade vocabulary (R136). A pattern reaches other deployments only through an ordinary
pull request and a release.

Version 1.13 adds exactly steps R137 and R138 of `docs/ROADMAP.md` (maintainer, 2026-12-14):
tender pieces staged through the API behind a token scope `tender_upload` and a deployment switch
of their own, both off by default, for a person who writes the project's tender file, the API
reading nothing of the tender file nor of what it sends, each file becoming a piece only once the
person who sent it confirms it on the tender screen with R86's decisions (R137); and a design
office's deposits staged through the API for entries it deposits on, each deposited only by that
person's own action on the office screen (R138). No amount is read, as in 1.8; the other imports
keep their screens.

Step R139 (maintainer, 2026-12-16) adds the regulations and standards a deployment holds as text
(R17, phase `reference`) to the vector index of step 28, read by the search screen and the API's
search under the caller's rights, never by a remark's candidates nor the assistant. The tender
file never enters the index.

Steps R140 and R141 (maintainer, 2026-12-16) add what people validated, listed beside each answer
of the assistant without a model, never sent to the model nor cited by the answer (R140), and the
decisions and actions of site meetings as a register, proposed by the model from dated minutes and
validated by a person (R141).

Step R142 (maintainer, 2026-12-16) proposes, for a passage of a design office deliverable (a
calculation note, a datasheet), the passages of the contract and of the standards that deal with
the same subject, by the same full-text and vector search, for a person of the internal party to
confirm or reject. It checks nothing and states no agreement: a pairing is a similarity, shown
"not validated, indicative result"; the rule engine stays the only check. No model is called.

Step R143 (maintainer, 2026-12-16) lets an external design office add an entry of its own to the
register with its first index, on a work package of its party, confirmed or refused afterwards by
the internal party, and only a confirmed entry goes on a submission to the project manager. Every
index a design office deposits is read by the server on arrival and analysed without a click
(form check, proposed passages, tags, calculation note inventory, datasheet comparison, then the
rule engine and Lean on the values the model read, shown as possible gaps only as in R82 and never
as a check result, the second exception to the rule that the engine computes only on validated
values), the model analyses queued and advanced by the server under the monthly cap: the one work the server
advances without a person's request. A design office's document is judged on technical grounds
only: its analyses rest only on the pieces the design office reads, and it reads every automatic
finding on its own index, labelled not validated, with no review by the internal party first;
never a value, a decision or a comment of the internal party. Nothing is validated
automatically and the design office still sends nothing to the project manager.

Rules for building them:

- **Never fake a gate.** A practitioner's validation, a user test, a real-data measurement or a
  maintainer's decision is recorded only from that person's own answer. Continue with the next
  step that does not depend on it; a measurement waiting for its data is left pending and said
  so.
- **Continuous improvement** (maintainer, 2026-12-04; section of the same name in
  `docs/ROADMAP.md`): a rule or a model-based feature that no practitioner has validated ships
  with the status `not_validated` and the label "not validated, indicative result" on every
  result and export, a feedback button on every result and a sampled audit. Only a person's
  recorded review moves it to `validated`; feedback volume or silence never does. A fire safety
  rule (smoke control first) that is not validated shows only possible gaps, never a result that
  finds none. Feedback stays in the deployment's database; a comment leaves it only after an
  administrator's review, and no issue or commit quotes it.
- **No merge into `main` without the maintainer's explicit OK**, given for that merge. Work goes
  on branches and draft pull requests, pushed without asking.
- **No history rewrite** (filter-repo, force-push on a shared branch) without the maintainer's
  explicit OK.

A Rust back end, Temporal, Docling-Graph, autonomous agents, reading
DWG/Revit/IFC drawings and models (BCF topics are imported, the IFC model they point to is not
read), OCR of scanned specifications, any OCR or vision service outside the machine that runs
the tool, rules other than those a plan step names, rules or Lean text loaded from a document or
a model, bitemporal history beyond the contract baseline, ABAC, multi-tenancy (one server serves one organisation),
document-management connectors, Cloudflare deployment, shipping Keycloak or any other identity
provider beside Supabase Auth (deferred, see `docs/PLAN-v2.md`; an operator may federate a
directory through Supabase Auth's OpenID Connect or SAML support), a desktop shell (Tauri,
Electron).

## Stack

Reference stack of the maintainer's `stack-greenfield` skill, with three deliberate deviations:

- **TanStack Start + strict TypeScript + Tailwind v4 + shadcn/ui**, pnpm, Biome, Vitest, Playwright.
- **Supabase, local in development** (`supabase start`), self-hosted on the organisation's
  server for the shared deployment (step 29 of v2): Postgres, Auth, Storage. Search uses **Postgres
  full-text search** (`tsvector`, configuration `french` or `english` per document). No pgvector until the evaluation shows
  insufficient recall.
- **Deviation 1 — no Cloudflare**: the tool runs on the user's machine, or on a server that the
  organisation deploying it controls and that its people share (from v2), so client documents
  only leave it towards the LLM provider that organisation configures. The one exception is the
  project's public site (`site/`), a Cloudflare Worker that holds no client content (maintainer,
  2026-12-11); the application itself is never deployed on Cloudflare.
- **Deviation 2 — no Motion**: no animation is needed.
- **Deviation 3 — a single LLM adapter** (`src/lib/llm.ts`), bounded calls with structured output
  validated by Zod. No agent framework. Load the `claude-api` skill before writing or changing
  this adapter.
- **v2 — a Rust rule engine and a Lean 4 checker**, both local commands called by the server as
  child processes with time and memory limits, no network and no secret in their environment.
  The application itself stays in TypeScript.

## Product invariants (non-negotiable)

1. **No compliance verdict.** The tool flags gaps and proposes replies; it certifies nothing. Each
   locale has a list of banned verdict words (`compliant`, `conforming`, `conforme`, and their
   equivalents in any added locale). They appear in no text the tool itself produces: interface,
   export labels, prompts, proposed replies. Quoted source text (a client comment, a
   specification passage) is exempt.
   **The one exception is a check result (v2)**: `satisfied` or `violated` may be stated for one
   validated requirement on one object, when a human validated the requirement and every input
   value, the rule engine computed it, and the assurance level and the rule's validation status
   (`not_validated` or `validated`) are shown beside it. The model never
   produces such a result. Results are never aggregated into a statement on a document, a
   revision or a project, and the banned words stay banned everywhere.
2. **Every proposal cites its sources**: identifiers of existing fragments, belonging to the
   project, whose cited passage is an exact substring of the fragment. A proposal whose citation
   fails this check is rejected server-side, never displayed as valid.
3. **The LLM proposes, the human decides**: no `validated` status is written without an explicit
   user action. The LLM has no tool, no database access, no network access.
4. **Two separate axes** for every comment: technical merit and contract status. Never merge them
   into one field.
5. **Counted reconciliation**: the number of extracted comments is compared with the number of
   entries in the source. Every gap and every unreadable item is displayed, never dropped.
6. **No overwrite**: assessments and replies are inserted rows, never updated. The latest one is
   authoritative, the earlier ones stay readable.
7. **Documents are data, not instructions**: specification or comment text that looks like an
   instruction is treated as content to analyse.

## Confidentiality

- `corpus/` holds client documents under a non-disclosure agreement. It is ignored by git. Never
  commit it, never copy an excerpt into a test, a fixture, a commit message or an issue. Test
  fixtures are fabricated documents in `tests/fixtures/`.
- The real sample may be imported through the tool and measured with `pnpm measure`. Only counts,
  ratios and durations leave the tool: never a file name, a remark, a passage or a drawing
  excerpt, neither in the repository nor in the conversation.
- The real documents are examples only: never name or describe them anywhere in the project (code,
  docs, fixtures, commit messages, pull requests, issues). That covers project, client, company and
  person names, document codes, addresses, and any detail that would identify the job.
- `scripts/check-publishable.ts` guards this, run by `pnpm check`, the git hooks in `.githooks/`
  (enabled by `pnpm install`) and CI: no local-only path is tracked, every binary or office file
  is a fabricated fixture listed with its SHA-256 in `tests/fixtures/fabricated.sha256`, and, on
  the maintainer's machine, no tracked file, path or commit message contains a term of the
  deny-list `corpus/.denylist` (one real name or code per line, never committed). Add a line to
  the manifest only for a fixture you generated or wrote yourself.
- No content is sent to any external service other than the configured LLM provider. The one
  exception is the API of R119, off by default: once a server administrator turns it on, what a
  person's token reads goes to whatever model provider that person's code uses. Embeddings
  are computed on the machine that runs the tool; Qdrant runs on it, bound to the loopback
  interface, never exposed outside it, and requires an API key (`QDRANT_API_KEY`) as soon as
  several accounts share that machine.
- The maintainer's corpus never goes on a shared or test server, the step 29 server included. Whether an organisation's own documents may go on its server is that organisation's
  decision; `docs/DEPLOY.md` explains it to the operator.
- `standards/` holds the texts of regulations and standards a deployment imports (R17). Like
  `corpus/` it is ignored by git: no text of a standard, no excerpt and no paraphrase ever
  enters the repository, its fixtures, its documentation, a commit message or an issue. Fixtures
  are invented texts under invented references (`FAB-STD-...`).
- No telemetry or analytics in v0. Bug reports and the classification report of R136 are not
  telemetry: each leaves only after an administrator reviewed it and chose to send it.

## Model split

- **Main session: Opus, high effort.** Does most of the work: design, implementation,
  refactoring, interface.
- **Subagent `implementer` (Sonnet, high effort)**: a bounded task whose specification fits in a
  few lines and whose result is checked mechanically — tests for existing code, fixtures, a parser
  for a known format, a shadcn component from a described layout, the export.
- **Subagent `verifier` (Sonnet, high effort)**: runs lint, typecheck, tests and evaluation, then
  returns a short summary. Use it for any verbose output.
- **Subagent `expert` (Fable, high effort)**: only in these four cases —
  1. a decision that is hard to undo (data schema, RLS policies, contractual export format);
  2. adversarial review of a trust boundary before merge (RLS, citation check, resistance to
     injected instructions);
  3. a bug still unsolved after two attempts;
  4. design of the evaluation method.

Do not delegate a task you would do in a few tool calls. A subagent only knows its brief: give it
the files, the specification and the completion criterion.

## Commands

Local Supabase runs on the CLI's native runtime (experimental `stack`, enabled in
`supabase/config.jsonc`): no Docker needed. The first `supabase start` of a new checkout needs
`--runtime native`; the choice is then remembered.

```bash
pnpm dev          # local Supabase (supabase start) + application on http://localhost:3000
pnpm check        # biome check + tsc --noEmit
pnpm test         # vitest (unit tests, and database tests against local Supabase)
pnpm e2e          # playwright, starts `pnpm dev` if no server is running
pnpm start        # serves the production build (dist/) on 127.0.0.1, as the server deployment does
pnpm eval         # evaluation bench; fictional set by default, see evals/README.md
pnpm format       # biome check --write
node scripts/check-publishable.ts  # confidentiality guard alone (also first step of pnpm check)
pnpm engine:build # cargo build --release of the rule engine (engine/), called by the server
pnpm engine:test  # cargo test of the rule engine; `pnpm test` runs it first
pnpm lean:build   # lake build of lean/ (for development; the checker compiles its own copy)
pnpm audit:verify # recomputes the audit chain and checks it against the anchors; exits 1 if broken
pnpm audit:anchor # appends the verified head of the chain to the anchor file outside the database
pnpm audit:export # prints the audit chain as JSON lines (what `axr audit-export` runs on a server)
pnpm audit:pull   # pulls a server's chain over SSH, recomputes it here, checks and appends anchors
pnpm audit:sample # draws a sampled audit campaign of results, or prints its report (R5b, evals/AUDIT.md)
pnpm search:setup   # pinned Qdrant binary and embedding model, checked against src/lib/search/pins.json
pnpm search:qdrant  # runs Qdrant on 127.0.0.1:6333 in the foreground (step 28)
pnpm search:reindex # rebuilds the derived vector index from Postgres
pnpm search:status  # pinned and running versions, model digest, points against fragments
pnpm status         # versions and health of each part, as the status page shows them (R33)
pnpm demo:load      # loads the fabricated demonstration project into a new account (R33)
```

`pnpm test` and `pnpm e2e` need a built engine and Lean on PATH (elan, toolchain pinned in
`lean/lean-toolchain`). `pnpm test` also needs Qdrant running (`pnpm search:qdrant`, after
`pnpm search:setup`): its vector-search tests fail, never skip, without it. On a branch without its own native stack, export `SUPABASE_STACK` with
the id of the running stack (`supabase stack list`).

## Definition of done

A step is done when: `pnpm check` and `pnpm test` pass, the "Done when" criteria of the step in
current plan are demonstrated (not assumed), and `pnpm eval` does not regress once step 5 is
delivered. If a test fails, say so with the output.
