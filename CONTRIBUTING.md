# Contributing to AxiomRivet

Thank you for helping. AxiomRivet is under the Apache License 2.0 (`LICENSE`); by contributing you
agree that your contribution is licensed under it (section 5 of the licence). It is a research
preview: its rules ship "not validated, indicative result" until a practitioner reviews them, and
its time saving on a real project has not been measured yet ([README.md](README.md), "Status").

## Before you start

- **Read the scope.** What is built, and in which order, is decided in
  [docs/ROADMAP.md](docs/ROADMAP.md); the "Scope" section of [CLAUDE.md](CLAUDE.md) lists what is
  excluded. A change outside them (another trade, a new rule, a new external service) starts as
  an issue, not as a pull request.
- **One change per pull request**, linked to its roadmap step or issue. Open it as a draft early
  if you want feedback.
- **Bugs and ideas** go into an issue, with its template. A wrong, missed or unclear result seen
  in a deployment goes to the feedback button of that result instead: it stays in the
  deployment's database, and no issue or commit quotes it.

## Build and test

Requirements and commands are in [README.md](README.md) and in the "Commands" section of
[CLAUDE.md](CLAUDE.md). The full test suite needs local Supabase (CLI, native runtime), Rust,
Lean 4 through elan, and Qdrant (`pnpm search:setup`, then `pnpm search:qdrant`); Tesseract is
needed to read the drawing around a remark. In short:

```bash
pnpm install          # also enables the git hooks of .githooks/
pnpm engine:build     # Rust rule engine
pnpm check            # confidentiality guard, Biome, TypeScript
pnpm test             # unit and database tests (local Supabase, Lean and Qdrant needed)
pnpm e2e              # end-to-end tests
pnpm eval             # evaluation bench, on the fictional set by default
```

A change is ready when `pnpm check` and `pnpm test` pass and the "Done when" criteria of the step
it belongs to are shown, not assumed (see "Definition of done" in CLAUDE.md). A failing test is
reported with its output; a test is never skipped, disabled or deleted to get a green run.

A maintainer can ask for an automated review of a pull request by commenting `/opencode` on it,
or `/opencode` followed by a question; on lines of the diff, a review comment that starts with
`/opencode` asks about those lines. The reviewer is read-only and its findings are advice for a
person to weigh, not a gate (`.github/workflows/opencode.yml`).

## Rules that every contribution follows

- **Language.** The repository is in English: code, identifiers, comments, commit messages,
  documentation, tests, prompts. The interface is localized: every user-facing string comes from
  the catalogs in `src/i18n/`, `en.ts` being the source of truth. Adding a language means adding
  one catalog file.
- **No compliance verdict.** The tool flags gaps and proposes replies; it certifies nothing. The
  banned verdict words of each locale appear in no text the tool produces (CLAUDE.md, invariant 1).
- **The model proposes, a person decides.** Nothing is marked validated without an explicit user
  action. Every proposal cites an exact passage of the project's documents.
- **Rules come from a plan step.** A rule is added only when a roadmap step names it, ships with
  the status `not_validated`, and never comes from a document or a model. Its thresholds come
  from the contract baseline or from standards a deployment imports, validated by a person,
  never from the code.
- **Dependencies.** A new dependency must have a licence compatible with Apache-2.0: run
  `node scripts/licence-report.ts` and commit the updated `docs/LICENCES.md`. Code copied or
  generated from another project is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
  No telemetry, analytics or call to an external service other than the configured LLM provider.
- **Commits.** Conventional Commits (`feat:`, `fix:`, `docs:`...), one logical change per commit.

## Confidentiality: never attach a real document

AxiomRivet works on contract documents and client remarks, which are usually confidential.

- Never put a real document, an excerpt, a screenshot, a remark, a file name, a project, client,
  company or person name from a real job into an issue, a pull request, a commit, a test or a
  fixture. Describe the problem with a fabricated example instead.
- Test fixtures are fabricated documents in `tests/fixtures/`, each listed with its SHA-256 in
  `tests/fixtures/fabricated.sha256`. Add a line only for a fixture you made yourself.
- No text of a regulation or a standard enters the repository, even as an excerpt or a
  paraphrase: fixtures use invented texts under invented references (`FAB-STD-...`).
- `node scripts/check-publishable.ts` guards this in `pnpm check`, the git hooks and CI. If you
  work on real documents of your own, keep a deny-list of their names and codes in
  `corpus/.denylist` (ignored by git, one term per line): the hooks then refuse any commit that
  contains one of them.

## Reporting a security problem

Do not open a public issue: see [SECURITY.md](SECURITY.md).
