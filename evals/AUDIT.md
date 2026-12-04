# Sampled audit of results (R5b)

**Status: proposed defaults, to be confirmed by the `expert` subagent before the first audit**
(`CLAUDE.md`, model split, case 4; `docs/ROADMAP.md`, R5b). Nothing below is a validated method
yet; change the defaults here and in `public.create_sampled_audit` together.

## What is drawn

A campaign covers one project and one period `[start, end)`; an end in the future is cut at the
time of the draw. Its population is every result created in the period by an **enabled** version
of a rule or feature (`validation_subject.enabled`), from `public.audit_population`:

| Result | Subject | Stratum |
|---|---|---|
| Check result | its rule version | `finding`: violated or possible gap; `no_gap`: satisfied, or not shown under the fire safety exception; `other`: not verifiable |
| Assessment proposal (model) | `assessment`, prompt version | `finding`: possibly outside the contract or open to interpretation; `no_gap`: in the contract; `other`: undetermined |
| Requirement proposal (model) | `requirement_proposal`, prompt version | `finding` |
| Assistant answer (R43, not built) | the assistant | `not_found` for "not found" answers |

Human decisions (validated assessments, a `not_applicable` decision) are not results of a rule or
feature and are not drawn.

## Default sample sizes, per subject and stratum

| Stratum | Default | Why |
|---|---:|---|
| `no_gap` | 20 | Misses hide here, and feedback never sees them |
| `not_found` | 20 | Same, for the assistant |
| `finding` | 10 | Mostly checks false alarms, which feedback already reports |
| `other` | 5 | A sanity look at undetermined results |

A stratum smaller than its size is drawn whole. The command takes other sizes
(`pnpm audit:sample --sizes '{"no_gap": 40}'`); a stratum left out of the sizes is not drawn.

## The draw

Within each (subject, stratum), results are ranked by SHA-256 of `seed:result_id` and the first
*n* are drawn: a seeded pseudo-random permutation, implemented in SQL with no dependency. The
seed (random when none is given) and the sizes are recorded with the campaign, so the recorded
period and seed redraw the recorded sample (`tests/db/sampled-audit.test.ts`). Every campaign is
an inserted row in the audit trail, so drawing again until a convenient sample comes up leaves a
trace.

## Verdicts and the estimate

A project administrator or regulatory officer marks each item `agreed`, `wrong` or `missed` on
the project's audit screen (inserted rows, the latest wins). Per subject and stratum the report
gives the results in the period, drawn, reviewed, agreed, wrong and missed, and the miss rate
`missed / reviewed` with its 95 % Wilson interval (`evals/lib/wilson.ts`).

The per-stratum rate is the estimate for that stratum. The subject's line sums its strata
unweighted; because `no_gap` is over-sampled, it is not the subject's population rate. Weighting
by the population counts the report also prints is one of the points to settle with the expert.

## What leaves the deployment

`pnpm audit:sample --report <campaign>` prints counts, the period and the seed, for the
release's MEASUREMENT document. No result, passage, name or file name enters it
(`tests/db/sampled-audit.test.ts`).

## Open points for the expert

- Sizes per stratum, and whether they should depend on the population.
- Weighting the subject's rate across strata, or reporting strata only.
- Whether `missed` on a `finding` result (a gap flagged, another one missed) counts toward the
  miss rate.
- How often a deployment in use is audited (the roadmap says each release and at least once a
  quarter).
