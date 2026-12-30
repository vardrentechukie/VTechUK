-- Ask a supervisor about clock-ins outside the site's area (radius_metres), or made without a location.
alter table sites add column clockin_check boolean not null default false;

-- A clock-in that was far from the site, or gave no location, waits for a supervisor to accept it or query it.
alter table shifts
  add column start_review text check (start_review in ('pending', 'accepted', 'queried')),
  add column start_review_by uuid,
  add column start_review_at timestamptz,
  add column start_review_note text;
create index shifts_start_review_idx on shifts (organisation_id) where start_review = 'pending';

-- Passkeys: Face ID, fingerprint or a security key instead of a password and code. Only the public key is kept.
-- A passkey belongs to the address it was made on (rp_id), so it works on that company's own address.
create table passkeys (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null,
  credential_id text not null,
  public_key bytea not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  name text not null check (length(name) between 1 and 80),
  rp_id text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique (organisation_id, credential_id),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index passkeys_person_idx on passkeys (organisation_id, person_id);

-- Each challenge works once and for five minutes. Only a hash is kept.
create table passkey_challenges (
  challenge_hash text primary key,
  organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid,
  purpose text not null check (purpose in ('add', 'sign_in')),
  expires_at timestamptz not null,
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);

do $$ declare t text; begin
  foreach t in array array['passkeys', 'passkey_challenges'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (organisation_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (organisation_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
grant select, insert, update, delete on passkeys, passkey_challenges to vardren_app;
