-- The model's proposed sort of a remark at import (audit of 1.2): its model task and its result
-- kind for feedback, in their own migration so that 20270109100100 can use them.
alter type public.model_task add value if not exists 'remark_sort';
alter type public.result_kind add value if not exists 'remark_sort';
