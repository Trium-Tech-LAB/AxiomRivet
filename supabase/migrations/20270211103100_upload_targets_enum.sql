-- R137 and R138: the token scope `tender_upload` and the targets of an upload batch. Alone in their
-- migration: a value added to an enum cannot be used in the transaction that adds it.
alter type public.api_scope add value 'tender_upload';

-- Where a batch's files go once a person confirms them: R8's import screen (`intake`, the only
-- target before 1.13), the tender file of R86 (`tender`, R137) or a design office's deposit of R12
-- (`deposit`, R138).
create type public.upload_target as enum ('intake', 'tender', 'deposit');
