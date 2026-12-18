-- What only the server writes, and a session that ended.
--
-- 1. The rows of an import (document, fragment, comment, reply, review_return, submission) and the
--    stored bytes were still open to the project's owner by hand, as in the first version of the
--    schema. Every import goes through an import function and the service role since the access
--    model (20270122100000_import_roles.sql): the direct grants and policies go.
-- 2. A limited account reads a citation only where it reads the fragment cited.
-- 3. An exchange with the assistant is recorded only with a stamp the server issued for that very
--    answer, so no account records an answer it wrote itself under the model's name.
-- 4. A session deleted in Auth (sign-out, disabled account) reads and writes nothing more, even
--    while its access token is still within its hour.
-- 5. A design office's deposit names bytes the server stored for that account, just before.
-- 6. `require_scope_of` read an unknown variable for a finding of an arrival analysis, so a
--    feedback on such a finding always failed.

-- 1. Imports are written by the import functions only ------------------------------------------

drop policy document_insert on public.document;
drop policy fragment_insert on public.fragment;
drop policy comment_insert on public.comment;
drop policy reply_insert on public.reply;
drop policy review_return_insert on public.review_return;
drop policy submission_insert on public.submission;
revoke insert on public.document, public.fragment, public.comment, public.reply,
  public.review_return, public.submission from authenticated;
-- The bytes are stored by the service role, under the digest the server computed.
drop policy documents_insert on storage.objects;

-- 2. Citations of a limited account -------------------------------------------------------------

/**
 * The fragments a limited account reads in its limited projects: those of the documents it reads,
 * the rule of `fragment_member_select` for such an account. One set per query, hashed, where a
 * lookup through the fragment's policies for each citation doubled the time of a count.
 */
create function public.limited_fragments() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select public.require_aal2();
  select f.id from public.fragment f
  where f.project_id in (select public.limited_projects())
    and f.document_id in (select public.readable_documents());
$$;
revoke execute on function public.limited_fragments() from public, anon;
grant execute on function public.limited_fragments() to authenticated;

drop policy citation_member_select on public.citation;
-- A decision on a remark the account follows may cite a piece of another work package: the
-- passage is the piece's text, read only by who reads the piece.
create policy citation_member_select on public.citation for select to authenticated
  using (project_id in (select public.full_projects())
    or (project_id in (select public.limited_projects())
      and assessment_id in (select a.id from public.assessment a)
      and fragment_id in (select public.limited_fragments())));

-- 3. Exchanges with the assistant, as the server computed them ---------------------------------

/**
 * A stamp the server issues, with the service role, for one answer it is about to record with
 * the asker's session: the digest of what the answer says. The insert consumes it. No account
 * reads or writes this table.
 */
create table public.exchange_stamp (
  id bigint generated always as identity primary key,
  table_name text not null
    check (table_name in ('assistant_exchange', 'tender_assistant_exchange')),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null default now()
);
create index exchange_stamp_digest on public.exchange_stamp (digest);
alter table public.exchange_stamp enable row level security;
create policy second_factor on public.exchange_stamp as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
revoke all on public.exchange_stamp from anon, authenticated, service_role;

/**
 * The digest of what an exchange says, from the row as JSON (the row to insert, or `new`): every
 * column an account may insert, so a stamp serves only the row the server computed, its search
 * included (`tests/db/server-written-rows.test.ts` checks the keys against the column grants).
 * A list the row leaves out takes its column's default, the empty list, so it counts as one here
 * too; the project and the two dates are read as their types, whatever their text (a project
 * written in capitals is the same project once stored).
 */
create function public.exchange_stamp_of(p_row jsonb) returns text
language sql stable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'project_id', (p_row ->> 'project_id')::uuid, 'kind', p_row -> 'kind', 'question', p_row -> 'question',
    'as_of', (p_row ->> 'as_of')::date,
    'recorded_at', to_char((p_row ->> 'recorded_at')::timestamptz at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US'),
    'filters', coalesce(p_row -> 'filters', '{}'), 'searched', p_row -> 'searched',
    'status', p_row -> 'status', 'fixed', coalesce(p_row -> 'fixed', '[]'),
    'model_called', p_row -> 'model_called', 'model', p_row -> 'model',
    'prompt_version', p_row -> 'prompt_version',
    'passages', coalesce(p_row -> 'passages', '[]'),
    'tender_passages', coalesce(p_row -> 'tender_passages', '[]'),
    'sentences', coalesce(p_row -> 'sentences', '[]'),
    'removed', coalesce(p_row -> 'removed', '[]'),
    'contradictions', coalesce(p_row -> 'contradictions', '[]')
  )::text, 'UTF8')), 'hex');
$$;
revoke execute on function public.exchange_stamp_of(jsonb) from public, anon, authenticated;

/** The server stamps the answer it computed, then records it with the asker's session. */
create function public.stamp_exchange(p_table text, p_row jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.exchange_stamp s where s.issued_at < now() - interval '1 hour';
  insert into public.exchange_stamp (table_name, digest)
  values (p_table, public.exchange_stamp_of(p_row));
end;
$$;
revoke execute on function public.stamp_exchange(text, jsonb) from public, anon, authenticated;
grant execute on function public.stamp_exchange(text, jsonb) to service_role;

/**
 * Before the checks of an exchange: its stamp is there, issued within five minutes, and serves
 * once. A preset answer is computed by the database itself and needs none. With the definer's
 * rights, since no account reads the stamps.
 */
create function public.exchange_by_server() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(new);
  v_id bigint;
begin
  if tg_table_name = 'assistant_exchange' and v_row ->> 'kind' <> 'question' then
    return new;
  end if;
  delete from public.exchange_stamp s
  where s.id = (
    select x.id from public.exchange_stamp x
    where x.table_name = tg_table_name and x.digest = public.exchange_stamp_of(v_row)
      and x.issued_at > now() - interval '5 minutes'
    order by x.id limit 1 for update skip locked)
  returning s.id into v_id;
  if v_id is null then
    raise exception 'an exchange is recorded by the server, with the answer it computed'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke execute on function public.exchange_by_server() from public, anon, authenticated;

-- Named to fire before `assistant_exchange_check` and `tender_assistant_exchange_check`, which
-- rewrite the sentences: the stamp is of the row as the server sent it.
create trigger assistant_exchange_by_server before insert on public.assistant_exchange
  for each row execute function public.exchange_by_server();
create trigger tender_assistant_exchange_by_server before insert
  on public.tender_assistant_exchange
  for each row execute function public.exchange_by_server();

-- 4. A session that ended ------------------------------------------------------------------------

/**
 * Whether the session of the request's token still exists in Auth, for its own person. A token
 * Auth issued always names its session. A token without one was signed by the server itself with
 * the deployment's secret (the digest and event e-mails read as one person, read-only, and check
 * that the account is not disabled before they sign): nothing to look up then.
 */
create function public.session_live() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_raw text := current_setting('request.jwt.claims', true);
  v_claim text;
begin
  -- Found once per transaction for the token of the request: row policies call require_aal2 for
  -- each row they read, and the token's text is compared before anything of it is parsed.
  if v_raw is not null and current_setting('axr.session_live', true) = v_raw then
    return true;
  end if;
  v_claim := (select auth.jwt()) ->> 'session_id';
  if v_claim is not null then
    if v_claim !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return false;
    end if;
    -- The session is there, not past its end, and its account is neither deleted nor disabled
    -- (an account is disabled by ending its sessions, then banning it: a sign-in between the two
    -- still finds a ban here).
    if not exists (
      select 1 from auth.sessions s join auth.users u on u.id = s.user_id
      where s.id = v_claim::uuid and s.user_id = auth.uid()
        and (s.not_after is null or s.not_after > now())
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    ) then
      return false;
    end if;
  end if;
  if v_raw is not null then
    perform set_config('axr.session_live', v_raw, true);
  end if;
  return true;
end;
$$;
revoke execute on function public.session_live() from public, anon, authenticated, service_role;
grant execute on function public.session_live() to authenticated;

create or replace function public.require_aal2() returns boolean
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is not null and (auth.jwt() ->> 'aal') is distinct from 'aal2'
    and public.second_factor_required() then
    raise exception 'a second factor is required' using errcode = 'insufficient_privilege';
  end if;
  -- Nested, not `and`: the second call is granted to `authenticated` only and must not run for
  -- the service role.
  if public.is_api_session() then
    if not public.api_session_live() then
      raise exception 'the API token is not live' using errcode = 'insufficient_privilege';
    end if;
    -- R121: an API session reads, and writes only what the analysis endpoints write.
    if not public.api_request_writes_allowed() then
      raise exception 'an API session writes nothing here' using errcode = 'insufficient_privilege';
    end if;
  elsif auth.uid() is not null then
    -- A person's session: an access token outlives its session by up to an hour in Auth. Signing
    -- out or disabling the account deletes the session, and the token then opens nothing here.
    if not public.session_live() then
      raise exception 'the session has ended' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return true;
end;
$$;

-- 5. A deposit names bytes the server stored for the depositor -----------------------------------

/**
 * What the server stored for an account about to deposit it: written by the service role right
 * after the bytes, read by the trigger of `index_file`. No account reads or writes this table.
 */
create table public.stored_file (
  project_id uuid not null references public.project (id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  stored_for uuid not null,
  stored_at timestamptz not null default now(),
  primary key (project_id, sha256, stored_for)
);
alter table public.stored_file enable row level security;
create policy second_factor on public.stored_file as restrictive for all to authenticated
  using ((select public.require_aal2())) with check ((select public.require_aal2()));
create policy api_projects on public.stored_file as restrictive for all to authenticated
  using ((select not public.is_api_session()) or public.api_reaches(project_id))
  with check ((select not public.is_api_session()) or public.api_reaches(project_id));
revoke all on public.stored_file from anon, authenticated, service_role;

create function public.note_stored_file(p_project_id uuid, p_sha256 text, p_stored_for uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.stored_file s where s.stored_at < now() - interval '1 day';
  insert into public.stored_file (project_id, sha256, stored_for)
  values (p_project_id, p_sha256, p_stored_for)
  on conflict (project_id, sha256, stored_for) do update set stored_at = now();
end;
$$;
revoke execute on function public.note_stored_file(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.note_stored_file(uuid, text, uuid) to service_role;

/**
 * A deposit by a signed-in account names a digest the server stored for it within the hour: the
 * digest alone, learnt elsewhere, deposits nothing and so opens no stored object to its reader.
 */
create function public.index_file_stored() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not exists (
    select 1 from public.stored_file s
    where s.project_id = new.project_id and s.sha256 = new.sha256
      and s.stored_for = auth.uid() and s.stored_at > now() - interval '1 hour'
  ) then
    raise exception 'a deposit names a file the server stored for this account'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
revoke execute on function public.index_file_stored() from public, anon, authenticated;
create trigger index_file_stored before insert on public.index_file
  for each row execute function public.index_file_stored();

-- 6. Feedback on a finding of an arrival analysis ----------------------------------------------

create or replace function public.require_scope_of(p_table text, p_id uuid)
 returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_project uuid;
  v_ok boolean;
begin
  perform public.require_aal2();
  if p_id is null then
    return;
  end if;
  case p_table
    when 'deliverable' then
      select d.project_id, public.in_scope(d.project_id, d.work_package_id) into v_project, v_ok
      from public.deliverable d where d.id = p_id;
    when 'requirement' then
      select r.project_id, public.in_scope(r.project_id, r.work_package_id) into v_project, v_ok
      from public.requirement r where r.id = p_id;
    when 'requirement_version' then
      select r.project_id, public.in_scope(r.project_id, r.work_package_id) into v_project, v_ok
      from public.requirement_version v join public.requirement r on r.id = v.requirement_id
      where v.id = p_id;
    when 'submission' then
      select s.project_id, public.in_scope(s.project_id, s.work_package_id) into v_project, v_ok
      from public.submission s where s.id = p_id;
    when 'comment' then
      select c.project_id, public.in_scope(c.project_id, c.work_package_id)
          and public.can_read_document(c.document_id)
      into v_project, v_ok
      from public.comment c where c.id = p_id;
    when 'assessment' then
      select c.project_id, public.in_scope(c.project_id, c.work_package_id)
          and public.can_read_document(c.document_id)
      into v_project, v_ok
      from public.assessment a join public.comment c on c.id = a.comment_id where a.id = p_id;
    when 'register_entry' then
      select e.project_id, public.can_read_entry(e.id) into v_project, v_ok
      from public.register_entry e where e.id = p_id;
    when 'rule_check', 'check_input', 'check_result' then
      select k.project_id,
          (d.id is null or public.in_scope(d.project_id, d.work_package_id))
          and public.in_scope(r.project_id, r.work_package_id)
      into v_project, v_ok
      from public.rule_check k
      join public.requirement r on r.id = k.requirement_id
      left join public.deliverable d on d.id = k.deliverable_id
      where k.id = case p_table
        when 'rule_check' then p_id
        when 'check_input' then (select i.check_id from public.check_input i where i.id = p_id)
        else (select x.check_id from public.check_result x where x.id = p_id)
      end;
    when 'revision' then
      select d.project_id, public.in_scope(d.project_id, d.work_package_id) into v_project, v_ok
      from public.revision v join public.deliverable d on d.id = v.deliverable_id
      where v.id = p_id;
    when 'baseline_finding' then
      select f.project_id, public.account_full_access(f.project_id, auth.uid())
      into v_project, v_ok
      from public.baseline_finding f where f.id = p_id;
    when 'tender_item' then
      return;
    when 'tender_quote_row' then
      return;
    when 'tender_assistant_exchange' then
      return;
    when 'tender_finding' then
      return;
    when 'arrival_finding' then
      select f.project_id, public.account_full_access(f.project_id, auth.uid())
      into v_project, v_ok
      from public.arrival_finding f where f.id = p_id;
    when 'fragment' then
      select f.project_id, public.can_read_document(f.document_id) into v_project, v_ok
      from public.fragment f where f.id = p_id;
    when 'document' then
      select d.project_id, public.can_read_document(d.id) into v_project, v_ok
      from public.document d where d.id = p_id;
    when 'work_package' then
      select w.project_id, public.in_scope(w.project_id, w.id) into v_project, v_ok
      from public.work_package w where w.id = p_id;
    when 'intake_file' then
      select i.project_id, public.can_read_intake(i.project_id, i.work_package_ids)
      into v_project, v_ok
      from public.intake_file i where i.id = p_id;
    when 'datasheet_row' then
      select x.project_id, public.can_read_document(c.document_id)
          and (r.id is null or public.in_scope(r.project_id, r.work_package_id))
      into v_project, v_ok
      from public.datasheet_row x
      join public.datasheet_comparison c on c.id = x.comparison_id
      left join public.requirement r on r.id = x.requirement_id
      where x.id = p_id;
    when 'interface_item_version' then
      select x.project_id, x.item_id in (select public.readable_interface_items())
      into v_project, v_ok
      from public.interface_item_version x
      where x.id = p_id;
    when 'assistant_exchange' then
      select x.project_id, true
      into v_project, v_ok
      from public.assistant_exchange x
      where x.id = p_id and ((x.asked_by = auth.uid()
        and public.access_level(x.project_id) is not null)
        or public.may_audit(x.project_id));
    when 'note_item' then
      select n.project_id, public.can_read_note(n.document_id)
      into v_project, v_ok
      from public.note_item n where n.id = p_id;
    when 'precedence_decision' then
      select d.project_id, false
      into v_project, v_ok
      from public.precedence_decision d where d.id = p_id;
    when 'tag_reading' then
      select t.project_id, public.can_read_document(t.document_id)
      into v_project, v_ok
      from public.tag_reading t where t.id = p_id;
    when 'duration_value', 'smoke_reconciliation_item', 'lighting_reconciliation_item', 'fire_detection_reconciliation_item', 'sprinkler_reconciliation_item', 'load_reconciliation_item', 'points_reconciliation_item' then
      -- Computed when read: send_item_feedback checks them, send_feedback refuses them.
      return;
    when 'remark_sort' then
      select c.project_id, public.in_scope(c.project_id, c.work_package_id)
          and public.can_read_document(c.document_id)
      into v_project, v_ok
      from public.remark_sort s join public.comment c on c.id = s.comment_id
      where s.id = p_id;
    when 'site_decision_version' then
      select x.project_id, x.item_id in (select public.readable_site_decisions())
      into v_project, v_ok
      from public.site_decision_version x
      where x.id = p_id;
    when 'deliverable_pairing' then
      select c.project_id, public.can_read_document(p.document_id)
          and public.pairing_source_readable(c.source_fragment_id, c.project_id)
            is not distinct from c.side
      into v_project, v_ok
      from public.pairing_candidate c
      join public.pairing_proposal p on p.id = c.proposal_id
      where c.id = p_id;
    else
      raise exception 'no scope rule for %', p_table using errcode = 'invalid_parameter_value';
  end case;
  if v_project is not null and not public.api_reaches(v_project) then
    raise exception 'outside the projects of this API token' using errcode = 'insufficient_privilege';
  end if;
  if v_project is not null and public.access_level(v_project) in ('limited', 'external')
     and not coalesce(v_ok, false) then
    raise exception 'outside the work packages of this account'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;

