# ADR 0003. Database-level tenant isolation with RLS and a non-bypass role

Status: Accepted, 16 December 2026 (Kyle chose database-level company isolation). First table group implemented; see Implementation.

## Context
All request traffic uses the Supabase service-role key, which bypasses RLS. Tenant isolation therefore rests entirely on application filters (risk S-01). Better Auth replaced Supabase Auth, so `auth.uid()`-based policies cannot be used.

## Decision
1. Create a Postgres role `vardren_app` (`nologin`, no `bypassrls`) with only the table privileges the app needs. The connecting user is granted `vardren_app` and switches to it per transaction.
2. `@vardren/db` exposes `withTenant(organizationId, fn)`, which opens a transaction and runs `set local role vardren_app; select set_config('app.organization_id', $1, true)`. All request-path queries run inside it.
3. Each tenant table gets policies `using (organization_id = current_setting('app.organization_id', true)::uuid)` and the same `with check`. Tables keyed indirectly (for example chat children) already carry `organization_id` after `20261214020000`.
4. Finer rules (site scoping, self-service, sensitivity) stay in the permission layer; RLS is the hard tenant wall underneath it.
5. The service role remains for migrations and for worker jobs that are deliberately cross-tenant (for example the safety sweep), which must then set the tenant per item before writing.
6. Roll out one table group per migration, with a feature flag to send that group's handlers back to the service-role path.

## Options considered
| Option | Why not chosen |
| --- | --- |
| Keep app-level filters only, add more static tests | Leaves one missed filter away from a cross-tenant breach |
| Supabase Auth JWTs with `auth.uid()` | Would reintroduce Supabase Auth alongside Better Auth |
| Schema or database per tenant | Heavy operations, migrations per tenant, poor fit for a small team |
| Custom JWT minted per request for PostgREST | Possible, but keeps two data paths; a direct pooled connection is simpler and allows real transactions |

## Consequences
- Requires the Supabase session pooler (transaction-scoped `set local` works on session or transaction mode only inside an explicit transaction; all tenant work runs in one).
- Every query is slightly more expensive (policy check); acceptable at current scale.
- Integration tests must run as `vardren_app` to prove the wall holds.

## Implementation (16 December 2026)
The first table group is built. It follows the decision above, adapted to the current single app (no `@vardren/db` package yet):
- **Migration** `supabase/migrations/20261216020000_tenant_isolation_suite.sql` (down: `supabase/migrations-down/…suite.down.sql`) creates `vardren_app`, `public.current_organization_id()`, the grants, and a `vardren_app_company` policy on `suite_records`, `suite_record_history`, `suite_counters`, `employees` and `employee_private`. It changes no data and no behaviour by itself.
- **Live database**: `sql/tenant-isolation-suite.sql` (and `.down.sql`) is the same change in one transaction with a pre-check that stops if a table, column or function is missing.
- **Server**: `src/server/tenant-db.ts`. `context()` returns `scopedDatabase(serviceClient, organizationId)`. For tables in an enabled group it routes `from()`/`rpc()` to a small builder that speaks the same query API the handlers already use (select, filters, order, range, single, insert, update, upsert, delete, count) and runs each statement on the `DATABASE_URL` pool inside `begin; set local role vardren_app; set_config('app.organization_id', …, true); …; commit`. Every other table still uses the service client, so the handlers did not change.
- **Switch**: `VARDREN_DB_ISOLATION` (comma-separated groups: `suite` and `evidence`). Unset means off and the app behaves exactly as before; unsetting it is the rollback. `VARDREN_ISOLATION_POOL_SIZE` sets the pool size (default 5). At start-up the server checks it can switch to `vardren_app` and logs `[startup]` errors if not; requests on enabled tables then fail closed rather than fall back to the service role.
- **Tests**: `tests/isolation/database-isolation.test.mjs` runs as `vardren_app` with no organisation filters and proves company A cannot read, change, delete, insert into or move company B's rows, that no company set means no rows, and that the suite's real actions work through the scoped client. CI runs it against `supabase db start` with every migration applied.
- **Next groups**, one per migration: `evidence_*` and documents, `chat_*`, `operational_records` and incidents, then the remainder. Each adds its tables to `tableGroups` and a new group name to the switch.
- **Known limit**: a statement on an enabled table and one on a service-role table do not share a transaction. The suite handlers do not rely on that today.

### Second group: evidence (added 18 December 2026)
- **Tables**: `evidence_items`, `evidence_custody_events`, `evidence_shares`. Migration `supabase/migrations/20261218020000_tenant_isolation_evidence.sql` (down script alongside) grants `vardren_app` the minimum on these tables (no delete) and adds the same `vardren_app_company` policy. It also lets `vardren_app` read its own company's `organization_members`, because the `tenant_person_in_org` trigger on these tables checks people against it.
- **Switch**: add `evidence` to `VARDREN_DB_ISOLATION` after the migration is applied. Off by default; removing it is the rollback. The migration changes no behaviour until then.
- **Tests**: `tests/isolation/evidence-isolation.test.mjs` (needs `TENANT_TEST_DATABASE_URL`).
- **Still on the service role**: `operational_records`, `incidents`, `notebook_entries`, `chat_*`, documents, settings and the rest.
