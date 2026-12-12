-- R129: upload limits per person and per token, and the audit of a batch.
--
-- In the manner of R123: a person's files and bytes per UTC day over the batches their tokens
-- open (declared, counted at opening; a resumed batch is not counted again), and the parts a
-- token sends at once (counted by the server's process, src/lib/api/upload.server.ts). The calls
-- of the scope `upload` leave R123's calls per minute, which a push of many small files would
-- otherwise turn into a crawl; they stay in the call log, which holds no file name or path. The
-- classification's model calls count against the person's analyses of the day, as a read's do.
-- A batch's opening and its end enter the audit chain: the rows hold the token, the project, the
-- declared count and volume, and at the end the received, known, repeated and refused counts,
-- never a path.

-- 1. The limits ---------------------------------------------------------------------------------------

create table public.upload_person_limit (
  seq bigint generated always as identity primary key,
  id uuid not null default gen_random_uuid() unique,
  files_per_day integer not null check (files_per_day between 0 and 1000000),
  bytes_per_day bigint not null check (bytes_per_day between 0 and 10995116277760),
  parts_in_flight integer not null check (parts_in_flight between 1 and 64),
  operator_name text not null check (char_length(btrim(operator_name)) between 1 and 200),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
create trigger upload_person_limit_refuse_update before update on public.upload_person_limit
  for each row execute function public.refuse_update();
create trigger upload_person_limit_refuse_delete before delete on public.upload_person_limit
  for each row execute function public.audit_refuse_delete();
create trigger upload_person_limit_refuse_truncate before truncate on public.upload_person_limit
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.upload_person_limit
  for each row execute function public.audit_row();
alter table public.upload_person_limit enable row level security;
create policy second_factor on public.upload_person_limit as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
revoke all on public.upload_person_limit from anon, authenticated, service_role;
revoke all on sequence public.upload_person_limit_seq_seq from anon, authenticated, service_role;

/** The latest limits, else the defaults: 5,000 files and 20 GiB a day, 8 parts at once. */
create function public.upload_person_limits(out files_per_day integer, out bytes_per_day bigint,
  out parts_in_flight integer)
language sql stable security definer set search_path = '' as $$
  select coalesce((select l.files_per_day from public.upload_person_limit l
      order by l.seq desc limit 1), 5000),
    coalesce((select l.bytes_per_day from public.upload_person_limit l
      order by l.seq desc limit 1), 21474836480),
    coalesce((select l.parts_in_flight from public.upload_person_limit l
      order by l.seq desc limit 1), 8);
$$;
revoke execute on function public.upload_person_limits()
  from public, anon, authenticated, service_role;
grant execute on function public.upload_person_limits() to authenticated, service_role;

/** A deployment administrator sets them, under a name; never from an API session. */
create function public.set_upload_person_limits(p_files_per_day integer, p_bytes_per_day bigint,
  p_parts_in_flight integer, p_operator_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public.require_aal2();
  if public.is_api_session() then
    raise exception 'not from an API session' using errcode = 'insufficient_privilege';
  end if;
  if auth.uid() is null or not public.is_deployment_admin() then
    raise exception 'the upload limits are set by a deployment administrator'
      using errcode = 'insufficient_privilege';
  end if;
  insert into public.upload_person_limit (files_per_day, bytes_per_day, parts_in_flight,
    operator_name, created_by)
  values (p_files_per_day, p_bytes_per_day, p_parts_in_flight, btrim(p_operator_name), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.set_upload_person_limits(integer, bigint, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_upload_person_limits(integer, bigint, integer, text)
  to authenticated;

-- 2. The day's files and bytes, at opening ------------------------------------------------------------

drop function if exists pg_temp.patch(text, text, text);
create function pg_temp.patch(p_signature text, p_old text, p_new text)
returns void language plpgsql as $$
declare
  v_def text := pg_get_functiondef(p_signature::regprocedure);
begin
  if (length(v_def) - length(replace(v_def, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: expected the patched text once', p_signature;
  end if;
  execute replace(v_def, p_old, p_new);
end;
$$;

-- A new batch (never a resumed one) counts its declared files and bytes in the person's UTC day,
-- over every project: refused past either limit (AR255), the batch not opened.
select pg_temp.patch(
  'public.open_upload_batch(uuid, public.upload_kind, jsonb)',
  $o$  insert into public.upload_batch (project_id, kind, created_by, manifest_sha256, declared_files,
    declared_bytes, part_bytes, api_token_id)$o$,
  $n$  if p_kind = 'batch' then
    perform pg_advisory_xact_lock(726218, hashtext(auth.uid()::text));
    if exists (
      select 1 from public.upload_person_limits() l,
        lateral (
          select coalesce(sum(b.declared_files), 0) as files,
            coalesce(sum(b.declared_bytes), 0) as bytes
          from public.upload_batch b
          where b.created_by = auth.uid() and b.kind = 'batch'
            and b.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'
        ) d
      where d.files + v_count > l.files_per_day or d.bytes + v_bytes > l.bytes_per_day
    ) then
      raise exception 'the day''s uploads are used up' using errcode = 'AR255';
    end if;
  end if;
  insert into public.upload_batch (project_id, kind, created_by, manifest_sha256, declared_files,
    declared_bytes, part_bytes, api_token_id)$n$);

-- 3. Upload calls leave the calls per minute (R123) ---------------------------------------------------

select pg_temp.patch(
  'public.api_call_begin(text, public.api_scope, uuid)',
  $o$  where c.token_id = v_token and c.refused is null and c.started_at > v_now - interval '1 minute'$o$,
  $n$  where c.token_id = v_token and c.refused is null and c.started_at > v_now - interval '1 minute'
    and c.scope <> 'upload'$n$);
select pg_temp.patch(
  'public.api_call_begin(text, public.api_scope, uuid)',
  $o$  if v_kth is not null then$o$,
  $n$  if v_kth is not null and p_scope <> 'upload' then$n$);

drop function pg_temp.patch(text, text, text);

-- 4. The audit of a batch -----------------------------------------------------------------------------

-- Its opening: the row holds the project, the person, the token, the declared count and volume and
-- the manifest's digest, never a path.
create trigger audit after insert on public.upload_batch
  for each row execute function public.audit_row();

-- Its end, once every file is staged or refused: what was received, already held, repeated and
-- refused. Insert-only, written by the trigger below only.
create table public.upload_batch_end (
  batch_id uuid primary key references public.upload_batch (id),
  -- The batch's own id again, under the name the audit chain reads a row's id from.
  id uuid generated always as (batch_id) stored,
  project_id uuid not null references public.project (id) on delete cascade,
  declared_files integer not null,
  received integer not null,
  known integer not null,
  repeated integer not null,
  refused integer not null,
  staged integer not null,
  intake_rows integer not null,
  created_at timestamptz not null default now()
);
create trigger upload_batch_end_refuse_update before update on public.upload_batch_end
  for each row execute function public.refuse_update();
create trigger upload_batch_end_refuse_delete before delete on public.upload_batch_end
  for each row execute function public.refuse_delete();
create trigger upload_batch_end_refuse_truncate before truncate on public.upload_batch_end
  for each statement execute function public.refuse_truncate();
create trigger audit after insert on public.upload_batch_end
  for each row execute function public.audit_row();
alter table public.upload_batch_end enable row level security;
create policy second_factor on public.upload_batch_end as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy api_projects on public.upload_batch_end as restrictive for all
  using ((select not public.is_api_session()) or public.api_reaches(project_id))
  with check ((select not public.is_api_session()) or public.api_reaches(project_id));
create policy upload_batch_end_select on public.upload_batch_end for select to authenticated
  using (exists (
    select 1 from public.upload_batch b
    where b.id = batch_id and b.created_by = (select auth.uid())
      and (b.project_id in (select public.full_projects())
        or b.project_id in (select public.limited_projects()))));
revoke all on public.upload_batch_end from anon, authenticated, service_role;
grant select on public.upload_batch_end to authenticated;

/**
 * Records a batch's end once its last file is staged or refused. A statement trigger: a slice
 * stages up to 20 files in one statement, and the batch is looked at once for them.
 */
create function public.record_upload_batch_end() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_batch uuid;
begin
  for v_batch in select distinct n.batch_id from new_rows n loop
    if exists (select 1 from public.upload_batch_end e where e.batch_id = v_batch)
      or exists (
        select 1 from public.upload_file f
        where f.batch_id = v_batch
          and not exists (select 1 from public.upload_file_staged s
            where s.batch_id = f.batch_id and s.ordinal = f.ordinal)
          and not exists (select 1 from public.upload_file_end e
            where e.batch_id = f.batch_id and e.ordinal = f.ordinal and e.refusal is not null))
    then
      continue;
    end if;
    insert into public.upload_batch_end (batch_id, project_id, declared_files, received, known,
      repeated, refused, staged, intake_rows)
    select b.id, b.project_id, b.declared_files,
      (select count(*) from public.upload_file_end e
        where e.batch_id = b.id and e.refusal is null)::integer,
      (select count(*) from public.upload_file f
        where f.batch_id = b.id and f.skip = 'known')::integer,
      (select count(*) - count(distinct f.sha256) from public.upload_file f
        where f.batch_id = b.id)::integer,
      (select count(*) from public.upload_file f
        left join public.upload_file_end e on e.batch_id = f.batch_id and e.ordinal = f.ordinal
        where f.batch_id = b.id and (f.skip = 'too_large' or e.refusal is not null))::integer,
      (select count(*) from public.upload_file_staged s where s.batch_id = b.id)::integer,
      (select coalesce(sum(s.intake_rows), 0) from public.upload_file_staged s
        where s.batch_id = b.id)::integer
    from public.upload_batch b
    where b.id = v_batch
    on conflict (batch_id) do nothing;
  end loop;
  return null;
end;
$$;
revoke execute on function public.record_upload_batch_end()
  from public, anon, authenticated, service_role;
create trigger record_batch_end after insert on public.upload_file_staged
  referencing new table as new_rows
  for each statement execute function public.record_upload_batch_end();
create trigger record_batch_end after insert on public.upload_file_end
  referencing new table as new_rows
  for each statement execute function public.record_upload_batch_end();
