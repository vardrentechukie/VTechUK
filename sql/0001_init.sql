-- Vardren core schema. Applied by the migration runner as the owner role, never by the app.
-- Every tenant table has organisation_id and FORCE row level security keyed on app.org_id,
-- which the application sets per transaction (see src/server/db.ts withTenant).

create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'vardren_app') then
    create role vardren_app nologin;
  end if;
  -- Runs the overdue sweep across organisations. Owns no data; bypasses RLS for that one function only.
  if not exists (select 1 from pg_roles where rolname = 'vardren_sweeper') then
    create role vardren_sweeper nologin bypassrls;
  end if;
end $$;

create table organisations (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null,
  created_at timestamptz not null default now()
);

create table sites (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  name text not null,
  created_at timestamptz not null default now()
);

create table people (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  identity_subject text not null,
  display_name text not null,
  role text not null check (role in ('officer', 'supervisor', 'controller', 'administrator')),
  site_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (organisation_id, identity_subject)
);

create table records (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  site_id uuid references sites (id),
  type text not null check (type in ('incident', 'notebook_entry', 'lone_worker_check', 'patrol_checkpoint', 'form_submission')),
  reference text not null,
  title text not null,
  body text not null default '',
  status text not null check (status in ('draft', 'pending', 'active', 'overdue', 'approved', 'rejected', 'resolved', 'locked', 'archived', 'failed')),
  author_id uuid not null references people (id),
  due_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, reference)
);
create index records_scope_idx on records (organisation_id, site_id, status);
create index records_due_idx on records (due_at) where status = 'active';

-- Every version of a record, including the first. Insert only.
create table record_versions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  record_id uuid not null references records (id),
  version integer not null,
  title text not null,
  body text not null,
  status text not null,
  changed_by uuid not null references people (id),
  reason text not null,
  created_at timestamptz not null default now(),
  unique (record_id, version)
);

-- Append only. Nothing may update or delete an audit event.
create table audit_events (
  id bigserial primary key,
  organisation_id uuid not null references organisations (id),
  actor_id uuid references people (id),
  action text not null,
  record_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create function audit_events_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'audit_events is append-only';
end $$;

create trigger audit_events_no_change
  before update or delete on audit_events
  for each row execute function audit_events_immutable();

-- Row level security: the application role sees only its organisation.
alter table sites enable row level security;
alter table people enable row level security;
alter table records enable row level security;
alter table record_versions enable row level security;
alter table audit_events enable row level security;
alter table sites force row level security;
alter table people force row level security;
alter table records force row level security;
alter table record_versions force row level security;
alter table audit_events force row level security;

create policy tenant_isolation on sites
  using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy tenant_isolation on people
  using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy tenant_isolation on records
  using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy tenant_isolation on record_versions
  using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy tenant_isolation on audit_events
  using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);

grant usage on schema public to vardren_app;
grant select, insert on organisations, sites, record_versions, audit_events to vardren_app;
grant select, insert, update on people to vardren_app;
grant select, insert, update on records to vardren_app;
grant usage, select on sequence audit_events_id_seq to vardren_app;

-- The overdue sweep. It is the only cross-tenant path, and it writes its own audit events.
-- Output columns are prefixed so they cannot clash with table columns inside the function.
create function sweep_overdue_lone_workers()
returns table (out_record_id uuid, out_organisation_id uuid)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with due as (
    update records r
       set status = 'overdue', version = r.version + 1, updated_at = now()
     where r.type = 'lone_worker_check'
       and r.status = 'active'
       and r.due_at < now()
    returning r.id as rid, r.organisation_id as oid
  ), logged as (
    insert into audit_events (organisation_id, actor_id, action, record_id, detail)
    select d.oid, null, 'record.overdue', d.rid, jsonb_build_object('system', 'lone-worker-sweep')
      from due d
    returning id
  )
  select d.rid, d.oid from due d;
end $$;

-- The sweeper needs its own grants on the two tables it touches. It owns no tables.
grant usage on schema public to vardren_sweeper;
grant select, update on records to vardren_sweeper;
grant select, insert on audit_events to vardren_sweeper;
grant usage, select on sequence audit_events_id_seq to vardren_sweeper;

alter function sweep_overdue_lone_workers() owner to vardren_sweeper;
revoke all on function sweep_overdue_lone_workers() from public;
grant execute on function sweep_overdue_lone_workers() to vardren_app;
