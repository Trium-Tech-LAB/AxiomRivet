# Expert review — step 6, LLM assessment

Adversarial review of the assessment (citation check, injected instructions, verdict words,
human decisions, insert-only) by the `expert` subagent, before merge. Verdict: no path stores a
citation that is not an exact substring of a fragment of the same project; seven major findings
around that core. Each finding is listed with what was done.

| # | Severity | Finding | Outcome |
|---|---|---|---|
| 1 | Major | The SDK parser throws on truncated, refused or oversized output before `stop_reason` is checked; one bad answer aborts the whole run. | **Fixed.** `messages.create`, `stop_reason` first, then `JSON.parse` + `safeParse`; per-request 400/413 map to `LlmError` and the comment is stored undetermined (`modelError`); authentication, rate-limit and server errors stop the run. Tests with a stub client; a failing first comment does not block the next ones. |
| 2 | Major | Without a key, a simulated model silently stores fabricated `justified` / `in_scope` proposals. | **Fixed.** The simulated model runs only with `LLM_PROVIDER=simulated` (tests, E2E, demos); otherwise the assessment refuses with a localized "no provider" message. The review screen names the model. |
| 3 | Major | The reply text is not checked against the verified citations: invented article numbers or quotations pass. | **Fixed.** Every explicit article reference must belong to a cited fragment (or its parent/child article) or to the comment; every quoted span must be a substring of a cited passage or of the comment. Otherwise `unverifiedReference`, axes undetermined. |
| 4 | Major | A late LLM row can bury a human decision (check-then-act). | **Fixed in the database.** `record_assessment` locks the comment row and refuses an LLM row when the current one is human; the assessment maps it to `skippedHuman`. Test on the direct RPC. |
| 5 | Major | Verdict filter misses plurals, `conformance` forms, soft hyphens and zero-width characters, and rejects quoted source text. | **Fixed.** NFKC, `\p{Cf}` removed, optional plural, missing forms added; verified cited passages are removed from the reply before the check (invariant 1 exempts quoted source). Test table of variants. |
| 6 | Major | The review screen could validate comment N+1 with comment N's reply (stale draft, key auto-repeat). | **Fixed.** `event.repeat` ignored; the draft carries the id of the assessment it was built from and the action is refused on mismatch. |
| 7 | Major (method) | The injection tests prove containment, not resistance: a compromised model that flips the axes and cites a real sentence passes the guards. | **Fixed in part.** A test pins the residual risk: such an answer is stored as `proposed`, never `validated`, and the full comment text stays in front of the human. Section path and article are tested inside the data blocks. **Dismissed for now:** repeated runs of the injected fixtures against the real model — no API key in this environment; to run at step 9. |
| 8 | Minor | Input cost unbounded; the model is called without candidates; 200 sequential calls per click. | **Fixed.** No call without candidate (`noCandidate`); fragment and comment text capped at 4000 characters in the prompt; 20 comments per request, the screen loops with progress; `modelError` rows are retried by the next run. Concurrent runs from two tabs: **dismissed** (single local user in v0; the database lock of #4 still protects human decisions). |
| 9 | Minor | The model id had a default in code. | **Fixed.** `LLM_MODEL` is required with the key. |
| 10 | Minor | The database accepts a 1-character LLM citation, free text in `undetermined_reason`, a fragment on a non-specification document; `anon` holds EXECUTE through PUBLIC. | **Fixed** in a new migration: minimum passage length for LLM citations, format check on the reason, trigger on fragment document type, explicit revoke from PUBLIC and re-grant to `authenticated`. The screen no longer crashes on an unknown reason. |
| 11 | Minor | Two specifications make the reference ambiguous; multi-line cells misalign. | **Fixed.** Citations are numbered `[n]` in every export cell; the review screen names the specification file. |
| 12 | Minor | The PDF highlight can mark a short unrelated line. | **Fixed.** Only lines of at least 12 non-space characters are marked. |
| 13 | Minor | Failures of assess and decide are invisible. | **Fixed.** Localized error alert on both actions. |

Questions for the maintainer, not changed:

- A human decision may be determined without any citation (allowed today). The reviewer finds it
  acceptable as invariant 2 is worded (it speaks of proposals); consider stating it explicitly.
- When validating, correcting or rejecting, the human cannot remove a carried-over citation; a
  validated row may keep a reference the human disagreed with. Letting the human drop citations
  is a product change, not made here.
