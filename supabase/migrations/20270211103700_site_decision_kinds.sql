-- R141 (docs/ROADMAP.md, "Validated memory of the job"): a model's proposal of a site meeting
-- decision is a result that takes feedback and the sampled audit (R5a, R5b), and its own task in
-- the model settings. Alone in its migration: a new enum value is usable only once committed.
alter type public.result_kind add value if not exists 'site_decision_version';
alter type public.model_task add value if not exists 'site_decision_proposal';
