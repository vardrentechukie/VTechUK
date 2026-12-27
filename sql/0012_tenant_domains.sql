-- Tenant hostnames: which addresses belong to which company. Hostname routing trusts this table and nothing else.
-- Old domains are kept as disabled rows, never deleted, so they can redirect and can never be claimed by someone else.

create table tenant_domains (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id),
  hostname text not null,
  normalized_hostname text not null,
  domain_type text not null check (domain_type in ('platform_subdomain', 'customer_custom_domain')),
  status text not null default 'pending' check (status in ('pending', 'verifying', 'verified', 'active', 'disabled', 'rejected')),
  is_primary boolean not null default false,
  verification_method text check (verification_method in ('dns_txt', 'platform')),
  verification_token_hash text,
  verified_at timestamptz,
  tls_status text not null default 'none' check (tls_status in ('none', 'provisioning', 'active', 'failed')),
  last_checked_at timestamptz,
  redirect_to_primary boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  constraint normalized_form check (
    normalized_hostname = lower(normalized_hostname)
    and length(normalized_hostname) <= 253
    and normalized_hostname ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
    and normalized_hostname !~ '(^|\.)xn--'
  ),
  -- Ownership is proven before a domain works. Nothing reaches "active" on a guess.
  constraint verified_before_active check (status <> 'active' or verified_at is not null),
  -- A customer's domain can never sit inside the platform's own space.
  constraint custom_not_platform check (domain_type <> 'customer_custom_domain' or normalized_hostname not like '%.vardren.co.uk')
);
create unique index tenant_domains_hostname on tenant_domains (normalized_hostname);
create unique index tenant_domains_one_primary on tenant_domains (organisation_id) where is_primary and status = 'active';

alter table tenant_domains enable row level security;
alter table tenant_domains force row level security;
-- A company sees and changes only its own rows.
create policy tenant on tenant_domains
  using (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (organisation_id = nullif(current_setting('app.org_id', true), '')::uuid);
-- Before the company is known, the app may read the one row for the exact host it is serving. Nothing else is visible.
create policy by_host on tenant_domains for select to vardren_app
  using (normalized_hostname = nullif(current_setting('app.host', true), ''));
create policy platform_all on tenant_domains for all to vardren_platform using (true) with check (true);

grant select, insert, update on tenant_domains to vardren_app;
grant select, insert, update on tenant_domains to vardren_platform;
