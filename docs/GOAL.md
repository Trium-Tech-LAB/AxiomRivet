# Goal to launch with `/goal`

`/goal` keeps the session working until a condition is met: after each turn, a small model
re-reads the conversation and decides whether Claude must continue. It runs no command and reads
no file, so the condition below forces Claude to **display its proof in the conversation**.

The first goal covers v2, steps 20 to 27 of [PLAN-v2.md](PLAN-v2.md); the second, steps 28 to 30. The goals of v0 and v1 are in
the git history of this file.

## Before launching

1. Open the `AxiomRivet/` folder in Claude Code.
2. `node`, `pnpm`, the `supabase` CLI and `cargo` are installed. Lean is not: the session
   installs elan with Homebrew at step 22 and downloads the pinned toolchain.
3. Switch the session to automatic permission mode, otherwise it stops at every prompt.
4. Do not run `/clear` while it is working: that erases the goal.

## What this goal will not do

- It delivers the vertical slice of the reference report (its phase P1) on fabricated documents.
  It does not make the product fit for a real decision: phases P2 to P4 need a blind corpus,
  practitioners and an independent security review.
- The three rules are illustrations until a practitioner validates them.
- No real model call is needed: the model proposals of steps 20 and 23 are tested with the
  simulated and scripted models. The goal caps real calls at 200.
- No remote created, no visibility change, no cloud account touched, no `LICENSE` file.
- It is long. Splitting is safer: "20 to 22", then "23 to 25", then "26 to 27", one session
  each, removing the numbered criteria that belong to later steps.

## The text to paste

```text
/goal Steps 20 to 27 of docs/PLAN-v2.md are delivered in this repository, in line with CLAUDE.md and docs/PRD.md, and the proof is displayed in this conversation.

Method: go step by step in the order of the table in docs/PLAN-v2.md, following each step's prompt and "Done when", and the model split of CLAUDE.md (subagents implementer, verifier, expert). One branch per step, atomic commits, merged with --no-ff and pushed to `origin`.

The condition is met when your last message contains a table "Step | Criterion | Command run | Actual result" covering steps 20 to 27, and everything below is true and demonstrated by a command run in this session:
1. `pnpm check`, `pnpm test` (cargo tests included) and `pnpm e2e` exit 0, with no skipped test.
2. Engine: 2000 m3/h on 0.20 m2 against 3 m/s prints `satisfied` with value 25/9; 0.18 m2 prints `violated`; mixed units and a missing input print `not_verifiable`. Show the three outputs.
3. Lean: the pinned toolchain version is displayed; the first example is `proved`, the second `refuted`; a certificate altered by one unit is rejected; a planted `sorry` is detected; the axioms printed are within the allow-list; with `lean` removed from PATH the result is `proof_unavailable`, never `satisfied`.
4. The differential test engine against Lean passes on seeded random inputs, boundary included, and its count of cases is displayed.
5. Database tests prove, with error codes: a check refused on an unvalidated requirement or value; each refusal of the permission matrix; the checker of one revision being none of its authors and its approver not its checker (two persons, "Fewer roles" in ROADMAP.md); approval of a stale snapshot refused; no UPDATE or DELETE on results, transitions and audit rows.
6. A validated change of a requirement turns the dependent check to `to_revalidate`, and the state read as of the earlier approval date is unchanged (test shown).
7. Altering one audit row as service role makes `pnpm audit:verify` fail (show it, then restore).
8. The Playwright scenario of step 27 passes with three accounts, in English and French.
9. A test proves no screen, export or prompt contains a banned verdict word, and no result is aggregated into a statement on a document, a revision or a project.
10. The expert reviews of steps 20, 22 and 24 are listed point by point, each fixed or dismissed with its reason.
11. docs/MEASUREMENT-v2.md exists and lists what is not measured on real documents.
12. `rg -l '[àâçéèêëîïôùûœ]' src supabase tests evals engine lean -g '!src/i18n/fr.ts' -g '!tests/fixtures/**' -g '!evals/ANNOTATION.fr.md'` prints nothing, and `git status` is clean.

Constraints:
- Language: everything written to the repository is in English, even if you answer me in French. User-facing strings live only in src/i18n/.
- Scope: nothing from the exclusion list of CLAUDE.md, nothing beyond PLAN-v2 steps 20 to 27; its table of deviations is binding. Steps 28 to 30 are outside this goal. Three rules only. No LICENSE file.
- No Lean text and no rule ever comes from a model or a document. No `sorry`, no `admit`, no new axiom.
- Never read corpus/ or evals/reference/. Fabricated fixtures only. At most 200 real LLM calls; count and display them.
- Never reset the local database. Supabase local only, no cloud action, no new remote, no visibility change.
- Installing elan with Homebrew is allowed: say it when you do it. Run no remote script piped into a shell.
- Never turn a test green by weakening, skipping or deleting it. A failure is reported with its output. Do not invent a measure.
- Delegate verbose output to the verifier subagent.

Stopping without success: if a step is blocked by something only I can provide (a product decision the plan does not settle, a tool that cannot be installed), do not work around it: display the blocker, what is done, what remains, and declare the goal impossible as it stands. Also stop after 80 turns and display the same status.
```

## Second goal: Qdrant, shared server, second factor

One `/goal` holds 4 000 characters, so steps 28 to 30 have their own. Launch it in a new session
once the first one is met. A Qdrant binary or a container runtime is installed by the session if
missing. Step 29 needs a Linux server you provide, a VPS or a virtual machine, freshly installed
with nothing on it but the operating system, reachable over SSH from the Mac with a key, and with
no folder of the Mac mounted or synchronised on it (nothing under `corpus/` may reach it). Give
its address, distribution and architecture in the session; the other architecture stays
unverified. A domain name pointing to it is needed for a public TLS certificate; without one,
say which certificate the session should use.

```text
/goal Steps 28 to 30 of docs/PLAN-v2.md are delivered in this repository, in line with CLAUDE.md, and the proof is displayed in this conversation.

Method: go step by step in the order of docs/PLAN-v2.md, following each step's prompt and "Done when", and the model split of CLAUDE.md. One branch per step, atomic commits, merged with --no-ff and pushed to `origin`.

The condition is met when your last message contains a table "Step | Criterion | Command run | Actual result" covering steps 28 to 30, and everything below is true and demonstrated by a command run in this session:
1. `pnpm check`, `pnpm test` and `pnpm e2e` exit 0, with no skipped test, and the demonstrator of step 27 still passes locally.
2. Qdrant: its pinned version and the embedding model digest are displayed; a test proves a second user gets no hit from the first user's project through the vector search; rebuilding the index gives the same hits; with Qdrant stopped the search falls back to full text and says so.
3. The comparison full text against hybrid is displayed for both real projects, with numerators, denominators and intervals, made with 0 real model call, and the default search follows the rule of step 28.
4. Deployment, on the Linux server provided: pinned versions displayed; the demonstrator passes over HTTPS against it; a scan from the Mac finds only the documented ports; a network call from the engine or Lean is refused and a check refuses to run without the sandbox (tests); sign-up refused (test); Qdrant without its API key refused (test); a recomputed rewrite is caught by the off-server anchor; a restored backup passes `pnpm audit:verify`.
5. Second factor: an `aal1` session is refused on read and write by the database, with error codes (test); the demonstrator passes with three TOTP accounts, English and French; a disabled account is refused after refresh (test); a factor reset is in the audit chain (test).
6. The expert reviews of steps 28, 29 and 30 are listed point by point, each fixed or dismissed with its reason.
7. docs/DEPLOY.md exists and explains every operator choice of step 29; docs/MEASUREMENT-v2.md and README.md are updated with what is unverified.
8. `git status` is clean.

Constraints:
- Language: everything written to the repository is in English, even if you answer me in French.
- Scope: steps 28 to 30 only, nothing from the exclusion list of CLAUDE.md (no Keycloak, no desktop shell). No LICENSE file.
- Embeddings computed locally: no fragment text leaves the machine. Qdrant never exposed. No secret committed.
- Authorization stays in the database: no role or permission is read from a token. No test-mode bypass of the second factor.
- Fabricated data only on the server. Real sample: only through `pnpm measure` on the Mac, counts and ratios only, 0 real model call. Never print a file name, a remark or a passage.
- Never reset the local database. No cloud action, no new remote, no visibility change.
- Installing tools with Homebrew is allowed: say what you install. Run no remote script piped into a shell.
- Never turn a test green by weakening, skipping or deleting it. Do not invent a measure.

Stopping without success: if a step is blocked by something only I can provide (no server provided or reachable, a product decision), do not work around it: display the blocker, what is done, what remains, and declare the goal impossible as it stands. Also stop after 60 turns.
```

## During and after

- `/goal` alone shows the state (turns, tokens, last verdict). `/goal clear` stops it.
- At the end, re-read the proof table and run `pnpm check`, `pnpm test` and `pnpm dev` yourself
  before trusting the result: the evaluator judges what Claude wrote, not the repository.
- Then the human inputs listed at the end of PLAN-v2.
