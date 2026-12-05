-- R38 (step 48 of docs/PLAN-v3.md): a model's proposal of an interface item is a result that
-- takes feedback and the sampled audit (R5a, R5b). Alone in its migration: a new enum value is
-- usable only once committed.
alter type public.result_kind add value if not exists 'interface_item_version';
