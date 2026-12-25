# Vardren on Google Cloud

A workforce and operations platform for UK security companies: a phone app for officers, an office workspace, a live control room, and a separate console for running the platform. One Next.js application, two Cloud Run services, Cloud SQL for PostgreSQL, Cloud Storage and Cloud Scheduler, all in London.

Design and decisions: [docs/design/system-design.md](docs/design/system-design.md). Going live: [infra/README.md](infra/README.md).

## What it does

| Area | What is there |
| --- | --- |
| Field app | Shifts, lone-worker clock, assistance button, incidents and other reports with photos, patrol checkpoints with codes, tasks, briefings, messages, leave and expenses, documents to sign, pay statements. Works without signal and sends when it returns. |
| Control room | Missed check-ins, requests for help and critical incidents first; countdowns; ownership; control log; handover. Updates by itself. |
| Records | Eleven types, second-person review, locking, amendments with reasons, full history, restricted medical and intelligence records. |
| People and compliance | Rota with licence, leave, overlap and rest checks; hours approval; registers for licences, training, right to work, leave, onboarding, equipment, keys, property, clients, contracts and more; daily expiry checks; screening gaps; leaver list. |
| Evidence and documents | Fingerprinted on the device, checked on arrival, custody history, integrity checks. Document versions, approval and signatures. External links need a second person and expire. |
| Payroll | Gross pay from approved hours, two-person approval, export for the payroll provider. It does not calculate tax. |
| Clients | Invoices from approved hours, PDF and Xero download, credit notes, and a separate login for clients ([docs/design/customers.md](docs/design/customers.md)). |
| Setting up | Staff import from a spreadsheet, first steps, help, repeat SIA licence checks, and automatic deletion of old records once chosen. |
| Reports | By site and period, frozen client reports, spreadsheet exports. |
| Theo | Answers questions by looking things up as the person asking. It cannot change anything. Off until configured. |
| Platform console | Organisations, plans and modules, suspension, background work, coded support access that never shows content. |

## Run it on your computer

Needs Node 24 and PostgreSQL 16.

```bash
npm ci && cp .env.example .env.local
createdb vtechuk
export OWNER_DATABASE_URL=postgres://localhost:5432/vtechuk
APP_DB_PASSWORD=app PLATFORM_DB_PASSWORD=platform npm run db:migrate
npm run db:seed:dev
npm run dev
```

Open http://localhost:3000. Organisation `harbour`, and one of: `marcus@harbour.example` (officer), `priya@harbour.example` (supervisor), `dean@harbour.example` (controller), `ruth@harbour.example` (administrator). The platform console is at `/login?platform=1` with `ops@vardren.example`. Every name is invented. This sign-in checks no password and does not exist in production builds.

## Checks

| Command | What it proves |
| --- | --- |
| `npm test` | The rules: permissions, lifecycle, pay arithmetic, clock changes, palette contrast |
| `npm run test:e2e` | Each role against a running server with fresh data, including what must be refused |
| `npm run test:db` | Isolation in the database itself; Theo and email with stand-in providers |
| `node tests/e2e/browser.mjs` | The field app in Chrome with the connection cut |

## Where things are

`src/domain` rules with no input or output. `src/server` everything that touches data, one file per area; each change is an *action* in `registry.ts` whose first lines check permission. `src/app` pages. `sql` migrations: add a new file, never edit an applied one. A new register is one entry in `src/domain/register-kinds.ts`.

## Rules

- Who someone is comes from Vardren's own sign-in (`docs/auth/sign-in.md`). What they may do comes from the database, on every request. Never from the browser.
- Every tenant query runs inside `withTenant`. Row level security is the second lock, not the only one.
- Nobody reviews, approves or shares their own work.
- Colour comes from `tokens.css`. The screens use yellow, lavender, grey and black. Yellow always carries black text; red means act now.
- No service account keys. British English.
