# Releasing

How a release of [ROADMAP.md](ROADMAP.md) (0.5 to 1.2, then the trades) is cut, and how an
operator installs one. Set up by R33; a release ships only when its steps meet their "Done when"
criteria and its gate, if it has one, has run ([BUILD-STATUS.md](BUILD-STATUS.md)).

## Cutting a release

1. On the release's branch, once its pull request is ready: set `version` in `package.json` to
   the release (`1.0.0`), run `pnpm api:client` (the OpenAPI document carries the version),
   update [BUILD-STATUS.md](BUILD-STATUS.md), and write the notes below into
   `docs/releases/<version>.md`.
2. `pnpm check`, `pnpm test`, `pnpm e2e` and `pnpm eval` pass; the install is tried on a clean
   server (`deploy/install.sh --demo`, then `sudo axr selftest`), and the upgrade from the
   previous release on a copy of a server that runs it.
3. The pull request is merged into `main` with the maintainer's OK (`CLAUDE.md`).
4. The maintainer tags the merge commit with a signed tag, made with a key of
   `deploy/release-signers`: `git tag -s v1.0.0 -m "AxiomRivet 1.0.0"`, then pushes the tag and
   publishes the GitHub release of that tag with its notes (the project's site announces the
   latest release to the servers). A tag is never moved; a fix is a new release (`1.0.1`). A tag
   made on GitHub's release page is not signed, and every server's update agent refuses it.

The application shows its version and commit on the status page and in `sudo axr status`.

## Notes of a release

```markdown
# AxiomRivet <version> — research preview

<One paragraph: what a site can do now that it could not before.>

## What is new
- <Step R.. — what it gives the user, in the user's words>

## Limits
- Not measured on real projects unless stated: <M0 and the trade measurements, done or not, with
  their figures when done>.
- Rules not validated by a practitioner ship as "not validated, indicative result"; smoke control
  shows possible gaps only until a competent fire safety person validates it.
- <Every "Done when" item demonstrated on fabricated data only, or pending>

## Upgrade
- Back up (`sudo axr backup`), check out the tag, run `deploy/install.sh`, then `sudo axr selftest`.
- <Migrations that take long, settings to add to axiomrivet.conf or app.env, anything removed>

## Pins changed
- <Images, Lean, Qdrant, the model, Node.js, the Debian snapshot: old → new>
```

## Installing a release

```bash
sudo git clone https://github.com/<owner>/axiomrivet.git /opt/axiomrivet/app
sudo git -C /opt/axiomrivet/app checkout v1.0.0
sudo /opt/axiomrivet/app/deploy/install.sh
```

Then [DEPLOY.md](DEPLOY.md) from "Install" on. An upgrade checks out the new tag instead of
pulling `main`.
