-- Drawing context of a remark (step 15 of docs/PLAN-v1.md): the text a local OCR reads in the
-- zone the remark points at. It feeds the search and the prompt as data (invariant 7) and is never
-- a citation source: citations are checked against specification fragments only.
--
-- Kept beside the comment, not in its anchor: comments are written once at import, and the
-- remarks imported before this step need their context too. One row per comment, insert-only.

create type public.ocr_zone_origin as enum ('callout', 'rectangle');

create table public.comment_ocr (
  comment_id uuid primary key,
  project_id uuid not null references public.project (id) on delete cascade,
  -- [x1, y1, x2, y2] in PDF points, on the page of the comment's anchor.
  zone jsonb not null check (jsonb_typeof(zone) = 'array' and jsonb_array_length(zone) = 4),
  origin public.ocr_zone_origin not null,
  -- Words above the confidence floor, in reading order, joined by spaces; empty when none.
  words text not null default '' check (char_length(words) <= 2000 and words !~ '[[:cntrl:]]'),
  word_count integer not null check (word_count >= 0),
  -- Mean Tesseract confidence (0-100) of the kept words; null when none was kept.
  confidence real check (confidence between 0 and 100),
  engine text not null check (char_length(engine) between 1 and 100),
  created_at timestamptz not null default now(),
  foreign key (comment_id, project_id) references public.comment (id, project_id)
);

create trigger comment_ocr_refuse_update before update on public.comment_ocr
for each row execute function public.refuse_update();
create trigger comment_ocr_refuse_delete before delete on public.comment_ocr
for each row execute function public.refuse_delete();

revoke all on public.comment_ocr from anon, authenticated;
grant select, insert on public.comment_ocr to authenticated;
alter table public.comment_ocr enable row level security;
create policy comment_ocr_select on public.comment_ocr for select to authenticated
  using (public.owns_project(project_id));
create policy comment_ocr_insert on public.comment_ocr for insert to authenticated
  with check (public.owns_project(project_id));
