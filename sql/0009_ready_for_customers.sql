-- Client invoices, client logins, licence re-checks, holds and automatic deletion, and requests for an account.

-- ---------------------------------------------------------------- Invoices
create table invoices (
  id uuid primary key, organisation_id uuid not null references organisations (id), client_id uuid not null, number text,
  period_from date not null, period_to date not null check (period_to >= period_from),
  status text not null default 'draft' check (status in ('draft', 'issued', 'paid', 'credited', 'dropped')),
  lines jsonb not null default '[]'::jsonb, vat_percent numeric(4, 2) not null default 0, net_pence bigint not null default 0, vat_pence bigint not null default 0, total_pence bigint not null default 0,
  /* Both sides as they were on the day it was issued. */ party jsonb not null default '{}'::jsonb,
  po text not null default '', note text not null default '', issued_on date, due_on date, paid_on date, credit_number text, credited_on date, credit_reason text not null default '',
  created_by uuid not null, issued_by uuid, version integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (organisation_id, id), unique (organisation_id, number), unique (organisation_id, credit_number),
  check (status in ('draft', 'dropped') or (number is not null and issued_on is not null and due_on is not null)),
  foreign key (organisation_id, client_id) references items (organisation_id, id), foreign key (organisation_id, created_by) references people (organisation_id, id)
);
create index invoices_idx on invoices (organisation_id, client_id, created_at desc);
/* An issued invoice is a tax document. Its figures never change: a mistake is put right with a credit note. */
create function keep_issued_invoice() returns trigger language plpgsql as $$
begin
  if old.status in ('issued', 'paid', 'credited') and (new.number, new.lines, new.vat_percent, new.net_pence, new.vat_pence, new.total_pence, new.party, new.issued_on, new.due_on, new.client_id, new.period_from, new.period_to, new.po, new.note)
     is distinct from (old.number, old.lines, old.vat_percent, old.net_pence, old.vat_pence, old.total_pence, old.party, old.issued_on, old.due_on, old.client_id, old.period_from, old.period_to, old.po, old.note)
  then raise exception 'an issued invoice cannot be changed'; end if;
  if old.status in ('credited', 'dropped') or (old.status in ('issued', 'paid') and new.status in ('draft', 'dropped')) then raise exception 'that invoice is finished'; end if;
  return new;
end $$;
create trigger invoices_kept before update on invoices for each row execute function keep_issued_invoice();
/* One shift can be on one live invoice. A credit note or a dropped draft lets it go again. */
create table invoice_shifts (
  organisation_id uuid not null, invoice_id uuid not null, shift_id uuid not null, released boolean not null default false,
  primary key (invoice_id, shift_id),
  foreign key (organisation_id, invoice_id) references invoices (organisation_id, id), foreign key (organisation_id, shift_id) references shifts (organisation_id, id)
);
create unique index invoice_shifts_once on invoice_shifts (shift_id) where not released;
create table invoice_counters (organisation_id uuid primary key references organisations (id), invoices integer not null default 0, credits integer not null default 0);

-- ---------------------------------------------------------------- Client logins. Kept apart from people, so nothing that staff can do is ever open to a client.
create table client_users (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), client_id uuid not null, email text not null, name text not null,
  site_ids uuid[] not null, see_invoices boolean not null default false, status text not null default 'requested' check (status in ('requested', 'active', 'refused', 'stopped')),
  requested_by uuid not null, decided_by uuid, last_seen_at timestamptz, created_at timestamptz not null default now(),
  unique (organisation_id, id), foreign key (organisation_id, client_id) references items (organisation_id, id), foreign key (organisation_id, requested_by) references people (organisation_id, id)
);
create unique index client_users_once on client_users (organisation_id, email) where status in ('requested', 'active');
create table client_codes (
  id bigserial primary key, organisation_id uuid not null, client_user_id uuid not null, code_hash text not null, attempts integer not null default 0, expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default now(),
  foreign key (organisation_id, client_user_id) references client_users (organisation_id, id)
);
create table client_sessions (
  token_hash text primary key, organisation_id uuid not null, client_user_id uuid not null, expires_at timestamptz not null,
  foreign key (organisation_id, client_user_id) references client_users (organisation_id, id)
);

-- ---------------------------------------------------------------- Licence re-checks against the SIA's register
create table licence_checks (
  id bigserial primary key, organisation_id uuid not null, item_id uuid not null, result text not null check (result in ('active', 'not-active')), source text not null check (source in ('register', 'bulk')),
  checked_by uuid not null, checked_at timestamptz not null default now(),
  foreign key (organisation_id, item_id) references items (organisation_id, id), foreign key (organisation_id, checked_by) references people (organisation_id, id)
);
create index licence_checks_idx on licence_checks (organisation_id, item_id, checked_at desc);

-- ---------------------------------------------------------------- Holds and automatic deletion
alter table records add column hold_reason text, add column hold_at timestamptz, add column hold_by uuid;

/* The history tables refuse every change. Deletion after the chosen time is the one exception: only the functions below can reach it, because
   the application has no delete right on these tables at all. */
create or replace function refuse_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and tg_table_name in ('record_versions', 'item_versions', 'licence_checks', 'responses') and current_setting('app.purging', true) = 'on' then return old; end if;
  raise exception '% is append-only', tg_table_name;
end $$;
create trigger licence_checks_append_only before update or delete on licence_checks for each row execute function refuse_change();

/* Finished records older than the date. Never one that is on hold, still open, or has a file attached: evidence has its own retention. */
create function purge_records(p_before timestamptz, p_restricted boolean, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare ids uuid[]; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '11 months' then raise exception 'not allowed'; end if;
  select array_agg(id) into ids from (select r.id from records r where r.organisation_id = org and r.occurred_at < p_before and r.updated_at < p_before and r.hold_at is null and (r.sensitivity <> 'standard') = p_restricted
    and r.status in ('approved', 'rejected', 'resolved', 'locked', 'archived') and not exists (select 1 from evidence e where e.record_id = r.id) order by r.occurred_at limit least(p_max, 500) for update) x;
  if ids is null then return 0; end if;
  perform set_config('app.purging', 'on', true);
  delete from record_links where a = any(ids) or b = any(ids);
  delete from responses where record_id = any(ids);
  delete from dispatches where record_id = any(ids);
  delete from record_versions where record_id = any(ids);
  delete from records where id = any(ids);
  perform set_config('app.purging', '', true);
  return cardinality(ids);
end $$;
/* Closed register entries: people of interest, vehicles and exclusions, or the papers of someone who has left. */
create function purge_items(p_what text, p_before timestamptz, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare ids uuid[]; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '27 days' or p_what not in ('intelligence', 'leavers') or (p_what = 'leavers' and p_before > now() - interval '23 months') then raise exception 'not allowed'; end if;
  select array_agg(id) into ids from (select i.id from items i left join people p on p.id = i.person_id where i.organisation_id = org and case p_what
      when 'intelligence' then i.kind in ('subject', 'vehicle', 'exclusion') and i.updated_at < p_before and (i.status = 'closed' or i.expires_on < p_before::date)
      else i.kind in ('licence', 'training', 'right-to-work', 'screening', 'induction', 'absence', 'leave', 'availability', 'restriction', 'onboarding') and not p.active and p.ends_on < p_before::date end
    order by i.updated_at limit least(p_max, 500) for update of i) x;
  if ids is null then return 0; end if;
  perform set_config('app.purging', 'on', true);
  delete from licence_checks where item_id = any(ids);
  delete from screening_history where item_id = any(ids);
  delete from item_versions where item_id = any(ids);
  delete from items where id = any(ids);
  perform set_config('app.purging', '', true);
  return cardinality(ids);
end $$;
create function purge_messages(p_before timestamptz, p_max integer) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  if org is null or p_before is null or p_before > now() - interval '27 days' then raise exception 'not allowed'; end if;
  delete from messages where id in (select id from messages where organisation_id = org and created_at < p_before order by created_at limit least(p_max, 5000));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function purge_records(timestamptz, boolean, integer), purge_items(text, timestamptz, integer), purge_messages(timestamptz, integer) from public;
grant execute on function purge_records(timestamptz, boolean, integer), purge_items(text, timestamptz, integer), purge_messages(timestamptz, integer) to vardren_app;

-- ---------------------------------------------------------------- Asking for an account, and how a company pays Vardren
create table signup_requests (
  id uuid primary key default gen_random_uuid(), company text not null, name text not null, email text not null, phone text not null default '', officers integer not null, message text not null default '',
  status text not null default 'new' check (status in ('new', 'created', 'closed')), created_org uuid references organisations (id), created_at timestamptz not null default now()
);
alter table organisations add column billing_url text, add column price_note text not null default '';

do $$ declare t text; begin
  foreach t in array array['invoices', 'invoice_shifts', 'invoice_counters', 'client_users', 'client_codes', 'client_sessions', 'licence_checks'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
end $$;
grant select, insert, update on invoices, invoice_shifts, invoice_counters, client_users, client_codes to vardren_app;
grant select, insert, delete on client_sessions to vardren_app;
grant select, insert on licence_checks to vardren_app;
/* The company service can leave a request and never read one. */
grant insert on signup_requests to vardren_app;
grant select, update on signup_requests to vardren_platform;
grant usage on sequence client_codes_id_seq, licence_checks_id_seq to vardren_app;
