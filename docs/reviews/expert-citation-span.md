# Expert review — citations located modulo line breaks

Adversarial review by the `expert` subagent, before merge, of `locatePassage`: a cited passage that
differs from its fragment only by whitespace or by a word split at a line end is replaced by the
fragment's own span. On real documents, about two thirds of the rejected citations had only that
difference. Verdict of the first version: blocking. The core guarantee held (only a substring of
the fragment is ever returned).

| # | Severity | Finding | Outcome |
|---|---|---|---|
| 1 | Major | The first version built one regular expression per passage; past about 600 characters V8 throws while compiling it, and the error aborts the whole assessment run. | **Fixed.** Linear scan, no regular expression, never throws. Test: a passage over 600 characters with one line break is located, a long paraphrase is not. |
| 2 | Major | Exponential backtracking on dash-ruled lines (`-?` overlapping a literal `-`). | **Fixed** by the linear scan. Test with a time bound on 200 dash-ruled lines. The function is only called for passages of at least `MIN_PASSAGE_CHARS`. |
| 3 | Minor | The reply checks compared quotes against the fragment's span, not the model's wording: a reply quoting its own passage became `unverifiedReference` or `verdictWord`. | **Fixed.** `decide` receives the model's wording of each located citation: reply quotes may come from it, and it is exempt from the verdict-word check like the passage itself, at whole-passage granularity. Tests at `decide` level. |
| 4 | Minor | A break without hyphen also glued digits and signs (`0,8\n5` read as `0,85`, `10-\n15` as `1015`, `-\n7` as `7`). | **Fixed.** A line-end break is crossed inside a word only between two letters (or after a letter and a hyphen). Tests for the four cases. **Residual, dismissed:** two words glued across a line with no hyphen (`non\nadmis` read as `nonadmis`) cannot be told apart from a split word; the stored text is still the fragment's own. |
| 5 | Minor, pre-existing | A project fragment never sent to the model was accepted as a citation. | **Fixed.** The fragments read for the check are restricted to the candidates sent. Database test. **Dismissed:** text beyond the prompt cap of a sent fragment is still accepted; it is the fragment's own text and the cap is a cost bound, not a trust boundary. |
| 6 | Tests | No long passage, no time bound, no quoting reply, no digits across a line, substring property on fixed inputs only. | **Fixed.** All added, plus a seeded random loop on the substring property. |

Not changed: soft hyphen, U+2010 and typographic apostrophes at a line end still fail closed;
their share is to be measured before handling them.
