-- R10 fix: the check constraint of review_sheet_mapping runs with the inserting role's rights, so
-- the members who save a mapping need to execute its validation function.
grant execute on function public.review_sheet_columns_valid to authenticated;
