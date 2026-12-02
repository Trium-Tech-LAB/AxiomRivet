# Adversarial review of the drawing context — step 15

Review by the `expert` subagent of the local OCR (`src/lib/ocr/`), its table, its use in the
search and the prompt, the review screen and the gate, before merge. Verdict: no way found to turn
drawing words into an instruction or a citation; the proof of it was vacuous, and rendering had
no time or memory cap. Each point, its outcome and its test.

| # | Severity | Point | Outcome | Test |
|---|---|---|---|---|
| 1 | Blocking | The injection test never reached the model: the injected zone matched no fragment, the assertions were skipped. | **Fixed.** The test specification shares a word with the injected label; the test asserts one model call, the containment, and the reasons. A reply quoting the drawing words with a valid citation is refused (`unverifiedReference`): drawing words are not quotable. | `tests/db/drawing.test.ts` › "contains an instruction read on the drawing…", "refuses a reply that quotes the drawing words, even with a valid citation" |
| 2 | High | Rendering in the server process, with no time, memory or pixel cap: a heavy page stalled the event loop 12 s at 3 GB; a huge image or `/UserUnit` blew up the canvas. | **Fixed.** pdf.js renders in a child process (`render-worker.mjs`) killed after 20 s, heap capped, images over 50 Mpx skipped (`maxImageSize`), canvas sides over the largest zone refused. | `tests/unit/ocr-hostile.test.ts` (huge page unit, killed rendering with the parent's timer still ticking, oversized image) |
| 3 | Medium | An encrypted PDF with object streams made callout reading throw; the gate aborted. | **Fixed.** Callout reading falls back to the rectangle when pdf-lib cannot walk the file; the gate counts failures per zone instead of aborting. | "gives no callout line for a file it cannot walk, instead of failing" |
| 4 | Medium | A rectangle written right to left lost its callout line. | **Fixed.** Rectangles are normalised before matching. | "finds the callout line of an annotation whose rectangle is written right to left" |
| 5 | Medium | A first reading could never be replaced (missing language data, non-finite zone, later tuning). | **Fixed.** Readings are keyed by (comment, engine); the OCR refuses to run without the French and English data; non-finite coordinates give no zone; the database refuses non-finite zones. A cross-user test was added. Dismissed: an owner can insert a forged reading in their own project, which only misleads themselves. | "refuses coordinates that are not finite numbers"; "hides one user's drawing readings from another and refuses foreign writes" |
| 6 | Medium | The gate figure is not split by zone origin, its interval ignores clustering by sheet, it counts any confident word. | **Fixed in part.** The gate prints read counts per origin and the number of documents; `MEASUREMENT-v1.md` states the clustering and that words are not checked for meaning. A human check of 30 zones is listed as not done. | `pnpm measure --ocr-gate` output |
| 7 | Low-medium | The review screen showed the whole page: a 200 pt zone on a large sheet was a few pixels wide. | **Fixed.** The zone alone is rendered at the width available. | `tests/e2e/drawing.spec.ts` |
| 8 | Low | Search took up to 2000 characters of drawing words; Tesseract received the whole environment (keys included); an insert error could stop a run; U+0085 reached the database. | **Fixed.** Drawing words in the search are capped at 400 characters like the prompt; child processes get `PATH`, `TESSDATA_PREFIX` and `OMP_THREAD_LIMIT` only; a failed insert only loses the cache; control characters are removed. pdf-lib console output: not observed to carry content, dismissed. | `tests/db/drawing.test.ts` |

Also confirmed by the review: no network call during rendering; rotation and huge finite
rectangles handled; a missing Tesseract binary fails cleanly; update and delete refused; drawing
words stay on one line inside the nonce block, never in the system prompt; citations are checked
against fragments only; the gate prints counts only.
