#!/usr/bin/env bash
# Prepares one Google Cloud project (dev, staging or production). Safe to run again: it only adds what is missing. Creates billable resources.
# Before: a project with billing, and `gcloud auth login` as an owner. infra/go-live.sh runs this and everything after it.
# usage: FIRST_PLATFORM_ADMIN=you@example.com PUBLIC_URL=https://app.example.com infra/setup.sh PROJECT_ID
set -euo pipefail
P="${1:?usage: setup.sh PROJECT_ID}"; R="${REGION:-europe-west2}"; : "${PUBLIC_URL:?set PUBLIC_URL}"
g() { gcloud --project="$P" --quiet "$@"; }
sa() { echo "$1@$P.iam.gserviceaccount.com"; }

# A service just switched on, or a new identity, can take a few minutes to be known everywhere.
again() { local i; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do "$@" >/dev/null && return; sleep 15; done; return 1; }
echo "1. Services"
g services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com \
  cloudscheduler.googleapis.com identitytoolkit.googleapis.com storage.googleapis.com iamcredentials.googleapis.com aiplatform.googleapis.com gmail.googleapis.com compute.googleapis.com
g artifacts repositories describe vtechuk --location="$R" >/dev/null 2>&1 || again g artifacts repositories create vtechuk --repository-format=docker --location="$R"

echo "2. Service identities, each with only what it needs. No keys are created."
for name in vtechuk-web vtechuk-platform vtechuk-migrate vtechuk-deploy vtechuk-mail; do g iam service-accounts describe "$(sa $name)" >/dev/null 2>&1 || g iam service-accounts create "$name"; done
role() { again g projects add-iam-policy-binding "$P" --member="serviceAccount:$(sa "$1")" --role="$2" --condition=None; }
for name in vtechuk-web vtechuk-platform vtechuk-migrate; do role $name roles/cloudsql.client; role $name roles/logging.logWriter; done
role vtechuk-web roles/firebaseauth.admin; role vtechuk-platform roles/identitytoolkit.admin; role vtechuk-web roles/aiplatform.user
for r in roles/run.admin roles/artifactregistry.writer roles/logging.logWriter roles/storage.objectViewer; do role vtechuk-deploy $r; done
for name in vtechuk-web vtechuk-platform vtechuk-migrate; do again g iam service-accounts add-iam-policy-binding "$(sa $name)" --member="serviceAccount:$(sa vtechuk-deploy)" --role=roles/iam.serviceAccountUser; done
# Lets the web service sign upload addresses as itself, without a key.
again g iam service-accounts add-iam-policy-binding "$(sa vtechuk-web)" --member="serviceAccount:$(sa vtechuk-web)" --role=roles/iam.serviceAccountTokenCreator

# The mail identity can do nothing in this project. Only the web service may use it, and only to send. See infra/google.sh.
again g iam service-accounts add-iam-policy-binding "$(sa vtechuk-mail)" --member="serviceAccount:$(sa vtechuk-web)" --role=roles/iam.serviceAccountTokenCreator

echo "3. Database, with backups and point-in-time recovery (about 15 minutes the first time). It has an address, but refuses anything that is not Google's authenticated connector."
g sql instances describe vtechuk-db >/dev/null 2>&1 || g sql instances create vtechuk-db --database-version=POSTGRES_16 --edition=ENTERPRISE --region="$R" --tier="${DB_TIER:-db-custom-2-7680}" \
  --availability-type="${DB_AVAILABILITY:-REGIONAL}" --backup-start-time=02:00 --enable-point-in-time-recovery --retained-backups-count=30 --storage-auto-increase --deletion-protection --ssl-mode=ENCRYPTED_ONLY --connector-enforcement=REQUIRED \
  || echo "   Google is still making the database. Waiting for it."
for i in $(seq 1 80); do [ "$(g sql instances describe vtechuk-db --format='value(state)')" = RUNNABLE ] && break; [ "$i" -lt 80 ] || { echo "The database is not ready. Run this again later."; exit 1; }; sleep 15; done
g sql databases describe vtechuk --instance=vtechuk-db >/dev/null 2>&1 || g sql databases create vtechuk --instance=vtechuk-db

echo "4. Secrets, made here and stored only in Secret Manager"
have() { g secrets describe "$1" >/dev/null 2>&1; }
keep() { have "$1" || printf '%s' "$2" | g secrets create "$1" --data-file=- --replication-policy=user-managed --locations="$R"; }
fresh() { openssl rand -hex 32 | tr -d '\n'; }
read_secret() { g secrets versions access latest --secret="$1"; }
url() { printf 'postgres://%s:%s@localhost/vtechuk?host=/cloudsql/%s:%s:vtechuk-db' "$1" "$2" "$P" "$R"; }
keep vtechuk-owner-password "$(fresh)"; keep vtechuk-app-password "$(fresh)"; keep vtechuk-platform-password "$(fresh)"; keep vtechuk-cron-secret "$(fresh)"
g sql users set-password postgres --instance=vtechuk-db --password="$(read_secret vtechuk-owner-password)"
keep vtechuk-owner-url "$(url postgres "$(read_secret vtechuk-owner-password)")"; keep vtechuk-app-url "$(url vardren_app "$(read_secret vtechuk-app-password)")"; keep vtechuk-platform-url "$(url vardren_platform "$(read_secret vtechuk-platform-password)")"
allow() { g secrets add-iam-policy-binding "$2" --member="serviceAccount:$(sa "$1")" --role=roles/secretmanager.secretAccessor >/dev/null; }
allow vtechuk-web vtechuk-app-url; allow vtechuk-web vtechuk-cron-secret; allow vtechuk-platform vtechuk-app-url; allow vtechuk-platform vtechuk-platform-url
for s in vtechuk-owner-url vtechuk-app-password vtechuk-platform-password; do allow vtechuk-migrate $s; done
missing=""; for s in vtechuk-vapid-private; do if have $s; then allow vtechuk-web $s; else missing="$missing $s"; fi; done

echo "5. Files. The service can add and read, never delete or replace."
for b in intake evidence documents; do
  B="gs://$P-vtechuk-$b"
  g storage buckets describe "$B" >/dev/null 2>&1 || g storage buckets create "$B" --location="$R" --uniform-bucket-level-access --public-access-prevention
  for r in roles/storage.objectCreator roles/storage.objectViewer; do g storage buckets add-iam-policy-binding "$B" --member="serviceAccount:$(sa vtechuk-web)" --role=$r >/dev/null; done
done
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":1}}]}' > "$T/life.json"
echo "[{\"origin\":[\"$PUBLIC_URL\"],\"method\":[\"PUT\"],\"responseHeader\":[\"content-type\",\"x-goog-if-generation-match\",\"x-goog-content-length-range\"],\"maxAgeSeconds\":3600}]" > "$T/cors.json"
g storage buckets update "gs://$P-vtechuk-intake" --lifecycle-file="$T/life.json" --cors-file="$T/cors.json"
# Seven years, as decided on 23 December 2026. Until it runs out nobody can delete a file, administrators included. The period can still be
# changed because the policy is not locked. Locking it is permanent, so that is left for a person to do deliberately.
g storage buckets update "gs://$P-vtechuk-evidence" --retention-period="${EVIDENCE_RETENTION:-7y}"

echo "6. Sign-in: one tenant per organisation, authenticator apps on, nobody can register themselves"
# Switches Identity Platform on. If it already is, this answers with an error that does not matter: the next call is the real test.
curl -sS -X POST "https://identitytoolkit.googleapis.com/v2/projects/$P/identityPlatform:initializeAuth" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H "content-type: application/json" -d '{}' >/dev/null || true
sleep 5
curl -sS --fail-with-body -X PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config?updateMask=multiTenant.allowTenants,client.permissions,signIn.email,mfa" \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H "content-type: application/json" \
  -d '{"multiTenant":{"allowTenants":true},"client":{"permissions":{"disabledUserSignup":true,"disabledUserDeletion":true}},"signIn":{"email":{"enabled":true,"passwordRequired":true}},"mfa":{"state":"ENABLED","providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":1}}]}}' >/dev/null \
  || { echo "Switch on Identity Platform in the console for $P, then run this again."; exit 1; }

# Google only puts links to these addresses in its emails. Without them nobody can be invited and no organisation can be added.
config() { curl -sS --fail-with-body "$@" "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config${Q:-}" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $P" -H "content-type: application/json"; }
DOMAINS="$(config | python3 -c 'import json,sys,urllib.parse as u; d=json.load(sys.stdin).get("authorizedDomains",[]); print(json.dumps({"authorizedDomains":sorted(set(d)|{u.urlparse(x).hostname for x in sys.argv[1:] if x})}))' "$PUBLIC_URL" "${PLATFORM_URL:-}")"
Q="?updateMask=authorizedDomains" config -X PATCH -d "$DOMAINS" >/dev/null

echo
echo "Ready.${FIRST_PLATFORM_ADMIN:+ First platform administrator: $FIRST_PLATFORM_ADMIN (see infra/README.md, step 4).}"
[ -z "$missing" ] || echo "Still to add, then run this again:$missing"
