#!/usr/bin/env bash
# Creates or updates the Cloud Scheduler job that calls the overdue sweep. The shared secret is read from Secret Manager.
set -euo pipefail
PROJECT="${1:?usage: schedule-sweep.sh PROJECT_ID}"
REGION="${REGION:-europe-west2}"
URL="$(gcloud run services describe vtechuk --project="$PROJECT" --region="$REGION" --format='value(status.url)')"
SECRET="$(gcloud secrets versions access latest --secret=vtechuk-cron-secret --project="$PROJECT")"
ARGS=(--schedule="*/5 * * * *" --time-zone="Europe/London" --uri="$URL/api/jobs/sweep" --http-method=POST \
  --headers="x-job-secret=$SECRET" --location="$REGION" --project="$PROJECT")
if gcloud scheduler jobs describe vtechuk-sweep --location="$REGION" --project="$PROJECT" >/dev/null 2>&1; then
  gcloud scheduler jobs update http vtechuk-sweep "${ARGS[@]}"
else
  gcloud scheduler jobs create http vtechuk-sweep "${ARGS[@]}"
fi
