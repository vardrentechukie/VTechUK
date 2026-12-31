-- Pay rates for a site: security pay often changes from one contract to the next. A site rate can also be for one job title at that site.
alter table pay_rates drop constraint pay_rates_scope_check;
alter table pay_rates add constraint pay_rates_scope_check check (scope in ('Default', 'Role', 'Employee', 'Site'));
alter table pay_rates add column site_id uuid;
alter table pay_rates add constraint pay_rates_site_fk foreign key (organisation_id, site_id) references sites (organisation_id, id);
alter table pay_rates add constraint pay_rates_site_needed check ((scope = 'Site') = (site_id is not null));

-- Each window of a patrol round, once it is over: how many checkpoints were needed and scanned, and whether it was done or missed.
create table patrol_windows (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  round_id uuid not null,
  site_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  needed integer not null,
  done integer not null,
  status text not null check (status in ('done', 'missed')),
  created_at timestamptz not null default now(),
  unique (organisation_id, round_id, starts_at),
  foreign key (organisation_id, round_id) references items (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id)
);
create index patrol_windows_site_idx on patrol_windows (organisation_id, site_id, starts_at desc);
alter table patrol_windows enable row level security;
alter table patrol_windows force row level security;
create policy tenant on patrol_windows using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
grant select, insert on patrol_windows to vardren_app;

-- Inspection and site check forms each company builds. Empty site_ids means every site. A sent form keeps its own copy of the questions.
create table form_templates (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  name text not null check (length(name) between 2 and 80),
  guidance text not null default '',
  site_ids uuid[] not null default '{}',
  questions jsonb not null default '[]',
  needs_photo boolean not null default false,
  client_visible boolean not null default false,
  active boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id)
);
create unique index form_templates_name on form_templates (organisation_id, lower(name)) where active;
alter table form_templates enable row level security;
alter table form_templates force row level security;
create policy tenant on form_templates using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
grant select, insert, update on form_templates to vardren_app;

-- References asked for by email. The referee answers through a link that works once; only a hash of it is kept.
create table reference_requests (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  item_id uuid not null,
  person_id uuid not null,
  token_hash text not null unique,
  asked_by uuid,
  sent_at timestamptz not null default now(),
  reminders integer not null default 0,
  reminded_at timestamptz,
  answered_at timestamptz,
  expires_at timestamptz not null,
  foreign key (organisation_id, item_id) references items (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index reference_requests_open_idx on reference_requests (organisation_id) where answered_at is null;
alter table reference_requests enable row level security;
alter table reference_requests force row level security;
create policy tenant on reference_requests using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
grant select, insert, update on reference_requests to vardren_app;
