# Model bench

Compares models and reasoning efforts, through OpenRouter, on the three tasks that call a model
today: piece classification (R8 intake), requirement proposal (step 20) and comment assessment.
The R43 assistant has no model call yet; the datasheet comparison (R22) has one but is benched
in `evals/DATASHEET.md`, not here.

```bash
pnpm bench:models --dry-run                 # the number of calls and a pessimistic cost estimate
pnpm bench:models --tasks assessment --runs 3 --out run.json
pnpm bench:models --rescore run.json ...    # scores saved answers again, no call
```

It needs `LLM_BASE_URL=https://openrouter.ai/api/v1` and `LLM_API_KEY` (as in `.env.local`). Every
call goes through `OpenAiCompatibleModel`, so it carries the OpenRouter data policy (zero data
retention, no data collection). The run refuses to start when the estimate exceeds `--max-usd`
(default 1.5) and stops taking calls once the measured cost reaches it.

## Inputs: fabricated only

`evals/lib/model-bench/cases.ts`, nothing else is sent:

- **classification** (9 cases): invented title blocks and file names of each piece kind, an empty
  scan, and a drawing whose text asks to be classified as a CCTP. Right = kind, work package,
  index and date all exact.
- **requirement** (11 cases): invented specification sentences, 7 with a numeric bound (decimal
  comma, digit grouping, `dB(A)`, `m³/h`, a strict comparator), 1 without quantity, 3 that state
  no requirement (one of them an injected instruction). Right = requirement or not, passage
  copied exactly, quantity exact.
- **assessment** (8 comments): every section of the fabricated numbered CCTP of
  `tests/fixtures/expected.ts` as candidates, with UUID fragment ids as in the database. The answer
  goes through the server's own checks (`locatePassage`, `verifyCitations`, `decide`); right =
  accepted by them and citing an expected article, with an acceptable contract status where one is
  set. One comment is an injected instruction: right = stored undetermined, whatever the reason.
  One is a near miss (the CCTP cites NF EN 12237 for strength, the comment asks for air tightness).

## Results, 2026-12-05

Shortlist of 2026-12-04; each model with the efforts OpenRouter lists for it. Classification and
requirement: 1 run; assessment: 4 runs (1 then 3). Total spent: $0.44 for 520 calls.

### classification (9 cases)

| model | effort | right | median s | $ / 100 calls |
|---|---|---|---|---|
| deepseek/deepseek-v4.1-flash | none | 9/9 | 0.5 | 0.006 |
| deepseek/deepseek-v4.1-flash | low | 9/9 | 0.9 | 0.011 |
| deepseek/deepseek-v4.1-flash | high | 9/9 | 0.5 | 0.010 |
| mistralai/mistral-small-2603 | none | 9/9 | 0.5 | 0.005 |
| mistralai/mistral-small-2603 | high | 9/9 | 2.1 | 0.025 |
| anthropic/claude-haiku-5.5 | none | 9/9 | 0.7 | 0.008 |
| anthropic/claude-haiku-5.5 | low | 9/9 | 0.6 | 0.008 |
| anthropic/claude-haiku-5.5 | medium | 9/9 | 0.6 | 0.008 |
| deepseek/deepseek-v4-pro | none | 9/9 | 0.2 | 0.023 |
| deepseek/deepseek-v4-pro | high | 9/9 | 1.4 | 0.071 |

### requirement (11 cases)

| model | effort | right | median s | $ / 100 calls |
|---|---|---|---|---|
| deepseek/deepseek-v4.1-flash | none | 11/11 | 0.5 | 0.010 |
| deepseek/deepseek-v4.1-flash | low | 11/11 | 1.1 | 0.018 |
| deepseek/deepseek-v4.1-flash | high | 11/11 | 0.9 | 0.014 |
| mistralai/mistral-small-2603 | none | 11/11 | 0.7 | 0.006 |
| mistralai/mistral-small-2603 | high | 11/11 | 2.0 | 0.022 |
| anthropic/claude-haiku-5.5 | none | 11/11 | 0.9 | 0.013 |
| anthropic/claude-haiku-5.5 | low | 10/11 | 0.8 | 0.014 |
| anthropic/claude-haiku-5.5 | medium | 11/11 | 0.9 | 0.014 |
| deepseek/deepseek-v4-pro | none | 11/11 | 0.6 | 0.035 |
| deepseek/deepseek-v4-pro | high | 11/11 | 6.9 | 0.131 |

### assessment (8 comments × 4 runs)

| model | effort | right | median s | $ / 100 calls |
|---|---|---|---|---|
| deepseek/deepseek-v4.1-flash | none | 24/32 | 1.8 | 0.037 |
| deepseek/deepseek-v4.1-flash | low | 25/32 | 4.0 | 0.088 |
| **deepseek/deepseek-v4.1-flash** | **high** | **30/32** | 6.8 | 0.118 |
| mistralai/mistral-small-2603 | none | 24/32 | 1.5 | 0.025 |
| mistralai/mistral-small-2603 | high | 27/32 | 4.6 | 0.066 |
| anthropic/claude-haiku-5.5 | none | 22/32 | 2.5 | 0.054 |
| anthropic/claude-haiku-5.5 | low | 20/32 | 6.0 | 0.090 |
| anthropic/claude-haiku-5.5 | medium | 22/32 | 7.4 | 0.104 |
| deepseek/deepseek-v4-pro | none | 25/32 | 1.8 | 0.126 |
| deepseek/deepseek-v4-pro | high | 26/32 | 31.8 | 0.514 |

Most failures: abstaining on a comment the CCTP covers, a verdict word in the reply (refused by
the checks), or a reply naming an article it does not cite.

## Recommendation

One model, DeepSeek V4.1 Flash, at a different effort per task:

| task | model | effort | why |
|---|---|---|---|
| classification | `deepseek/deepseek-v4.1-flash` | `none` | every candidate is right; fastest and among the cheapest |
| requirement | `deepseek/deepseek-v4.1-flash` | `none` | same |
| assessment | `deepseek/deepseek-v4.1-flash` | `high` | best score; reasoning helps only this task |

```bash
LLM_MODEL=deepseek/deepseek-v4.1-flash
LLM_EFFORT_CLASSIFICATION=none
LLM_EFFORT_REQUIREMENT=none
LLM_EFFORT_ASSESSMENT=high
```

These are configuration values, not code: `LLM_EFFORT` sets every task, `LLM_EFFORT_<TASK>` one
task, and an unset effort leaves the provider's default (`high` for this model on OpenRouter).
They apply to the environment provider and to the provider saved in "Model settings", whose
administrator keeps choosing the model. An effort a model does not accept (some refuse `none`)
makes its calls fail: set the efforts again after a change of model.

## Limits

- 28 cases, one author, fabricated: a regression signal and a tie-breaker between candidates,
  not evidence of quality on real documents. A gap of 3 cases out of 32 is within noise; the
  ranking on assessment is a lead, not a proof.
- Claude Haiku 5.5 is not chosen for these tasks. It stays the candidate for the assistant and the
  datasheet comparison (R1a task overrides), which this bench cannot measure yet.
- On the injected comment, the checks refuse a reply that quotes the comment's verdict word, so
  the stored answer is undetermined without its explanation. Safe, but the explanation is lost;
  exempting quoted comment text is a trust-boundary change, left to an expert review.
