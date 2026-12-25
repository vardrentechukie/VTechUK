#!/usr/bin/env bash
# "Sign in with Google". Safe to run again. Run in Google Cloud Shell after infra/go-live.sh has been run once. The client ID is public.
# usage: infra/google.sh PROJECT_ID CLIENT_ID.apps.googleusercontent.com
set -euo pipefail
P="${1:?usage: google.sh PROJECT_ID CLIENT_ID}"; GOOGLE_CLIENT_ID="${2:?usage: google.sh PROJECT_ID CLIENT_ID}"; R="${REGION:-europe-west2}"
g() { gcloud --project="$P" --quiet "$@"; }
gcloud auth print-access-token >/dev/null 2>&1 || { echo "Cloud Shell is not signed in. Press Authorise when Google asks, then run this again."; exit 1; }
g secrets describe vtechuk-google-client-id >/dev/null 2>&1 || g secrets create vtechuk-google-client-id --replication-policy=user-managed --locations="$R" >/dev/null
printf '%s' "$GOOGLE_CLIENT_ID" | g secrets versions add vtechuk-google-client-id --data-file=- >/dev/null
echo "Now deploy so the button appears: SIZE=starter infra/go-live.sh $P create"
