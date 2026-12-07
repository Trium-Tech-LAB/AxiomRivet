# AxiomRivet

> **Research preview.** Not validated for production use. Every rule ships "not validated,
> indicative result" until a practitioner reviews it, a fire safety rule that is not validated
> shows possible gaps only, and the time the tool saves on a real project has not been measured
> (see [Status](#status)).

Response assistant for client review comments, for HVAC contractors and design offices.

From the technical specification of a work package (French *CCTP*) and the comments sent back by
the client (Excel review sheet, annotated PDFs, BCF 2.1 topics), AxiomRivet produces a pre-filled
response sheet. Each proposed reply cites the specification passages it relies on and flags
requests that may fall outside the contract. A human validates every line.

## What it is not

- It issues no compliance verdict and certifies nothing: it proposes, you decide.
- Its checks compare values a person validated with requirements a person validated; they do
  not replace the design office's calculations, and their results are never aggregated into a
  statement on a document or a project.
- It does not read BIM models, nor drawings beyond the text around a remark, and it sends
  nothing to the client.
- It runs on your machine, or on a server your organisation controls. Client documents only
  leave it towards the LLM provider that organisation configures.

## Run it locally

Requirements: Node.js, pnpm, and the Supabase CLI (v3 or later). No Docker: local Supabase uses
the CLI's native runtime. Reading the drawing around a remark needs a local Tesseract (5 or later)
with the French and English data, for example `brew install tesseract tesseract-lang`; it runs on
this machine with no network, and without it remarks are assessed without drawing context.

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
- **Roles and workflow**: seven project roles enforced by the database; producer, checker and
  approver of one revision are three different accounts; a stale snapshot cannot be approved; a
  blocking result needs a reasoned, signed derogation.
- **Change impact**: a validated change flags dependent checks `to_revalidate`; screens of
  requirements, checks and decisions can be read as of a date.
- **Audit**: a hash-chained, append-only trail written by the database; `pnpm audit:verify`
  recomputes it and checks it against anchors that `pnpm audit:anchor` writes outside the
  database (`~/.axiomrivet/audit-anchors.jsonl`; keep a copy where the database owner cannot
  edit it). The dashboard shows counts only, each opening its list.

What this demonstrates and what it does not: [docs/MEASUREMENT-v2.md](docs/MEASUREMENT-v2.md).

### Hybrid search with Qdrant (optional)

Candidates are found by Postgres full-text search. Step 28 adds an optional second index: Qdrant,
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
`LLM_EFFORT_CLASSIFICATION`, `LLM_EFFORT_INVENTORY` (calculation notes, R19) and `LLM_EFFORT_SORT` (sort of returned remarks) one task; unset, the provider's default applies. The model bench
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
Administrators are named by the database owner only, in SQL (the server's service-role key cannot
do it); the statement is at the top of `supabase/migrations/20261204130000_model_settings.sql`.

Without a provider the assessment does not run: the review screen shows an alert, and `pnpm eval`
without a proposals file exits with code 2. For a demonstration or a test, `LLM_PROVIDER=simulated`
selects a deterministic stand-in; its proposals measure the pipeline, they are not assessments.
`pnpm e2e` sets it for the server it starts. Only the comment and the candidate specification
fragments are sent to the provider.

Each assessment calls the model once. `ASSESSMENT_RUNS` (1 to 5) calls it that many times and keeps
an axis only when every run agrees; it multiplies the cost and, on the measured sample, left fewer
comments determined (see `docs/MEASUREMENT-v1.md`).

The interface is available in English and French. Source documents are French in this version.

## Run it on a shared server

A team can share one Linux server over HTTPS. On a server with Docker, one command installs
everything, the rule engine, Lean and Qdrant included, each at its pinned version, and can load a
fabricated demonstration project:

```bash
sudo git clone https://github.com/<owner>/axiomrivet.git /opt/axiomrivet/app
sudo /opt/axiomrivet/app/deploy/install.sh --demo
```

[docs/DEPLOY.md](docs/DEPLOY.md) is the operator's guide, with each choice that belongs to the
organisation deploying it; [docs/RELEASING.md](docs/RELEASING.md) says how releases are cut and
installed.

## Status

Research preview, built in the order of [docs/ROADMAP.md](docs/ROADMAP.md); the state of each
step is in [docs/BUILD-STATUS.md](docs/BUILD-STATUS.md). Scope and acceptance criteria:
[docs/PRD.md](docs/PRD.md).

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

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Never attach a real document to an issue or a pull
request. Report a vulnerability privately, as [SECURITY.md](SECURITY.md) explains.

## Licence

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party code copied into
the repository is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md); the licences of the
dependencies are in [docs/LICENCES.md](docs/LICENCES.md).
