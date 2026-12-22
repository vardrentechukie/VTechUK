#!/usr/bin/env bash
# Applies sql/*.sql in order, as the Cloud SQL owner, through the Cloud SQL Auth Proxy. Run from a trusted machine or a Cloud Run job.
set -euo pipefail
: "${OWNER_DATABASE_URL:?set OWNER_DATABASE_URL (owner role, not vardren_app)}"
for f in $(ls sql/*.sql | sort); do
  echo "applying $f"
  psql "$OWNER_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
done
