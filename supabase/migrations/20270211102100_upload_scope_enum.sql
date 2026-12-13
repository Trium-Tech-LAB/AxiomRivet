-- R127: the token scope `upload`, beside `read` and `analyse`. Alone in its migration: a value
-- added to an enum cannot be used in the transaction that adds it.
alter type public.api_scope add value 'upload';
