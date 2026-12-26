-- What happens after an incident is reported: a company's own types, who is told, follow-up, police and HSE, likely links, and what the client sees.

/* A company's own kinds of incident. Each sits under one of Vardren's twelve, so totals still add up. An answer is saved with its question, so changing a type never changes an old report. */
create table incident_types (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), kind text not null, name text not null check (length(name) between 2 and 80), guidance text not null default '',
  priority text not null default 'normal' check (priority in ('normal', 'high', 'critical')), questions jsonb not null default '[]', needs_photo boolean not null default false, active boolean not null default true,
  version integer not null default 1, updated_at timestamptz not null default now(), unique (organisation_id, id)
);
create unique index incident_types_name on incident_types (organisation_id, lower(name)) where active;

/* Who hears about which incidents, and what is set up for them, without anyone having to remember. after_minutes = 0 is at once. Otherwise it is only if nobody has reviewed the report by then. */
create table incident_rules (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), name text not null check (length(name) between 3 and 120), kinds text[] not null default '{}', type_ids uuid[] not null default '{}', site_ids uuid[] not null default '{}', flags text[] not null default '{}',
  min_priority text not null default 'normal' check (min_priority in ('normal', 'high', 'critical')), after_minutes integer not null default 0 check (after_minutes between 0 and 10080), tell_roles text[] not null default '{}', tell_people uuid[] not null default '{}', urgent boolean not null default false,
  follow_up boolean not null default false, actions jsonb not null default '[]', active boolean not null default true, version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (organisation_id, id)
);
create table incident_rule_runs (
  organisation_id uuid not null references organisations (id), rule_id uuid not null, record_id uuid not null, ran_at timestamptz not null default now(), primary key (rule_id, record_id),
  foreign key (organisation_id, rule_id) references incident_rules (organisation_id, id), foreign key (organisation_id, record_id) references records (organisation_id, id)
);

/* Follow-up is kept apart from the report. The report is what was seen at the time. This is what was done about it, and it can go on after the report is locked. */
create table incident_cases (
  record_id uuid primary key, organisation_id uuid not null references organisations (id), stage text not null default 'open' check (stage in ('open', 'investigating', 'waiting', 'closed')), owner_id uuid, due_on date, cause text not null default '', outcome text not null default '', lessons text not null default '',
  police jsonb not null default '{}', hse jsonb not null default '{}', opened_at timestamptz not null default now(), closed_at timestamptz, version integer not null default 1,
  foreign key (organisation_id, record_id) references records (organisation_id, id), foreign key (organisation_id, owner_id) references people (organisation_id, id)
);
create index incident_cases_open on incident_cases (organisation_id, stage, due_on);
create table incident_actions (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), record_id uuid not null, title text not null check (length(title) between 3 and 160), detail text not null default '', person_id uuid, due_on date, status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  note text not null default '', ended_by uuid, ended_at timestamptz, reminded_on date, created_at timestamptz not null default now(),
  foreign key (organisation_id, record_id) references records (organisation_id, id), foreign key (organisation_id, person_id) references people (organisation_id, id), foreign key (organisation_id, ended_by) references people (organisation_id, id)
);
create index incident_actions_idx on incident_actions (organisation_id, status, person_id, due_on);
/* What happened to the incident, in order. Written once and never edited. */
create table incident_log (
  id bigserial primary key, organisation_id uuid not null references organisations (id), record_id uuid not null, person_id uuid, what text not null, note text not null default '', created_at timestamptz not null default now(),
  foreign key (organisation_id, record_id) references records (organisation_id, id), foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index incident_log_idx on incident_log (organisation_id, record_id, id);
/* What the client can read: a summary written for them by whoever reviewed it, never the report itself. */
create table incident_shares (
  record_id uuid primary key, organisation_id uuid not null references organisations (id), site_id uuid not null, summary text not null, show_place boolean not null default false, shared_by uuid not null, shared_at timestamptz not null default now(), withdrawn_at timestamptz, seen_at timestamptz,
  foreign key (organisation_id, record_id) references records (organisation_id, id), foreign key (organisation_id, site_id) references sites (organisation_id, id), foreign key (organisation_id, shared_by) references people (organisation_id, id)
);
/* Two incidents someone has looked at and said are not connected, so they are not suggested again. */
create table link_refusals (
  organisation_id uuid not null references organisations (id), a uuid not null, b uuid not null, created_by uuid not null, created_at timestamptz not null default now(), primary key (a, b), check (a < b),
  foreign key (organisation_id, a) references records (organisation_id, id), foreign key (organisation_id, b) references records (organisation_id, id)
);
create index records_incident_when on records (organisation_id, occurred_at desc) where type = 'incident';

create or replace function purge_records(p_before timestamptz, p_restricted boolean, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare t text; ids uuid[]; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '11 months' then raise exception 'not allowed'; end if;
  select array_agg(id) into ids from (select r.id from records r where r.organisation_id = org and r.occurred_at < p_before and r.updated_at < p_before and r.hold_at is null and (r.sensitivity <> 'standard') = p_restricted
    and r.status in ('approved', 'rejected', 'resolved', 'locked', 'archived') and not exists (select 1 from evidence e where e.record_id = r.id) and not exists (select 1 from incident_cases k where k.record_id = r.id and k.stage <> 'closed') order by r.occurred_at limit least(p_max, 500) for update) x;
  if ids is null then return 0; end if;
  perform set_config('app.purging', 'on', true);
  foreach t in array array['incident_actions', 'incident_log', 'incident_shares', 'incident_rule_runs', 'incident_cases'] loop execute format('delete from %I where record_id = any($1)', t) using ids; end loop;
  delete from link_refusals where a = any(ids) or b = any(ids);
  delete from record_links where a = any(ids) or b = any(ids);
  delete from responses where record_id = any(ids);
  delete from dispatches where record_id = any(ids);
  delete from record_versions where record_id = any(ids);
  delete from records where id = any(ids);
  perform set_config('app.purging', '', true);
  return cardinality(ids);
end $$;

do $$ declare t text; begin
  foreach t in array array['incident_types', 'incident_rules', 'incident_rule_runs', 'incident_cases', 'incident_actions', 'incident_log', 'incident_shares', 'link_refusals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, update on incident_types, incident_rules, incident_cases, incident_actions, incident_shares to vardren_app;
grant select, insert on incident_rule_runs, incident_log, link_refusals to vardren_app;
grant usage on sequence incident_log_id_seq to vardren_app;
