-- Expert review of R6 (schema with trades).

-- 1. The audit chain stores a digest of each row, not its content: give the baseline and the
-- order of precedence a content digest, so that a privileged rewrite of a date breaks the chain.
alter table public.baseline_entry add column content_digest text;

create or replace function public.baseline_entry_digest(p public.baseline_entry) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(concat_ws('|', p.document_id, p.in_baseline, p.effective_on,
    p.supersedes_id, p.reason, p.origin,
    to_char(p.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), p.recorded_by),
    'UTF8')), 'hex');
$$;

alter table public.baseline_entry disable trigger baseline_entry_refuse_update;
update public.baseline_entry b set content_digest = public.baseline_entry_digest(b);
alter table public.baseline_entry enable trigger baseline_entry_refuse_update;
alter table public.baseline_entry
  alter column content_digest set not null,
  add constraint baseline_entry_content_digest_check check (content_digest ~ '^[0-9a-f]{64}$');

-- 2. T grows along a chain: a row recorded in a transaction that started before its
-- predecessor's would otherwise be read as older than the row it supersedes.
create or replace function public.baseline_entry_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.recorded_at := greatest(now(), coalesce(
    (select b.recorded_at + interval '1 microsecond' from public.baseline_entry b
     where b.id = new.supersedes_id), now()));
  new.recorded_by := auth.uid();
  new.origin := 'human';
  new.content_digest := public.baseline_entry_digest(new);
  return new;
end;
$$;

-- 7. A row cannot supersede itself.
alter table public.baseline_entry
  add constraint baseline_entry_not_self check (supersedes_id is distinct from id);

-- 1 (continued). The order's digest covers its ranks, which the only write path knows up front.
alter table public.precedence_order add column content_digest text;
alter table public.precedence_order disable trigger precedence_order_refuse_update;
update public.precedence_order o set content_digest = encode(sha256(convert_to(concat_ws('|',
  o.note, o.citation_fragment_id, o.citation_passage, (
    select string_agg(concat_ws(':', r.rank, r.piece_kind, r.document_id), ',' order by r.rank)
    from public.precedence_rank r where r.order_id = o.id)), 'UTF8')), 'hex');
alter table public.precedence_order enable trigger precedence_order_refuse_update;
alter table public.precedence_order
  alter column content_digest set not null,
  add constraint precedence_order_content_digest_check check (content_digest ~ '^[0-9a-f]{64}$');

create or replace function public.record_precedence_order(
  p_project_id uuid, p_ranks jsonb, p_note text default null,
  p_citation_fragment_id uuid default null, p_citation_passage text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_note text := nullif(btrim(p_note), '');
  v_ranks text;
begin
  perform public.require_role(p_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if jsonb_typeof(p_ranks) is distinct from 'array' or jsonb_array_length(p_ranks) = 0 then
    raise exception 'an order of precedence ranks at least one piece'
      using errcode = 'invalid_parameter_value';
  end if;
  select string_agg(concat_ws(':', r.ordinality,
      (r.value ->> 'piece_kind')::public.piece_kind, (r.value ->> 'document_id')::uuid),
    ',' order by r.ordinality)
  into v_ranks from jsonb_array_elements(p_ranks) with ordinality r;
  insert into public.precedence_order (project_id, note, citation_fragment_id, citation_passage,
    content_digest)
  values (p_project_id, v_note, p_citation_fragment_id, p_citation_passage,
    encode(sha256(convert_to(concat_ws('|', v_note, p_citation_fragment_id, p_citation_passage,
      v_ranks), 'UTF8')), 'hex'))
  returning id into v_id;
  insert into public.precedence_rank (order_id, project_id, rank, piece_kind, document_id)
  select v_id, p_project_id, r.ordinality::integer, (r.value ->> 'piece_kind')::public.piece_kind,
    (r.value ->> 'document_id')::uuid
  from jsonb_array_elements(p_ranks) with ordinality r;
  return v_id;
end;
$$;

-- 5. A work package, once set, can be changed but not removed: removing it would turn a scoped
-- row back into one common to every party (R11).
create or replace function public.set_work_package(
  p_table text, p_row_id uuid, p_work_package_id uuid
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_project_id uuid;
begin
  if p_table is null or p_table not in ('comment', 'submission', 'deliverable', 'requirement') then
    raise exception 'no work package on %', p_table using errcode = 'invalid_parameter_value';
  end if;
  execute format('select project_id from public.%I where id = $1', p_table)
    into v_project_id using p_row_id;
  perform public.require_role(v_project_id,
    array['administrator', 'change_manager']::public.project_role[]);
  if p_work_package_id is null then
    raise exception 'a work package can be changed, not removed'
      using errcode = 'invalid_parameter_value';
  end if;
  execute format('update public.%I set work_package_id = $1 where id = $2', p_table)
    using p_work_package_id, p_row_id;
end;
$$;

-- 9. The author of an entry is never cleared (the rows are insert-only): no action on delete.
alter table public.baseline_entry drop constraint baseline_entry_recorded_by_fkey,
  add constraint baseline_entry_recorded_by_fkey foreign key (recorded_by)
    references auth.users (id);

revoke execute on function public.baseline_entry_digest from public, anon;
