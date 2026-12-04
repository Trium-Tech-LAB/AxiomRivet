# Contributing to AxiomRivet

Thank you for helping. AxiomRivet is under the Apache License 2.0 (`LICENSE`); by contributing you
agree that your contribution is licensed under it.

## Build and test

Requirements and commands are in [README.md](README.md) and in the "Commands" section of
[CLAUDE.md](CLAUDE.md). In short:

```bash
pnpm install          # also enables the git hooks of .githooks/
pnpm engine:build     # Rust rule engine
pnpm check            # confidentiality guard, Biome, TypeScript
pnpm test             # unit and database tests (local Supabase, Lean and Qdrant needed)
pnpm e2e              # end-to-end tests
```

A change is ready when `pnpm check` and `pnpm test` pass and the "Done when" criteria of the step
it belongs to are shown, not assumed (see "Definition of done" in CLAUDE.md).

## Rules that every contribution follows

- **Language.** The repository is in English: code, identifiers, comments, commit messages,
  documentation, tests, prompts. The interface is localized: every user-facing string comes from
  the catalogs in `src/i18n/`, `en.ts` being the source of truth.
- **No compliance verdict.** The tool flags gaps and proposes replies; it certifies nothing. The
  banned verdict words of each locale appear in no text the tool produces (CLAUDE.md, invariant 1).
- **The model proposes, a person decides.** Nothing is marked validated without an explicit user
  action. Every proposal cites an exact passage of the project's documents.
- **Commits.** Conventional Commits (`feat:`, `fix:`, `docs:`...), one logical change per commit.

## Confidentiality: never attach a real document

AxiomRivet works on contract documents and client remarks, which are usually confidential.

- Never put a real document, an excerpt, a screenshot, a remark, a file name, a project, client,
  company or person name from a real job into an issue, a pull request, a commit, a test or a
  fixture. Describe the problem with a fabricated example instead.
- Test fixtures are fabricated documents in `tests/fixtures/`, each listed with its SHA-256 in
  `tests/fixtures/fabricated.sha256`.
- No text of a regulation or a standard enters the repository, even as an excerpt or a
  paraphrase: fixtures use invented texts under invented references (`FAB-STD-...`).
- `node scripts/check-publishable.ts` guards this in `pnpm check`, the git hooks and CI.

## Reporting a security problem

Do not open a public issue: see [SECURITY.md](SECURITY.md).
