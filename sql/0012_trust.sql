-- Privacy tools for companies, housekeeping of our own data, who runs Vardren, and Vardren's own invoices.

/* Who Vardren is in law, kept here rather than in the code, which is public. Nothing is shown until it is approved. */
create table vardren_details (
  id boolean primary key default true check (id), owner_name text not null, trading_name text not null default 'Vardren', address text not null, privacy_email text not null, support_email text not null default '', ico_number text not null default '',
  law text not null default 'Scotland' check (law in ('Scotland', 'England and Wales', 'Northern Ireland')), vat_number text not null default '', payment text not null default '', approved_at timestamptz, approved_by text, updated_at timestamptz not null default now()
);
grant select, insert, update on vardren_details to vardren_platform;
/* The company service shows who runs Vardren. How to pay is only ever on an invoice. */
grant select (id, owner_name, trading_name, address, privacy_email, support_email, ico_number, law, vat_number, approved_at) on vardren_details to vardren_app;

create table platform_invoice_counter (id boolean primary key default true check (id), invoice integer not null default 0, credit integer not null default 0);
insert into platform_invoice_counter default values;
grant select, update on platform_invoice_counter to vardren_platform;
create table platform_invoices (
  id uuid primary key, organisation_id uuid not null references organisations (id), number text not null unique, period_from date not null, period_to date not null, lines jsonb not null,
  vat text not null, vat_percent numeric(4, 2) not null, net_pence bigint not null, vat_pence bigint not null, total_pence bigint not null, party jsonb not null, note text not null default '',
  status text not null default 'issued' check (status in ('issued', 'paid', 'credited')), issued_on date not null, due_on date not null, paid_on date, credit_number text unique, credited_on date, credit_reason text not null default '', created_at timestamptz not null default now()
);
create index platform_invoices_org on platform_invoices (organisation_id, issued_on desc);
alter table platform_invoices enable row level security;
alter table platform_invoices force row level security;
create policy own_invoices on platform_invoices for select to vardren_app using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_all on platform_invoices for all to vardren_platform using (true) with check (true);
grant select on platform_invoices to vardren_app;
grant select, insert on platform_invoices to vardren_platform;
/* An issued invoice never changes. It can only be marked paid, or cancelled with a credit note. */
grant update (status, paid_on, credit_number, credited_on, credit_reason) on platform_invoices to vardren_platform;

-- ---------------------------------------------------------------- Requests and breaches, for each company
create table privacy_requests (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), reference text not null, kind text not null check (kind in ('copy', 'correct', 'erase', 'limit', 'object', 'complaint')),
  person_id uuid, who text not null, contact text not null default '', detail text not null default '', received_on date not null, due_on date not null, extended_why text not null default '', acknowledged_on date,
  status text not null default 'open' check (status in ('open', 'done', 'refused')), outcome text not null default '', ended_at timestamptz, handled_by uuid, created_by uuid not null, created_at timestamptz not null default now(), version integer not null default 1,
  unique (organisation_id, reference), foreign key (organisation_id, person_id) references people (organisation_id, id), foreign key (organisation_id, handled_by) references people (organisation_id, id), foreign key (organisation_id, created_by) references people (organisation_id, id)
);
create table privacy_breaches (
  id uuid primary key default gen_random_uuid(), organisation_id uuid not null references organisations (id), reference text not null, title text not null, detail text not null default '', found_at timestamptz not null, people integer, kinds text not null default '',
  risk text not null default 'unknown' check (risk in ('unknown', 'unlikely', 'risk', 'high')), why text not null default '', ico_on timestamptz, ico_reference text not null default '', told_on date, done text not null default '', closed_at timestamptz,
  created_by uuid not null, created_at timestamptz not null default now(), version integer not null default 1, unique (organisation_id, reference), foreign key (organisation_id, created_by) references people (organisation_id, id)
);
do $$ declare t text; begin
  foreach t in array array['privacy_requests', 'privacy_breaches'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy tenant on %I using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
      with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
    execute format('grant select, insert, update on %I to vardren_app', t);
  end loop;
end $$;

/* A file nobody may open for now. The stored copy cannot be deleted before its time, so this is how use of it is stopped. */
alter table evidence drop constraint evidence_status_check;
alter table evidence add constraint evidence_status_check check (status in ('uploading', 'verified', 'failed', 'withheld'));

-- ---------------------------------------------------------------- Taking personal details out
/* The history tables refuse every change except the two kinds made by the functions below, which the application cannot imitate: it has no update or delete right on them. */
create or replace function refuse_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and tg_table_name in ('record_versions', 'item_versions', 'licence_checks', 'responses') and current_setting('app.purging', true) = 'on' then return old; end if;
  if tg_op = 'UPDATE' and tg_table_name in ('record_versions', 'item_versions', 'responses') and current_setting('app.redacting', true) = 'on' then return new; end if;
  raise exception '% is append-only', tg_table_name;
end $$;
create function redact_text(t text, words text[]) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare w text; begin
  foreach w in array words loop t := regexp_replace(t, regexp_replace(w, '([.*+?^${}()|\[\]\\])', '\\\1', 'g'), '[removed]', 'gi'); end loop;
  return t;
end $$;
/* Only what is written, never the names of the parts, so what is left can still be read. */
create function redact_json(j jsonb, words text[]) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
begin
  return case jsonb_typeof(j)
    when 'string' then to_jsonb(redact_text(j #>> '{}', words))
    when 'array' then coalesce((select jsonb_agg(redact_json(x, words) order by n) from jsonb_array_elements(j) with ordinality as a (x, n)), '[]'::jsonb)
    when 'object' then coalesce((select jsonb_object_agg(k, redact_json(v, words)) from jsonb_each(j) as o (k, v)), '{}'::jsonb)
    else j end;
end $$;
create function redact_entry(p_what text, p_id uuid, p_words text[], p_by uuid) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare org uuid := nullif(current_setting('app.org_id', true), '')::uuid; v integer; w text;
begin
  if org is null or p_what not in ('record', 'item') or coalesce(cardinality(p_words), 0) not between 1 and 20 then raise exception 'not allowed'; end if;
  foreach w in array p_words loop if w is null or length(trim(w)) < 3 then raise exception 'not allowed'; end if; end loop;
  perform set_config('app.redacting', 'on', true);
  if p_what = 'record' then
    update records set title = redact_text(title, p_words), body = redact_text(body, p_words), data = redact_json(data, p_words), version = version + 1, updated_at = now() where id = p_id and organisation_id = org and hold_at is null returning version into v;
    if v is null then raise exception 'not allowed'; end if;
    update record_versions set title = redact_text(title, p_words), body = redact_text(body, p_words), reason = redact_text(reason, p_words), data = redact_json(data, p_words) where record_id = p_id;
    update responses set note = redact_text(note, p_words) where record_id = p_id;
    update evidence set filename = redact_text(filename, p_words) where record_id = p_id;
    update incident_cases set cause = redact_text(cause, p_words), outcome = redact_text(outcome, p_words), lessons = redact_text(lessons, p_words), police = redact_json(police, p_words), hse = redact_json(hse, p_words), version = version + 1 where record_id = p_id;
    update incident_actions set title = redact_text(title, p_words), detail = redact_text(detail, p_words), note = redact_text(note, p_words) where record_id = p_id;
    update incident_log set note = redact_text(note, p_words) where record_id = p_id;
    update incident_shares set summary = redact_text(summary, p_words) where record_id = p_id;
    insert into record_versions (organisation_id, record_id, version, title, body, status, changed_by, reason, data) select org, id, version, title, body, status, p_by, 'Personal details removed', data from records where id = p_id;
  else
    update items set title = redact_text(title, p_words), data = redact_json(data, p_words), version = version + 1, updated_at = now() where id = p_id and organisation_id = org returning version into v;
    if v is null then raise exception 'not allowed'; end if;
    update item_versions set title = redact_text(title, p_words), reason = redact_text(reason, p_words), data = redact_json(data, p_words) where item_id = p_id;
    insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) select org, id, version, title, data, status, p_by, 'Personal details removed' from items where id = p_id;
  end if;
  perform set_config('app.redacting', '', true);
  return v;
end $$;
/* Someone who has left. Their contact details and sign-in go at once. Their name can go two years after their last day, as right-to-work checks have to be kept that long. */
create function forget_person(p_id uuid, p_name boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare org uuid := nullif(current_setting('app.org_id', true), '')::uuid; who people%rowtype; t text; mark text;
begin
  select * into who from people where id = p_id and organisation_id = org for update;
  if org is null or who.id is null or who.stage <> 'left' or (p_name and (who.ends_on is null or who.ends_on > current_date - interval '24 months')) then raise exception 'not allowed'; end if;
  foreach t in array array['sign_in_steps', 'sessions', 'logins', 'push_subscriptions', 'notifications', 'person_notes', 'temporary_passwords'] loop execute format('delete from %I where person_id = $1 and organisation_id = $2', t) using p_id, org; end loop;
  mark := 'Former employee ' || upper(left(md5(p_id::text), 5));
  update people set phone = '', identity_subject = null, email = 'left-' || p_id || '@removed.invalid', preferred_name = '', version = version + 1,
    display_name = case when p_name then mark else display_name end, first_name = case when p_name then 'Former' else first_name end, last_name = case when p_name then 'employee' else last_name end where id = p_id;
end $$;
/* Things nobody chooses to keep: attempts counted against an address, finished sign-ins, used codes and old notices. */
create function tidy_company() returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare org uuid := nullif(current_setting('app.org_id', true), '')::uuid; n integer; total integer := 0; q text;
begin
  if org is null then raise exception 'not allowed'; end if;
  foreach q in array array['sessions where expires_at < now()', 'sign_in_steps where expires_at < now()', 'client_sessions where expires_at < now()', 'share_sessions where expires_at < now()', 'client_codes where created_at < now() - interval ''30 days''', 'share_codes where created_at < now() - interval ''30 days''',
    'notifications where created_at < now() - interval ''12 months''', 'outbox where status = ''sent'' and created_at < now() - interval ''90 days''', 'privacy_requests where status <> ''open'' and ended_at < now() - interval ''36 months'''] loop
    execute format('delete from %s and organisation_id = $1', q) using org; get diagnostics n = row_count; total := total + n;
  end loop;
  return total;
end $$;
create function tidy_service() returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer; m integer;
begin
  delete from rate_limits where window_start < now() - interval '2 days'; get diagnostics n = row_count;
  delete from signup_requests where status <> 'created' and created_at < now() - interval '12 months'; get diagnostics m = row_count;
  return n + m;
end $$;
revoke all on function redact_entry(text, uuid, text[], uuid), forget_person(uuid, boolean), tidy_company(), tidy_service() from public;
grant execute on function redact_entry(text, uuid, text[], uuid), forget_person(uuid, boolean), tidy_company(), tidy_service() to vardren_app;
