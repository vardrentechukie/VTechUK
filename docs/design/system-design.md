# Vardren on Google Cloud: system design

> **Changed since this was written:** sign-in is Vardren's own, not Google Identity Platform. See [Sign-in](../auth/sign-in.md).

Status: built, with the changes below. Written before the build, so where a later section differs from this list, the list is right.

| Designed | Built | Why |
| --- | --- | --- |
| Firestore and Pub/Sub for live updates | PostgreSQL notifications, passed to open screens | One store, no copy of live data to keep in step or secure |
| Roles in sign-in claims | Roles in the database, read on every request | Removing someone takes effect at once |
| A database role that bypasses row level security for the overdue sweep | The job works through organisations one at a time | Cloud SQL does not allow that role, and nothing needs it |
| Private database address | An address that accepts only Google's authenticated connector | No network to run, same protection from the internet |
| Firebase Cloud Messaging, Cloud Tasks | Standard web push, and an outbox table with retries | Works on the same phones with one less service |
| BigQuery | Reports straight from PostgreSQL | Not needed at this size |
| Cloud Run Jobs for background work | Cloud Scheduler calling the application | Same work, simpler to run |
| Customer-managed encryption keys | Google-managed keys | Can be added to the buckets and database later if a client requires it |
| Section 5 and 6 look: module colour bands, Poppins titles, a black control room, side menu | A white window on lavender with a floating black rail, pill tabs, stat cards and a weekly board; on the phone, a yellow shift card with slide controls and a black bottom bar. Yellow, lavender, grey and black only, set in Inter | Chosen by the owner from a picture, 23 December 2026 |
| Payroll adjustments, automatic deletion at the end of retention, moving data from the old system | Not built | Need your decisions first |

This document sets out a new system design for Vardren that deploys on Google Cloud, takes its domain rules and proven parts from the `vardrentechukie/VardrenTechUK` repository, and uses the colour palette Kyle set in December 2026.

---

## 1. What this document covers

- What Vardren is for and who uses it.
- What is reused from the existing repository, what is rebuilt, and what is retired.
- A new visual and interaction design, built on Kyle's palette.
- The Google Cloud architecture, service by service.
- The data, security and audit model.
- Decisions that need Kyle's answer before any build starts.

Source material: the product brief supplied with the request, `src/config/brand.ts`, `src/styles/tokens.css`, `docs/architecture/README.md`, `infra/setup.sh`, `docs/ui-redesign.md`, `src/config/suite/apps.ts`, and `.env.example` in the repository.

---

## 2. Product in one paragraph

Vardren is a multi-tenant workforce and operations platform for security companies and in-house security teams in the United Kingdom. One trusted workspace covers officers and employees, sites and clients, incidents and daily operations, control-room work, lone-worker safety, patrols and attendance, compliance and training, evidence and documents, internal communication, and reports with audit trails. The product serves three environments at once: an officer on a phone in the field, a supervisor managing people and records, and a controller running live operations. All three read and write the same organisation, site, person and record data.

Brand: **Vardren**, "Built from frontline experience." Assistant: **Theo**.

---

## 3. Reuse map: what comes from the repository

The repository is a working Next.js application with about 280 source files, 37 automated test files and a clear domain layer. The new design keeps what is proven and changes what the audit found weak.

| Area | Decision | Why |
| --- | --- | --- |
| `src/domain/` pure business rules (pay calculation, eligibility, workflow, document integrity) | **Keep** | No I/O, most unit tests already target it. It moves into Cloud Run unchanged. |
| `src/config/brand.ts` and `src/styles/tokens.css` | **Keep, extend** | Single brand source with a drift test. Adopt the palette in section 5 as the only source of colour. |
| `src/config/roles.ts`, capability model | **Keep** | Role plus capability plus site assignment is the right model. Enforce it on the server only. |
| Evidence hashing, redaction worker, PDF generation, payslip PDF | **Keep logic, move runtime** | Run as Cloud Run jobs and services, not inside the web server. |
| Two-company isolation tests and CI | **Keep** | Extend into database-level tests (section 9). |
| Better Auth sign-in | **Replace** with Google Identity Platform | Repository already has a migration in progress and a runbook. Multi-tenancy maps to organisations. |
| Supabase Postgres and private Storage | **Replace** with Cloud SQL for PostgreSQL and Cloud Storage | Keeps data in UK region under Google Cloud controls. |
| Railway hosting | **Replace** with Cloud Run | Single cloud for hosting, identity, secrets, jobs and logging. |
| Background work inside the web server (`setInterval` lone-worker sweep, retention, reminders) | **Replace** with Cloud Scheduler and Cloud Run Jobs | Repository audit flags this as missing a real background worker. |
| Legacy `operational_records` JSON store (incidents, statements, notebook, intelligence, medical, legacy messages) | **Retire** through a one-off migration into typed tables | Audit found three data models side by side. The new design has one record model. |
| Config-driven `suite_records` engine (77 collections) | **Keep the idea, rebuild the storage** | Typed collections with a shared record header (section 7). |
| Theo on Cerebras | **Decision needed** (section 12) | Repository memo recommends Vertex AI on a UK or EU regional endpoint if live data goes to Gemini. |
| Platform admin console (`/admin`) | **Keep, isolate** | Separate Cloud Run service, separate identity group, separately audited. |

---

## 4. Design principles

These replace the brief's principles where they conflict, and extend them where the repository's rules add detail.

1. **One record, many views.** Screens are views over shared records. An incident, a patrol check and a notebook entry share the same header: organisation, site, author, status, reference, timestamp, history, permissions, attachments, approval state and audit trail.
2. **Field first, then office, then control.** Each surface is designed for its user's stress level and device. The field view is never a shrunken desktop.
3. **State is always visible.** Every record shows its state in words as well as colour, using the lifecycle in section 7.
4. **Nothing sensitive happens silently.** High-impact actions (emergency alerts, approving evidence, sharing a document, closing an incident, revoking access, amending a locked record, deleting or archiving data) require a confirmation step that names what will change.
5. **Corrections create history.** Locked information is never overwritten. Amendments create a new version and show the previous value, who changed it, when and why.
6. **Calm under pressure.** Alerts are clear and specific. Only what needs action is loud.
7. **Tenant isolation is non-negotiable.** The browser never supplies an organisation id, role or permission the server will trust.
8. **Offline-aware.** Field work continues without signal and syncs safely.

---

## 5. Visual design system

### 5.1 Palette (Kyle's palette, December 2026)

These values are the source of truth. They are copied from `src/config/brand.ts` and `src/styles/tokens.css`, which must stay in step (a repository test already enforces this).

| Token | Hex | Role | Text rule |
| --- | --- | --- | --- |
| `yellow` | `#FAF101` | Primary brand colour, backgrounds, primary highlight | **Always black text on yellow.** Never yellow text on white. |
| `black` | `#000000` | Buttons, headings, icons, the control-room surface | White text on black. |
| `white` | `#FFFFFF` | Main surfaces, navigation, cards | Black or near-black text. |
| `grey` | `#E4E4E4` | Inactive elements, borders, dividers | **Never text.** |
| `lavender` | `#B8BCEA` | Workforce module | Black text. |
| `peach` | `#FBDFB7` | Incidents module | Black text. |
| `mint` | `#CEF0E4` | HR module | Black text. |
| `ice` | `#C2EDF1` | Scheduling and rostering module | Black text. |
| `lilac` | `#EBDCF3` | Theo, secondary surfaces | Black text. |
| `success` | `#16A34A` | Success state | Use the `success-text` token for text. |
| `warning` | `#D97706` | Warning state | Use the `warning-text` token for text. |
| `critical` | `#DC2626` | Critical or overdue state | Use the `critical-text` token for text. |

### 5.2 How the palette is applied

- **Module colour.** Each application has one colour, used for its icon tile, its rail indicator and its overview header band. Dashboard is yellow, Command is black, and the others use their pastels.
- **Surfaces.** White for working screens. Grey for borders only. Pastels for cards and feature panels. Yellow for the single primary call to action or the one thing that most needs attention on a screen.
- **Buttons.** Primary buttons are black with white text. The yellow button is used only for the main action on a field screen, where the high contrast helps one-handed use. Destructive actions use `critical`.
- **Status.** Status is always a word plus a colour, never colour alone. Pairs: Draft (grey, black text), Pending (warning), Active (success), Overdue (critical), Approved (success), Rejected (critical), Locked (black), Archived (grey), Resolved (success), Failed (critical).
- **Control-room theme.** The control surface uses black for the background and white or yellow for emphasis. This uses the repository's existing always-dark `control` appearance.
- **Gradients, glows and decorative imagery** are not used. The brief and the repository's redesign notes both reject decoration.

### 5.3 Accessibility checks

- Black on `#FAF101` and black on each pastel is a high-contrast pairing. Confirm every pair at WCAG 2.2 AA (4.5:1 for body text) in CI with a contrast test, and fail the build if one falls below.
- Grey and yellow are never used for text. This rule is enforced by a lint or unit check on the token usage.
- Touch targets on field screens are at least 48 by 48 px. Controls on the control-room board are at least 44 px.
- Motion respects `prefers-reduced-motion`.

### 5.4 Typography

- **Poppins** for the wordmark, page titles and marketing headings only.
- **Inter** for application UI: labels, tables, forms and body text. It is already bundled in the repository and is built for dense screens.
- **Geist Mono** for reference numbers, timestamps in logs and the audit trail, so digits align.
- Sizes: body 16 px minimum on field screens, 14 px on office tables, 13 px minimum for audit metadata.

### 5.5 Shape, spacing and density

- Rounded corners at 16 px for cards and panels, 10 px for controls, 999 px for pills.
- One clear border (grey) rather than shadows. Elevation is used only for dialogs and the command palette.
- Three densities: field (generous), office (compact but comfortable), control (dense, with fixed-height rows).

---

## 6. Experience and layout

Three shells share one design system and one set of components.

### 6.1 Field shell (officer, mobile and PWA)

- **Header.** Compact. Shows the organisation name, site context and a clear connection indicator (Online, Offline, Syncing with count).
- **Home.** One large card for the next action (for example "Start shift", "Next patrol checkpoint 3 of 8", or "Check in due in 12 minutes"). Below it, assignments and messages that need a reply.
- **Bottom navigation** with five items at most: Home, Shifts, Report, Messages, Me.
- **Report.** A single entry point with large tiles: Incident, Notebook entry, Form, Upload evidence, Request assistance. Each opens a short form. Photos and files use the camera first.
- **Lone-worker check-in.** A single large control. It must work with minimal typing and reliably queue offline.
- **Offline drafts** are saved locally on every change and shown with a status line ("Saved on this device, will send when connected").

### 6.2 Office shell (supervisor and administrator, desktop)

- **Left rail** grouped by operational purpose: Command, People, Operations, Compliance, Communications, Evidence, Reports, Administration. Only modules the person may use appear. The rail shows the module colour as a small indicator.
- **Contextual header** answers four questions in order: where am I, what needs attention, what can I do next, and what has happened (a short activity line).
- **Today** is the default landing page: items that need this person's decision, what is due, and who is off. Figures appear only where they need action, and zero counts carry no warning colour.
- **Tables** are the main working view: sortable, filterable, with saved views, row states, and a side panel for the selected record (split view rather than navigating away).
- **Record page** has a fixed header with reference number, state, owner, site and the primary action. Tabs are: Details, Attachments, Approvals, History. History shows who, when, why and the previous value.

### 6.3 Control shell (controller)

- **Live board** is the default. It shows officers and sites as status tiles, dispatch queue, escalations and lone-worker alerts in fixed positions.
- **Urgency order.** Critical items sit at the top of every list, with time since raised shown in plain words ("Raised 4 min ago").
- **Response clock.** Each request has a target time, and the countdown turns `warning`, then `critical`.
- **Control-room notes and shift handover** sit in one panel with a single "Hand over" action that requires confirmation.
- **Internal communication** is a side panel that stays open while the board is in use.

### 6.4 Administrator and platform console

- Administrator screens follow the office shell.
- The platform console is a separate application with its own URL, its own identity group and its own audit view. It is not reachable from company navigation.

---

## 7. Domain and data model

### 7.1 Shared record header

Every record has:

| Field | Notes |
| --- | --- |
| `id` | UUID, generated on the client for offline-created records, so replay is idempotent. |
| `organisation_id` | Required. Enforced by the database (section 9). |
| `site_id` | Optional for organisation-wide records. |
| `type` | Incident, patrol, lone-worker check, notebook entry, vehicle, person, document, evidence item, shift, compliance item, message, form submission. |
| `reference` | Human reference, for example `INC-2026-000481`, unique per organisation. |
| `owner_id` and `author_id` | Who is responsible and who created it. |
| `status` | One of the lifecycle states below. |
| `approval_state` | Not required, Required, Pending, Approved, Rejected. |
| `sensitivity` | Standard, Restricted, Medical, Intelligence. Drives access. |
| `created_at`, `updated_at`, `version` | `version` increments on every amendment. |
| `locked_at`, `locked_by` | Set when the record is locked. |
| `retention_until` | Set from the retention policy. |

### 7.2 Lifecycle

```text
Draft
  → Submitted
  → Reviewed
  → Approved / Rejected
  → Locked
  → Amended through a new controlled version
  → Retained / Archived
```

Amendments are new rows in `record_versions` that reference the previous version. Nothing in a locked record is updated in place.

### 7.3 Storage shape

- **System of record: Cloud SQL for PostgreSQL.** Typed tables for people, employees, organisations, sites, clients, contracts, records, record_versions, evidence, documents, chat channels and messages, approvals, compliance items, and audit events. The `suite_records` idea is kept as typed JSON columns on a small number of collections, with schema validated by Zod at the API boundary.
- **Audit events are append-only.** A table with no update or delete grants for the application role.
- **Evidence files** live in Cloud Storage. Only the object key and SHA-256 hash are stored in Postgres.
- **Realtime read model: Firestore.** Projections for the control board, presence and chat unread counts are written from Postgres events. Firestore is never the source of truth for a record.

---

## 8. Google Cloud architecture

### 8.1 Target layout

```text
                 Cloud DNS (vardren.co.uk)
                          │
              Global external Application Load Balancer
                 + Cloud Armor (WAF, rate limits)
                          │
   ┌──────────────────────┼──────────────────────────┐
   │                      │                          │
Cloud Run:          Cloud Run:                 Cloud Run:
web app             API / server actions       platform console
(Next.js, SSR)      (domain + permissions)     (separate IAM)
   │                      │                          │
   │        ┌─────────────┼──────────────┐           │
   │        │             │              │           │
   │   Identity      Cloud SQL       Cloud Storage  Secret Manager
   │   Platform      (PostgreSQL,    (evidence,
   │   (tenants,     private IP,     documents,
   │    TOTP MFA)    UK region)      CMEK)
   │                      │
   │              Eventarc / Pub/Sub ──► Cloud Run service: notifications, PDFs, email
   │                      │
   │              Firestore (realtime projections)
   │
Cloud Scheduler ──► Cloud Run Jobs: lone-worker sweep, escalations,
                    retention, policy reminders, redaction worker

Vertex AI (Gemini, europe-west2) ◄── Theo tool server (Cloud Run), user's own capabilities
```

### 8.2 Service choices

| Need | Google Cloud service | Notes |
| --- | --- | --- |
| Web app and API | **Cloud Run** (one container image, min instances 1 in production) | Single region `europe-west2` (London). Next.js runs as a container; no per-request cold starts for field users. |
| Domain and TLS | **Cloud DNS, Global external Application Load Balancer, managed certificates** | Serves `vardren.co.uk`. Dev hosts are never added to the production domain list. |
| Edge protection | **Cloud Armor** | Rate limits on sign-in, contact forms and invitations. Managed WAF rules. |
| Sign-in and MFA | **Identity Platform with multi-tenancy** | One tenant per organisation. TOTP MFA enabled. Self sign-up and user deletion disabled by API. Sessions verified server-side. Follows the steps already written in `infra/setup.sh`. |
| Database | **Cloud SQL for PostgreSQL 16+**, HA in `europe-west2`, private IP only | Point-in-time recovery on. Row-level security (section 9). Connections through the Cloud SQL connector with IAM authentication where possible. |
| Files and evidence | **Cloud Storage** (`europe-west2`), uniform bucket-level access, **CMEK** through **Cloud KMS** | Retention policy on the evidence bucket; bucket lock on closed cases. Short-lived signed URLs only. SHA-256 computed on ingest and checked on every download. |
| Secrets | **Secret Manager** | Runtime reads secrets through its service account. No service account key files anywhere. |
| Background work | **Cloud Scheduler** triggering **Cloud Run Jobs** | Replaces the in-process timers. Each job is idempotent and logs its run to the audit table. |
| Event fan-out | **Pub/Sub** with **Eventarc** | Events: record submitted, approval requested, escalation raised, evidence uploaded. Consumers retry safely. |
| Email and notifications | **Cloud Tasks** for reliable sending; email provider to be confirmed (section 12) | Invitations and approval links are single-use and expire. |
| Push to phones | **Firebase Cloud Messaging** for the PWA | Replaces the server-side web-push library once FCM is adopted. |
| Realtime board and chat | **Firestore** projections, written from Pub/Sub events | Controller board and chat update without polling. Security rules restrict reads to the signed-in tenant. |
| Theo (assistant) | **Vertex AI, Gemini model, `europe-west2`** | Keeps processing in the UK region. Theo's tools run with the signed-in person's own capabilities. Live customer data only after the data-terms check in the repository memo. |
| Reports and analytics | **BigQuery** fed from Postgres exports through Datastream or scheduled jobs | Analytics only. Operational screens never read BigQuery. Tenant ids are kept in every table so exports stay isolated. |
| Build and deploy | **Artifact Registry**, **Cloud Build** or **GitHub Actions with Workload Identity Federation** (no keys), **Cloud Deploy** for dev → staging → production | Production deploys need approval. |
| Logs, metrics, errors | **Cloud Logging**, **Cloud Monitoring** (SLOs), **Error Reporting**, **Cloud Trace** | Alerts on sign-in failures, cross-tenant access attempts, job failures and evidence hash mismatches. |
| Audit of cloud changes | **Cloud Audit Logs** (admin activity and data access on the database and storage) | Kept separately from the application audit table. |

### 8.3 Environments

- Three Google Cloud projects: `vardren-dev`, `vardren-staging`, `vardren-prod`. The current dev Identity Platform project in the repository can be adopted as the dev project.
- Each project has its own Cloud SQL instance, bucket, KMS keys, service accounts and secrets. Nothing is shared.
- Test data only in dev. The repository's rule that tests never run against a hosted project carries over.

### 8.4 Service accounts (least privilege)

| Account | Can do |
| --- | --- |
| `vardren-web` | Run the web app; read its own secrets; connect to Cloud SQL as the application role; read Identity Platform tenant configuration. |
| `vardren-auth-runtime` | Identity Toolkit admin roles only, as the repository plan sets out. |
| `vardren-jobs` | Run scheduled jobs; read and write the bucket prefixes they need. |
| `vardren-theo` | Call Vertex AI in `europe-west2`; no database access beyond the tool server's allowed queries. |
| `vardren-deploy` | Deploy via Workload Identity Federation from GitHub Actions for protected branches only. |
| `vardren-platform` | Platform console only. Separate group; never granted to company tenants. |

---

## 9. Security, tenancy and permissions

### 9.1 Layers

1. **Edge.** Cloud Armor rules and the load balancer's TLS policy.
2. **Identity.** Identity Platform tenant per organisation. TOTP MFA. Step-up authentication for high-impact actions. Sessions are checked on every request.
3. **Server authorisation.** Every action checks organisation membership, role, capability, site assignment, record type, sensitivity and approval state. The browser's claims are never trusted for organisation or permission.
4. **Database isolation.** The application connects as a non-bypass role. Row-level security policies key on a per-transaction organisation setting (the direction in `docs/architecture/adr/0003-database-tenant-isolation.md`). Tables are migrated one at a time with a test for each.
5. **Storage isolation.** Object names include the organisation id. Signed URLs are issued only after the server has checked the record.
6. **Audit.** Every read of restricted or medical data and every change writes an audit event with actor, tenant, record, action, previous value and reason.

### 9.2 Access rules to keep

- An officer sees their own notebook entries.
- A supervisor sees records for assigned sites.
- A controller sees live operational records for their sites.
- Medical records need medical capabilities, separately granted.
- Evidence sharing requires an approval workflow.
- Platform support access is time-limited, visibly marked to the company, and audited.
- Theo's access is granted to administrators, schedulers and payroll officers, and holding it grants nothing else.

### 9.3 Support access

Platform staff never sign in as a company user. Support access is a time-limited grant created by the company administrator (or by an approved support code), shown in the company's own audit view, and revoked automatically at expiry.

---

## 10. Offline and unreliable connectivity

- The field app keeps an outbox in IndexedDB. Every change is saved locally first.
- Records created offline use client-generated UUIDs and are sent with an idempotency key, so retries cannot duplicate them.
- The server returns conflict details rather than overwriting. Locked records always create a new version.
- Evidence uploads resume in chunks. The SHA-256 hash is computed on the device and verified on the server.
- The connection indicator is always visible and says what will happen next.

---

## 11. Reporting, documents and compliance

- **Documents**: versions, approvals, signatures, links and retention rules. Signature capture is recorded with the signer, time and document hash.
- **Compliance**: licences, training, qualifications, right-to-work, expiry dates. Expiry runs as a scheduled job that raises items before they lapse and marks them overdue.
- **Reports**: operational reports, client reports, analytics and audit exports. Exports are generated by jobs, stored in Cloud Storage and delivered through a signed link that expires.
- **Payroll**: pay calculation stays in `src/domain`. Payslips are PDFs generated by a job. Payroll exports are approved before release.

---

## 12. Decisions Kyle needs to make

1. **Theo's model host.** Vertex AI (Gemini) in `europe-west2`, as the repository memo recommends for live data, or keep Cerebras for now? This affects cost, data terms and the tool server.
2. **Front-end host.** Cloud Run with a container (recommended here for control over the platform console and job sharing), or Firebase App Hosting for Next.js (less to run).
3. **Realtime store.** Firestore projections (recommended) or Pub/Sub with a WebSocket service on Cloud Run.
4. **Email provider.** Keep Resend (already in the repository) or move to another provider that works from Cloud Tasks.
5. **Database isolation rollout.** Full row-level security up front, or table by table as recommended in ADR 0003.
6. **Dedicated project per high-sensitivity client.** Offer it as an option, or keep every tenant in the shared production project?
7. **Palette and type conflict.** The product brief asks for "Vardren brand blue/green accents" and Poppins with system fonts. Kyle's palette (yellow, black, white, grey and five pastels) and the repository's Inter and Geist Mono replace those. This document follows the palette and the repository's fonts. Confirm that is right.
8. **Monorepo timing.** Launch on the current single application first, as the repository audit recommends, or restructure before the Google Cloud move?

---

## 13. Phased plan

**Phase A: foundations (weeks 1–3).** Three Google Cloud projects, Identity Platform tenants with TOTP, Cloud SQL with PITR, buckets with CMEK, Secret Manager, CI with Workload Identity Federation, Cloud Run hello-world deployed to dev, contrast tests for the palette.

**Phase B: identity and tenancy (weeks 3–6).** Move sign-in to Identity Platform (steps in `infra/setup.sh`). Row-level security on the first tables. Two-company isolation tests against Cloud SQL.

**Phase C: records and field (weeks 6–12).** Shared record header and lifecycle. Field shell with offline outbox. Incidents, notebook, lone-worker check-in, evidence upload with hashing. Background jobs on Cloud Scheduler.

**Phase D: office and control (weeks 12–18).** Office shell, Today, tables and record pages. Control board on Firestore projections. Escalations, dispatch, handover.

**Phase E: compliance, documents, reports (weeks 18–24).** Compliance expiry job, documents and signatures, reports via jobs, BigQuery analytics.

**Phase F: Theo and hardening (weeks 24+).** Theo on Vertex AI once the data terms are settled, penetration test, load test on the control board, backup restore drill, production cutover from Supabase with a rehearsed migration.

Each phase ends with a gate: tests passing, a restore or rollback rehearsed, and the security register updated.

---

## 14. Migration from the current system

- Export tenant data from Supabase with the drift-check SQL first, so the plan starts from production as it is.
- Move legacy `operational_records` into typed tables with a reversible migration. Keep the down script.
- Migrate users through Identity Platform with forced password reset or passwordless invitation. No temporary passwords shown on screen. (Since changed: a first administrator can be given one that lasts 24 hours.)
- Rehearse cutover in staging with a copy of production data, with a freeze window and a written rollback.

---

## 15. What is not in this design

- Any build, code or infrastructure change. This is a design for review.
- Pricing, contracts and the commercial terms of Google Cloud services.
- Detailed UI screens beyond the shells and their key views. These follow once the decisions in section 12 are made.
