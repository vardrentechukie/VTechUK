#!/usr/bin/env bash
# Lets anyone load the two websites. Vardren's own sign-in still protects everything behind them. The owner agreed to this on 23 December 2026.
# To close them again: gcloud run services update vtechuk --invoker-iam-check (and the same for vtechuk-platform). usage: infra/open.sh PROJECT_ID
set -euo pipefail
P="${1:?usage: open.sh PROJECT_ID}"; R="${REGION:-europe-west2}"; N="$(gcloud projects describe "$P" --format='value(projectNumber)')"
for s in vtechuk vtechuk-platform; do
  gcloud --project="$P" --quiet run services update "$s" --region="$R" --no-invoker-iam-check >/dev/null 2>/tmp/open.log || { tail -5 /tmp/open.log; exit 1; }
  code=0; for i in $(seq 1 12); do code="$(curl -sS -o /dev/null -w '%{http_code}' "https://$s-$N.$R.run.app/api/health" || true)"; [ "$code" = 200 ] && break; sleep 5; done
  echo "$s answers $code"
done
echo "Running the every-minute job once"; gcloud --project="$P" --quiet scheduler jobs run vtechuk-minute --location="$R" >/dev/null 2>&1; sleep 15
gcloud --project="$P" scheduler jobs list --location="$R" --format='table(name.basename(),state,lastAttemptTime,status.code)'
