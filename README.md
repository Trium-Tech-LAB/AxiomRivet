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
the CLI's native runtime.

```bash
pnpm install
supabase start --runtime native   # first time only; afterwards `pnpm dev` starts it
pnpm dev                          # http://localhost:3000
```

Other commands: `pnpm check`, `pnpm test`, `pnpm e2e`, `pnpm eval`. See [CLAUDE.md](CLAUDE.md).

### LLM provider

The assessment makes one bounded call per comment to Claude, through `src/lib/llm.ts`. Put the
key in `.env.local` (git-ignored):

```bash
ANTHROPIC_API_KEY=...
# optional
LLM_MODEL=claude-opus-5-5
LLM_EFFORT=medium      # low | medium | high
```

Without a key, or with `LLM_PROVIDER=simulated`, a deterministic stand-in answers instead: the
journey works, but its proposals are not assessments. Only the comment and the candidate
specification fragments are sent to the provider.

The interface is available in English and French. Source documents are French in this version.

## Status

Early development (v0). Scope and acceptance criteria: [docs/PRD.md](docs/PRD.md).

## Licence

Not chosen yet.
