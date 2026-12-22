# Infrastructure

| File | Purpose |
| --- | --- |
| `setup-gcp.sh` | One-time setup per project: APIs, Artifact Registry, service accounts, Cloud SQL (London, HA, PITR), database user and secrets, evidence bucket. Idempotent. |
| `migrate.sh` | Applies `sql/*.sql` in order as the owner role. Run before the first deploy and on each schema change. |
| `schedule-sweep.sh` | Creates or updates the Cloud Scheduler job that calls `/api/jobs/sweep` every five minutes. |

Deploy: a Cloud Build trigger on the protected branch runs `cloudbuild.yaml`, which runs the typecheck and tests inside the Docker build, pushes the image and deploys to Cloud Run in `europe-west2`.

Known checks before production:

1. `sweep_overdue_lone_workers` is owned by `vardren_sweeper`, which needs `BYPASSRLS`. Cloud SQL restricts role attributes, so confirm the owner can create a role with `BYPASSRLS` in staging. If it cannot, move the sweep to a Cloud Run job connecting as a dedicated role that holds `BYPASSRLS`, and keep the function out of the application role's reach.
2. Private IP to Cloud SQL needs Service Networking and a VPC connector if other services must reach the database. The default network is used in the setup script.
3. The Identity Platform tenant per organisation and the custom claims (`org_id`, `role`, `sites`) must be set by an administrator through the Admin SDK. The application trusts only those claims.
