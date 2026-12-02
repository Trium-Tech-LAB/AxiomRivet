# AxiomRivet

Response assistant for client review comments, for HVAC contractors and design offices.

From the technical specification of a work package (French *CCTP*) and the comments sent back by
the client (Excel review sheet, annotated PDFs, BCF 2.1 topics), AxiomRivet produces a pre-filled
response sheet. Each proposed reply cites the specification passages it relies on and flags
requests that may fall outside the contract. A human validates every line.

## What it is not

- It issues no compliance verdict and certifies nothing: it proposes, you decide.
- It does not read drawings or BIM models, run calculations, or send anything to the client.
- It runs on your machine. Client documents only leave it towards the configured LLM provider.

## Run it locally

Requirements: Node.js, pnpm, and the Supabase CLI (v3 or later). No Docker: local Supabase uses
the CLI's native runtime. Reading the drawing around a remark needs a local Tesseract (5 or later)
with the French and English data, for example `brew install tesseract tesseract-lang`; it runs on
this machine with no network, and without it remarks are assessed without drawing context.

```bash
pnpm install
supabase start --runtime native   # first time only; afterwards `pnpm dev` starts it
pnpm dev                          # http://localhost:3000
```

Other commands: `pnpm check`, `pnpm test`, `pnpm e2e`, `pnpm eval`. See [CLAUDE.md](CLAUDE.md).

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

An Anthropic-compatible gateway can stand in for the direct API, for example OpenCode Go, which
serves Claude models: set its base URL and key instead of `ANTHROPIC_API_KEY` (the key is sent as
a bearer token). The gateway then receives the same excerpts; check its retention terms first.

```bash
LLM_BASE_URL=https://opencode.ai/inference/go/anthropic
LLM_API_KEY=...
LLM_MODEL=claude-haiku-5-5
```

An OpenAI-compatible chat-completions endpoint is also supported, for example DeepSeek V4.1 Flash
on OpenCode Go. `LLM_API=openai` selects it and the three other variables are then required. The
provider receives the same excerpts, so its region and retention terms must be acceptable for
the documents.

```bash
LLM_API=openai
LLM_BASE_URL=https://opencode.ai/inference/go/openai/v1
LLM_API_KEY=...
LLM_MODEL=deepseek-v4.1-flash
```

Without them the assessment does not run: the review screen shows an alert, and `pnpm eval`
without a proposals file exits with code 2. For a demonstration or a test, `LLM_PROVIDER=simulated`
selects a deterministic stand-in; its proposals measure the pipeline, they are not assessments.
`pnpm e2e` sets it for the server it starts. Only the comment and the candidate specification
fragments are sent to the provider.

Each assessment calls the model once. `ASSESSMENT_RUNS` (1 to 5) calls it that many times and keeps
an axis only when every run agrees; it multiplies the cost and, on the measured sample, left fewer
comments determined (see `docs/MEASUREMENT-v1.md`).

The interface is available in English and French. Source documents are French in this version.

## Status

Early development (v0). Scope and acceptance criteria: [docs/PRD.md](docs/PRD.md).

## Licence

Not chosen yet.
