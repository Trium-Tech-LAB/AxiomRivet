-- R117: the model task of the reformulation of a question into variants, apart from its first use
-- (a new enum value cannot be used in the transaction that adds it). Its own model override and its
-- own line in the call log (R1a).
alter type public.model_task add value 'reformulation';
