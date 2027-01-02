-- Payroll, billing, TUPE and pay by exception, for larger security and cleaning contracts. Money is whole pence and time whole minutes.
-- Company tables follow the usual rules: organisation_id, composite (organisation_id, id) keys and foreign keys, forced row level security.

-- People: continuous service kept across a TUPE transfer, how holiday is paid, holiday carried over, and protected pay.
alter table people add column continuous_service_date date;
alter table people add column holiday_basis text not null default 'fixed' check (holiday_basis in ('fixed', 'irregular_accrued', 'rolled_up_1207'));
alter table people add column holiday_carry_minutes integer not null default 0 check (holiday_carry_minutes >= 0);
alter table people add column tupe_transfer_id uuid;
alter table people add column rate_protected boolean not null default false;
alter table people add column rate_protected_until date;

-- Sites: finance codes, the purchase order, a fixed monthly fee, contracted hours, and automatic approval of clean shifts.
alter table sites add column cost_centre text not null default '' check (length(cost_centre) <= 40);
alter table sites add column gl_account text not null default '' check (length(gl_account) <= 40);
alter table sites add column po_number text not null default '' check (length(po_number) <= 60);
alter table sites add column po_limit_pence bigint check (po_limit_pence is null or po_limit_pence > 0);
alter table sites add column monthly_retainer_pence bigint not null default 0 check (monthly_retainer_pence >= 0);
alter table sites add column contracted_hours_week numeric(8, 2) not null default 0 check (contracted_hours_week >= 0);
alter table sites add column auto_approve_shifts boolean not null default false;
alter table sites add column auto_approve_tolerance_minutes integer not null default 10 check (auto_approve_tolerance_minutes between 0 and 60);
alter table sites add column require_geofence_for_auto_approve boolean not null default true;

-- Pay rates: a floor, and protection after a TUPE transfer. A protected rate can only be lowered with a fresh sign-in and a reason.
alter table pay_rates add column min_hourly_pence integer check (min_hourly_pence is null or min_hourly_pence > 0);
alter table pay_rates add column tupe_protected boolean not null default false;

-- Weekly overtime bands, for the whole company or one site.
create table overtime_bands (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  name text not null check (length(name) between 2 and 60),
  site_id uuid,
  after_weekly_minutes integer not null check (after_weekly_minutes >= 0 and after_weekly_minutes <= 10080),
  multiplier numeric(4, 2) not null check (multiplier >= 1.00 and multiplier <= 4.00),
  priority integer not null default 1,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id)
);

-- What each client is charged: by client, optionally by site and job title, with enhancements and a call-out fee.
create table charge_rates (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  client_id uuid not null,
  site_id uuid,
  job_title text not null default '' check (length(job_title) <= 80),
  hourly_pence integer not null check (hourly_pence between 1 and 1000000),
  night_multiplier numeric(4, 2) not null default 1.00 check (night_multiplier between 1 and 4),
  weekend_multiplier numeric(4, 2) not null default 1.00 check (weekend_multiplier between 1 and 4),
  holiday_multiplier numeric(4, 2) not null default 1.00 check (holiday_multiplier between 1 and 4),
  overtime_multiplier numeric(4, 2) not null default 1.00 check (overtime_multiplier between 1 and 4),
  callout_flat_pence integer not null default 0 check (callout_flat_pence between 0 and 10000000),
  starts_on date not null,
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, client_id) references items (organisation_id, id),
  foreign key (organisation_id, site_id) references sites (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);

-- Credit notes for chosen lines of an issued invoice. The invoice itself never changes.
create table credit_notes (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  invoice_id uuid not null,
  number text not null,
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  net_pence bigint not null check (net_pence <= 0),
  vat_pence bigint not null check (vat_pence <= 0),
  total_pence bigint not null check (total_pence <= 0),
  reason text not null check (length(reason) between 3 and 1000),
  issued_on date not null default current_date,
  issued_by uuid not null,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, number),
  foreign key (organisation_id, invoice_id) references invoices (organisation_id, id),
  foreign key (organisation_id, issued_by) references people (organisation_id, id)
);

create table tupe_transfers (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  reference text not null,
  direction text not null check (direction in ('in', 'out')),
  counterparty_name text not null check (length(counterparty_name) between 2 and 160),
  transfer_date date not null,
  target_site_id uuid,
  eli_received_on date,
  consultation_started_on date,
  status text not null default 'draft' check (status in ('draft', 'eli_verified', 'consultation', 'completed', 'cancelled')),
  notes text not null default '' check (length(notes) <= 4000),
  created_by uuid not null,
  completed_by uuid,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'completed' or (completed_by is not null and completed_at is not null)),
  unique (organisation_id, id),
  unique (organisation_id, reference),
  foreign key (organisation_id, target_site_id) references sites (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id),
  foreign key (organisation_id, completed_by) references people (organisation_id, id)
);

create table tupe_employees (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  transfer_id uuid not null,
  person_id uuid,
  full_name text not null check (length(full_name) between 2 and 160),
  email text not null check (length(email) <= 254),
  employee_no text not null default '' check (length(employee_no) <= 40),
  job_title text not null default '' check (length(job_title) <= 80),
  continuous_service_date date not null,
  protected_hourly_pence integer not null check (protected_hourly_pence between 1 and 1000000),
  holiday_basis text not null default 'fixed' check (holiday_basis in ('fixed', 'irregular_accrued', 'rolled_up_1207')),
  holiday_balance_minutes integer not null default 0 check (holiday_balance_minutes between 0 and 60000),
  sia_licence_number text not null default '' check (length(sia_licence_number) <= 20),
  sia_expiry date,
  bs7858_carried_over boolean not null default false,
  pre_transfer_vetting_ref text not null default '' check (length(pre_transfer_vetting_ref) <= 80),
  terms_notes text not null default '' check (length(terms_notes) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'imported', 'skipped')),
  unique (organisation_id, id),
  unique (organisation_id, transfer_id, email),
  foreign key (organisation_id, transfer_id) references tupe_transfers (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
alter table people add foreign key (organisation_id, tupe_transfer_id) references tupe_transfers (organisation_id, id);

-- Shifts: how each was approved, and why one was kept for a person to check.
alter table shifts add column approval_mode text not null default 'manual' check (approval_mode in ('manual', 'auto_exception'));
alter table shifts add column exception_reasons text[] not null default '{}';
alter table shifts add column geofence_ok boolean;
alter table shifts add column auto_approved_at timestamptz;
create index shifts_exceptions on shifts (organisation_id, site_id) where status = 'finished' and cardinality(exception_reasons) > 0;

do $$ declare t text; begin
  foreach t in array array['overtime_bands', 'charge_rates', 'credit_notes', 'tupe_transfers', 'tupe_employees'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, update on overtime_bands, charge_rates, tupe_transfers, tupe_employees to vardren_app;
-- A credit note is a financial record: issued once, never edited or removed.
grant select, insert on credit_notes to vardren_app;

-- A closed work order's call-out is invoiced once.
alter table work_orders add column invoice_id uuid;
alter table work_orders add foreign key (organisation_id, invoice_id) references invoices (organisation_id, id);
