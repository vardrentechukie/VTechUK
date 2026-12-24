#!/usr/bin/env bash
# Everything from an empty project to a running system, from Google Cloud Shell (already signed in, with every tool it needs).
#   infra/go-live.sh PROJECT_ID          looks only: says what is there, and changes nothing
#   infra/go-live.sh PROJECT_ID create   creates what is missing, deploys, and schedules the jobs. Safe to run again.
# SIZE=starter (one small database, for trying it out) or SIZE=full (two zones, for real customers). Moving up later keeps the data.
set -euo pipefail
cd "$(dirname "$0")/.."
P="${1:?usage: go-live.sh PROJECT_ID [create]}"; MODE="${2:-look}"; export REGION="${REGION:-europe-west2}"; R="$REGION"
g() { gcloud --project="$P" --quiet "$@"; }
ME="$(gcloud config get-value account 2>/dev/null)"; NUMBER="$(g projects describe "$P" --format='value(projectNumber)')"
BILLING="$(g billing projects describe "$P" --format='value(billingEnabled)' 2>/dev/null || echo unknown)"
echo "Project $P ($NUMBER), signed in as $ME. Billing on: $BILLING"
echo "Your roles: $(g projects get-iam-policy "$P" --flatten='bindings[].members' --filter="bindings.members:user:$ME" --format='value(bindings.role)' 2>/dev/null | paste -sd' ' || true)"
# Asking about a service that is switched off would offer to switch it on, so only those already on are asked.
ON="$(g services list --enabled --format='value(config.name)')"
show() { echo "-- $1"; if grep -qx "$2" <<<"$ON"; then shift 2; g "$@" 2>&1 | sed 's/^/   /' | head -20; else echo "   nothing: this service is not switched on"; fi; }
show "Cloud Run services" run.googleapis.com run services list --format='value(metadata.name,status.url)'
show "Databases" sqladmin.googleapis.com sql instances list --format='value(name,databaseVersion,settings.tier,state)'
show "Storage buckets" storage.googleapis.com storage buckets list --format='value(name,location)'
show "Secrets (names only)" secretmanager.googleapis.com secrets list --format='value(name)'
show "Virtual machines" compute.googleapis.com compute instances list --format='value(name,zone,status)'
show "Scheduled jobs" cloudscheduler.googleapis.com scheduler jobs list --location="$R" --format='value(name)'
if [ "$MODE" != create ]; then echo; echo "Nothing was changed."; exit 0; fi

case "${SIZE:?set SIZE=starter or SIZE=full}" in starter) export DB_TIER=db-g1-small DB_AVAILABILITY=ZONAL ;; full) export DB_TIER=db-custom-2-7680 DB_AVAILABILITY=REGIONAL ;; *) echo "SIZE is starter or full"; exit 1 ;; esac
[ "$BILLING" != False ] || { echo "Link a billing account to $P first."; exit 1; }
# Your own addresses, once infra/domain.sh has been run and both really answer. Until then the Google addresses stay in use.
BEHIND_LB=0; INGRESS=all; WAITING=""
if NAMES="$(g secrets versions access latest --secret=vtechuk-domains 2>/dev/null)" && [ -n "$NAMES" ]; then
  read -r A B <<<"$NAMES"
  if curl -fsS -m 20 -o /dev/null "https://$A/api/health" 2>/dev/null && curl -fsS -m 20 -o /dev/null "https://$B/api/health" 2>/dev/null; then
    PUBLIC_URL="https://$A"; PLATFORM_URL="https://$B"; BEHIND_LB=1; INGRESS=internal-and-cloud-load-balancing
  else WAITING=1; fi
fi
export PUBLIC_URL="${PUBLIC_URL:-https://vtechuk-$NUMBER.$R.run.app}" PLATFORM_URL="${PLATFORM_URL:-https://vtechuk-platform-$NUMBER.$R.run.app}" FIRST_PLATFORM_ADMIN="${FIRST_PLATFORM_ADMIN:-$ME}"
infra/setup.sh "$P"

echo "7. Phone alert keys, the sending mailbox and Google sign-in"
have() { g secrets describe "$1" >/dev/null 2>&1; }
keep() { printf '%s' "$2" | g secrets create "$1" --data-file=- --replication-policy=user-managed --locations="$R" >/dev/null; }
if ! have vtechuk-vapid-private || ! have vtechuk-vapid-public; then
  # The key format browsers expect: the raw point and the raw number, made with Node itself so nothing has to be downloaded.
  KEYS="$(node -e 'const e=require("crypto").createECDH("prime256v1");e.generateKeys();console.log(e.getPublicKey("base64url")+" "+e.getPrivateKey("base64url").padStart(43,"A"))')"
  if have vtechuk-vapid-private; then echo "There is a private alert key without its public half. Delete the secret vtechuk-vapid-private and run this again."; exit 1; fi
  have vtechuk-vapid-public && g secrets delete vtechuk-vapid-public
  keep vtechuk-vapid-public "${KEYS% *}"; keep vtechuk-vapid-private "${KEYS#* }"; unset KEYS
fi
# Without a real key nothing can be emailed, but Vardren still runs. infra/email.sh sets the real one.
have vtechuk-resend-key || keep vtechuk-resend-key not-set
for s in vtechuk-vapid-private vtechuk-resend-key; do g secrets add-iam-policy-binding $s --member="serviceAccount:vtechuk-web@$P.iam.gserviceaccount.com" --role=roles/secretmanager.secretAccessor >/dev/null; done
# Two settings that are not secret, kept here so that later deployments remember them. Set by infra/email.sh and infra/google.sh.
remember() { [ -z "$2" ] || { have "$1" || g secrets create "$1" --replication-policy=user-managed --locations="$R" >/dev/null; printf '%s' "$2" | g secrets versions add "$1" --data-file=- >/dev/null; }; }
recall() { if have "$1"; then g secrets versions access latest --secret="$1"; else printf none; fi; }
remember vtechuk-mail-from "${MAIL_FROM:-}"; remember vtechuk-google-client-id "${GOOGLE_CLIENT_ID:-}"

echo "8. Build and deploy. About ten minutes."
TOKEN="$(gcloud auth print-access-token)"
identity() { curl -sS --fail-with-body "$@" -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: $P" -H "content-type: application/json"; }
CONFIG="$(identity "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config")"
read -r KEY DOMAIN < <(node -e 'const c=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log((c.client?.apiKey||"none")+" "+(c.client?.firebaseSubdomain||process.argv[1])+".firebaseapp.com")' "$P" <<<"$CONFIG")
if [ "$KEY" = none ]; then
  # A public key that can only be used for signing in.
  g services enable apikeys.googleapis.com
  find_key() { g services api-keys list --filter='displayName=vtechuk-web' --format='value(name)' | head -1; }
  [ -n "$(find_key)" ] || g services api-keys create --display-name=vtechuk-web --api-target=service=identitytoolkit.googleapis.com --api-target=service=securetoken.googleapis.com >/dev/null
  KEY="$(g services api-keys get-key-string "$(find_key)" --format='value(keyString)')"
fi
g builds submit --config=cloudbuild.yaml --substitutions="_REGION=$R,_BEHIND_LB=$BEHIND_LB,_INGRESS=$INGRESS,_PUBLIC_URL=$PUBLIC_URL,_PLATFORM_URL=$PLATFORM_URL,_FIREBASE_WEB_API_KEY=$KEY,_FIREBASE_AUTH_DOMAIN=$DOMAIN,_MAIL_FROM=$(recall vtechuk-mail-from),_GOOGLE_CLIENT_ID=$(recall vtechuk-google-client-id),_VAPID_PUBLIC_KEY=$(g secrets versions access latest --secret=vtechuk-vapid-public)"

echo "9. First platform administrator and the scheduled jobs"
g run jobs execute vtechuk-migrate --region="$R" --update-env-vars="FIRST_PLATFORM_ADMIN=$FIRST_PLATFORM_ADMIN" --wait
infra/schedule.sh "$P"
TOKEN="$(gcloud auth print-access-token)"
FOUND="$(identity -X POST "https://identitytoolkit.googleapis.com/v1/projects/$P/accounts:lookup" -d "{\"email\":[\"$FIRST_PLATFORM_ADMIN\"]}")"
if ! grep -q localId <<<"$FOUND"; then
  identity -X POST "https://identitytoolkit.googleapis.com/v1/projects/$P/accounts" -d "{\"email\":\"$FIRST_PLATFORM_ADMIN\"}" >/dev/null
  identity -X POST "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode" -d "{\"requestType\":\"PASSWORD_RESET\",\"email\":\"$FIRST_PLATFORM_ADMIN\",\"targetProjectId\":\"$P\"}" >/dev/null
  MAILED=1
fi

echo; echo "Checking"
for u in "$PUBLIC_URL" "$PLATFORM_URL"; do
  code="$(curl -sS -o /dev/null -w '%{http_code}' "$u/api/health" || true)"
  case "$code" in 200) echo "$u is working" ;; 403) echo "$u is refusing visitors. Your organisation's policy probably stops public websites. Nothing else is wrong." ;; *) echo "$u answered $code" ;; esac
done
echo "Vardren:  $PUBLIC_URL"; echo "Platform: $PLATFORM_URL"
[ -z "${MAILED:-}" ] || echo "Google has emailed $FIRST_PLATFORM_ADMIN a link to choose a password for the platform console."
[ "$(recall vtechuk-mail-from)" != none ] || echo "Email is not set up yet: run infra/email.sh."
[ "$(recall vtechuk-google-client-id)" != none ] || echo "Google sign-in is not set up yet: run infra/google.sh."
[ -z "$WAITING" ] || echo "$A and $B do not answer yet, so the Google addresses are in use. Point both at $(g compute addresses describe vtechuk-ip --global --format='value(address)'), wait until https://$A opens, then run this again."
