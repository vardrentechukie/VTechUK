#!/usr/bin/env bash
# Replaces the password that the scheduled jobs use, everywhere it is used, without showing it. usage: infra/rotate-cron.sh PROJECT_ID
set -euo pipefail
cd "$(dirname "$0")/.."
P="${1:?usage: rotate-cron.sh PROJECT_ID}"; R="${REGION:-europe-west2}"; S=vtechuk-cron-secret
g() { gcloud --project="$P" --quiet "$@"; }
OLD="$(g secrets versions list $S --filter='state=ENABLED' --format='value(name)')"
openssl rand -hex 32 | tr -d '\n' | g secrets versions add $S --data-file=- >/dev/null 2>&1
echo "New password made. Restarting the service with it."
g run services update vtechuk --region="$R" --update-secrets="CRON_SECRET=$S:latest" >/dev/null 2>&1
infra/schedule.sh "$P"
for v in $OLD; do g secrets versions destroy "$v" --secret=$S >/dev/null 2>&1; done
echo "Old password destroyed. Versions in use: $(g secrets versions list $S --filter='state=ENABLED' --format='value(name)' | wc -l)"
echo "Who may open the websites (empty means nobody without signing in to Google):"
for s in vtechuk vtechuk-platform; do echo "   $s: $(g run services get-iam-policy $s --region="$R" --format='value(bindings.members)')"; done
