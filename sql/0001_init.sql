-- Vardren schema. Applied by scripts/migrate.mjs as the owner role, never by the application.
--
-- Roles (neither is a superuser, neither needs BYPASSRLS, so this works on Cloud SQL):
--   vardren_app       the company service. Sees one organisation at a time, set per transaction in app.org_id.
--   vardren_platform  the platform console. Manages organisations; has no grant on any operational table.
-- References between tenant tables carry organisation_id, so a row can never point into another organisation.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'vardren_app') then create role vardren_app nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'vardren_platform') then create role vardren_platform nologin; end if;
end $$;

create table organisations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  legal_name text not null,
  identity_tenant_id text unique,
  status text not null default 'active' check (status in ('active', 'suspended')),
  plan text not null default 'standard',
  modules text[] not null default '{people,compliance,intelligence,evidence,documents,clients,payroll,theo}',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table sites (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  name text not null,
  address text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, id)
);

create table people (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  identity_subject text,
  email text not null,
  display_name text not null,
  job_title text not null default '',
  role text not null check (role in ('officer', 'supervisor', 'controller', 'administrator')),
  capabilities text[] not null default '{}',
  site_ids uuid[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, email),
  unique (organisation_id, identity_subject)
);

create table records (
  id uuid primary key,
  organisation_id uuid not null references organisations (id),
  site_id uuid,
  type text not null,
  reference text not null,
  title text not null,
  body text not null default '',
  status text not null,
  sensitivity text not null default 'standard' check (sensitivity in ('standard', 'medical', 'intelligence')),
  priority text not null default 'normal' check (priority in ('normal', 'high', 'critical')),
  author_id uuid not null,
  assignee_id uuid,
  occurred_at timestamptz not null default now(),
  interval_minutes integer,
  due_at timestamptz,
  escalated_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, reference),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, author_id) references people (organisation_id, id),
  foreign key (organisation_id, assignee_id) references people (organisation_id, id)
);
create index records_list_idx on records (organisation_id, updated_at desc);
create index records_due_idx on records (organisation_id, due_at) where status in ('active', 'overdue');

create table record_versions (
  id bigserial primary key,
  organisation_id uuid not null,
  record_id uuid not null,
  version integer not null,
  title text not null,
  body text not null,
  status text not null,
  changed_by uuid,
  reason text not null,
  created_at timestamptz not null default now(),
  unique (record_id, version),
  foreign key (organisation_id, record_id) references records (organisation_id, id)
);

-- Registers: licences, leave, vehicles, clients and so on. Each kind is defined in src/domain/register-kinds.ts.
create table items (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  kind text not null,
  reference text not null,
  title text not null,
  data jsonb not null default '{}'::jsonb,
  status text not null,
  site_id uuid,
  person_id uuid,
  expires_on date,
  created_by uuid not null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, reference),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);
create index items_kind_idx on items (organisation_id, kind, updated_at desc);
create index items_expiry_idx on items (organisation_id, expires_on) where expires_on is not null;

create table item_versions (
  id bigserial primary key,
  organisation_id uuid not null,
  item_id uuid not null,
  version integer not null,
  title text not null,
  data jsonb not null,
  status text not null,
  changed_by uuid,
  reason text not null,
  created_at timestamptz not null default now(),
  unique (item_id, version),
  foreign key (organisation_id, item_id) references items (organisation_id, id)
);

create table shifts (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  site_id uuid not null,
  person_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  break_minutes integer not null default 0 check (break_minutes between 0 and 240),
  overtime boolean not null default false,
  status text not null default 'scheduled' check (status in ('scheduled', 'on', 'finished', 'approved', 'paid', 'missed', 'cancelled')),
  started_at timestamptz,
  finished_at timestamptz,
  worked_minutes integer,
  approved_by uuid,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index shifts_when_idx on shifts (organisation_id, starts_at);

create table patrol_scans (
  id uuid primary key,
  organisation_id uuid not null references organisations (id),
  checkpoint_id uuid not null,
  site_id uuid not null,
  person_id uuid not null,
  scanned_at timestamptz not null,
  received_at timestamptz not null default now(),
  foreign key (organisation_id, checkpoint_id) references items (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index patrol_scans_idx on patrol_scans (organisation_id, checkpoint_id, scanned_at desc);

create table evidence (
  id uuid primary key,
  organisation_id uuid not null references organisations (id),
  record_id uuid not null,
  filename text not null,
  mime text not null,
  size_bytes bigint not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_key text not null,
  status text not null default 'uploading' check (status in ('uploading', 'verified', 'failed')),
  uploaded_by uuid not null,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, record_id) references records (organisation_id, id),
  foreign key (organisation_id, uploaded_by) references people (organisation_id, id)
);

create table custody_events (
  id bigserial primary key,
  organisation_id uuid not null,
  evidence_id uuid not null,
  actor_id uuid,
  action text not null,
  detail text not null default '',
  created_at timestamptz not null default now(),
  foreign key (organisation_id, evidence_id) references evidence (organisation_id, id)
);

create table documents (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  title text not null,
  category text not null,
  status text not null default 'draft' check (status in ('draft', 'pending', 'published', 'retired')),
  needs_signature boolean not null default false,
  review_on date,
  current_version integer not null default 0,
  created_by uuid not null,
  submitted_by uuid,
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);

create table document_versions (
  id uuid primary key,
  organisation_id uuid not null,
  document_id uuid not null,
  version integer not null,
  filename text not null,
  mime text not null,
  size_bytes bigint not null,
  sha256 text not null,
  object_key text not null,
  status text not null default 'uploading' check (status in ('uploading', 'verified', 'failed')),
  uploaded_by uuid not null,
  created_at timestamptz not null default now(),
  unique (document_id, version),
  foreign key (organisation_id, document_id) references documents (organisation_id, id)
);

create table document_signatures (
  id bigserial primary key,
  organisation_id uuid not null,
  document_id uuid not null,
  version integer not null,
  person_id uuid not null,
  typed_name text not null,
  sha256 text not null,
  signed_at timestamptz not null default now(),
  unique (document_id, version, person_id),
  foreign key (organisation_id, document_id) references documents (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

-- External sharing. The link works only after a second person approves, and only until it expires.
create table shares (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  kind text not null check (kind in ('evidence', 'document', 'site_report')),
  target_id uuid,
  label text not null,
  snapshot jsonb,
  recipient text not null,
  reason text not null,
  days integer not null check (days between 1 and 30),
  status text not null default 'requested' check (status in ('requested', 'approved', 'refused', 'revoked')),
  token_hash text,
  expires_at timestamptz,
  opened_count integer not null default 0,
  requested_by uuid not null,
  decided_by uuid,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, requested_by) references people (organisation_id, id)
);

create table channels (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  name text not null,
  kind text not null check (kind in ('channel', 'direct', 'announcement')),
  site_id uuid,
  members uuid[],
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id)
);

create table messages (
  id uuid primary key,
  organisation_id uuid not null,
  channel_id uuid not null,
  author_id uuid not null,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  foreign key (organisation_id, channel_id) references channels (organisation_id, id),
  foreign key (organisation_id, author_id) references people (organisation_id, id)
);
create index messages_idx on messages (channel_id, created_at desc);

create table channel_reads (
  organisation_id uuid not null,
  channel_id uuid not null,
  person_id uuid not null,
  read_at timestamptz not null default now(),
  primary key (channel_id, person_id),
  foreign key (organisation_id, channel_id) references channels (organisation_id, id)
);

create table notifications (
  id bigserial primary key,
  organisation_id uuid not null references organisations (id),
  person_id uuid not null,
  title text not null,
  body text not null default '',
  href text not null default '',
  urgent boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index notifications_idx on notifications (organisation_id, person_id, created_at desc);

create table push_subscriptions (
  endpoint text primary key,
  organisation_id uuid not null,
  person_id uuid not null,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

create table outbox (
  id bigserial primary key,
  organisation_id uuid not null references organisations (id),
  channel text not null check (channel in ('email', 'push')),
  payload jsonb not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now()
);
create index outbox_due_idx on outbox (organisation_id, next_attempt_at) where status = 'queued';

create table pay_rates (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  reference text not null,
  scope text not null check (scope in ('Default', 'Role', 'Employee')),
  person_id uuid,
  job_title text,
  hourly_pence integer not null check (hourly_pence between 1 and 1000000),
  overtime_multiplier numeric(4, 2),
  starts_on date not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, reference),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

create table pay_runs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  reference text not null,
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'locked')),
  calculated_by uuid,
  approved_by uuid,
  updated_at timestamptz not null default now(),
  check (period_end >= period_start),
  unique (organisation_id, id),
  unique (organisation_id, reference)
);

create table pay_lines (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  pay_run_id uuid not null,
  person_id uuid not null,
  line jsonb not null,
  fingerprint text not null,
  unique (pay_run_id, person_id),
  foreign key (organisation_id, pay_run_id) references pay_runs (organisation_id, id) on delete cascade,
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

create table theo_messages (
  id bigserial primary key,
  organisation_id uuid not null references organisations (id),
  person_id uuid not null,
  role text not null check (role in ('user', 'theo')),
  body text not null,
  tools text[] not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

create table support_grants (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  code_hash text not null unique,
  reason text not null,
  created_by uuid not null,
  expires_at timestamptz not null,
  redeemed_by text,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);

create table audit_events (
  id bigserial primary key,
  organisation_id uuid not null references organisations (id),
  actor_id uuid,
  action text not null,
  target_type text not null default '',
  target_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_target_idx on audit_events (organisation_id, target_id, id desc);

-- Platform tables. No operational content.
create table platform_admins (
  email text primary key,
  identity_subject text unique,
  active boolean not null default true
);
create table platform_audit (
  id bigserial primary key,
  actor text not null,
  action text not null,
  organisation_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table job_runs (
  id bigserial primary key,
  job text not null,
  ok boolean not null,
  detail jsonb not null default '{}'::jsonb,
  finished_at timestamptz not null default now()
);
create table rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 1
);

-- Append-only tables refuse change even from the owner.
create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;
do $$ declare t text; begin
  foreach t in array array['audit_events', 'custody_events', 'record_versions', 'item_versions', 'document_signatures', 'platform_audit'] loop
    execute format('create trigger %I before update or delete on %I for each row execute function refuse_change()', t || '_append_only', t);
  end loop;
end $$;

-- Row level security on every tenant table, forced so the owner is held to it too.
do $$ declare t text; begin
  foreach t in array array['sites', 'people', 'records', 'record_versions', 'items', 'item_versions', 'shifts', 'patrol_scans',
    'evidence', 'custody_events', 'documents', 'document_versions', 'document_signatures', 'shares', 'channels', 'messages',
    'channel_reads', 'notifications', 'push_subscriptions', 'outbox', 'pay_rates', 'pay_runs', 'pay_lines', 'theo_messages',
    'support_grants', 'audit_events'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
alter table organisations enable row level security;
create policy own_organisation on organisations for all to vardren_app
  using (id = nullif(current_setting('app.org_id', true), '')::uuid) with check (id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_all on organisations for all to vardren_platform using (true) with check (true);

-- The only questions the application may ask before it knows the organisation. They return ids, never content.
create function organisation_for_slug(p_slug text) returns table (id uuid, identity_tenant_id text, status text)
  language sql security definer stable set search_path = public, pg_temp as
  $$ select o.id, o.identity_tenant_id, o.status from organisations o where o.slug = p_slug $$;
create function organisation_for_tenant(p_tenant text) returns table (id uuid, status text)
  language sql security definer stable set search_path = public, pg_temp as
  $$ select o.id, o.status from organisations o where o.identity_tenant_id = p_tenant $$;
create function active_organisation_ids() returns setof uuid
  language sql security definer stable set search_path = public, pg_temp as
  $$ select o.id from organisations o where o.status = 'active' order by o.created_at $$;
revoke all on function organisation_for_slug(text), organisation_for_tenant(text), active_organisation_ids() from public;
grant execute on function organisation_for_slug(text), organisation_for_tenant(text), active_organisation_ids() to vardren_app;

-- Live updates: a change announces the organisation and a topic. No content is broadcast; screens re-read with their own permissions.
create function announce_change() returns trigger language plpgsql as $$
begin
  perform pg_notify('vardren_live', json_build_object('org', new.organisation_id, 'topic', tg_argv[0])::text);
  return null;
end $$;
create trigger live_records after insert or update on records for each row execute function announce_change('records');
create trigger live_shifts after insert or update on shifts for each row execute function announce_change('shifts');
create trigger live_scans after insert on patrol_scans for each row execute function announce_change('patrols');
create trigger live_messages after insert on messages for each row execute function announce_change('chat');
create trigger live_notifications after insert on notifications for each row execute function announce_change('notifications');

grant usage on schema public to vardren_app, vardren_platform;
grant select, update (settings) on organisations to vardren_app;
grant select, insert, update on sites, people, records, items, shifts, evidence, documents, document_versions, shares, channels,
  channel_reads, notifications, outbox, pay_rates, pay_runs, support_grants, rate_limits to vardren_app;
grant select, insert, update, delete on push_subscriptions, pay_lines to vardren_app;
grant select, insert on record_versions, item_versions, patrol_scans, custody_events, document_signatures, messages, theo_messages,
  audit_events, job_runs to vardren_app;
grant select, insert, update on organisations, platform_admins to vardren_platform;
grant select, insert on platform_audit to vardren_platform;
grant select on job_runs to vardren_platform;
grant select, insert, update on rate_limits to vardren_platform;
grant usage on all sequences in schema public to vardren_app;
grant usage on sequence platform_audit_id_seq to vardren_platform;
