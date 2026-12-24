#!/usr/bin/env bash
# "Sign in with Google". Safe to run again. Run in Google Cloud Shell after infra/go-live.sh has been run once.
# usage: infra/google.sh PROJECT_ID CLIENT_ID.apps.googleusercontent.com
set -euo pipefail
cd "$(dirname "$0")/.."
P="${1:?usage: google.sh PROJECT_ID CLIENT_ID}"; GOOGLE_CLIENT_ID="${2:?usage: google.sh PROJECT_ID CLIENT_ID}"; R="${REGION:-europe-west2}"
g() { gcloud --project="$P" --quiet "$@"; }
gcloud auth print-access-token >/dev/null 2>&1 || { echo "Cloud Shell is not signed in. Press Authorise when Google asks, then run this again."; exit 1; }
api() { curl -sS -w '\n%{http_code}' "$@" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H "content-type: application/json"; }
B="https://identitytoolkit.googleapis.com/admin/v2/projects/$P"
# Signing in this way never uses the client's password, so a placeholder is stored where Google expects one.
D="{\"enabled\":true,\"clientId\":\"$GOOGLE_CLIENT_ID\",\"clientSecret\":\"not-used\"}"
TENANTS="$(api "$B/tenants?pageSize=1000" | sed '$d' | python3 -c 'import json,sys; print("\n".join(t["name"].split("/")[-1] for t in json.load(sys.stdin).get("tenants",[])))')"
bad=0; for t in "" $TENANTS; do
  at="$B${t:+/tenants/$t}/defaultSupportedIdpConfigs"; answer="$(api -X POST "$at?idpId=google.com" -d "$D")"; code="${answer##*$'\n'}"
  [ "$code" != 409 ] || { answer="$(api -X PATCH "$at/google.com?updateMask=enabled,clientId" -d "$D")"; code="${answer##*$'\n'}"; }
  echo "Google sign-in for ${t:-the platform console}: $([ "$code" = 200 ] && echo on || echo "failed, $answer")"; [ "$code" = 200 ] || bad=1
done
[ "$bad" = 0 ] || { echo "Nothing was saved, so the button stays hidden."; exit 1; }
g secrets describe vtechuk-google-client-id >/dev/null 2>&1 || g secrets create vtechuk-google-client-id --replication-policy=user-managed --locations="$R" >/dev/null
printf '%s' "$GOOGLE_CLIENT_ID" | g secrets versions add vtechuk-google-client-id --data-file=- >/dev/null
echo "Now deploy so the button appears: SIZE=starter infra/go-live.sh $P create"
