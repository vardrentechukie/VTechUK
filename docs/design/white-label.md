# White-label workspaces (companyname.vardren.co.uk)

Status: design and Phase 1 foundations. **Not production-ready.** Routing is not yet wired into live traffic, and nothing here has been tested against real DNS, TLS, a load balancer or Google Cloud.

## 1. Repository audit

The brief names files and folders that this repository does not contain (`src/lib/brand-store.ts`, `src/server/brand*.ts`, `src/lib/local-auth/*`, `src/app/[org]/`, `src/app/console/`, `src/app/support/`, `src/components/shell/`, `infra/pulumi/`, `src/app/api/brand`, `src/app/api/invitations`). The brief appears to describe a different code base. Work here follows what exists.

| Area | What exists | Relevance |
| --- | --- | --- |
| Tenancy | One Postgres database, row level security on every tenant table (`sql/0001_init.sql`), `withTenant(orgId)` sets `app.org_id` per transaction | Strong base. Hostnames add a routing layer on top. |
| Organisation identity | `organisations.slug` (unique, `^[a-z0-9][a-z0-9-]{1,40}$`), resolved by the security definer function `organisation_for_slug` | Already the natural subdomain label. |
| Routing | `src/proxy.ts` splits by `SURFACE` (company or platform) and blocks platform paths on the company service | Path-based only. No hostname awareness. |
| Staff and client routes | `/office`, `/field`, `/control`, `/platform`, `/client`, `/share/[token]` | Path-based; no `/[org]` prefix. |
| Authentication | Own sign-in (`docs/auth/sign-in.md`): organisation code, email, password, authenticator codes, session cookie. Client portal: emailed six-digit codes, own cookie `vardren_client` (`__Host-` in production) | No Better Auth and no Supabase in code. Cookie scope and trusted origins must be designed around this. |
| Origin checks | `src/server/web.ts` requires `Origin` to equal `Host` on writes | Good starting point. Host spoofing behind a proxy is not yet covered. |
| Branding | Fixed brand in `src/config/brand.ts`; no per-tenant branding | Whole branding system is to be built. |
| Email | `Letter` type, outbox table, sender from `MAIL_FROM`; links built from `PUBLIC_URL` | Links must move to the tenant's origin. |
| Infrastructure | `infra/*.sh` (gcloud), `cloudbuild.yaml`, Dockerfile; no Pulumi | Pulumi needs a decision (see blockers). |
| Legacy | `docs/design/system-design.md` mentions Supabase historically | Confirm no live dependency before removal. |

## 2. Current-state architecture (text)

```
Browser ──HTTPS──> Cloud Run (company service, SURFACE=company)
                    proxy.ts: path allow-list
                    route handlers: sameOrigin(Origin == Host), withTenant(org from session)
                    Cloud SQL (vardren_app, RLS on app.org_id)
Browser ──────────> Cloud Run (platform service, SURFACE=platform)  /platform, /api/platform
                    withPlatform (vardren_platform)
```

Tenant identity today comes from the staff session (`principal.organisationId`) and the client session cookie, never from the URL.

## 3. Target architecture

```
DNS (Cloud DNS)  vardren.co.uk, www, *.vardren.co.uk, customer CNAMEs (verified only)
  └─ Global external HTTPS LB (wildcard cert, HTTP->HTTPS redirect, Cloud Armor optional)
       └─ Serverless NEG -> Cloud Run app (shared, tenant resolved per request)
                              proxy.ts: classify host, redirect www, reject invalid hosts
                              server: resolveTenantFromHost(Host) -> TenantContext
                              check: session organisation == TenantContext organisation
       └─ Cloud Run worker (email, domain verification, certificate checks)
Cloud SQL (RLS by organisation), Cloud Storage (tenant-prefixed objects), Secret Manager, Cloud Logging
```

Platform paths remain on the platform service. Ingress to Cloud Run is restricted to the load balancer.

## 4. Database migration plan

| Migration | Contents | Status |
| --- | --- | --- |
| `0012_tenant_domains.sql` | `tenant_domains`: normalised unique hostname, type, status, one active primary per organisation, verified-before-active and custom-not-platform constraints, forced RLS with a host-only read policy | Applied locally, tested |
| next | `tenant_branding` and `tenant_branding_versions` (draft, published, rollback), `tenant_email_settings` | Phase 2 |
| next | Tenant audit events for domain and branding changes (can extend `audit_events`) | Phase 2–3 |

Rules kept: every tenant row carries `organisation_id`; migrations are append-only; the application role never deletes domain rows.

## 5. Routing and hostname resolution plan

1. Normalise the Host header: lowercase, remove one trailing dot and any port, refuse userinfo, paths, IP addresses, IDN and `xn--` labels (`src/domain/tenant-host.ts`).
2. Classify: platform root, `www`, reserved label, platform subdomain, or customer domain.
3. Look up the host in `tenant_domains` (app role, `app.host` set, policy `by_host`). Only an active row resolves.
4. Read the company's status and primary address inside that company's context.
5. Return `TenantRoute` (`src/server/tenant/resolve-tenant.ts`). Unknown hosts get a safe "workspace not found" page. There is no fallback to another company.
6. Proxy (done, behind `TENANT_HOSTS=1`): `routeHost` in `src/proxy.ts`. A company address under the root gets the `x-vardren-tenant-host` header; malformed or nested names under the root get 404; everything else (app, platform, localhost, Cloud Run addresses) is unchanged. Any `x-vardren-tenant-host` sent by a browser is always removed, flag on or off. The proxy does no database work and is not the authorisation layer.
7. Server (done): `src/server/tenant/current-tenant.ts`. Sign-in, Google sign-in and password reset use the address's company and ignore the organisation code the browser sends; platform sign-in is impossible on a company address. `signedIn` and `requirePrincipal` treat a session for another company as signed out. The login page shows the company locked in, and 404 for an address with no active workspace.
8. Platform console (done): an Addresses panel on each organisation page (`src/server/tenant/domain-admin.ts`). Add an address under the platform domain (validated by the same rule the router uses, active at once because the wildcard certificate covers it), make one the main address, turn one off or back on. Addresses are never deleted, the first one becomes main, turning off the main one promotes the oldest working one, and every change is in `platform_audit`. Customers' own domains are not handled yet (they need DNS TXT verification).
9. Not yet: redirecting non-primary addresses to the primary one, `www` to root, and tenant origins in email links.

Expected behaviour (target): `vardren.co.uk` marketing; `www.` redirects to the root; `companyname.vardren.co.uk` the workspace; `/client` and `/invite` branded per tenant; unknown tenant hosts a 404-style page; `status`, `help` and `console` are platform-owned.

## 6. Threat model (summary)

| Threat | Mitigation in place | Still needed |
| --- | --- | --- |
| Host header spoofing selects another company | Resolution uses only the verified host; the lookup returns one exact row; the internal tenant header is stripped from every incoming request | Trust only the load balancer's host header; reject forwarded headers from elsewhere |
| Customer domain takeover or dangling DNS | Unique normalised hostnames including disabled rows; active requires `verified_at`; token-hash storage planned | DNS TXT verification worker; re-check schedule |
| Look-alike names | ASCII-only labels, `xn--` refused, reserved list | Homograph review if IDN is ever allowed |
| Cross-company row access | RLS on `tenant_domains`; host policy returns one row | Same tests for every new table |
| Session reuse across companies | Client cookie is host-only and per-organisation; session carries organisation; staff sessions are refused at another company's address (tested: page redirects to sign-in, API returns 401) | Staff cookie scope review under hostnames (Phase 1 open item) |
| Open redirect via old domains | Redirects only to the stored primary hostname | Redirect target validation in proxy |
| Certificate for an unverified domain | Not implemented (no certificates yet) | Issue only after verification |
| Cache poisoning across hostnames | Not yet cached per host | Vary by host and branding version before any caching |

## 7. Files

Created in Phase 1:
- `src/domain/tenant-host.ts`: normalisation, reserved names, classification, slug validation
- `src/server/tenant/resolve-tenant.ts`: resolver
- `src/server/tenant/tenant-domain-repository.ts`: the only routing read of `tenant_domains`
- `sql/0012_tenant_domains.sql`
- `tests/tenant-host.test.mjs` (unit), `tests/db/tenant-hosts.test.mjs` (database)
- `docs/design/white-label.md` (this file)

Added after Phase 1 foundations:
- `src/proxy.ts`, `src/server/tenant/current-tenant.ts`, `src/server/principal.ts`, `src/app/login/*`, `src/app/api/session/{route,google/route,reset/route}.ts`
- `tests/tenant-route.test.mjs`
- `infra/tenant-hosts.sh`: wildcard certificate on the existing load balancer (prepare, status, attach, rollback)

Not yet modified (planned): `src/server/web.ts` (host check on writes), `src/server/email` links (`PUBLIC_URL` becomes the tenant origin), `src/app/client/page.tsx` (tenant branding), `infra/`.

## 8. Staged plan

- **Phase 1 (mostly done):** hostname model, resolver, table, proxy behind a flag, session-to-tenant check, locked organisation on sign-in, tests. To do: redirects to primary address, branded metadata for login and client pages, tenant isolation tests for cookies and invitation links.
- **Phase 2:** branding (draft, publish, rollback), logo and favicon storage with type and size checks and tenant-prefixed paths, contrast validation, terminology, branded emails.
- **Phase 3:** customer domain onboarding (token, TXT verification, re-check), primary and redirect management, custom sender domains with SPF, DKIM and DMARC checks.
- **Phase 4:** Google Cloud: DNS, wildcard certificate, load balancer, ingress restriction, observability, and removal of any remaining legacy dependencies.

## 9. Blockers and assumptions

1. **Pulumi.** The brief asks for Pulumi. The repo uses gcloud shell scripts. Decide: adopt Pulumi (new stacks for dev, staging, production) or keep scripts.
2. **Auth.** The brief's Better Auth and Supabase references do not apply. Cookie scope, origin trust and invitation flows must be designed for the existing sign-in. This needs a review before staff cookies change.
3. **DNS, TLS and load balancer.** Found on 26 December 2026:
   - Production is `vardren-live-663842`: Cloud Run `vtechuk` and `vtechuk-platform`, Cloud SQL `vtechuk-db` (Postgres 16, europe-west2), global load balancer `vtechuk-map` on 136.68.12.36 with Google-managed certificate `vtechuk-cert` for `app.vardren.co.uk` and `platform.vardren.co.uk`. Platform traffic is routed by host to `vtechuk-platform-backend`; everything else goes to `vtechuk-backend`, so company addresses need no URL-map change.
   - `vardren.co.uk` DNS is hosted at **Phase8** (ns0/1/2.phase8.net), not Cloud DNS. The root points at 85.233.160.22 (Phase8) and `www` at Railway. There is no wildcard record yet.
   - `vardren-tech-uk-518501` runs an older `vardren-web` service; `vardren-tech-uk-dev-518501` has billing switched off.
   - Done on 27 December 2026: Certificate Manager enabled; DNS authorisation `vardren-root` (CNAME `_acme-challenge` added at names.co.uk); certificate `vardren-wildcard` (`*.vardren.co.uk`, `vardren.co.uk`, Let's Encrypt) ACTIVE; certificate map `vardren-map` attached to `vtechuk-https`. app and platform checked serving the wildcard with health 200. Rollback: `infra/tenant-hosts.sh vardren-live-663842 rollback`. The first issuance attempt failed because Google checked before the CNAME existed; recreating the certificate fixed it.
   - Steps: `infra/tenant-hosts.sh vardren-live-663842 prepare`, add the printed CNAME at Phase8, wait for `status` to show ACTIVE, `attach`, add `*.vardren.co.uk A 136.68.12.36` at Phase8, set `TENANT_HOSTS=1` and `PLATFORM_ROOT_DOMAIN=vardren.co.uk` on `vtechuk`.
4. **Source paths.** The brief's repository path does not exist here. This work is in `vardrentechukie/vtechuk`.
5. **Production claim.** Do not describe this as production-ready until DNS, TLS, authentication, isolation, caching and domain verification are each tested in a staging environment.
