-- Audit lot 4 (J12): a source for the follow-up status a person records once the validated
-- replies were sent to the project manager. Its own migration: a new enum value is not usable in
-- the transaction that adds it.
alter type public.remark_status_source add value if not exists 'reply_sent';
