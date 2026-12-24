#!/usr/bin/env bash
# Gmail sending and "Sign in with Google". Safe to run again. Run in Google Cloud Shell after infra/go-live.sh has been run once.
# usage: [MAIL_FROM=alerts@yourdomain] [GOOGLE_CLIENT_ID=….apps.googleusercontent.com] infra/google.sh PROJECT_ID
set -euo pipefail
cd "$(dirname "$0")/.."
P="${1:?usage: google.sh PROJECT_ID}"; R="${REGION:-europe-west2}"
g() { gcloud --project="$P" --quiet "$@"; }
SA="vtechuk-mail@$P.iam.gserviceaccount.com"; WEB="vtechuk-web@$P.iam.gserviceaccount.com"
g services enable gmail.googleapis.com
g iam service-accounts describe "$SA" >/dev/null 2>&1 || g iam service-accounts create vtechuk-mail --display-name="Vardren email, sending only"
for i in 1 2 3 4 5 6; do g iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$WEB" --role=roles/iam.serviceAccountTokenCreator >/dev/null && break; sleep 10; done
if [ -n "${GOOGLE_CLIENT_ID:-}" ]; then
  api() { curl -sS -w '\n%{http_code}' "$@" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H "content-type: application/json"; }
  B="https://identitytoolkit.googleapis.com/admin/v2/projects/$P"
  # Signing in this way never uses the client's password, so a placeholder is stored where Google expects one.
  D="{\"enabled\":true,\"clientId\":\"$GOOGLE_CLIENT_ID\",\"clientSecret\":\"not-used\"}"
  TENANTS="$(api "$B/tenants?pageSize=1000" | sed '$d' | python3 -c 'import json,sys; print("\n".join(t["name"].split("/")[-1] for t in json.load(sys.stdin).get("tenants",[])))')"
  for t in "" $TENANTS; do
    at="$B${t:+/tenants/$t}/defaultSupportedIdpConfigs"; answer="$(api -X POST "$at?idpId=google.com" -d "$D")"; code="${answer##*$'\n'}"
    [ "$code" != 409 ] || { answer="$(api -X PATCH "$at/google.com?updateMask=enabled,clientId" -d "$D")"; code="${answer##*$'\n'}"; }
    echo "Google sign-in for ${t:-the platform console}: $([ "$code" = 200 ] && echo on || echo "failed, $answer")"
  done
fi
echo
echo "To let Vardren send email, a Google Workspace super administrator adds this once at"
echo "https://admin.google.com/ac/owl/domainwidedelegation (Add new):"
echo "   Client ID: $(g iam service-accounts describe "$SA" --format='value(oauth2ClientId)')"
echo "   Scope:     https://www.googleapis.com/auth/gmail.send"
echo "Then deploy with the mailbox: MAIL_FROM=${MAIL_FROM:-alerts@yourdomain} SIZE=starter infra/go-live.sh $P create"
