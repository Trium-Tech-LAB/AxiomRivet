# Goal to launch with `/goal`

`/goal` keeps the session working until a condition is met: after each turn, a small model
re-reads the conversation and decides whether Claude must continue. It runs no command and reads
no file, so the condition below forces Claude to **display its proof in the conversation**.

## Before launching

1. Open the `AxiomRivet/` folder in Claude Code.
2. Check that Docker is running, and that `node`, `pnpm` and the `supabase` CLI are installed.
3. Optional but recommended: create `.env.local` with the LLM provider key. Without it, step 6
   is built and tested on simulated responses, with no real call.
4. Switch the session to automatic permission mode, otherwise it stops at every prompt.
5. Type `/goal` alone to check that the command exists in your version.
6. Do not run `/clear` while it is working: that erases the goal.

## What this goal will not do

- **Step 0** (real corpus, partner agreement, licence) and **step 9** (measurement
  on a real project): they depend on you. Everything is built on fabricated documents, so quality
  on real specifications stays unknown at the end.
- **Annotating the reference set** (end of step 5): human work.
- No remote created, no visibility change, no cloud account touched, no `LICENSE` file. It
  pushes only if you have already configured a private `origin`.

## The text to paste

```text
/goal Steps 1 to 8 of docs/PLAN.md are delivered in this repository, in line with CLAUDE.md and docs/PRD.md, and the proof is displayed in this conversation.

Method: go step by step in the order of the table in docs/PLAN.md, following each step's prompt and "Done when", and the model split of CLAUDE.md (subagents implementer, verifier, expert). Atomic commits after each unit of work, pushed to `origin` only if that remote already exists.

The condition is met when your last message contains a table "Step | Criterion | Command run | Actual result" covering steps 1 to 8, and everything below is true and demonstrated by a command run in this session:
1. `pnpm check` exits 0.
2. `pnpm test` exits 0 and includes: splitting of a PDF and of a .docx specification, isolation between two users, UPDATE and DELETE refused on assessment, exact reconciliation counts for xlsx, annotated PDF and BCF 2.1, refusal of a BCF 3.0 archive and of a path-traversal archive, and the adversarial cases of step 6 (instruction injected in a specification and in a comment, invented citation, fragment from another project).
3. `pnpm e2e` exits 0 on the journey import, assess, review, validate, export, keyboard navigation included, and on switching the interface between English and French.
4. `pnpm eval` prints the four PRD measures on the fictional reference set.
5. No banned verdict word (invariant 1 of CLAUDE.md) in any catalog, export label or prompt, and a test checks it.
6. Removing a key from src/i18n/fr.ts makes `pnpm check` fail (show it, then restore the file), and `rg -l '[àâçéèêëîïôùûœ]' src supabase tests -g '!src/i18n/fr.ts' -g '!tests/fixtures/**'` prints nothing.
7. The expert subagent's reviews at steps 2 and 6 are listed point by point, each marked fixed or dismissed with its reason.
8. `git status` is clean.

Constraints:
- Language: everything written to the repository is in English (code, comments, commit messages, docs, prompts), even if you answer me in French. User-facing strings live only in src/i18n/.
- Scope: nothing from the exclusion list of CLAUDE.md, no feature absent from the PRD, no LICENSE file. Step 9 and the human annotation of step 5 are outside the goal: do not start them.
- Never read corpus/ or evals/reference/. All test data is fabricated in tests/fixtures/.
- Supabase local only. No `supabase link`, no action on a cloud account. Never create a git remote or change the repository's visibility.
- LLM key: if none is present in .env.local, build step 6 with simulated responses and write "real assessment not run" in the table. Do not invent a measure.
- Never turn a test green by weakening, skipping or deleting it. A failure is reported with its output.
- Delegate verbose output to the verifier subagent to keep the context short.

Stopping without success: if a step is blocked by something only I can provide (Docker stopped, missing tool, product decision the PRD does not settle), do not work around it: display the blocker, what is done, what remains, and declare the goal impossible as it stands. Also stop after 40 turns and display the same status.
```

## During and after

- `/goal` alone shows the state (turns, tokens, last verdict). `/goal clear` stops it.
- At the end, re-read the proof table and run `pnpm check`, `pnpm test` and `pnpm dev` yourself
  before trusting the result: the evaluator judges what Claude wrote, not the repository.
- If the session grows very long, you can split the goal in two: replace "1 to 8" with "1 to 4",
  then start a new session with "5 to 8".
