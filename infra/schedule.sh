#!/usr/bin/env bash
# The three scheduled jobs. Run after the first deployment. usage: infra/schedule.sh PROJECT_ID
set -euo pipefail
P="${1:?usage: schedule.sh PROJECT_ID}"; R="${REGION:-europe-west2}"
g() { gcloud --project="$P" --quiet "$@"; }
URL="$(g run services describe vtechuk --region="$R" --format='value(status.url)')"; SECRET="$(g secrets versions access latest --secret=vtechuk-cron-secret)"
job() {
  local verb=create header=--headers; if g scheduler jobs describe "vtechuk-$1" --location="$R" >/dev/null 2>&1; then verb=update; header=--update-headers; fi
  g scheduler jobs $verb http "vtechuk-$1" --location="$R" --schedule="$2" --time-zone=Europe/London --uri="$URL/api/jobs/$1" --http-method=POST "$header=x-job-secret=$SECRET" --attempt-deadline="${4:-120}s" --max-retry-attempts="$3" >/dev/null   # the answer would show the secret
  echo "   $1: $2"
}
job minute '* * * * *' 0      # missed check-ins, escalations, shifts nobody started, email and alerts
job daily '10 6 * * *' 3      # expiry dates, client reports
job integrity '20 2 * * *' 1 1500  # stored evidence against its fingerprints
