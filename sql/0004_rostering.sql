-- Rostering: drafts, open shifts, assignments and answers, patterns, templates, bulk runs, coverage, swaps, and overrides that can never be rewritten.
alter table people add column team text not null default '', add column starts_on date, add column ends_on date, add check (ends_on is null or starts_on is null or ends_on >= starts_on);

create table roster_patterns (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), name text not null,
  cycle_days integer not null check (cycle_days between 1 and 84), active boolean not null default true, created_by uuid not null, created_at timestamptz not null default now(),
  unique (organisation_id, id), foreign key (organisation_id, created_by) references people (organisation_id, id)
);
-- A day with no row is a day off.
create table roster_pattern_days (
  organisation_id uuid not null, pattern_id uuid not null, day integer not null check (day >= 0), kind text not null default 'day' check (kind in ('day', 'night', 'early', 'late', 'other')),
  starts time not null, ends time not null, break_minutes integer not null default 0 check (break_minutes between 0 and 240),
  primary key (pattern_id, day), foreign key (organisation_id, pattern_id) references roster_patterns (organisation_id, id)
);
create table shift_templates (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), name text not null, kind text not null default 'day' check (kind in ('day', 'night', 'early', 'late', 'other')),
  starts time not null, ends time not null, break_minutes integer not null default 0 check (break_minutes between 0 and 240), role text not null default '', qualifications text[] not null default '{}',
  instructions text not null default '', site_id uuid, headcount integer not null default 1 check (headcount between 1 and 50), pattern_id uuid, version integer not null default 1,
  active boolean not null default true, created_by uuid not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (organisation_id, id), foreign key (organisation_id, site_id) references sites (organisation_id, id), foreign key (organisation_id, pattern_id) references roster_patterns (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);
-- A pattern that keeps itself going: every morning the rota is drafted this many weeks ahead.
create table standing_rosters (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), name text not null, site_id uuid not null, pattern_id uuid not null, anchor date not null,
  role text not null default '', qualifications text[] not null default '{}', instructions text not null default '', weeks_ahead integer not null check (weeks_ahead between 1 and 12),
  made_to date not null, ends_on date, active boolean not null default true, created_by uuid not null, created_at timestamptz not null default now(),
  unique (organisation_id, id), foreign key (organisation_id, site_id) references sites (organisation_id, id), foreign key (organisation_id, pattern_id) references roster_patterns (organisation_id, id),
  foreign key (organisation_id, created_by) references people (organisation_id, id)
);
create table standing_roster_people (
  organisation_id uuid not null, roster_id uuid not null, person_id uuid not null, ahead integer not null default 0 check (ahead between 0 and 83),
  primary key (roster_id, person_id), foreign key (organisation_id, roster_id) references standing_rosters (organisation_id, id), foreign key (organisation_id, person_id) references people (organisation_id, id)
);
-- One bulk change. The id is made in the browser, so sending it again after a dropped connection finds the first one instead of making another.
create table roster_runs (
  id uuid primary key, organisation_id uuid not null references organisations (id), source text not null check (source in ('pattern', 'copy', 'standing')), standing_id uuid,
  fingerprint text not null, first_day date not null, last_day date not null, shifts_made integer not null, minutes integer not null, published boolean not null, override_reason text not null default '',
  created_by uuid, created_at timestamptz not null default now(),
  unique (organisation_id, id), foreign key (organisation_id, standing_id) references standing_rosters (organisation_id, id), foreign key (organisation_id, created_by) references people (organisation_id, id)
);

alter table shifts alter column person_id drop not null, add column role text not null default '', add column kind text not null default 'day' check (kind in ('day', 'night', 'early', 'late', 'other')),
  add column qualifications text[] not null default '{}', add column instructions text not null default '', add column template_id uuid, add column run_id uuid, add column published_at timestamptz,
  add column assigned_at timestamptz, add column cancel_reason text not null default '', /* What changed since the officer last confirmed. */ add column last_change text not null default '',
  add column version integer not null default 1, add column updated_by uuid, add column updated_at timestamptz not null default now(),
  drop constraint shifts_status_check,
  add constraint shifts_status_check check (status in ('draft', 'scheduled', 'on', 'finished', 'approved', 'paid', 'missed', 'cancelled')),
  add constraint shifts_worked_by_someone check (person_id is not null or status in ('draft', 'scheduled', 'missed', 'cancelled')),
  add foreign key (organisation_id, template_id) references shift_templates (organisation_id, id), add foreign key (organisation_id, run_id) references roster_runs (organisation_id, id),
  add foreign key (organisation_id, updated_by) references people (organisation_id, id);
create index shifts_person_idx on shifts (organisation_id, person_id, starts_at);
create index shifts_open_idx on shifts (organisation_id, starts_at) where person_id is null and status in ('draft', 'scheduled');

-- Who has been given each shift, and what they said. shifts.person_id is whoever holds it now.
create table shift_assignments (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null, shift_id uuid not null, person_id uuid not null,
  status text not null default 'assigned' check (status in ('assigned', 'accepted', 'declined', 'removed')), reason text not null default '', assigned_by uuid, assigned_at timestamptz not null default now(), answered_at timestamptz, ended_at timestamptz,
  foreign key (organisation_id, shift_id) references shifts (organisation_id, id), foreign key (organisation_id, person_id) references people (organisation_id, id), foreign key (organisation_id, assigned_by) references people (organisation_id, id)
);
create unique index shift_assignments_live on shift_assignments (shift_id) where status in ('assigned', 'accepted');
create index shift_assignments_shift on shift_assignments (organisation_id, shift_id);
-- A warning that a manager went ahead with, and why. Never changed afterwards.
create table shift_exceptions (
  id bigserial primary key, organisation_id uuid not null, shift_id uuid not null, person_id uuid not null, rule text not null, message text not null, reason text not null, accepted_by uuid not null, created_at timestamptz not null default now(),
  foreign key (organisation_id, shift_id) references shifts (organisation_id, id), foreign key (organisation_id, person_id) references people (organisation_id, id), foreign key (organisation_id, accepted_by) references people (organisation_id, id)
);
create index shift_exceptions_idx on shift_exceptions (organisation_id, created_at desc);
create table open_shift_interest (
  organisation_id uuid not null, shift_id uuid not null, person_id uuid not null, note text not null default '', status text not null default 'interested' check (status in ('interested', 'withdrawn', 'chosen', 'not_chosen')),
  created_at timestamptz not null default now(), decided_by uuid, decided_at timestamptz,
  primary key (shift_id, person_id), foreign key (organisation_id, shift_id) references shifts (organisation_id, id), foreign key (organisation_id, person_id) references people (organisation_id, id), foreign key (organisation_id, decided_by) references people (organisation_id, id)
);
create table shift_swap_requests (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null, shift_id uuid not null, from_person uuid not null, /* Null while it is offered to anyone who can work it. */ to_person uuid, /* Their shift, if it is an exchange. */ return_shift_id uuid,
  reason text not null default '', status text not null default 'offered' check (status in ('offered', 'agreed', 'approved', 'refused', 'withdrawn')), decided_by uuid, decision_note text not null default '', created_at timestamptz not null default now(), decided_at timestamptz,
  unique (organisation_id, id), check (from_person is distinct from to_person), foreign key (organisation_id, shift_id) references shifts (organisation_id, id), foreign key (organisation_id, return_shift_id) references shifts (organisation_id, id),
  foreign key (organisation_id, from_person) references people (organisation_id, id), foreign key (organisation_id, to_person) references people (organisation_id, id), foreign key (organisation_id, decided_by) references people (organisation_id, id)
);
create unique index shift_swaps_live on shift_swap_requests (shift_id) where status in ('offered', 'agreed');
create table coverage_requirements (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), site_id uuid not null, contract_id uuid, label text not null default '', role text not null default '',
  days integer[] not null check (cardinality(days) between 1 and 7 and days <@ array[1, 2, 3, 4, 5, 6, 7]), starts time not null, ends time not null, headcount integer not null check (headcount between 1 and 100),
  starts_on date not null, ends_on date check (ends_on >= starts_on), active boolean not null default true, created_by uuid not null, created_at timestamptz not null default now(),
  unique (organisation_id, id), foreign key (organisation_id, site_id) references sites (organisation_id, id), foreign key (organisation_id, contract_id) references items (organisation_id, id), foreign key (organisation_id, created_by) references people (organisation_id, id)
);
create index coverage_site_idx on coverage_requirements (organisation_id, site_id) where active;

do $$ declare t text; begin
  foreach t in array array['roster_patterns', 'roster_pattern_days', 'shift_templates', 'standing_rosters', 'standing_roster_people', 'roster_runs', 'shift_assignments', 'shift_exceptions', 'open_shift_interest', 'shift_swap_requests', 'coverage_requirements'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
create trigger shift_exceptions_append_only before update or delete on shift_exceptions for each row execute function refuse_change();
create trigger live_swaps after insert or update on shift_swap_requests for each row execute function announce_change('shifts');
create trigger live_interest after insert or update on open_shift_interest for each row execute function announce_change('shifts');
grant select, insert, update on roster_patterns, shift_templates, standing_rosters, shift_assignments, open_shift_interest, shift_swap_requests, coverage_requirements to vardren_app;
grant select, insert on roster_pattern_days, standing_roster_people, roster_runs, shift_exceptions to vardren_app;
grant usage on sequence shift_exceptions_id_seq to vardren_app;

-- Shifts that already exist were visible to their officers from the start. Row security holds the owner too, so each organisation is done in turn.
do $$ declare o uuid; before text := coalesce(current_setting('app.org_id', true), ''); begin
  for o in select id from organisations loop
    perform set_config('app.org_id', o::text, true);
    update shifts set published_at = created_at, assigned_at = created_at, kind = case when (starts_at at time zone 'Europe/London')::time >= '18:00' then 'night' else 'day' end;
    insert into shift_assignments (organisation_id, shift_id, person_id, status, assigned_at) select organisation_id, id, person_id, case when status in ('on', 'finished', 'approved', 'paid') then 'accepted' else 'assigned' end, created_at from shifts where status <> 'cancelled';
  end loop;
  perform set_config('app.org_id', before, true);
end $$;
