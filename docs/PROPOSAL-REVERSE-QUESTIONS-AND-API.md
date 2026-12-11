# Proposal: reverse questions in AxiomRivet's search, then an API for models in code mode (study)

Status: **approved by the maintainer on 2026-12-11 ("yes, and the code-mode API after"); the steps are specified in `docs/ROADMAP.md`, section "Reverse questions and the code-mode API", which wins over this study where they differ. Nothing is built.** It answers two requests of the
maintainer (2026-12-11):

1. Make AxiomRivet's own intelligence better at finding the right passages, with "reverse
   questions", **all of it done inside AxiomRivet** (part A, steps R115 to R118).
2. Let an outside language model query AxiomRivet as a kind of retrieval-augmented generation
   (RAG), in "code mode" rather than through an MCP server, without bypassing AxiomRivet's own
   analysis (part B, steps R119 to R124, which would then call the improved search).

The step numbers were the next free ones on 2026-12-11.

## 0. What exists today (inventory of `main` at 648eead)

**Model calls** (the single adapter `src/lib/llm.ts`, `LLM_TASKS`), each bounded, output
validated by Zod, nothing written as validated without a person: `assessment` (a remark's two
axes, a reply, citations), `requirement` (step 20), `classification` (R8), `inventory` (R19),
`datasheet` (R22), `interface` (R38), `assistant` (R43), `sort`, `offer_item` (R90).

**Retrieval** (no model): three full-text searches in Postgres, each in the document's language
configuration, under the caller's rights: the candidates of a remark's assessment
(`search_fragments`), the search screen (`search_project_fragments`, R9) and the assistant
(`assistant_search`, R43). A hybrid mode adds the Qdrant vector index; it is **off by default**
because step 28 did not measure it better on the real sample (MEASUREMENT-v2: 174 of 201 remarks
found their page with full text, 171 with hybrid, p = 0.887).

**No reverse question exists.** Nothing rewrites a question, generates variants, or generates
questions per passage. The assistant runs one search with the question's own words, then at most
one model call. The 27 remarks of the real sample whose page full text did not find (23 found by
neither arm) are the room part A aims at.

## Part A — reverse questions, inside AxiomRivet

### A1. What "reverse questions" means here

Two known techniques, complementary, both kept on AxiomRivet's server and model:

- **Questions written at indexing** (known as *doc2query* or *hypothetical questions*): when a
  document is imported, the deployment's model writes, for each passage, a few questions that the
  passage answers, in the words a site person would use ("quel débit pour les salles de
  classe ?" for a passage that says "renouvellement d'air hygiénique de 25 m³/h par occupant").
  A user's question is then matched against those questions as well as against the passage. It
  fixes the main weakness of full-text search: **the question and the passage do not use the same
  words** (abbreviations, synonyms, site wording against specification wording).
- **Reformulation at question time** (*multi-query*): the model rewrites the question into a few
  variants (expanded abbreviations, trade synonyms, the other language), each is searched, and the
  lists are merged by reciprocal rank fusion, the original question always included.

A third, cheaper arm is proposed for comparison: a **trade glossary** (CTA = centrale de
traitement d'air, DAS, VMC, UTA, CFO...) applied to the query without any model call, so the
measurement shows what the model adds over a plain dictionary. The maintainer may drop it.

### A2. What never changes

- **Citations stay on the passage.** A generated question only helps a passage be **found**; it
  is never cited, never shown as a source and never sent to the answer model as text. Invariant 2
  (a citation is an exact substring of a fragment) is untouched.
- **Rights and baseline unchanged.** Generated questions belong to their fragment and are read
  through it: same project, same row-level security, same contract baseline at a date, same
  filters. A design office never finds a passage it could not read.
- **No overwrite.** Questions are inserted rows tagged with the model and prompt version; a new
  prompt version adds a new set, the search reads the latest.
- **Documents are data** (invariant 7). A passage may hold text written to steer a model. The
  generation prompt treats it as content; a fragment gets at most 5 questions of at most 200
  characters, so a steered passage can at most rank itself higher on a few queries, and the
  answer still has to pass the citation check. An injected-passage test is part of the step.

### A3. What it costs

**At import (questions per passage).** The vector index measured at step 28 held 25 703 fragments.
Assuming about 250 tokens per passage, 10 passages per call and 5 short questions each, that is
about 7.5 million input tokens and 2 million output tokens. At the OpenRouter prices of the configured model (DeepSeek V4.1 Flash, 2026-12-11: from
about $0.02 to $0.30 per million input tokens and $0.20 to $2.40 per million output tokens
depending on the provider, which the zero-retention policy narrows), that is **about $1 to $7
once for the whole sample**, then in proportion for each new document. Reasoning effort off for
this task. The calls count against the deployment's model cap (R1a) and run in bounded batches
that can be resumed, as the baseline review does (R79).

**At question time (reformulation).** One extra call per question, about 700 tokens: well under
one cent each, plus one to three seconds of latency.

**Confidentiality.** Today the configured provider receives the passages a call needs (a remark's
candidates, a fragment proposed as a requirement). Questions at indexing send **every passage of
every imported document** to that same provider, once. No new destination, but a much larger
volume: it is a deployment setting, and `docs/DEPLOY.md` says so.

### A4. How it is measured before it is turned on

Defined before any run (`expert` review of the method, CLAUDE.md case 4):

- **Fictional set, regression.** The R43 assistant bench (128 questions): F1 (right answer, 63
  questions) must not fall, and **F2 ("not found" when nothing exists, 41 questions) must not
  fall**, because better recall can also make the assistant answer questions it should not. The
  remark assessment's fictional bench likewise.
- **Fictional set, vocabulary gap.** A new set of questions worded **without the words of their
  passage** (abbreviations, synonyms, site wording), written and frozen before any question is
  generated, ideally by a person rather than a model, since a model writing both the indexing
  questions and the test questions favours itself.
- **Real sample (maintainer's machine, counts only).** The step 28 comparison
  (`pnpm measure <project> --search-compare`), same metric and same test: remarks whose
  candidates hold the pinned page, paired, exact one-sided McNemar, pass at p <= 0.025, each arm
  against full text alone. This is a human gate: it needs the maintainer's corpus, machine and
  model credit, and is never recorded without the maintainer's own run.
- **Default.** Each arm becomes the default only if it passes on the real sample and nothing
  regresses on the fictional benches; otherwise it stays an option, off, as the hybrid search did.

### A5. Steps of part A

| Step | Content | Size |
| --- | --- | --- |
| R115 | Trade glossary applied to the query, no model (editable per deployment, generic terms only); the third arm of the measurement | S |
| R116 | Questions written at indexing: table of generated questions (insert-only, model and prompt version), resumable batch job counted against the model cap, used by the three searches (assessment, search screen, assistant) and by the vector index when hybrid is on; deployment setting; `expert` review of the schema and of the injection path | M to L |
| R117 | Reformulation at question time for the assistant and the search screen (variants stored with the exchange, original always searched); for the remark assessment only if R118 shows a gain | S to M |
| R118 | Measurement M-retrieval: method by `expert`, vocabulary-gap set, fictional runs, then the real-sample run on the maintainer's machine; decides the defaults | M |

Estimate for part A: about two to three days of build at the pace of the previous versions, plus
three `expert` reviews (schema, injection, method) and the maintainer's real-sample run.

## Part B — an API for an outside model in code mode (optional, after part A)

### B1. What "code mode" is (as of December 2026)

The model writes **a short program against a typed API**, the program runs in a sandbox, and
**only what the program returns reaches the model**.

| Source | Points that matter here |
| --- | --- |
| Cloudflare Code Mode (blog 2025; `@cloudflare/codemode`, experimental) | Tools turned into a TypeScript API; a connector may wrap **an OpenAPI document**, MCP is optional; sandbox without network by default |
| Anthropic, "Code execution with MCP" (engineering blog, 2025-11-04) | Tools as files read on demand; data filtered in code; personal data may be replaced by placeholders; generated code needs a real sandbox |
| Claude API, programmatic tool calling (`allowed_callers: ["code_execution_20260120"]`) | Claude writes Python in Anthropic's container, the **client** executes each tool; results go to the code, not the context; **not eligible for zero data retention**, container data kept up to 30 days |
| Claude Code, Code Mode (experimental, reported 2026-11) | One JavaScript script drives Claude Code's own tools; not available to zero-data-retention organisations |

What every runtime needs is a stable, typed, documented HTTP API (OpenAPI and a small typed
client). No MCP server.

### B2. Principle: a high-level API

The outside model orchestrates; AxiomRivet does the work. Endpoints go through the same server
code as the screens: "ask the project assistant" (with part A's reverse questions inside),
"assess this remark", "run this check" (engine and Lean), plus search and reads. Every result
comes back with its sources (fragment, document, article, page, exact passage), its status
(`proposed` or `validated`), the rule's validation status and the `not_validated_indicative`
label where the screen shows it. Nothing that validates, decides, sends, deletes, imports or
changes rights; the tender file left out of the first version.

### B3. Rights, log, limits

- **Personal token** per account (created after a recent sign-in, shown once, stored hashed,
  scopes `read` and `analyse`, optional project list, at most 90 days, revocable by its owner and
  by a server administrator). The server turns it into a short-lived session for that person, so
  row-level security decides as on the screens: a design office reads only its lots.
- One log row per call (token, person, endpoint, project, status, counts, duration), never the
  content; token creation and revocation in the audit chain; rate limits and a daily cap of
  analysis calls on top of the model cap.

### B4. What it touches in the project's rules

- **Invariant 3** stays true for AxiomRivet's model; the outside model is a person's client, like
  a browser, with that person's rights.
- **Confidentiality**: what the caller's code returns goes to the **caller's** model provider,
  which the deployment did not choose. Off by default, turned on by a server administrator,
  explained in `docs/DEPLOY.md`.
- **"Autonomous agents" exclusion**: AxiomRivet ships no agent, only an API; to be confirmed.
- **Injected instructions**: results carry document text; with no endpoint that changes state,
  a steered outside model can at most read what its person reads.

### B5. Steps of part B

| Step | Content | Size |
| --- | --- | --- |
| R119 | API switch (off by default), personal tokens, session minting, `expert` review | M |
| R120 | Read endpoints, rights tests per role | M |
| R121 | Analysis endpoints (assistant, assessment, check run), counted against the model cap | S |
| R122 | OpenAPI document, typed client, guide written for models, examples (Claude API, Claude Code, Cloudflare) | S |
| R123 | Call log, limits, administrator screen (en and fr) | S |
| R124 | Measurement M-api: the assistant bench through the API gives the same citations as the screen; a design office token reads nothing outside its lots; an injected passage changes no state | S |

The code always runs on the caller's side; running a model's code on the AxiomRivet server, next
to client documents, is not proposed.

## Decisions that were owed by the maintainer (answered 2026-12-11: parts A and B approved, B after A)

1. Part A: approve R115 to R118, and whether the trade glossary arm (R115) stays.
2. Part A: questions at indexing send every passage of every imported document to the configured
   provider once; a deployment setting, its default decided by R118. Agreed?
3. Part B: build it after part A, or drop it now that the intelligence stays inside AxiomRivet?
4. If part B: the five points of B2 to B4 (outside provider off by default, read and proposals
   only, tender file out, 90-day tokens, wording added to invariant 3).
