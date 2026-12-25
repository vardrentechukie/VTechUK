-- Google does not make session cookies for accounts kept apart by organisation, so Vardren keeps those sessions itself.
-- Only a hash of the cookie is stored. The account is still checked with the sign-in service on every request.
create table company_sessions (
  token_hash text primary key, organisation_id uuid not null references organisations (id), tenant_id text not null, subject text not null, email text not null,
  email_verified boolean not null, second_factor boolean not null, auth_time bigint not null, expires_at timestamptz not null, created_at timestamptz not null default now()
);
create index company_sessions_expiry on company_sessions (organisation_id, expires_at);
alter table company_sessions enable row level security;
alter table company_sessions force row level security;
create policy tenant on company_sessions using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
grant select, insert, delete on company_sessions to vardren_app;
