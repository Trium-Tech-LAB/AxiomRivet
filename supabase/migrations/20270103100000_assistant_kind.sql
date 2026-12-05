-- R43 (step 46 of docs/PLAN-v3.md): an answer of the assistant is a result that takes feedback and
-- the sampled audit (R5a, R5b). Alone in its migration: a new enum value is usable only once
-- committed.
alter type public.result_kind add value if not exists 'assistant_exchange';
