# Goal to launch with `/goal`

`/goal` keeps the session working until a condition is met: after each turn, a small model
re-reads the conversation and decides whether Claude must continue. It runs no command and reads
no file, so the condition below forces Claude to **display its proof in the conversation**.

This goal covers v1, steps 10 to 16 of [PLAN-v1.md](PLAN-v1.md), and the machine part of step 19.
The v0 goal (steps 1 to 8) is in the git history of this file.

## Before launching

1. Open the `AxiomRivet/` folder in Claude Code.
2. Check that `node`, `pnpm` and the `supabase` CLI are installed. No Docker.
3. `.env.local` holds the provider accepted by the partner. Steps 11 and 16 make real calls on
   the real sample: the goal caps them, check your budget.
4. The real project must still be imported in the local database (it is, unless you reset it).
5. Switch the session to automatic permission mode, otherwise it stops at every prompt.
6. Do not run `/clear` while it is working: that erases the goal.

## What this goal will not do

- **Steps 17 and 18** (second language, equipment gap flags): blocked on a practitioner.
- **Your judgment**: 30 proposals, 30 thread links, the timing of one review cycle. Until then
  every quality figure is a proxy.
- No remote created, no visibility change, no cloud account touched, no `LICENSE` file.
- It is long. Splitting is safer: replace "10 to 16" with "10 to 11", then "12 to 14", then
  "15 to 16", one session each.

## The text to paste

```text
/goal Steps 10 to 16 of docs/PLAN-v1.md are delivered in this repository, in line with CLAUDE.md and docs/PRD.md, docs/MEASUREMENT-v1.md is written, and the proof is displayed in this conversation.

Method: go step by step in the order of the table in docs/PLAN-v1.md, following each step's prompt and "Done when", and the model split of CLAUDE.md (subagents implementer, verifier, expert). One branch per step, atomic commits, merged with --no-ff and pushed to `origin`.

The condition is met when your last message contains a table "Step | Criterion | Command run | Actual result" covering steps 10 to 16, and everything below is true and demonstrated by a command run in this session:
1. `pnpm check`, `pnpm test` and `pnpm e2e` exit 0, with no skipped test.
2. docs/reviews/test-audit-v0-outcome.md lists the 15 findings of the audit, each fixed or dismissed with its test name.
3. Setting the candidate cap of the search to 1 makes `pnpm test` or `pnpm eval` fail (show it, then restore).
4. `pnpm measure` exists, is tested on the fictional set, and its baseline on the real project is in docs/MEASUREMENT-v1.md with numerators, denominators, agreement over 3 runs and cost per comment.
5. Tests cover: a chain of three revisions imported with exact counts, an unmatched file listed, the expected thread links proposed and the decoys not linked, a reply attached to its remark, isolation between two users on the new tables.
6. `pnpm e2e` covers the journey import chain, confirm links, tracking screen, export, in English and French.
7. The OCR gate figure of step 15 is displayed. If it is under 50 %, steps 15 and 16 are marked "stopped at the gate" in the table and that counts as delivered.
8. If the gate passed: determined share, proxy, agreement and cost are shown before and after step 16.
9. The expert reviews of steps 12 and 15 are listed point by point, each fixed or dismissed with its reason.
10. `rg -l '[àâçéèêëîïôùûœ]' src supabase tests evals -g '!src/i18n/fr.ts' -g '!tests/fixtures/**' -g '!evals/ANNOTATION.fr.md'` prints nothing, and `git status` is clean.

Constraints:
- Language: everything written to the repository is in English, even if you answer me in French. User-facing strings live only in src/i18n/.
- Scope: nothing from the exclusion list of CLAUDE.md, nothing beyond PLAN-v1 steps 10 to 16. Steps 17 and 18 are outside the goal. No LICENSE file.
- Real sample: import and measure it only through the tool and `pnpm measure`. Never print, commit or copy a file name, a remark, a passage or a drawing excerpt. Tests use fabricated fixtures only.
- OCR runs on this machine, with no network. No vision or OCR service.
- Real LLM calls: at most 1500 in total for the whole goal. Count them and display the count. No call outside `pnpm measure` and the assessment.
- Never reset the local database. Supabase local only, no cloud action, no new remote, no visibility change.
- No verdict: none of the banned words of invariant 1, and never "closed" or "resolved" for a remark.
- Never turn a test green by weakening, skipping or deleting it. A failure is reported with its output. Do not invent a measure.
- Delegate verbose output to the verifier subagent.

Stopping without success: if a step is blocked by something only I can provide (a product decision the PRD does not settle, a missing tool, the call budget reached), do not work around it: display the blocker, what is done, what remains, and declare the goal impossible as it stands. Also stop after 60 turns and display the same status.
```

## During and after

- `/goal` alone shows the state (turns, tokens, last verdict). `/goal clear` stops it.
- At the end, re-read the proof table and run `pnpm check`, `pnpm test` and `pnpm dev` yourself
  before trusting the result: the evaluator judges what Claude wrote, not the repository.
- Then do your part of step 19: judge the samples and time one cycle.
