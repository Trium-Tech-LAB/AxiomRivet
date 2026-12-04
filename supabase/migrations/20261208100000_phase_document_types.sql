-- R15 (step 44 of docs/PLAN-v3.md): two more kinds of source document, the execution documents
-- of the register (phase `execution`) and the site meeting minutes (phase `site_meeting`). Alone in
-- their migration: a new enum value is usable only once committed.
alter type public.document_type add value if not exists 'execution_document';
alter type public.document_type add value if not exists 'site_minutes';
