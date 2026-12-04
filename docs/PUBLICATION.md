# Publishing the repository

How this private repository becomes a public one, at the milestone "Publication" of
[ROADMAP.md](ROADMAP.md), after 1.2. Status: **prepared, not run.** Nothing here is done before
the maintainer's explicit OK for that step; only the maintainer creates the public repository,
changes a visibility or pushes to it ([CLAUDE.md](../CLAUDE.md), "Open source").

The current repository is never rewritten nor made public. Its history is cleaned in a separate
copy, which is pushed into a **new** public repository (maintainer, 2026-12-04).

## 1. Conditions

ROADMAP.md lists the conditions of publication. Their state is kept here, from what was
recorded, never from what is expected.

| Condition | Source | State |
|---|---|---|
| Steps R1 to R48 built and their "Done when" shown | ROADMAP.md, releases up to 1.2 | In progress: [BUILD-STATUS.md](BUILD-STATUS.md) |
| M0, measurement on a real closed project, done and its result stated in the release notes | ROADMAP.md, R5 | **Not done.** The maintainer waived M0 for the build to 1.2 (2026-12-04). ROADMAP.md still lists it as a condition of publication: whether the waiver also covers publication is the maintainer's decision, to be written into ROADMAP.md. In either case the release notes say it was not done and give no figure |
| User test of R32 on real cycles | ROADMAP.md, R32 | Not done |
| Licence report current, every flagged licence resolved | ROADMAP.md, R4 | One package open (section 4) |
| Publishable check passing on every commit of the cleaned history, deny-list included | ROADMAP.md, R4 gate | Not run. The deny-list `corpus/.denylist` had not been created on the maintainer's machine as of 2026-12-04; without it, the real-term check is skipped, so it is written first |
| "Research preview" in the README, in the application on every screen (from the catalogs, every locale) and in the release notes | ROADMAP.md, "Publication" | README: done. Application: not built (no step names it; a footer string in `src/i18n/` and one layout change). Release notes: template in section 5 |
| Cleaned history in a new public repository | ROADMAP.md, "Publication" | Procedure in section 3 |

## 2. What is never published

These stay on the maintainer's machine and in deployments, whatever the history contains:

- the local-only folders refused by `scripts/check-publishable.ts`: `corpus/` (with its
  `.denylist`), `evals/reference/`, `docs/reference/`, `.local/`, `.impeccable/`, and every
  `.env*` file; `standards/`, ignored by git;
- the mailmap and the list of replaced blobs used in section 3: they hold the addresses and
  wordings they remove;
- any deployment data: database dumps and backups, Qdrant storage, the audit anchor file
  (`~/.axiomrivet/audit-anchors.jsonl`), feedback and audit samples, logs;
- branches other than `main` and the release tags: working branches (`claude/*`, `feat/*`) and
  pull request refs stay in this repository.

## 3. Cleaning the history

Run on the maintainer's machine, on the day, from a fresh mirror; never from a working clone,
and never against this repository's remote.

1. **Freeze.** Note the commit of `main` to publish and its release tag (1.2).
2. **Mirror.** `git clone --mirror <this repository> axiomrivet-public.git`, in a folder outside
   any synchronised drive.
3. **Keep only what is published.** Delete every ref except `refs/heads/main` and the release
   tags (`git for-each-ref --format='%(refname)'`, then `git update-ref -d`), which also drops
   `refs/pull/*`.
4. **List the identities.** `git log --all --format='%an <%ae>%n%cn <%ce>' | sort -u`. Every
   address that is not a GitHub no-reply address goes into a mailmap, kept outside the mirror,
   that maps it to the maintainer's no-reply identity (or, for another contributor, to their
   own no-reply address, with their agreement).
5. **Rewrite.** `git filter-repo --mailmap <mailmap outside the mirror>`, plus a
   `--blob-callback` that replaces each blob the maintainer lists (an earlier wording that a
   later commit neutralised) by its neutral version. The rewrite was rehearsed on a mirror on
   2026-12-04 and pushed nowhere; it is run again from a fresh mirror on the day, because the
   history has grown since.
6. **Check the result**, and stop at the first failure:
   - step 4 run again prints only no-reply addresses;
   - no old address and no replaced wording in any commit:
     `git log --all -p | grep -i -F -f <file of the old addresses and wordings>` prints nothing;
   - the publishable check on every commit, deny-list included: for each commit of
     `git rev-list --all`, a detached worktree, then the current `scripts/check-publishable.ts`
     (copied outside the mirror) run in it with `AXIOMRIVET_DENYLIST` set; and every commit
     message checked with its `--message` mode. Commits older than the manifest
     `tests/fixtures/fabricated.sha256` fail its check 2 by construction: compare each binary
     file they hold with today's manifest instead;
   - a secret scan of the whole history with a tool that runs offline (for example
     `gitleaks detect` on the mirror), every hit reviewed;
   - the tree of `main` identical to the frozen commit except the replaced blobs:
     `git diff --stat <frozen commit> main`, run in a clone that has both.
7. **Hand over.** The maintainer creates the new, empty public repository (section 6) and pushes
   `main` and the tags from the mirror. Nobody pushes the rewritten history anywhere else.

## 4. Licences

- Regenerate the report on the day: `node scripts/licence-report.ts`, then commit
  `docs/LICENCES.md`. It exits with an error while a flagged licence has no recorded
  resolution.
- **Open: `buffers` 0.1.1.** Its package states no licence, and its tarball holds no licence
  file (checked 2026-12-04), so no licence is granted. It comes through
  `exceljs` 4.4.0 → `unzipper` 0.10 → `binary` 0.3 → `buffers`. `unzipper` 0.11 and later no
  longer depend on `binary`, and the latest prerelease of `exceljs` already requires
  `unzipper` 0.11. Proposed remedy, to build and test as a code change: a `pnpm` override that
  resolves `exceljs`'s `unzipper` to 0.11, then the whole test suite, the spreadsheet import and
  export tests first.
- **Redistribution.** The repository redistributes no dependency today: they are installed by the
  package manager, which several resolutions of `docs/LICENCES.md` rely on. Ready images or a
  bundled build (R33) would redistribute them. Before such a release ships: `buffers` resolved;
  the notices of the bundled MIT, BSD, ISC and Apache-2.0 packages, the OFL text of the font
  and the LGPL-3.0 terms of the prebuilt `libvips` shipped with the image.
- Code copied or generated from another project is listed in
  [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md).

## 5. Release notes of the first public release

A template; every bracket is filled from a recorded result, or the line says "not done".

```markdown
# AxiomRivet <version>: research preview

**Research preview.** AxiomRivet flags gaps and proposes replies; it certifies nothing, and a
person decides every line.

## What has been measured, and what has not
- Time saved on a real review cycle: <result of M0 and its date, or "not measured: the
  measurement on a real closed project (M0) was not done">.
- User test with site users: <result and date, or "not done">.
- Rules: <number> rules, of which <number> validated by a practitioner. Every other rule result
  is labelled "not validated, indicative result". A fire safety rule that is not validated
  shows possible gaps only.
- Benches on fabricated data: <figures of the latest `pnpm eval` and assistant bench, with
  their dates>.

## What it needs
<one paragraph: Supabase, the rule engine, Lean, Qdrant and its model, an LLM provider the
organisation chooses; link to the installation and to docs/DEPLOY.md>

## Confidentiality
The tool runs on your machine or on a server your organisation controls. Client documents only
leave it towards the LLM provider your organisation configures. Texts of standards are imported
per deployment and never distributed with the tool.

## Upgrade
<migration notes from the previous release>
```

## 6. Settings of the new public repository

Done by the maintainer when creating it, before the first push:

- description ending with "(research preview)", and the licence detected as Apache-2.0;
- private vulnerability reporting enabled: [SECURITY.md](../SECURITY.md) relies on it;
- `main` protected: pull requests only, the `publishable` workflow required, no force-push;
- GitHub Actions with a read-only default token; Dependabot alerts on;
- no wiki; issues on, with the templates of `.github/ISSUE_TEMPLATE/` (blank issues off).
