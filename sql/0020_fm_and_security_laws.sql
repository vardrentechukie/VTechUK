-- Facilities management alongside security, and the 2025 to 2027 UK law changes.
-- Every link between tenant rows is a composite (organisation_id, id) foreign key, so no row can ever point at another company's data.
-- High-volume, related records get typed tables; light checklists (DPIA, COSHH, golden thread) stay in the items register.

-- Sites: what Martyn's Law and the Building Safety Act ask about the building.
alter table sites add column expected_capacity integer check (expected_capacity is null or expected_capacity >= 0);
alter table sites add column height_metres numeric(6, 1) check (height_metres is null or height_metres >= 0);
alter table sites add column storeys integer check (storeys is null or storeys >= 0);
alter table sites add column residential_units integer not null default 0 check (residential_units >= 0);
alter table sites add column responsible_person text not null default '' check (length(responsible_person) <= 120);

-- People: who pays them (ACS 4.2.1), the overseas criminal record check (SIA), and the union rights notice (ERA 2025, from 1 January 2027).
-- Kept apart from employment_type (the contract: permanent, zero hours and so on), which says nothing about who pays them.
alter table people add column engaged_as text not null default 'paye' check (engaged_as in ('paye', 'director_paye', 'subcontractor', 'psc_flagged'));
alter table people add column overseas_check text not null default 'none' check (overseas_check in ('none', 'needs_check', 'verified'));
alter table people add column union_notice_at timestamptz;

create table fm_contractors (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  name text not null check (length(name) between 2 and 160),
  trade text not null default '' check (length(trade) <= 80),
  is_security boolean not null default false,
  acs_approved boolean not null default false,
  insurance_expires date,
  accreditations text[] not null default '{}',
  schemes text[] not null default '{}',
  email text not null default '' check (length(email) <= 200),
  phone text not null default '' check (length(phone) <= 40),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, id)
);

create table fm_assets (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  site_id uuid not null,
  building text not null default '' check (length(building) <= 80),
  zone text not null default '' check (length(zone) <= 80),
  name text not null check (length(name) between 2 and 160),
  tag text not null check (length(tag) between 2 and 40),
  category text not null default '' check (length(category) <= 80),
  criticality text not null default 'standard' check (criticality in ('critical', 'high', 'standard')),
  manufacturer text not null default '' check (length(manufacturer) <= 80),
  model text not null default '' check (length(model) <= 80),
  condition text not null default 'good' check (condition in ('good', 'fair', 'poor', 'failed')),
  installed_on date,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, tag),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);

create table statutory_schedules (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  site_id uuid not null,
  asset_id uuid,
  regime text not null,
  title text not null check (length(title) between 2 and 160),
  interval_days integer check (interval_days is null or interval_days between 1 and 3660),
  last_done_on date,
  next_due_on date,
  provider text not null default '' check (length(provider) <= 160),
  certificate_ref text not null default '' check (length(certificate_ref) <= 80),
  document_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, asset_id) references fm_assets (organisation_id, id),
  foreign key (organisation_id, document_id) references documents (organisation_id, id)
);

create table work_orders (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  reference text not null,
  site_id uuid not null,
  asset_id uuid,
  title text not null check (length(title) between 2 and 160),
  detail text not null default '' check (length(detail) <= 4000),
  priority text not null check (priority in ('P1', 'P2', 'P3', 'P4')),
  source text not null check (source in ('field_patrol', 'legionella_alert', 'ppm_defect', 'office', 'client_portal')),
  status text not null default 'open' check (status in ('open', 'assigned', 'in_progress', 'awaiting_signoff', 'closed')),
  sla_due_at timestamptz not null,
  assigned_to uuid,
  contractor_id uuid,
  parts_pence integer not null default 0 check (parts_pence >= 0),
  labour_pence integer not null default 0 check (labour_pence >= 0),
  raised_by uuid,
  raised_by_client uuid,
  completed_by uuid,
  completed_at timestamptz,
  closed_by uuid,
  closed_at timestamptz,
  closing_note text not null default '' check (length(closing_note) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, reference),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, asset_id) references fm_assets (organisation_id, id),
  foreign key (organisation_id, assigned_to) references people (organisation_id, id),
  foreign key (organisation_id, contractor_id) references fm_contractors (organisation_id, id),
  foreign key (organisation_id, raised_by) references people (organisation_id, id),
  foreign key (organisation_id, raised_by_client) references client_users (organisation_id, id),
  foreign key (organisation_id, completed_by) references people (organisation_id, id),
  foreign key (organisation_id, closed_by) references people (organisation_id, id)
);
create index work_orders_open_idx on work_orders (organisation_id, status, sla_due_at) where status <> 'closed';

create table rams (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  contractor_id uuid not null,
  site_id uuid not null,
  title text not null check (length(title) between 2 and 160),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  valid_until date,
  document_id uuid,
  submitted_by uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text not null default '' check (length(review_note) <= 1000),
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, contractor_id) references fm_contractors (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, document_id) references documents (organisation_id, id),
  foreign key (organisation_id, submitted_by) references people (organisation_id, id),
  foreign key (organisation_id, reviewed_by) references people (organisation_id, id)
);

create table permits_to_work (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  reference text not null,
  site_id uuid not null,
  contractor_id uuid,
  rams_id uuid,
  type text not null check (type in ('Hot works', 'Working at height', 'Confined space', 'Electrical isolation', 'Intrusive fabric')),
  description text not null check (length(description) between 2 and 2000),
  location text not null default '' check (length(location) <= 200),
  valid_from timestamptz not null,
  valid_until timestamptz not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'closed', 'cancelled')),
  fire_watch boolean not null default false,
  isolation_confirmed boolean not null default false,
  asbestos_signoff boolean not null default false,
  created_by uuid not null,
  activated_by uuid,
  activated_at timestamptz,
  closed_by uuid,
  closed_at timestamptz,
  overdue_alerted_at timestamptz,
  created_at timestamptz not null default now(),
  check (valid_until > valid_from),
  unique (organisation_id, id),
  unique (organisation_id, reference),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, contractor_id) references fm_contractors (organisation_id, id),
  foreign key (organisation_id, rams_id) references rams (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id),
  foreign key (organisation_id, activated_by) references people (organisation_id, id),
  foreign key (organisation_id, closed_by) references people (organisation_id, id)
);
create index permits_live_idx on permits_to_work (organisation_id, valid_until) where status = 'active';

create table asbestos_register (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  site_id uuid not null,
  zone text not null check (length(zone) between 1 and 160),
  material text not null check (length(material) between 1 and 160),
  product_type text not null default '' check (length(product_type) <= 80),
  risk_score integer not null check (risk_score between 0 and 24),
  condition text not null default '' check (length(condition) <= 80),
  action text not null default '' check (length(action) <= 500),
  reinspect_on date,
  rd_survey_completed boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);

create table legionella_logs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  site_id uuid not null,
  asset_id uuid,
  outlet text not null check (length(outlet) between 1 and 120),
  outlet_type text not null check (outlet_type in ('cold', 'hot', 'tmv')),
  temp_c numeric(4, 1) not null check (temp_c between -10 and 100),
  compliant boolean not null,
  taken_at timestamptz not null default now(),
  taken_by uuid not null,
  work_order_id uuid,
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, asset_id) references fm_assets (organisation_id, id),
  foreign key (organisation_id, taken_by) references people (organisation_id, id),
  foreign key (organisation_id, work_order_id) references work_orders (organisation_id, id)
);

create table fgas_assets (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  site_id uuid not null,
  asset_id uuid,
  name text not null check (length(name) between 2 and 160),
  refrigerant text not null,
  charge_kg numeric(8, 2) not null check (charge_kg > 0),
  gwp integer not null,
  co2e_tonnes numeric(10, 2) not null,
  leak_detection boolean not null default false,
  interval_months integer,
  last_check_on date,
  next_check_on date,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, asset_id) references fm_assets (organisation_id, id)
);

-- Shift notice, for the Employment Rights Act rules on short-notice changes still to come: every publish, move and cancel, with the notice given.
create table shift_notice_log (
  id bigserial primary key,
  organisation_id uuid not null references organisations (id),
  shift_id uuid not null,
  person_id uuid,
  event text not null check (event in ('published', 'changed', 'cancelled')),
  starts_at timestamptz not null,
  notice_hours numeric(8, 1) not null,
  created_at timestamptz not null default now(),
  -- No key to shifts: this is history, and a shift can be deleted. Row level security still holds every entry to its own company.
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index shift_notice_person_idx on shift_notice_log (organisation_id, person_id, created_at desc);
create or replace function log_shift_notice() returns trigger language plpgsql as $$
declare e text;
begin
  if tg_op = 'DELETE' then
    if old.person_id is not null and old.status = 'scheduled' and old.starts_at > now() and current_setting('app.deleting_org', true) is distinct from old.organisation_id::text then
      insert into shift_notice_log (organisation_id, shift_id, person_id, event, starts_at, notice_hours) values (old.organisation_id, old.id, old.person_id, 'cancelled', old.starts_at, round((extract(epoch from (old.starts_at - now())) / 3600)::numeric, 1));
    end if;
    return old;
  end if;
  if new.person_id is null then return new; end if;
  if tg_op = 'INSERT' then e := case when new.status = 'scheduled' then 'published' end;
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then e := 'cancelled';
  elsif new.status = 'scheduled' and old.status = 'draft' then e := 'published';
  elsif new.status = 'scheduled' and (new.starts_at <> old.starts_at or new.ends_at <> old.ends_at or new.person_id is distinct from old.person_id) then e := 'changed';
  end if;
  if e is not null and new.starts_at > now() then
    insert into shift_notice_log (organisation_id, shift_id, person_id, event, starts_at, notice_hours) values (new.organisation_id, new.id, coalesce(case when e = 'cancelled' then old.person_id end, new.person_id), e, new.starts_at, round((extract(epoch from (new.starts_at - now())) / 3600)::numeric, 1));
  end if;
  return new;
end $$;
create trigger shifts_notice after insert or update or delete on shifts for each row execute function log_shift_notice();

do $$ declare t text; begin
  foreach t in array array['fm_contractors', 'fm_assets', 'statutory_schedules', 'work_orders', 'rams', 'permits_to_work', 'asbestos_register', 'legionella_logs', 'fgas_assets', 'shift_notice_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, update on fm_contractors, fm_assets, statutory_schedules, work_orders, rams, permits_to_work, asbestos_register, fgas_assets to vardren_app;
grant select, insert on legionella_logs, shift_notice_log to vardren_app;
grant usage on sequence shift_notice_log_id_seq to vardren_app;
