-- Evidence bundles and working copies, verified sharing, intelligence access, screening history, patrol questions, pay premiums, client delivery, limits.
alter table records add column data jsonb not null default '{}'::jsonb;
alter table evidence add column exhibit text not null default '', add column parent_id uuid, add column last_verified_at timestamptz,
  add foreign key (organisation_id, parent_id) references evidence (organisation_id, id);
alter table shares add column recipient_email text not null default '', add column watermark boolean not null default false;
alter table people add column employee_no text not null default '';
alter table sites add column latitude double precision, add column longitude double precision, add column radius_metres integer not null default 200;
alter table shifts add column start_distance integer;
alter table patrol_scans add column answers jsonb not null default '[]'::jsonb, add column method text not null default 'tap';
alter table pay_rates add column night_multiplier numeric(4, 2), add column weekend_multiplier numeric(4, 2), add column holiday_multiplier numeric(4, 2);
alter table organisations add column seat_limit integer, add column site_limit integer;
alter table theo_messages add column sources jsonb not null default '[]'::jsonb;

create table record_links (
  organisation_id uuid not null, a uuid not null, b uuid not null, created_by uuid not null, created_at timestamptz not null default now(),
  primary key (a, b), check (a < b),
  foreign key (organisation_id, a) references records (organisation_id, id), foreign key (organisation_id, b) references records (organisation_id, id)
);
create table share_codes (
  id bigserial primary key, organisation_id uuid not null, share_id uuid not null, code_hash text not null, attempts integer not null default 0,
  expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default now(),
  foreign key (organisation_id, share_id) references shares (organisation_id, id)
);
create table share_sessions (
  token_hash text primary key, organisation_id uuid not null, share_id uuid not null, expires_at timestamptz not null,
  foreign key (organisation_id, share_id) references shares (organisation_id, id)
);
-- Why someone opened intelligence, and until when. Never changed afterwards.
create table intel_access (
  id bigserial primary key, organisation_id uuid not null, person_id uuid not null, reason text not null, expires_at timestamptz not null, created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index intel_access_idx on intel_access (organisation_id, person_id, expires_at desc);
create table clearance_requests (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null, person_id uuid not null, capability text not null, reason text not null default '',
  status text not null default 'requested' check (status in ('requested', 'approved', 'refused')), requested_by uuid not null, decided_by uuid, created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id), foreign key (organisation_id, requested_by) references people (organisation_id, id)
);
create unique index clearance_once on clearance_requests (person_id, capability) where status = 'requested';
create table screening_history (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null, item_id uuid not null, from_day date not null, to_day date not null check (to_day >= from_day),
  activity text not null, detail text not null, verified_by uuid, verified_at timestamptz, created_at timestamptz not null default now(),
  unique (organisation_id, id), foreign key (organisation_id, item_id) references items (organisation_id, id)
);
create table briefing_reads (
  organisation_id uuid not null, item_id uuid not null, person_id uuid not null, version integer not null, read_at timestamptz not null default now(),
  primary key (item_id, person_id, version),
  foreign key (organisation_id, item_id) references items (organisation_id, id), foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create table report_schedules (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null, site_id uuid not null, recipient text not null, recipient_email text not null,
  every text not null check (every in ('week', 'month')), next_on date not null, active boolean not null default true, created_by uuid not null, created_at timestamptz not null default now(),
  foreign key (organisation_id, site_id) references sites (organisation_id, id), foreign key (organisation_id, created_by) references people (organisation_id, id)
);

do $$ declare t text; begin
  foreach t in array array['record_links', 'share_codes', 'share_sessions', 'intel_access', 'clearance_requests', 'screening_history', 'briefing_reads', 'report_schedules'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
create trigger intel_access_append_only before update or delete on intel_access for each row execute function refuse_change();
grant select, insert on intel_access, briefing_reads to vardren_app;
grant select, insert, delete on record_links, share_sessions to vardren_app;
grant select, insert, update on share_codes, clearance_requests, report_schedules to vardren_app;
grant select, insert, update, delete on screening_history to vardren_app;
grant usage on sequence share_codes_id_seq, intel_access_id_seq to vardren_app;
