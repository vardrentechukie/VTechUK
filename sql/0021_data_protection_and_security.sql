-- Data protection: the notice everyone acknowledges, the DPIA's review record, subject access requests and complaints, and the breach register.
-- Company tables follow the same rules as the rest: organisation_id, a composite (organisation_id, id) key for anything referred to, composite
-- foreign keys, forced row level security on app.org_id, and only the grants each table needs.

-- A company may publish its own version of the notice. Until it does, everyone sees the baseline in src/domain/data-protection.ts.
-- Published versions are never changed: a correction is a new version.
create table dp_notice_versions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  version text not null check (version ~ '^[0-9]{4}\.[0-9]{1,3}$'),
  title text not null check (length(title) between 3 and 160),
  summary text not null check (length(summary) between 3 and 1000),
  body_markdown text not null check (length(body_markdown) between 20 and 40000),
  dpia_version text not null,
  published_by uuid,
  published_at timestamptz not null default now(),
  requires_reack boolean not null default true,
  unique (organisation_id, version),
  unique (organisation_id, id),
  foreign key (organisation_id, published_by) references people (organisation_id, id)
);
create index dp_notice_latest on dp_notice_versions (organisation_id, published_at desc);

-- Who acknowledged which version, and when. Append-only: the application can add a row, never change or remove one.
-- subject_id is a person or a client login, so it has no single foreign key; row level security still holds it to its company.
-- ip_hash is a keyed HMAC of the address, never the address itself.
create table dp_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  subject_type text not null check (subject_type in ('person', 'client_user')),
  subject_id uuid not null,
  role text not null check (length(role) <= 40),
  notice_version text not null,
  dpia_version text not null,
  user_agent text not null default '' check (length(user_agent) <= 250),
  ip_hash text not null default '' check (length(ip_hash) <= 64),
  acknowledged_at timestamptz not null default now(),
  unique (organisation_id, subject_type, subject_id, notice_version)
);

-- Vardren's own platform administrators. Not a company table: only the platform role reads or writes it.
create table platform_dp_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  admin_email text not null check (length(admin_email) <= 254),
  notice_version text not null,
  dpia_version text not null,
  acknowledged_at timestamptz not null default now(),
  unique (admin_email, notice_version)
);

create table dpia_reviews (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  dpia_version text not null,
  status text not null check (status in ('draft', 'under_review', 'approved', 'review_due')),
  reviewed_by uuid,
  reviewer_role text not null default '' check (length(reviewer_role) <= 120),
  dpo_name text not null default '' check (length(dpo_name) <= 120),
  residual_risk_note text not null default '' check (length(residual_risk_note) <= 4000),
  next_review_due date not null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'approved' or approved_at is not null),
  unique (organisation_id, id),
  foreign key (organisation_id, reviewed_by) references people (organisation_id, id)
);
create index dpia_reviews_latest on dpia_reviews (organisation_id, created_at desc);

-- Subject access, erasure, rectification and objection requests, and complaints under the Data (Use and Access) Act 2025.
create table dp_requests (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  ref text not null,
  kind text not null check (kind in ('sar', 'erasure', 'rectification', 'objection', 'complaint')),
  requester_name text not null check (length(requester_name) between 2 and 160),
  requester_email text not null check (length(requester_email) <= 254),
  subject_person_id uuid,
  received_at timestamptz not null default now(),
  due_at timestamptz not null,
  paused_days integer not null default 0 check (paused_days between 0 and 365),
  status text not null default 'open' check (status in ('open', 'verifying_id', 'searching', 'redacting', 'responded', 'closed')),
  search_log jsonb not null default '[]'::jsonb check (jsonb_typeof(search_log) = 'array'),
  redaction_checked boolean not null default false,
  outcome_summary text not null default '' check (length(outcome_summary) <= 4000),
  owner_id uuid,
  acknowledged_at timestamptz,
  closed_at timestamptz,
  reminded_on date,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, ref),
  foreign key (organisation_id, subject_person_id) references people (organisation_id, id),
  foreign key (organisation_id, owner_id) references people (organisation_id, id)
);
create index dp_requests_open on dp_requests (organisation_id, due_at) where status not in ('responded', 'closed');

-- Personal data breaches (UK GDPR article 33): every one is recorded, reported or not. The ICO must be told within 72 hours of becoming aware.
create table dp_breaches (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  ref text not null,
  discovered_at timestamptz not null,
  ico_deadline_at timestamptz not null, -- always discovered_at + 72 hours, set by the trigger below
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  affected_count_est integer not null default 0 check (affected_count_est >= 0),
  data_categories text[] not null default '{}',
  summary text not null check (length(summary) between 5 and 4000),
  containment_actions text not null default '' check (length(containment_actions) <= 4000),
  reportable_to_ico boolean not null default false,
  not_reported_rationale text not null default '' check (length(not_reported_rationale) <= 4000),
  ico_reference text not null default '' check (length(ico_reference) <= 80),
  ico_notified_at timestamptz,
  subjects_notified_at timestamptz,
  owner_id uuid,
  status text not null default 'investigating' check (status in ('investigating', 'contained', 'reported', 'closed')),
  alerted_48_at timestamptz,
  alerted_72_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  -- A breach that is closed without going to the ICO must say why.
  check (status <> 'closed' or reportable_to_ico or length(not_reported_rationale) >= 10),
  check (status <> 'reported' or ico_notified_at is not null),
  unique (organisation_id, id),
  unique (organisation_id, ref),
  foreign key (organisation_id, owner_id) references people (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);
create or replace function set_ico_deadline() returns trigger language plpgsql as $$
begin new.ico_deadline_at := new.discovered_at + interval '72 hours'; return new; end $$;
create trigger dp_breaches_deadline before insert or update of discovered_at on dp_breaches for each row execute function set_ico_deadline();
create index dp_breaches_open on dp_breaches (organisation_id, discovered_at) where status in ('investigating', 'contained');

do $$ declare t text; begin
  foreach t in array array['dp_notice_versions', 'dp_acknowledgements', 'dpia_reviews', 'dp_requests', 'dp_breaches'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
alter table platform_dp_acknowledgements enable row level security;
alter table platform_dp_acknowledgements force row level security;
create policy platform_only on platform_dp_acknowledgements for all to vardren_platform using (true) with check (true);

-- Notices and acknowledgements are evidence: added, never changed or removed by the application. Reviews are a log of their own.
-- Requests and breaches are worked on over days, so they can be updated, but not deleted: the record is the point.
grant select, insert on dp_notice_versions, dp_acknowledgements, dpia_reviews to vardren_app;
grant select, insert, update on dp_requests, dp_breaches to vardren_app;
revoke update, delete on dp_acknowledgements from vardren_app;
grant select, insert on platform_dp_acknowledgements to vardren_platform;

-- Facilities logs, for the retention setting: closed work orders, finished permits and water readings. Never the asbestos or COSHH registers.
create function purge_fm_logs(p_before timestamptz, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer := 0; m integer; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '72 months' then raise exception 'not allowed'; end if;
  delete from legionella_logs where id in (select id from legionella_logs where organisation_id = org and taken_at < p_before limit p_max);
  get diagnostics m = row_count; n := n + m;
  delete from permits_to_work where id in (select id from permits_to_work where organisation_id = org and status in ('closed', 'cancelled') and coalesce(closed_at, created_at) < p_before limit p_max);
  get diagnostics m = row_count; n := n + m;
  delete from work_orders w where w.id in (select id from work_orders where organisation_id = org and status = 'closed' and closed_at < p_before limit p_max)
    and not exists (select 1 from legionella_logs l where l.work_order_id = w.id);
  get diagnostics m = row_count; n := n + m;
  return n;
end $$;
revoke all on function purge_fm_logs(timestamptz, integer) from public;
grant execute on function purge_fm_logs(timestamptz, integer) to vardren_app;
