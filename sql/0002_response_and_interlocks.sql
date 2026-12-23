-- Alarm response, dispatch, and the checks that decide whether a shift may go ahead.
alter table records add column acknowledged_at timestamptz, add column resolved_at timestamptz, add column reminded_at timestamptz;
alter table sites add column licence_type text not null default '', add column induction_required boolean not null default false;
alter table people add column opted_out_on date;
alter table documents add column site_id uuid, add column before_booking boolean not null default false,
  add foreign key (organisation_id, site_id) references sites (organisation_id, id), add check (needs_signature or not before_booking);

-- Everything done about an alert, in order. Never changed afterwards.
create table responses (
  id bigserial primary key,
  organisation_id uuid not null references organisations (id),
  record_id uuid not null,
  person_id uuid not null,
  action text not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  foreign key (organisation_id, record_id) references records (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index responses_idx on responses (organisation_id, record_id, id);

create table dispatches (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  record_id uuid not null,
  person_id uuid not null,
  sent_by uuid not null,
  instructions text not null,
  status text not null default 'sent' check (status in ('sent', 'accepted', 'arrived', 'done', 'declined', 'stood_down')),
  sent_at timestamptz not null default now(),
  accepted_at timestamptz,
  arrived_at timestamptz,
  ended_at timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, record_id) references records (organisation_id, id),
  foreign key (organisation_id, person_id) references people (organisation_id, id),
  foreign key (organisation_id, sent_by) references people (organisation_id, id)
);
create index dispatches_person_idx on dispatches (organisation_id, person_id) where status in ('sent', 'accepted', 'arrived');
create unique index dispatches_once on dispatches (record_id, person_id) where status in ('sent', 'accepted', 'arrived');

do $$ declare t text; begin
  foreach t in array array['responses', 'dispatches'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
create trigger responses_append_only before update or delete on responses for each row execute function refuse_change();
create trigger live_responses after insert on responses for each row execute function announce_change('records');
create trigger live_dispatches after insert or update on dispatches for each row execute function announce_change('records');
grant select, insert on responses to vardren_app;
grant select, insert, update on dispatches to vardren_app;
grant usage on sequence responses_id_seq to vardren_app;
