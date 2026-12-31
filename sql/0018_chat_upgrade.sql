-- Chat for a security workforce: who a channel reaches, threads on incidents and handovers, client conversations kept apart from staff ones,
-- announcements people must acknowledge, delivery and read status, attachments that are virus checked before anyone can open them,
-- legal holds, retention per channel, erasure for data protection requests, and exports that need a second administrator to agree.
-- Messages stay append-only for the app: nothing here lets it edit or delete one. Withdrawing a message hides it from the conversation and
-- keeps the original for the audit trail. Erasure and retention go through security-definer functions that respect holds.

-- ---------------------------------------------------------------- Channels
alter table channels drop constraint channels_kind_check;
alter table channels add constraint channels_kind_check check (kind in ('channel', 'direct', 'announcement', 'thread', 'client'));
alter table channels
  add column roles text[],                       -- only these roles, when set
  add column contract_id uuid,                   -- people working the contract's site
  add column record_id uuid,                     -- a thread about an incident or a handover
  add column client_id uuid,                     -- a conversation the client's portal users take part in
  add column topic text not null default '',
  add column also uuid[] not null default '{}',  -- people who can read it besides its audience, such as whoever reported the incident
  add column retention_months integer check (retention_months is null or retention_months between 1 and 120),
  add column hold_at timestamptz, add column hold_by uuid, add column hold_reason text,
  add column archived_at timestamptz,
  add foreign key (organisation_id, contract_id) references items (organisation_id, id),
  add foreign key (organisation_id, client_id) references items (organisation_id, id),
  add foreign key (organisation_id, record_id) references records (organisation_id, id),
  add constraint channels_client_kind check ((kind = 'client') = (client_id is not null)),
  add constraint channels_thread_kind check ((kind = 'thread') = (record_id is not null));
create unique index channels_one_thread on channels (organisation_id, record_id) where record_id is not null;

-- ---------------------------------------------------------------- Messages
alter table messages alter column author_id drop not null;
alter table messages
  add column client_author_id uuid,
  add column kind text not null default 'text' check (kind in ('text', 'announcement', 'emergency', 'system')),
  add column needs_ack boolean not null default false,
  add column search tsvector generated always as (to_tsvector('english', body)) stored,
  add foreign key (organisation_id, client_author_id) references client_users (organisation_id, id),
  add constraint messages_one_author check ((author_id is null) <> (client_author_id is null) or kind = 'system');
create index messages_search_idx on messages using gin (search);
create index messages_org_idx on messages (organisation_id, created_at);

-- Withdrawn by the person who wrote it. The original stays, for the audit trail and any legal export.
create table message_withdrawals (
  message_id uuid primary key references messages (id) on delete cascade,
  organisation_id uuid not null, by_person uuid, at timestamptz not null default now(),
  foreign key (organisation_id, by_person) references people (organisation_id, id)
);
-- Announcements that must be acknowledged.
create table message_acks (
  message_id uuid not null references messages (id) on delete cascade,
  organisation_id uuid not null, person_id uuid not null, at timestamptz not null default now(),
  primary key (message_id, person_id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
-- When each person's app last fetched the channel: messages before it have been delivered to them.
create table channel_deliveries (
  organisation_id uuid not null, channel_id uuid not null, person_id uuid not null, delivered_at timestamptz not null default now(),
  primary key (channel_id, person_id),
  foreign key (organisation_id, channel_id) references channels (organisation_id, id)
);
-- What a client user has read.
create table client_channel_reads (
  organisation_id uuid not null, channel_id uuid not null, client_user_id uuid not null, read_at timestamptz not null default now(),
  primary key (channel_id, client_user_id),
  foreign key (organisation_id, channel_id) references channels (organisation_id, id),
  foreign key (organisation_id, client_user_id) references client_users (organisation_id, id)
);

-- ---------------------------------------------------------------- Attachments
create table message_files (
  id uuid primary key,
  organisation_id uuid not null references organisations (id),
  channel_id uuid not null,
  message_id uuid references messages (id) on delete cascade,
  uploaded_by uuid, client_uploaded_by uuid,
  filename text not null check (length(filename) between 1 and 200),
  mime text not null, size_bytes bigint not null check (size_bytes > 0), sha256 text not null, object_key text not null unique,
  status text not null default 'uploading' check (status in ('uploading', 'checking', 'clean', 'blocked', 'failed')),
  scan_result text not null default '', scanned_at timestamptz, scan_attempts integer not null default 0,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, channel_id) references channels (organisation_id, id),
  foreign key (organisation_id, uploaded_by) references people (organisation_id, id),
  foreign key (organisation_id, client_uploaded_by) references client_users (organisation_id, id),
  check ((uploaded_by is null) <> (client_uploaded_by is null))
);
create index message_files_message_idx on message_files (message_id);
create index message_files_checking_idx on message_files (organisation_id) where status = 'checking';

-- ---------------------------------------------------------------- Exports that need two administrators
create table message_exports (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  channel_id uuid, person_id uuid,              -- one conversation, or everything one person wrote (a subject access request)
  asked_by uuid not null, reason text not null check (length(reason) between 10 and 1000),
  from_at timestamptz, to_at timestamptz,
  status text not null default 'asked' check (status in ('asked', 'approved', 'refused', 'downloaded', 'expired')),
  decided_by uuid, decided_at timestamptz, downloaded_at timestamptz, created_at timestamptz not null default now(),
  foreign key (organisation_id, channel_id) references channels (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id),
  foreign key (organisation_id, asked_by) references people (organisation_id, id),
  check ((channel_id is null) <> (person_id is null)),
  foreign key (organisation_id, decided_by) references people (organisation_id, id),
  check (decided_by is null or decided_by <> asked_by)
);

-- ---------------------------------------------------------------- Personal quiet hours
alter table people add column quiet_from time, add column quiet_to time;

-- ---------------------------------------------------------------- Row level security and grants
do $$ declare t text; begin
  foreach t in array array['message_withdrawals', 'message_acks', 'channel_deliveries', 'client_channel_reads', 'message_files', 'message_exports'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (organisation_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (organisation_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
grant select, insert on message_withdrawals, message_acks to vardren_app;
grant select, insert, update on channel_deliveries, client_channel_reads, message_files, message_exports to vardren_app;
grant update (quiet_from, quiet_to) on people to vardren_app;

-- ---------------------------------------------------------------- Retention and erasure respect holds
-- Replaces the earlier version: held channels are kept, and a channel's own shorter or longer period wins over the company's.
create or replace function purge_messages(p_before timestamptz, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '27 days' then raise exception 'not allowed'; end if;
  delete from messages where id in (
    select m.id from messages m join channels c on c.id = m.channel_id
    where m.organisation_id = org and c.hold_at is null and c.retention_months is null and m.created_at < p_before
    order by m.created_at limit least(p_max, 5000));
  get diagnostics n = row_count;
  return n;
end $$;
-- Channels with their own period. Never shorter than four weeks, never while held.
create function purge_channel_messages(p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null then raise exception 'not allowed'; end if;
  delete from messages where id in (
    select m.id from messages m join channels c on c.id = m.channel_id
    where m.organisation_id = org and c.hold_at is null and c.retention_months is not null and m.created_at < now() - make_interval(months => c.retention_months)
    order by m.created_at limit least(p_max, 5000));
  get diagnostics n = row_count;
  return n;
end $$;
-- A data protection erasure: the words go, the fact that a message was sent stays. Held channels are left alone and counted.
create function erase_person_messages(p_person uuid) returns table (erased integer, held integer) language plpgsql security definer set search_path = public, pg_temp as $$
declare org uuid := nullif(current_setting('app.org_id', true), '')::uuid; e integer; h integer;
begin
  if org is null then raise exception 'not allowed'; end if;
  select count(*) into h from messages m join channels c on c.id = m.channel_id where m.organisation_id = org and m.author_id = p_person and c.hold_at is not null;
  update messages m set body = 'Removed at the request of the person who wrote it.' from channels c
    where c.id = m.channel_id and m.organisation_id = org and m.author_id = p_person and c.hold_at is null and m.body <> 'Removed at the request of the person who wrote it.';
  get diagnostics e = row_count;
  update message_files f set status = 'failed', scan_result = 'Erased' from channels c where c.id = f.channel_id and f.organisation_id = org and f.uploaded_by = p_person and c.hold_at is null;
  return query select e, h;
end $$;
revoke all on function purge_channel_messages(integer), erase_person_messages(uuid) from public;
grant execute on function purge_channel_messages(integer), erase_person_messages(uuid) to vardren_app;

create trigger live_acks after insert on message_acks for each row execute function announce_change('chat');
