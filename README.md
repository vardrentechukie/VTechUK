# VTechUK: Vardren on Google Cloud

Vardren is a workforce and operations platform for security companies. This repository is the rebuild for Google Cloud. It runs as one Next.js application on Cloud Run, with Cloud SQL for PostgreSQL, Identity Platform for sign-in, Cloud Storage for evidence and Cloud Scheduler for background work.

Design: [docs/design/system-design.md](docs/design/system-design.md). Palette and tokens: [src/config/brand.ts](src/config/brand.ts), [src/styles/tokens.css](src/styles/tokens.css).

## What is built

| Area | State |
| --- | --- |
| Records: create, submit, approve, reject, resolve, lock, archive | Built and tested end to end |
| Amendments: every correction is a new version with a reason, previous values kept | Built and tested |
| Audit trail: append-only, enforced by a trigger and by grants | Built and tested against Postgres |
| Tenant isolation: row level security keyed on the organisation per transaction | Built and tested against Postgres |
| Lone-worker check-ins: due time, overdue sweep across organisations, audited | Built and tested |
| Field shell: home, report tiles, incident, notebook, check-in, form | Built (online only) |
| Office shell: grouped rail, Today, records table, record page with history and audit | Built |
| Control room: live board ordered by urgency, time in plain words | Built (refreshes on reload) |
| Sign-in: Identity Platform session cookie, httpOnly, SameSite Strict, eight hours | Built; development sign-in available |
| Security headers, same-origin checks on writes, constant-time job secret | Built |
| Domain rules from the previous repository: pay calculation, attendance, workflows, documents | Copied in `src/domain`, unit tested where listed |

## Not built yet

These are designed in the system design document and are not in this build:

- Offline outbox for the field app. Field forms need a connection today.
- Evidence upload and hashing. The bucket is provisioned by the setup script; no upload route exists yet.
- Realtime board and chat (Firestore projections). The board reloads.
- Theo, the assistant. The design recommends Vertex AI in `europe-west2`.
- Push notifications and transactional email.
- Compliance, documents and signatures, reports and payroll screens.
- The platform administration console.

## Run locally

```bash
npm ci
cp .env.example .env.local            # fill in local values
# A local Postgres, then apply the schema as the owner role:
psql "$OWNER_DATABASE_URL" -f sql/0001_init.sql
psql "$OWNER_DATABASE_URL" -f scripts/dev-seed.sql
npm run dev
```

Development sign-in: with `AUTH_MODE=dev`, the login page takes a principal such as `dev:<orgId>:<subject>:<role>:<siteId>`. This is refused when `NODE_ENV=production`.

## Tests

```bash
npm run typecheck
npm test                                  # unit tests: rules, palette contrast, pay calculation
TEST_DATABASE_URL=postgres://owner@127.0.0.1:5432/disposable npm run test:db
```

The database tests apply the real migration. Point `TEST_DATABASE_URL` only at a disposable database, never at a hosted project.

## Deploy

See [infra/README.md](infra/README.md). In short: run `infra/setup-gcp.sh` once per project, apply `sql/` with `infra/migrate.sh`, create the Cloud Build trigger for `cloudbuild.yaml`, then run `infra/schedule-sweep.sh`.

Before production, work through the checks in `infra/README.md`, including the `BYPASSRLS` owner for the overdue sweep on Cloud SQL.

## Rules

- Tenant isolation is mandatory. The organisation and role come from verified claims, never from the browser.
- Colour comes only from `brand.ts` and `tokens.css`. Yellow is never text on white. Grey is never text.
- Locked information is never overwritten. Corrections are versions.
- No service account key files. Use Application Default Credentials and Workload Identity Federation.
- No tests against hosted projects.
- User-facing text is British English.
