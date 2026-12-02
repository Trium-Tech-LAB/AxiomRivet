-- Remark threads and contractor replies (step 13 of docs/PLAN-v1.md). Links are proposed by the
-- application with their evidence; a decision of the user is an inserted row, the latest one per
-- pair is authoritative (invariant 6). Nothing here states that a remark is addressed.

-- The contractor's reply sheet is a source of its own: replies, not comments.
alter type public.document_type add value if not exists 'reply_sheet';

create type public.link_decision as enum ('confirmed', 'rejected');

-- A user's decision on a proposed thread link: remark of return N raised again as a remark of a
-- later return of the same chain.
create table public.thread_link (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  from_comment_id uuid not null,
  to_comment_id uuid not null,
  decision public.link_decision not null,
  -- What the user saw when deciding: score and evidence of the proposal, as computed then.
  score real check (score between 0 and 1),
  evidence jsonb not null default '{}' check (jsonb_typeof(evidence) = 'object'),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (from_comment_id, project_id) references public.comment (id, project_id),
  foreign key (to_comment_id, project_id) references public.comment (id, project_id),
  check (from_comment_id <> to_comment_id)
);
create index thread_link_pair_idx on public.thread_link (from_comment_id, to_comment_id, seq desc);
create index thread_link_project_idx on public.thread_link (project_id);

-- Both remarks belong to returns of two different revisions of the same document code.
create function public.thread_link_in_chain() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1
    from public.comment cf
    join public.review_return rf on rf.document_id = cf.document_id
    join public.submission sf on sf.id = rf.submission_id
    join public.comment ct on ct.id = new.to_comment_id and ct.project_id = new.project_id
    join public.review_return rt on rt.document_id = ct.document_id
    join public.submission st on st.id = rt.submission_id
    where cf.id = new.from_comment_id and cf.project_id = new.project_id
      and sf.document_code = st.document_code
      and sf.id <> st.id
  ) then
    raise exception 'a thread links remarks of two revisions of one chain'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger thread_link_in_chain before insert on public.thread_link
for each row execute function public.thread_link_in_chain();

-- One row per reply of a reply sheet, attached to the return it answers.
create table public.reply (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  document_id uuid not null,
  review_return_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  -- {"kind":"cell","sheet":..,"cell":..}
  anchor jsonb not null check (anchor ->> 'kind' = 'cell'),
  -- The remark number the sheet gives, and the remark text it copies, when mapped.
  reference text check (char_length(reference) <= 50),
  remark_text text,
  reply_text text not null check (char_length(reply_text) > 0),
  created_at timestamptz not null default now(),
  foreign key (document_id, project_id) references public.document (id, project_id)
    on delete cascade,
  foreign key (review_return_id, project_id) references public.review_return (id, project_id),
  unique (document_id, ordinal),
  unique (id, project_id)
);
create index reply_return_idx on public.reply (review_return_id);

create type public.reply_link_method as enum ('reference', 'similarity');
create type public.reply_link_decision as enum ('attached', 'confirmed', 'rejected');

-- A reply attached to a remark: by its reference at import ('attached'), or a proposal by
-- similarity that the user confirmed or rejected. Latest row per pair is authoritative.
create table public.reply_link (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  project_id uuid not null references public.project (id) on delete cascade,
  reply_id uuid not null,
  comment_id uuid not null,
  method public.reply_link_method not null,
  decision public.reply_link_decision not null,
  score real check (score between 0 and 1),
  evidence jsonb not null default '{}' check (jsonb_typeof(evidence) = 'object'),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  foreign key (reply_id, project_id) references public.reply (id, project_id),
  foreign key (comment_id, project_id) references public.comment (id, project_id),
  -- Only a reference match is attached without a decision of the user; the user may reject it.
  check (
    (method = 'reference' and decision in ('attached', 'rejected'))
    or (method = 'similarity' and decision in ('confirmed', 'rejected'))
  )
);
create index reply_link_pair_idx on public.reply_link (reply_id, comment_id, seq desc);
create index reply_link_project_idx on public.reply_link (project_id);

-- The remark belongs to the return the reply answers.
create function public.reply_link_same_return() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1
    from public.reply r
    join public.review_return rr on rr.id = r.review_return_id
    join public.comment c on c.document_id = rr.document_id
    where r.id = new.reply_id and r.project_id = new.project_id
      and c.id = new.comment_id and c.project_id = new.project_id
  ) then
    raise exception 'a reply is attached to a remark of the return it answers'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger reply_link_same_return before insert on public.reply_link
for each row execute function public.reply_link_same_return();

-- Insert-only, as assessments.
create trigger thread_link_refuse_update before update on public.thread_link
for each row execute function public.refuse_update();
create trigger reply_refuse_update before update on public.reply
for each row execute function public.refuse_update();
create trigger reply_link_refuse_update before update on public.reply_link
for each row execute function public.refuse_update();
create trigger thread_link_refuse_delete before delete on public.thread_link
for each row execute function public.refuse_delete();
create trigger reply_refuse_delete before delete on public.reply
for each row execute function public.refuse_delete();
create trigger reply_link_refuse_delete before delete on public.reply_link
for each row execute function public.refuse_delete();

revoke all on public.thread_link, public.reply, public.reply_link from anon, authenticated;
revoke all on sequence public.thread_link_seq_seq, public.reply_link_seq_seq
  from anon, authenticated;
grant select, insert on public.thread_link, public.reply, public.reply_link to authenticated;

alter table public.thread_link enable row level security;
alter table public.reply enable row level security;
alter table public.reply_link enable row level security;

create policy thread_link_select on public.thread_link for select to authenticated
  using (public.owns_project(project_id));
create policy thread_link_insert on public.thread_link for insert to authenticated
  with check (public.owns_project(project_id) and author_id = (select auth.uid()));
create policy reply_select on public.reply for select to authenticated
  using (public.owns_project(project_id));
create policy reply_insert on public.reply for insert to authenticated
  with check (public.owns_project(project_id));
create policy reply_link_select on public.reply_link for select to authenticated
  using (public.owns_project(project_id));
create policy reply_link_insert on public.reply_link for insert to authenticated
  with check (public.owns_project(project_id) and author_id = (select auth.uid()));

-- Stores a reply sheet, its replies and its reconciliation in one transaction, with the caller's
-- rights (invariant 5, as import_comments).
create function public.import_reply_sheet(
  p_review_return_id uuid,
  p_file_name text,
  p_sha256 text,
  p_storage_path text,
  p_source_entry_count integer,
  p_skipped_entries jsonb,
  p_replies jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_project_id uuid;
  v_document_id uuid;
  v_created integer;
begin
  select rr.project_id into v_project_id from public.review_return rr where rr.id = p_review_return_id;
  if v_project_id is null then
    raise exception 'review return % not found', p_review_return_id
      using errcode = 'foreign_key_violation';
  end if;
  insert into public.document (
    project_id, type, file_name, sha256, storage_path, source_entry_count, skipped_entries
  ) values (
    v_project_id, 'reply_sheet', p_file_name, p_sha256, p_storage_path, p_source_entry_count,
    p_skipped_entries
  ) returning id into v_document_id;
  insert into public.reply (
    project_id, document_id, review_return_id, ordinal, anchor, reference, remark_text, reply_text
  )
  select v_project_id, v_document_id, p_review_return_id, r.ordinal, r.anchor, r.reference,
    r.remark_text, r.reply_text
  from jsonb_to_recordset(p_replies) as r(
    ordinal integer, anchor jsonb, reference text, remark_text text, reply_text text
  );
  get diagnostics v_created = row_count;
  if v_created + jsonb_array_length(p_skipped_entries) <> p_source_entry_count then
    raise exception 'reconciliation mismatch: % replies + % skipped <> % entries',
      v_created, jsonb_array_length(p_skipped_entries), p_source_entry_count
      using errcode = 'check_violation';
  end if;
  return v_document_id;
end;
$$;
revoke execute on function public.import_reply_sheet from public, anon;
grant execute on function public.import_reply_sheet to authenticated;
revoke execute on function public.thread_link_in_chain, public.reply_link_same_return
  from public, anon;
