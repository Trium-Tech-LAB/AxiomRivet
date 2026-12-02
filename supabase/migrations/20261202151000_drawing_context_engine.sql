-- A drawing reading is kept per engine (adversarial review of step 15): a reading made with a
-- missing language file, or before a change of zone, resolution or segmentation, is not the
-- current one; a new engine string reads the remark again instead of reusing it forever.
alter table public.comment_ocr drop constraint comment_ocr_pkey;
alter table public.comment_ocr add primary key (comment_id, engine);
-- Zone coordinates are finite numbers.
alter table public.comment_ocr add constraint comment_ocr_zone_finite check (
  (zone ->> 0)::float8 between -1e7 and 1e7 and (zone ->> 1)::float8 between -1e7 and 1e7
  and (zone ->> 2)::float8 between -1e7 and 1e7 and (zone ->> 3)::float8 between -1e7 and 1e7
);
