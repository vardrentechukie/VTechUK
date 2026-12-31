#!/usr/bin/env bash
# Deploys this checkout to an existing Vardren project, keeping every setting the live company service already has.
# usage: infra/deploy.sh PROJECT_ID [look]      look: prints what would be used and stops
# TENANT_HOSTS=1 infra/deploy.sh PROJECT_ID     also switches on company addresses (default: keeps the live value)
# Runs cloudbuild.yaml: build, then database migrations, then both services. Run from Cloud Shell.
set -euo pipefail
cd "$(dirname "$0")/.."
P="${1:?usage: deploy.sh PROJECT_ID [look]}"; R="${REGION:-europe-west2}"
g() { gcloud --project="$P" --quiet "$@"; }
envs="$(g run services describe vtechuk --region="$R" --format='json(spec.template.spec.containers[0].env)')"
get() { python3 -c 'import sys,json; e={v["name"]:v.get("value","") for v in json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0]["env"] if "value" in v}; print(e.get(sys.argv[1],""))' "$1" <<<"$envs"; }
theo="$(python3 -c 'import sys,json; e=[v for v in json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0]["env"] if v["name"].startswith("THEO_") and "value" in v]; print("|".join(v["name"]+"="+v["value"] for v in e) or "THEO_ENABLED=0")' <<<"$envs")"
ingress="$(g run services describe vtechuk --region="$R" --format='value(metadata.annotations."run.googleapis.com/ingress")')"
or() { [ -n "$1" ] && printf '%s' "$1" || printf '%s' "$2"; }
S="_REGION=$R~_PUBLIC_URL=$(get PUBLIC_URL)~_PLATFORM_URL=$(get PLATFORM_URL)~_BEHIND_LB=$(or "$(get BEHIND_LOAD_BALANCER)" 0)~_INGRESS=$(or "$ingress" all)"
S="$S~_MAIL_FROM=$(or "$(get MAIL_FROM)" none)~_GOOGLE_CLIENT_ID=$(or "$(get GOOGLE_CLIENT_ID)" none)~_CONTACT_EMAIL=$(or "$(get CONTACT_EMAIL)" none)"
S="$S~_SIGNUP_OPEN=$(or "$(get SIGNUP_OPEN)" 0)~_VAPID_PUBLIC_KEY=$(get VAPID_PUBLIC_KEY)~_TENANT_HOSTS=${TENANT_HOSTS:-$(or "$(get TENANT_HOSTS)" 0)}~_THEO=$theo~_SCAN_URL=$(or "$(get SCAN_URL)" none)"
echo "Deploying $(git rev-parse --short HEAD 2>/dev/null || echo 'this folder') to $P with:"; tr '~' '\n' <<<"$S" | sed 's/^/  /'
[ "${2:-}" != look ] || { echo "Nothing was changed."; exit 0; }
g builds submit --config=cloudbuild.yaml --substitutions="^~^$S"
for u in "$(get PUBLIC_URL)" "$(get PLATFORM_URL)"; do echo "$u/api/health: $(curl -sS -o /dev/null -w '%{http_code}' "$u/api/health" || true)"; done
