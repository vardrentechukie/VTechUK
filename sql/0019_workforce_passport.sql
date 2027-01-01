-- Workforce passport: who is safe, legal, qualified and ready to deploy, worked out from the records and kept alongside them.
-- Screening templates per role, a vetting case timeline, address history, exceptions found in the file, a secure page for the candidate,
-- uploaded vetting documents, a record of who opened sensitive parts, and the assistant's suggestions with the reviewer's decision.

-- What each role needs before someone can work it. The organisation chooses; nothing here claims a standard is met.
create table screening_templates (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  name text not null check (length(name) between 2 and 80),
  licence_type text not null default '',
  references_needed integer not null default 2 check (references_needed between 0 and 10),
  history_years integer not null default 5 check (history_years between 1 and 10),
  address_years integer not null default 5 check (address_years between 0 and 10),
  documents text[] not null default '{}',
  training text[] not null default '{}',
  conditional boolean not null default false,
  recheck_months integer not null default 12 check (recheck_months between 1 and 60),
  approval text not null default 'one' check (approval in ('one', 'two')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, name)
);
alter table people add column template_id uuid;
alter table people add constraint people_template_fk foreign key (organisation_id, template_id) references screening_templates (organisation_id, id);

-- The parts of a vetting case that cannot be worked out from records: who owns a step, when it is due, why it is late, and steps done by hand.
create table vetting_steps (
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  step text not null,
  state text not null default 'todo' check (state in ('todo', 'waiting', 'done', 'not_needed')),
  owner_id uuid,
  due_on date,
  note text not null default '' check (length(note) <= 1000),
  delay text not null default '' check (length(delay) <= 500),
  done_by uuid,
  done_at timestamptz,
  reminded_on date,
  updated_at timestamptz not null default now(),
  primary key (person_id, step),
  foreign key (organisation_id, person_id) references people (organisation_id, id),
  foreign key (organisation_id, owner_id) references people (organisation_id, id)
);
-- Everything that happened in a case, in order. Nobody can change it.
create table vetting_events (
  id bigserial primary key,
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  step text not null default '',
  actor_id uuid,
  by_candidate boolean not null default false,
  what text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index vetting_events_person_idx on vetting_events (organisation_id, person_id, id desc);

create table address_history (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  from_day date not null,
  to_day date,
  address text not null check (length(address) between 3 and 300),
  postcode text not null default '' check (length(postcode) <= 12),
  source text not null default 'office' check (source in ('office', 'candidate')),
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  check (to_day is null or to_day >= from_day),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index address_history_person_idx on address_history (organisation_id, person_id);

-- Something in a file that a person has to look at. Found by the rules or suggested by the assistant; always decided by a person.
create table vetting_exceptions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  code text not null,
  fingerprint text not null,
  severity text not null check (severity in ('low', 'medium', 'high')),
  issue text not null,
  evidence text not null default '',
  recommended text not null default '',
  source text not null default 'rules' check (source in ('rules', 'assistant')),
  status text not null default 'open' check (status in ('open', 'resolved', 'accepted', 'dismissed', 'gone')),
  reviewer_id uuid,
  reason text not null default '',
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (person_id, fingerprint),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

-- A secure page for the person being vetted. Only a hash of the link is kept.
create table vetting_links (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  token_hash text not null unique,
  email text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz,
  reminders integer not null default 0,
  reminded_at timestamptz,
  submitted_at timestamptz,
  closed_at timestamptz,
  details jsonb not null default '{}',
  declarations jsonb not null default '{}',
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index vetting_links_person_idx on vetting_links (organisation_id, person_id);

create table vetting_files (
  id uuid primary key,
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  doc_type text not null,
  filename text not null,
  mime text not null,
  size_bytes bigint not null,
  sha256 text not null,
  object_key text not null,
  status text not null default 'uploading' check (status in ('uploading', 'checking', 'clean', 'blocked', 'failed', 'rejected', 'accepted')),
  scan_result text not null default '',
  scan_attempts integer not null default 0,
  scanned_at timestamptz,
  uploaded_by uuid,
  link_id uuid,
  review_note text not null default '',
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index vetting_files_person_idx on vetting_files (organisation_id, person_id);
create index vetting_files_checking_idx on vetting_files (organisation_id) where status = 'checking';

create table vetting_messages (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  from_candidate boolean not null,
  author_id uuid,
  body text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

-- What the assistant suggested, what it was shown, and what the reviewer decided. Nothing it says takes effect without a person.
create table vetting_assists (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  kind text not null,
  output jsonb not null,
  written_by text not null check (written_by in ('rules', 'assistant')),
  asked_by uuid not null,
  decision text check (decision in ('accepted', 'rejected')),
  decided_by uuid,
  reason text not null default '',
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

-- Who opened the most sensitive parts of a file, and why. Nobody can change it.
create table sensitive_views (
  id bigserial primary key,
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  viewer_id uuid not null,
  what text not null,
  reason text not null check (length(reason) between 5 and 300),
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

-- Site and client rules on top of the licence and induction already asked for.
alter table sites add column required_training text[] not null default '{}';
alter table sites add column no_conditional boolean not null default false;
alter table sites add column vulnerable boolean not null default false;
alter table sites add column keyholding boolean not null default false;

do $$ declare t text; begin
  foreach t in array array['screening_templates', 'vetting_steps', 'vetting_events', 'address_history', 'vetting_exceptions', 'vetting_links', 'vetting_files', 'vetting_messages', 'vetting_assists', 'sensitive_views'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, update on screening_templates, vetting_steps, vetting_exceptions, vetting_links, vetting_files, vetting_assists to vardren_app;
grant select, insert, update, delete on address_history to vardren_app;
grant select, insert on vetting_events, vetting_messages, sensitive_views to vardren_app;
grant usage on sequence vetting_events_id_seq, sensitive_views_id_seq to vardren_app;

create trigger vetting_events_append_only before update or delete on vetting_events for each row execute function refuse_change();
create trigger sensitive_views_append_only before update or delete on sensitive_views for each row execute function refuse_change();

create or replace function refuse_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and tg_table_name in ('record_versions', 'item_versions', 'licence_checks', 'responses', 'vetting_events', 'sensitive_views') and current_setting('app.purging', true) = 'on' then return old; end if;
  if tg_op = 'DELETE' and tg_table_name <> 'platform_audit' and nullif(current_setting('app.deleting_org', true), '') = old.organisation_id::text then return old; end if;
  raise exception '% is append-only', tg_table_name;
end $$;

-- Leavers' papers go under the organisation's retention choice, never sooner than 23 months after they left (right to work: the
-- employment and two years after). Their vetting file goes with them.
create or replace function purge_items(p_what text, p_before timestamptz, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare ids uuid[]; gone uuid[]; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '27 days' or p_what not in ('intelligence', 'leavers') or (p_what = 'leavers' and p_before > now() - interval '23 months') then raise exception 'not allowed'; end if;
  select array_agg(id) into ids from (select i.id from items i left join people p on p.id = i.person_id where i.organisation_id = org and case p_what
      when 'intelligence' then i.kind in ('subject', 'vehicle', 'exclusion') and i.updated_at < p_before and (i.status = 'closed' or i.expires_on < p_before::date)
      else i.kind in ('licence', 'training', 'right-to-work', 'screening', 'induction', 'absence', 'leave', 'availability', 'restriction', 'onboarding', 'reference') and p.stage = 'left' and p.ends_on < p_before::date end
    order by i.updated_at limit least(p_max, 500) for update of i) x;
  if p_what = 'leavers' then
    select array_agg(id) into gone from people where organisation_id = org and stage = 'left' and ends_on < p_before::date;
    delete from person_notes n using people p where p.id = n.person_id and n.organisation_id = org and p.stage = 'left' and p.ends_on < p_before::date;
    if gone is not null then
      perform set_config('app.purging', 'on', true);
      delete from vetting_events where person_id = any(gone);
      delete from sensitive_views where person_id = any(gone);
      perform set_config('app.purging', '', true);
      delete from vetting_steps where person_id = any(gone);
      delete from address_history where person_id = any(gone);
      delete from vetting_exceptions where person_id = any(gone);
      delete from vetting_messages where person_id = any(gone);
      delete from vetting_assists where person_id = any(gone);
      delete from vetting_links where person_id = any(gone);
      update vetting_files set status = 'failed', scan_result = 'Deleted under the retention rules', filename = 'deleted' where person_id = any(gone) and status <> 'failed';
    end if;
  end if;
  if ids is null then return 0; end if;
  perform set_config('app.purging', 'on', true);
  delete from reference_requests where item_id = any(ids);
  delete from licence_checks where item_id = any(ids);
  delete from screening_history where item_id = any(ids);
  delete from item_versions where item_id = any(ids);
  delete from items where id = any(ids);
  perform set_config('app.purging', '', true);
  return cardinality(ids);
end $$;
