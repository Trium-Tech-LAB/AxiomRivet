-- R22a (docs/ROADMAP.md): a link a person confirms from a suggestion records that origin. Alone in its
-- migration: a new enum value is usable only once committed.
alter type public.entry_link_origin add value if not exists 'suggestion';
