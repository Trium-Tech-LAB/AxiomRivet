# AxiomRivet

> **Research preview.** Not validated for production use. Every rule ships "not validated,
> indicative result" until a practitioner reviews it, a fire safety rule that is not validated
> shows possible gaps only, and the time the tool saves on a real project has not been measured
> (see [Status](#status)).

Every requirement, its source. AxiomRivet helps building services contractors and their design
offices (HVAC and smoke control, electrical power, low-current, sprinkler, piping) work through a
job's documents: it reads the contract documents, the design office's deliverables and the
client's comments, proposes replies that quote their sources, redoes the calculations, and leaves
every decision to a person.

From the technical specification of a work package (French *CCTP*) and the comments sent back by
the client (Excel review sheet, annotated PDFs, BCF 2.1 topics), AxiomRivet produces a pre-filled
response sheet. Each proposed reply cites the specification passages it relies on and flags
requests that may fall outside the contract. A human validates every line.

```mermaid
flowchart LR
  subgraph in["You give it"]
    A["Contract documents<br/>technical clauses, schedules, drawings, change orders"]
    B["Design office deliverables<br/>calculation notes, datasheets, drawings"]
    C["Client comments<br/>review sheet, annotated PDF, BCF"]
  end
  AR(["AxiomRivet"])
  subgraph out["You get"]
    D["Replies with sources<br/>each one quotes its passage"]
    E["Possible gaps<br/>calculations redone, requests outside the contract"]
    F["Follow-up<br/>who holds what, what is late"]
  end
  A --> AR
  B --> AR
  C --> AR
  AR --> D
  AR --> E
  AR --> F
  classDef tool fill:#111827,stroke:#38bdf8,stroke-width:2px,color:#f1f5f9
  class AR tool
```

## How it works

Three roles, never mixed: a language model reads, exact programs compute and prove, a person
decides.

```mermaid
flowchart LR
  S1["1. You add<br/>the documents"] --> S2["2. A language model reads<br/>and quotes the exact passage"]
  S2 --> S3["3. A person checks<br/>each value beside its source"]
  S3 --> S4["4. The Rust engine computes<br/>exact arithmetic"]
  S4 --> S5["5. Lean 4 proves the result<br/>or says it cannot"]
  S5 --> S6["6. A person decides<br/>accept, correct, reply"]
  classDef person fill:#ecfdf5,stroke:#047857,stroke-width:2px,color:#064e3b
  classDef model fill:#fffbeb,stroke:#d97706,stroke-width:2px,stroke-dasharray:6 4,color:#78350f
  classDef machine fill:#eef2ff,stroke:#4f46e5,stroke-width:2px,color:#312e81
  class S1,S3,S6 person
  class S2 model
  class S4,S5 machine
```

Green: a person. Dashed amber: the model, which proposes and can be wrong. Indigo: the programs,
which compute and prove.

| | Language model (LLM) | Rust engine and Lean 4 |
| --- | --- | --- |
| Can | Read free text: contract documents, comments, notes | Compute exactly and prove the result |
| Cannot | Read without error: it can misread or make things up | Read a PDF or understand a sentence |
| Safeguard | Each quote is looked up word for word in the document, otherwise the proposal is rejected | It only receives values that a person has checked |

**An invented example.** A contract document says "air velocity in the ducts: 5 m/s at most". The
calculation note gives duct D-12 at 1,620 m³/h and duct D-14 at 2,160 m³/h, both 400 × 250 mm.
A person checks those values against the note; the engine computes velocity = air flow ÷ duct
cross-section and Lean 4 proves each comparison:

| Duct | Velocity | Against 5 m/s |
| --- | --- | --- |
| D-12 | 4.5 m/s | below the limit |
| D-14 | 6.0 m/s | above the limit: possible gap |

Each result shows its assurance level (here the arithmetic is proved formally: the proof covers
the calculation, not the choice of the formula nor the values entered) and the rule's status ("not
validated, indicative result"). A person reads the gap and decides: reply, ask the design
office, or record a justified exception.

## Two interfaces

Each person chooses, in their settings, between two interfaces over the same data and the same
rights:

- **Simple**, the default for a new account: task first, for someone who has never been trained
  on the tool. "To do" lists what waits on you, each card opening the task itself: add documents
  by where they come from, sort the client's remarks one at a time with the contract beside, review
  checks again after a change, follow the handover snags and long-lead supplies, invite the team,
  entrust work to a design office, prepare questions to the project manager. A "?" button explains
  every control of the screen without running it, and a guided tour per role and per screen opens
  on a first visit; neither is ever required.
- **Complete**: every screen of the tool, for the work the simple interface does not cover yet.

![The simple interface's To do screen on the fabricated demonstration project](docs/images/simple-to-do.png)

The rules both follow are in [docs/UI-SIMPLE.md](docs/UI-SIMPLE.md). The public site,
[axiomrivet.trium-tech.com](https://axiomrivet.trium-tech.com), shows the simple interface at
work, with a presentation video in French.

## What it covers

A deliverable's whole cycle, over the contract baseline (signed documents and change orders, the
reference of every check):

```mermaid
flowchart LR
  BE1["Design office<br/>drafts"] --> U1["Us<br/>check calculations and principles"]
  U1 --> U2["Us<br/>approve"]
  U2 --> PM["Project manager<br/>reviews and comments"]
  PM --> U3["Us<br/>sort the comments, reply"]
  U3 --> BE2["Design office<br/>takes the accepted comments"]
  BE2 -. next index .-> BE1
  classDef office fill:#ede9fe,stroke:#7c3aed,color:#5b21b6
  classDef us fill:#e0f2fe,stroke:#0284c7,color:#075985
  classDef pm fill:#fce7f3,stroke:#be185d,color:#9d174d
  class BE1,BE2 office
  class U1,U2,U3 us
  class PM pm
```

Calculations redone, trade by trade (🔥 fire safety: possible gaps only):

| Trade | Checks |
| --- | --- |
| HVAC and smoke control 🔥 | air flows and balances, velocities and pressure drops, powers and heat losses, acoustics, smoke extraction per zone |
| Electrical power | power balance, cable sizing, voltage drop, short-circuit current, emergency lighting |
| Low-current systems 🔥 | PoE and power supply budgets, battery autonomy, link lengths and loops, fire detection reconciled with smoke control |
| Sprinkler systems 🔥 | design area and density, hydraulic losses, water supply and storage, heads and valve sets |
| Piping | velocities and power carried, pumps and pressure drops, expansion vessels, simultaneity and gravity drainage, insulation thickness |

And around it: a review of the contract baseline at the start of the job, late documents,
deadlines and alerts per work package, interfaces between work packages, the contract as it
stood on any date, and questions to the project answered with their source.

A whole contract folder can be dropped on the import screen: files go up one by one, in parts,
are classified (rules first, then the model, which learns from the confirmations of the same
server) and wait for a person to confirm them. A person's own program, for example code that an
outside model writes, can also reach the tool through an [HTTP API](#the-api-off-by-default),
off by default.

## What it is not

- It issues no compliance verdict and certifies nothing: it proposes, you decide.
- Its checks compare values a person validated with requirements a person validated; they do
  not replace the design office's calculations, and their results are never aggregated into a
  statement on a document or a project.
- It does not read BIM models, nor drawings beyond the text around a remark, and it sends
  nothing to the client.
- It runs on your machine, or on a server your organisation controls. Client documents only
  leave it towards the LLM provider that organisation configures.

## The API (off by default)

Under `/api/v1`, a person's token reads what that person reads on the screens (projects, search,
passages, remarks, requirements, checks, register, steering counts), asks for the same analyses
(the assistant, a model proposal on a remark, a check run by the rule engine) and, with its own
switch, sends a large folder into a project's import. It never validates, decides or sends:
the database refuses any other write from an API session, and the tender file is never
reachable. A server administrator turns it on, on the screen *API tokens*. Only administrators
make tokens unless an administrator opens them to the members; every call is logged without
content and bounded per minute, and a member's analyses per day.

- [docs/API-GUIDE.md](docs/API-GUIDE.md): the guide, written for a model that writes code against
  the API, with what to tell it.
- [api-client/openapi.json](api-client/openapi.json): the OpenAPI 3.1 document, generated from the
  endpoints by `pnpm api:client`, with a typed client (`api-client/client.ts`) and a push client
  for a folder (`pnpm -s axiomrivet-push`).
- [examples/api/](examples/api/): the Claude API with programmatic tool calling, Claude Code in
  Code Mode, a Cloudflare Code Mode connector.
- The operator's side, what leaves the server and the limits: [docs/DEPLOY.md](docs/DEPLOY.md#code-mode-api).

The API ships from release 1.12.0 (versions 1.11 and 1.12 of the roadmap); release 1.13.0 adds
tender pieces and a design office's deposits sent through it (version 1.13).

## Run it locally

Requirements: Node.js, pnpm, and the Supabase CLI (v3 or later). No Docker: local Supabase uses
the CLI's native runtime. Reading the drawing around a remark needs a local Tesseract (5 or later)
with the French and English data, for example `brew install tesseract tesseract-lang`; it runs on
this machine with no network, and without it remarks are assessed without drawing context. On
Linux the drawing's rendering, the OCR and the checks run in bubblewrap 0.8.0 or later (`apt
install bubblewrap`; Ubuntu 22.04's 0.6 is too old), and without it they do not run. On macOS they
run in `sandbox-exec`, which denies the network and writes outside each run's own directories
but restricts neither reads nor memory.

Checks (v2) also need Rust (`cargo`) for the rule engine and Lean 4 for the formal check. Lean is
installed through elan, for example `brew install elan-init`; the toolchain version is pinned in
`lean/lean-toolchain` and elan fetches it on first use. Without Lean, a check shows
`not_verifiable` (proof unavailable), never `satisfied`.

```bash
pnpm install
supabase start --runtime native   # first time only; afterwards `pnpm dev` starts it
pnpm engine:build                 # the Rust rule engine called by the server
pnpm dev                          # http://localhost:3000
```

Other commands: `pnpm check`, `pnpm test`, `pnpm e2e`, `pnpm eval`, `pnpm audit:verify`. See
[CLAUDE.md](CLAUDE.md).

## Checks, roles and audit (v2)

On a fabricated specification, the v2 slice goes from a validated requirement to an approved
revision ([docs/PLAN-v2.md](docs/PLAN-v2.md), steps 20 to 27):

- **Requirements**: the model proposes a requirement from a fragment, with an exact citation; a
  person validates, corrects or rejects it. Only a validated requirement can be checked.
- **Checks**: a rule (`duct_air_velocity_max`, `pipe_water_velocity_max`, `threshold`) runs in
  the Rust engine (`engine/`, exact rational arithmetic) on values a person validated, each with
  its source. Lean 4 (`lean/`) recomputes the certificate and proves or refutes the inequality.
  A result concerns one requirement on one object, with its assurance level: `calculation` or
  `formal_proof`. Nothing is aggregated into a statement on a document or a project.
- **Roles and workflow**: three roles and a reader, enforced by the database: project lead
  (organises the project), contributor (produces, and checks other people's work), approver, and
  reader. A four-eyes rule asks for two persons: whoever checks produced nothing of the revision,
  whoever approves did not check it; a stale snapshot cannot be approved; a
  blocking result needs a reasoned, signed derogation.
- **Change impact**: a validated change flags dependent checks `to_revalidate`; screens of
  requirements, checks and decisions can be read as of a date.
- **Audit**: a hash-chained, append-only trail written by the database; `pnpm audit:verify`
  recomputes it and checks it against anchors that `pnpm audit:anchor` writes outside the
  database (`~/.axiomrivet/audit-anchors.jsonl`; keep a copy where the database owner cannot
  edit it). The dashboard shows counts only, each opening its list.

What this demonstrates and what it does not: [docs/MEASUREMENT-v2.md](docs/MEASUREMENT-v2.md).

### Search options

Candidates are found by Postgres full-text search. Two options of version 1.11 help it find a
passage worded otherwise than the question, and are on by default (maintainer, 2026-12-12): a
trade glossary that adds the equivalents of an abbreviation or a term (no model call), and the
reformulation of a question into a few variants by the deployment's model (the question goes to
the provider). A third, questions written by the model for each passage at indexing, is off. A
deployment administrator switches each on the screen *Search settings*; the measurement behind
these defaults is in [docs/MEASUREMENT-v3.md](docs/MEASUREMENT-v3.md).

### Hybrid search with Qdrant (optional)

Step 28 adds an optional second index: Qdrant,
fed with vectors computed on this machine by a pinned multilingual model
(`Xenova/multilingual-e5-small`, run by ONNX Runtime on the CPU; no fragment text leaves the
machine). With `SEARCH_MODE=hybrid`, full-text and vector hits are merged by reciprocal rank
fusion under the same cap of 8 candidates. Qdrant is never a security boundary: it returns
fragment ids only, and each one is read back from Postgres under row-level security. The index is
derived and can be dropped at any time; while it is down or misses fragments of a project, the
search falls back to full text and the review screen says so.

```bash
pnpm search:setup     # Qdrant release and model files, checked against src/lib/search/pins.json
pnpm search:qdrant    # runs Qdrant in the foreground on 127.0.0.1:6333, telemetry off
pnpm search:reindex   # rebuilds the index from every fragment in Postgres
pnpm search:status    # pinned and running versions, model digest, points against fragments
```

`pnpm search:setup` downloads from GitHub (Qdrant) and Hugging Face (model); afterwards nothing is
downloaded at run time. Qdrant must listen on a loopback address of the machine that runs the
server (`QDRANT_URL`, default `http://127.0.0.1:6333`); any other address is refused. On a machine
shared by several accounts, set `QDRANT_API_KEY` for both `pnpm search:qdrant` and the server: any
local account can otherwise read the vectors of every project. Its storage, `.local/qdrant/`, is
readable by the running account only. `pnpm test` needs Qdrant running (`pnpm search:qdrant`).
Hybrid is off by default: on the real contract set it found the pinned page for 171 of 201 remarks against 174
for full text ([docs/MEASUREMENT-v2.md](docs/MEASUREMENT-v2.md)).

### LLM provider

The assessment makes one bounded call per comment to Claude, through `src/lib/llm.ts`. Put the
key and the model id in `.env.local` (git-ignored); both are required, the model never comes
from the code:

```bash
ANTHROPIC_API_KEY=...
LLM_MODEL=<model id>
# optional
LLM_EFFORT=medium      # low | medium | high
```

An Anthropic-compatible gateway can stand in for the direct API: set its base URL and key
instead of `ANTHROPIC_API_KEY` (the key is sent as a bearer token). The gateway then receives the
same excerpts; check its retention terms, and that its terms of use allow this kind of
application, first.

```bash
LLM_BASE_URL=https://llm-gateway.example.org/anthropic
LLM_API_KEY=...
LLM_MODEL=<model id>
```

An OpenAI-compatible chat-completions endpoint is also supported, for example OpenRouter or a
model served on your own network. `LLM_API=openai` selects it and the three other variables are
then required. The provider receives the same excerpts, so its region and retention terms must
be acceptable for the documents.

```bash
LLM_API=openai
LLM_BASE_URL=https://llm-gateway.example.org/v1
LLM_API_KEY=...
LLM_MODEL=<model id>
```

On this path the reasoning effort can differ per task: `LLM_EFFORT` (`none`, `low`, `medium`,
`high`) sets every task, `LLM_EFFORT_ASSESSMENT`, `LLM_EFFORT_REQUIREMENT`,
`LLM_EFFORT_CLASSIFICATION`, `LLM_EFFORT_DATASHEET`, `LLM_EFFORT_INVENTORY` (calculation notes,
R19), `LLM_EFFORT_INTERFACE`, `LLM_EFFORT_ASSISTANT`, `LLM_EFFORT_SORT` (sort of returned
remarks), `LLM_EFFORT_OFFER_ITEM` (offer assumptions of the tender file, R90),
`LLM_EFFORT_REVERSE_QUESTION` (questions per passage, R116), `LLM_EFFORT_REFORMULATION` (R117)
and `LLM_EFFORT_SITE_DECISION` (site meeting decisions, R141)
one task; unset, the provider's default applies. The model bench
([evals/MODELS.md](evals/MODELS.md), `pnpm bench:models`) recommends, through OpenRouter:

```bash
LLM_API=openai
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_API_KEY=...
LLM_MODEL=deepseek/deepseek-v4.1-flash
LLM_EFFORT_CLASSIFICATION=none
LLM_EFFORT_REQUIREMENT=none
LLM_EFFORT_ASSESSMENT=high
```

A deployment administrator can instead choose the provider in the tool, under "Model settings"
(`/settings/model`): an OpenAI-compatible base URL (a hosted provider, or Ollama, vLLM or LM Studio
on your own network), a key, a model per task, an optional monthly cap on calls, a connection test
and the calls of the month. Saved settings take precedence over the variables above, which apply
again when none is saved or after "Use the environment variables"; `LLM_PROVIDER=simulated` takes
precedence over both. With OpenRouter, every request asks for providers with zero data retention
that do not collect data, and fails if none serves the model. After a change of provider or model,
run `pnpm eval` before use: providers differ on structured output and JSON mode.

The key is encrypted (AES-256-GCM) with `LLM_SETTINGS_KEY`, 32 random bytes in base64 in the
server's environment (`openssl rand -base64 32`); without it the screen refuses to store a key.
The first account of a new server is its deployment administrator (`docs/DEPLOY.md`, "The first
account"); any other is named by the database owner only, in SQL (the server's service-role key
cannot do it); the statement is at the top of
`supabase/migrations/20261204130000_model_settings.sql`.

Without a provider the assessment does not run: the review screen shows an alert, and `pnpm eval`
without a proposals file exits with code 2. For a demonstration or a test, `LLM_PROVIDER=simulated`
selects a deterministic stand-in; its proposals measure the pipeline, they are not assessments.
`pnpm e2e` sets it for the server it starts. Only the comment and the candidate specification
fragments are sent to the provider.

Each assessment calls the model once. `ASSESSMENT_RUNS` (1 to 5) calls it that many times and keeps
an axis only when every run agrees; it multiplies the cost and, on the measured sample, left fewer
comments determined (see `docs/MEASUREMENT-v1.md`).

The interface is available in English and French. A source document may be French or English:
its language is detected at import, a person can correct it, and search reads it with that
language's full-text configuration.

## Run it on a shared server

A team can share one Linux server over HTTPS. On a server with Docker Engine 28.0 or later, one
command installs
everything, the rule engine, Lean and Qdrant included, each at its pinned version, and can load a
fabricated demonstration project:

```bash
sudo git clone https://github.com/<owner>/axiomrivet.git /opt/axiomrivet/app
sudo /opt/axiomrivet/app/deploy/install.sh --demo
```

The install ends with a one-time link: the first account, created there, administers the server.

[docs/DEPLOY.md](docs/DEPLOY.md) is the operator's guide, with each choice that belongs to the
organisation deploying it; [docs/RELEASING.md](docs/RELEASING.md) says how releases are cut and
installed.

## Status

Research preview, built in the order of [docs/ROADMAP.md](docs/ROADMAP.md); the state of each
step is in [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md). Scope and acceptance criteria:
[docs/PRD.md](docs/PRD.md). The latest published release is 1.15.5
([notes](docs/releases/1.15.5.md), after [1.15.4](docs/releases/1.15.4.md),
[1.15.3](docs/releases/1.15.3.md),
[1.15.2](docs/releases/1.15.2.md), [1.15.1](docs/releases/1.15.1.md) and
[1.15.0](docs/releases/1.15.0.md)). Version 1.15 brings the simple interface and its guided tours,
three roles and a reader in place of seven profiles, the documents a design office adds and reads
on arrival (R143) and the passages proposed for a design office deliverable (R142); 1.15.2 also
hardens imports, sign-in, the database's write rules and the sandbox after a review of the whole
code. Earlier versions are described in their notes, from [1.14.0](docs/releases/1.14.0.md) back. The project's public
site, [axiomrivet.trium-tech.com](https://axiomrivet.trium-tech.com), presents the tool, its
documentation and the API reference, and is the update channel servers read
([site/README.md](site/README.md)).

What is not established yet, stated plainly:

- **Time saved.** The measurement on a real closed project (M0, R5 of the roadmap) has not been
  done. No figure in this repository shows that the tool saves time on a real review cycle.
- **Rules.** No rule has been validated by a practitioner. Every rule result is labelled "not
  validated, indicative result", with a feedback button; only a person's recorded review moves a
  rule to `validated`. A fire safety rule (smoke control first) that is not validated shows
  possible gaps only, never a result that finds none.
- **Measurements on real documents** so far are the counts and ratios of
  [docs/MEASUREMENT-v0.md](docs/MEASUREMENT-v0.md), [docs/MEASUREMENT-v1.md](docs/MEASUREMENT-v1.md)
  and [docs/MEASUREMENT-v2.md](docs/MEASUREMENT-v2.md), with their limits.
- **Later steps** are described in [docs/MEASUREMENT-v3.md](docs/MEASUREMENT-v3.md), from the
  contract baseline to the search options, bulk upload and classification, on fabricated
  documents; each measurement that needs real documents is marked pending.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Never attach a real document to an issue or a pull
request. Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains.

## Licence

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party code copied into
the repository is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md); the licences of the
dependencies are in [docs/LICENCES.md](docs/LICENCES.md).
