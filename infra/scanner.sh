#!/usr/bin/env bash
# Sets up virus checking for chat attachments: builds the ClamAV scanner, runs it as a private Cloud Run service that only the company
# service can call, and tells the company service where it is. Safe to run again; it updates in place and deletes nothing.
# Cost: one always-on instance with 1 CPU and 3 GiB of memory, so signatures stay loaded.
# usage: infra/scanner.sh PROJECT_ID
set -euo pipefail
cd "$(dirname "$0")/scanner"
P="${1:?usage: scanner.sh PROJECT_ID}"; R="${REGION:-europe-west2}"
g() { gcloud --project="$P" --quiet "$@"; }
image="$R-docker.pkg.dev/$P/vtechuk/scanner:$(date +%Y%m%d%H%M)"
g iam service-accounts describe "vtechuk-scan@$P.iam.gserviceaccount.com" >/dev/null 2>&1 || g iam service-accounts create vtechuk-scan --display-name="Vardren virus scanner (no permissions)"
g builds submit --config=cloudbuild.yaml --substitutions="_IMAGE=$image" .
g run deploy vtechuk-scan --image="$image" --region="$R" --no-allow-unauthenticated --ingress=all --service-account="vtechuk-scan@$P.iam.gserviceaccount.com" \
  --memory=3Gi --cpu=1 --no-cpu-throttling --min-instances=1 --max-instances=3 --concurrency=4 --timeout=300 --startup-probe=tcpSocket.port=8080,initialDelaySeconds=20,periodSeconds=10,failureThreshold=30
g run services add-iam-policy-binding vtechuk-scan --region="$R" --member="serviceAccount:vtechuk-web@$P.iam.gserviceaccount.com" --role=roles/run.invoker
url="$(g run services describe vtechuk-scan --region="$R" --format='value(status.url)')"
g run services update vtechuk --region="$R" --update-env-vars="SCAN_URL=$url"
echo "Virus checking is on: $url"
