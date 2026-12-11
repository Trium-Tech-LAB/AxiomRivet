# Proposal: an API for language models in code mode (study, not approved)

Status: **proposal only, nothing here is approved or built.** It answers one question of the
maintainer (2026-12-11): can AxiomRivet be queried by an outside language model, as a kind of
retrieval-augmented generation (RAG), without an MCP server, in "code mode", and without
bypassing the analysis AxiomRivet already does? The steps at the end take the next free numbers
(R115 to R120); they enter `docs/ROADMAP.md` only once the maintainer approves them.

## 1. What "code mode" is (as of December 2026)

Several vendors converge on the same pattern: instead of calling tools one by one, each result
going back through the model's context, the model **writes a short program against a typed API**,
the program runs in a sandbox, and **only what the program returns reaches the model**.

| Source | What it is | Points that matter here |
| --- | --- | --- |
| Cloudflare, "Code Mode" (blog, 2025; `@cloudflare/codemode`, experimental) | Tools are turned into a TypeScript API; the model writes code that runs in an isolated Worker | A connector may wrap an MCP server, **an OpenAPI document** or plain functions: MCP is optional. No network from the sandbox by default; credentials stay outside the generated code |
| Anthropic, "Code execution with MCP" (engineering blog, 2025-11-04) | Tools presented as a tree of TypeScript files the agent reads on demand | Progressive disclosure (only the tools needed enter the context); intermediate data filtered in code; personal data may be replaced by placeholders before the model sees it; running generated code needs a real sandbox |
| Claude API, programmatic tool calling (`allowed_callers: ["code_execution_20260120"]`) | Claude writes Python in Anthropic's code execution container; each tool call pauses the code and the **client** executes the tool | Tool results go to the code, not to the context. Not eligible for zero data retention; container data kept up to 30 days |
| Claude Code, Code Mode (experimental, reported 2026-11; `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`) | One JavaScript script drives Claude Code's built-in tools (shell, files) | Runs in the developer's session, every call still under permissions and hooks; not available to zero-data-retention organisations |

**Consequence for AxiomRivet.** What every code-mode runtime needs is the same thing: a stable,
typed, documented HTTP API (an OpenAPI document and a small typed client). An MCP server is not
needed. AxiomRivet would not run the model's code itself; the caller's runtime does (section 9
explains why).

## 2. What intelligence AxiomRivet has today (inventory of `main` at 648eead)

**Model calls** (the single adapter `src/lib/llm.ts`, `LLM_TASKS`), each bounded, with output
validated by Zod, nothing written as validated without a person:

| Task | What the model proposes | Server-side guard after the model |
| --- | --- | --- |
| `assessment` | A remark's technical merit and contract status (two axes), a reply, cited passages | Each citation must be an exact substring of a fragment of the project, otherwise rejected |
| `requirement` | A requirement read from one specification fragment (step 20) | Same citation check; a person validates |
| `classification` | The kind of a contract piece at bulk intake (R8) | A person confirms |
| `inventory` | The items of a calculation note (R19) | A person confirms; checks are computed by the engine |
| `datasheet` | A datasheet set against a requirement (R22) | Cited; a person decides |
| `interface` | Interfaces between work packages (R38) | A person validates |
| `assistant` | The answer to a question on a project (R43) | Every sentence cited; uncited sentences removed; contradictions between pieces flagged; a question that asks for a verdict gets its sources and a fixed "no opinion" sentence, without any call |
| `sort` | The sort of review remarks | A person confirms |
| `offer_item` | Offer assumptions from the tender file (R90), behind a setting off by default | A person validates |

**Without a model:** full-text search per document language; the contract baseline in force at a
date and the precedence of pieces; a hybrid search with the Qdrant vector index, **off by default**
because step 28 did not measure it better than full text; the Rust rule engine and the Lean
checker on validated values (results with assurance level and validation status); counted
reconciliation of imports; the verdict-word guard.

**"Reverse questions" do not exist.** Nothing in the code rewrites a question, generates
alternative or hypothetical questions, or generates questions per fragment to improve the index.
The assistant runs **one** search with the question's own words, then at most one model call. If
"improving the data" meant the model proposals above (requirements, inventories, comparisons),
those exist; if it meant query rewriting, it is a new feature (section 4).

## 3. The principle: a high-level API, so the outside model orchestrates and AxiomRivet works

Two levels are possible:

- **Raw level** ("give me the passages containing X"): the outside model does all the reasoning
  itself; AxiomRivet's analysis, citation check and guards are bypassed.
- **High level** ("ask the project assistant", "assess this remark", "run this check"): the call
  goes through the same server code as the screen, with the same guards, and returns a result
  already worked, with its sources, its status and its labels.

The proposal exposes the high level first and keeps a search endpoint, because an orchestrator
needs to look things up. Even that search is AxiomRivet's own: the caller's rights, the baseline
in force at a date, the document's full-text configuration, hybrid mode when the deployment
turned it on.

## 4. Where query rewriting would belong

With code mode, the outside model can **itself** rephrase a question, run several searches and
merge them in its code: that is where "reverse questions" naturally live, at no cost to
AxiomRivet and without a new model call inside it. Adding rewriting inside AxiomRivet (several
searches per question, generated questions per fragment) would be a separate step, measured on
the R43 assistant bench before it is turned on, as the hybrid search was. It is not proposed here.

## 5. What this touches in the project's rules (decisions for the maintainer)

1. **Invariant 3** ("the LLM has no tool, no database access, no network access") stays true for
   AxiomRivet's own model. The outside model is a **client of a person**, like a browser: it acts
   with that person's rights and can do nothing the person could not do on a screen. Proposed
   wording to add: "An outside model reaching the API through a person's token is that person's
   client; it never writes a validated status, a decision or a sending."
2. **Confidentiality** ("no content is sent to any external service other than the configured LLM
   provider"): whatever the caller's code returns goes to the **caller's** model provider, which
   the deployment did not choose. Proposed: the API is a deployment setting, **off by default**,
   turned on by a server administrator; `docs/DEPLOY.md` says what leaves and the zero-retention
   facts of section 1. Code mode reduces what reaches the model (filtering in code), it does not
   guarantee it.
3. **Excluded "autonomous agents"**: AxiomRivet ships no agent; it exposes an API. To be confirmed
   by the maintainer, since the line is thin.
4. **Invariant 1 (no verdict)**: the API returns the same objects as the screens, with the same
   labels. A check result keeps its assurance level and validation status beside it; nothing is
   aggregated; field names and values carry no verdict word.
5. **Invariant 7 and injected instructions**: results carry document text, and a document can
   hold text written to steer a model. The API gives no way to validate, decide, send, delete,
   import or change rights, so a steered outside model can at most read what its person reads and
   ask for proposals. Every field holding source text is named as such (`source_text`).

## 6. Proposed surface, version 1

Every response item carries its `sources` (fragment id, document, article, page, exact passage),
its `status` (`proposed` or `validated`), the rule's `validation_status` and the
`not_validated_indicative` label key where the screen shows it, and `model` and
`prompt_version` when a model made it. Enums are the stored English identifiers.

**Read** (scope `read`, no model call):

| Endpoint | Server code reused |
| --- | --- |
| `GET /api/v1/projects` | projects the person reads |
| `GET /api/v1/projects/{id}/search?q=&phase=&piece_kind=&work_package=&on=` | `searchProjectWith` (R9, hybrid when on) |
| `GET /api/v1/fragments/{id}` | the source viewer's read (R8a) |
| `GET /api/v1/projects/{id}/remarks`, `GET /api/v1/remarks/{id}` | follow-up and chains: latest assessment, latest reply, thread, status |
| `GET /api/v1/projects/{id}/requirements` | `listRequirements` |
| `GET /api/v1/projects/{id}/checks` | `listChecks` |
| `GET /api/v1/projects/{id}/register` | register and steering counts |

**Analyse** (scope `analyse`; a call to the deployment's own model counts against the R1a cap
and is stored as on the screen):

| Endpoint | Server code reused |
| --- | --- |
| `POST /api/v1/projects/{id}/questions` | `askQuestion` (R43): cited sentences, removed sentences, contradictions, status |
| `POST /api/v1/remarks/{id}/assessments` | the assessment of step 6: two axes, checked citations |
| `POST /api/v1/checks/{id}/runs` | `runCheckFn`: engine and Lean, validated values only, no model |

**Not in version 1:** imports, validation and decisions, replies, sending, administration,
deletion, and the tender file (restricted by R86 and never a contract source; it can follow once
version 1 is measured).

## 7. Authentication and rights

- **Personal token** per account, created on the account screen after a recent sign-in (and the
  second factor when the deployment has it on), shown once, stored as a hash, with a recognisable
  prefix, scopes `read` and/or `analyse`, an optional list of projects, an expiry of at most 90
  days. Revoked by its owner or by a server administrator, who sees the list.
- **Rights unchanged.** The server turns a valid token into a short-lived session for that person
  (a JWT signed on the server, a few minutes long) and every read goes through it, so row-level
  security decides as on the screens: an external design office reads only its work packages and
  the technical pieces of its lots, trade access per account applies, the tender file stays
  restricted. The API layer never uses the service role, except where the screen already does
  (writing a check result).
- The token table and the minting of sessions are a trust boundary: `expert` review before merge
  (CLAUDE.md, cases 1 and 2).

## 8. Log and limits

- One row per call (token, person, endpoint, project, status, counts, duration), **never the
  content**. Creating and revoking a token go into the audit chain.
- Per token: a rate limit on reads, a daily cap on analysis calls on top of the deployment's
  model cap, a page size of at most 100 and a search limit of 50. Above it, `429` with
  `Retry-After`.

## 9. The client kit for code mode

- An **OpenAPI 3.1** document generated from the Zod schemas the server already uses, served at
  `/api/v1/openapi.json`.
- A small **typed TypeScript client** in the repository, and a short guide written for a model
  (what each endpoint does, what it never does, how to cite), with examples: the Claude API with
  programmatic tool calling, Claude Code in code mode, a Cloudflare Code Mode connector built from
  the OpenAPI document.
- **The code runs on the caller's side.** Running a model's code on the AxiomRivet server
  (bubblewrap is already there for Lean) would put untrusted code next to client documents; it is
  not proposed.

## 10. Steps proposed (version 1.11; 1.10 is the release under way)

| Step | Content | Size |
| --- | --- | --- |
| R115 | API switch for the deployment (off by default), personal tokens, session minting, `expert` review | M |
| R116 | Read endpoints of section 6, under the person's rights, with rights tests per role (external design office, trade access, tender file) | M |
| R117 | Analysis endpoints of section 6, counted against the model cap | S |
| R118 | OpenAPI document, typed client, guide for models, examples | S |
| R119 | Call log, limits, administrator screen of tokens and calls (i18n en and fr) | S |
| R120 | Measurement M-api on the fictional set: the R43 bench run through the API from a code-mode script gives the same citations as the screen; tokens returned to the model counted; a design office token reads nothing outside its lots; an injected instruction in a fabricated piece changes no state | S |

Estimate: about two weeks of a developer's work; at the pace of the previous versions, one to
two days of build plus the expert review and the measurement. Dependencies: R43 (assistant), R9
(search), R1a (model cap), the access model of 0.7.

## 11. Decisions owed by the maintainer

1. Approve the principle, and the wording added to invariant 3 (section 5).
2. The outside model's provider as a second destination of content: setting off by default,
   turned on by a server administrator. Agreed?
3. Version 1 limited to reading and asking for proposals (no validation, no sending). Agreed?
4. The tender file left out of version 1. Agreed?
5. Token lifetime of at most 90 days. Agreed?
