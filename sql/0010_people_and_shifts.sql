-- People from applicant to leaver, more about each person, notes, bulk rota changes and locked rotas.

/* `stage` is where someone is in their working life. `active` stays the one thing every permission check reads: it means they can sign in and use a seat. */
alter table people add column stage text not null default 'active' check (stage in ('applicant', 'onboarding', 'active', 'suspended', 'left')), add column stage_at timestamptz not null default now(),
  add column first_name text not null default '', add column last_name text not null default '', add column preferred_name text not null default '', add column phone text not null default '', add column department text not null default '',
  add column employment_type text not null default '' check (employment_type in ('', 'permanent', 'fixed-term', 'part-time', 'zero-hours', 'casual', 'agency', 'subcontractor')),
  add column contract_hours numeric(4, 1) check (contract_hours between 0 and 100), add column line_manager uuid, add column primary_site uuid,
  add column sees_open boolean not null default true, add column may_swap boolean not null default true, add column mfa_required boolean not null default false, add column version integer not null default 1,
  add foreign key (organisation_id, line_manager) references people (organisation_id, id), add foreign key (organisation_id, primary_site) references sites (organisation_id, id), add check (line_manager is distinct from id);
/* The upgrade runs as the owner with no organisation chosen, so forced row security would hide every row from this one line. */
alter table people no force row level security;
update people set stage = 'left' where not active;
alter table people force row level security;

/* Keeps the two in step whichever one was changed, so nothing that only knows about `active` can leave them disagreeing. */
create function people_in_step() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.stage = 'active' and not new.active then new.stage := 'left'; end if;
    new.active := new.stage in ('onboarding', 'active');
  else
    if new.stage is distinct from old.stage then new.active := new.stage in ('onboarding', 'active');
    elsif new.active is distinct from old.active then new.stage := case when new.active then 'active' else 'left' end; end if;
    if new.stage is distinct from old.stage then new.stage_at := now(); end if;
    new.version := old.version + 1;
  end if;
  return new;
end $$;
create trigger people_in_step before insert or update on people for each row execute function people_in_step();

/* Written once and never edited, like the audit trail. */
create table person_notes (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), person_id uuid not null, body text not null check (length(body) between 1 and 2000), written_by uuid not null, created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id), foreign key (organisation_id, written_by) references people (organisation_id, id)
);
create index person_notes_idx on person_notes (organisation_id, person_id, created_at desc);

/* One change to many shifts. The id is made in the browser, so sending it twice changes them once. */
create table roster_changes (
  id uuid primary key, organisation_id uuid not null references organisations (id), fingerprint text not null, shifts integer not null, made_by uuid not null, created_at timestamptz not null default now(),
  foreign key (organisation_id, made_by) references people (organisation_id, id)
);
/* Everything up to and including this day is settled at this site. */
alter table sites add column rota_locked_to date;

create or replace function purge_items(p_what text, p_before timestamptz, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare ids uuid[]; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '27 days' or p_what not in ('intelligence', 'leavers') or (p_what = 'leavers' and p_before > now() - interval '23 months') then raise exception 'not allowed'; end if;
  select array_agg(id) into ids from (select i.id from items i left join people p on p.id = i.person_id where i.organisation_id = org and case p_what
      when 'intelligence' then i.kind in ('subject', 'vehicle', 'exclusion') and i.updated_at < p_before and (i.status = 'closed' or i.expires_on < p_before::date)
      else i.kind in ('licence', 'training', 'right-to-work', 'screening', 'induction', 'absence', 'leave', 'availability', 'restriction', 'onboarding') and p.stage = 'left' and p.ends_on < p_before::date end
    order by i.updated_at limit least(p_max, 500) for update of i) x;
  -- Notes written about someone go when their papers do.
  if p_what = 'leavers' then
    delete from person_notes n using people p where p.id = n.person_id and n.organisation_id = org and p.stage = 'left' and p.ends_on < p_before::date;
  end if;
  if ids is null then return 0; end if;
  perform set_config('app.purging', 'on', true);
  delete from licence_checks where item_id = any(ids);
  delete from screening_history where item_id = any(ids);
  delete from item_versions where item_id = any(ids);
  delete from items where id = any(ids);
  perform set_config('app.purging', '', true);
  return cardinality(ids);
end $$;

do $$ declare t text; begin
  foreach t in array array['person_notes', 'roster_changes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert on person_notes, roster_changes to vardren_app;
