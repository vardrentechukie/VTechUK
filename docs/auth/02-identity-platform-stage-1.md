# Identity Platform migration: stage 1 (foundation)

Decisions (Kyle, 22 Dec 2026): move to Google Identity Platform; tenant per company, with a separate staff pool; single domain (path routing). See [01-audit-and-plan.md](01-audit-and-plan.md).

## What this stage adds (no behaviour change; Better Auth is still the active provider)
- `supabase/migrations/20261222010000_identity_platform_foundation.sql`: `user_identities` (maps the permanent `app_users.id` to a provider id per tenant), `organizations.identity_tenant_id`, and `security_events` (append-only, hash-chained, `security_events_verify()` finds the first tampered row).
- `src/lib/identity/`: `config` (AUTH_PROVIDER flag, project id), `assurance` (what a verified session must prove: right tenant, verified email, authenticator step, eight-hour limit, recent sign-in), `redirect` (same-site redirects only), `security-events` (refuses credential-like keys), `admin` (Admin SDK on Application Default Credentials; no key files).
- Tests: `tests/identity-platform.test.mjs`. The migration was also run on a local PostgreSQL 16 to confirm the chain, the append-only triggers and the unique mappings.

## Not done yet, deliberately
Nothing is configured in Google Cloud: tenants, TOTP, disabling sign-up and authorised domains must be set in a dev project first (needs Kyle's GCP access). Because provider sign-up cannot be proven closed from here, the session check (next stage) will accept a verified Google session only for a person who has a `linked` row in `user_identities`, so an account that was not provisioned by Vardren gets nothing. That check is not written yet.
