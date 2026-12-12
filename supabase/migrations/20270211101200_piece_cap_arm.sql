-- A search option of its own for the per-piece cap of the assistant's search (evals/RETRIEVAL.md,
-- section 12): with it, at most five of the eight passages the assistant sends come from one
-- piece, as with the questions written per passage (20270211101100). The value is added alone: a
-- new enum value cannot be used in the transaction that adds it. It is off by default: the two
-- readers of the switches (20270211101000) give a default only to the glossary and the
-- reformulation, so an arm with no row is off. The maintainer decides after the measurement.

alter type public.search_arm add value if not exists 'piece_cap';
