-- R8: the assessment and requirement prompts now speak of the contract documents and give each
-- fragment's piece kind (src/lib/assessment/prompt.ts "assess-6", src/lib/requirements/prompt.ts
-- "requirement-3"). Their catalog rows start not validated, like every new version. The catalog
-- is insert-only, so the previous versions keep their rows; results they produced stay sampled.
insert into public.validation_subject (kind, key, version, enabled, rule) values
  ('feature', 'assessment', 6, true, null),
  ('feature', 'requirement_proposal', 3, true, null);
