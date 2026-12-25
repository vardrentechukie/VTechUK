-- Vardren's own sign-in. Replaces Google Identity Platform. Company tables have forced row security; platform staff have their own tables,
-- which the company service cannot read. Passwords and codes are only ever stored hashed, and authenticator secrets only encrypted.
-- identity_tenant_id, identity_subject, temporary_passwords and company_sessions are no longer used. They stay for now so that the version
-- running while this is applied keeps working.
create table logins (
  person_id uuid primary key, organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  password_hash text, password_at timestamptz,
  /* Set when someone else chose the password. It stops working then. */ temporary_until timestamptz,
  totp_secret text, totp_on_at timestamptz, /* The last code used, so none works twice. */ totp_step bigint not null default 0,
  recovery text[] not null default '{}', google_sub text,
  failed int not null default 0, locked_until timestamptz, code_failed int not null default 0, code_locked_until timestamptz,
  last_sign_in_at timestamptz, created_at timestamptz not null default now(),
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create table sessions (
  token_hash text primary key, id uuid not null unique default gen_random_uuid(), organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null, second_factor boolean not null, method text not null, device text not null default '', auth_at timestamptz not null default now(), seen_at timestamptz not null default now(), expires_at timestamptz not null,
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index sessions_person_idx on sessions (organisation_id, person_id);
/* Half-finished sign-ins, and links for choosing a password. */
create table sign_in_steps (
  token_hash text primary key, organisation_id uuid not null default nullif(current_setting('app.org_id', true), '')::uuid references organisations (id),
  person_id uuid not null, purpose text not null check (purpose in ('code', 'enrol', 'password')), payload jsonb not null default '{}'::jsonb, tries int not null default 0, expires_at timestamptz not null,
  foreign key (organisation_id, person_id) references people (organisation_id, id)
);
create index sign_in_steps_person_idx on sign_in_steps (organisation_id, person_id);
do $$ declare t text; begin
  foreach t in array array['logins', 'sessions', 'sign_in_steps'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant on %I using (organisation_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (organisation_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
grant select, insert, update on logins to vardren_app;
grant select, insert, update, delete on sessions, sign_in_steps to vardren_app;

create table platform_logins (
  email text primary key references platform_admins (email), password_hash text, password_at timestamptz, temporary_until timestamptz,
  totp_secret text, totp_on_at timestamptz, totp_step bigint not null default 0, recovery text[] not null default '{}', google_sub text,
  failed int not null default 0, locked_until timestamptz, code_failed int not null default 0, code_locked_until timestamptz,
  last_sign_in_at timestamptz, created_at timestamptz not null default now()
);
create table platform_sessions (
  token_hash text primary key, id uuid not null unique default gen_random_uuid(), email text not null references platform_admins (email), second_factor boolean not null, method text not null,
  device text not null default '', auth_at timestamptz not null default now(), seen_at timestamptz not null default now(), expires_at timestamptz not null
);
create table platform_sign_in_steps (
  token_hash text primary key, email text not null references platform_admins (email), purpose text not null check (purpose in ('code', 'enrol', 'password')),
  payload jsonb not null default '{}'::jsonb, tries int not null default 0, expires_at timestamptz not null
);
grant select, insert, update on platform_logins to vardren_platform;
grant select, insert, update, delete on platform_sessions, platform_sign_in_steps to vardren_platform;
