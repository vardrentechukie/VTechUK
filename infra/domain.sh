#!/usr/bin/env bash
# Optional: your own addresses, behind Google's load balancer with request limits. usage: infra/domain.sh PROJECT_ID app.example.com platform.example.com
# Afterwards point both names at the address it prints. Once both answer, run infra/go-live.sh again: it moves Vardren to them and closes the Google addresses.
set -euo pipefail
P="${1:?}"; APP="${2:?}"; PLAT="${3:?}"; R="${REGION:-europe-west2}"
g() { gcloud --project="$P" --quiet "$@"; }
gcloud auth print-access-token >/dev/null 2>&1 || { echo "Cloud Shell is not signed in. Press Authorise when Google asks, then run this again."; exit 1; }
new() { local what="$1" name="$2"; shift 2; g compute $what describe "$name" --global >/dev/null 2>&1 || g compute $what create "$name" --global "$@"; }
# Request limits at Google's edge, on top of Vardren's own. New projects often have no allowance for these, so Vardren goes ahead without and says so.
armor() { g compute security-policies describe vtechuk-armor >/dev/null 2>&1; }
if ! armor; then
  g compute security-policies create vtechuk-armor >/dev/null 2>&1 && g compute security-policies rules create 1000 --security-policy=vtechuk-armor --expression="request.path.startsWith('/api/session') || request.path.startsWith('/api/files/share') || request.path.startsWith('/share')" --action=throttle --rate-limit-threshold-count=120 --rate-limit-threshold-interval-sec=60 --conform-action=allow --exceed-action=deny-429 --enforce-on-key=IP \
    || echo "Google's extra request limits are not available to this project yet. Ask for a quota of 1 for 'Security policies' at https://console.cloud.google.com/iam-admin/quotas?project=$P, then run this again."
fi
for s in vtechuk vtechuk-platform; do
  g compute network-endpoint-groups describe "$s-neg" --region="$R" >/dev/null 2>&1 || g compute network-endpoint-groups create "$s-neg" --region="$R" --network-endpoint-type=serverless --cloud-run-service="$s"
  if ! g compute backend-services describe "$s-backend" --global >/dev/null 2>&1; then
    g compute backend-services create "$s-backend" --global --load-balancing-scheme=EXTERNAL_MANAGED
    g compute backend-services add-backend "$s-backend" --global --network-endpoint-group="$s-neg" --network-endpoint-group-region="$R"
  fi
  ! armor || g compute backend-services update "$s-backend" --global --security-policy=vtechuk-armor
done
new addresses vtechuk-ip --ip-version=IPV4
new ssl-certificates vtechuk-cert --domains="$APP,$PLAT"
if ! g compute url-maps describe vtechuk-map --global >/dev/null 2>&1; then
  g compute url-maps create vtechuk-map --global --default-service=vtechuk-backend
  g compute url-maps add-path-matcher vtechuk-map --global --path-matcher-name=platform --default-service=vtechuk-platform-backend --new-hosts="$PLAT"
fi
new target-https-proxies vtechuk-https --url-map=vtechuk-map --ssl-certificates=vtechuk-cert
new forwarding-rules vtechuk-rule --load-balancing-scheme=EXTERNAL_MANAGED --address=vtechuk-ip --target-https-proxy=vtechuk-https --ports=443
# Anyone who types http:// is sent to https://
if ! g compute url-maps describe vtechuk-redirect --global >/dev/null 2>&1; then
  printf 'name: vtechuk-redirect\ndefaultUrlRedirect:\n  httpsRedirect: true\n  redirectResponseCode: MOVED_PERMANENTLY_DEFAULT\n' | g compute url-maps import vtechuk-redirect --global --source=/dev/stdin
fi
new target-http-proxies vtechuk-http --url-map=vtechuk-redirect
new forwarding-rules vtechuk-rule-http --load-balancing-scheme=EXTERNAL_MANAGED --address=vtechuk-ip --target-http-proxy=vtechuk-http --ports=80
# Remembered, so that later deployments know which addresses to look for.
g secrets describe vtechuk-domains >/dev/null 2>&1 || g secrets create vtechuk-domains --replication-policy=user-managed --locations="$R" >/dev/null
printf '%s' "$APP $PLAT" | g secrets versions add vtechuk-domains --data-file=- >/dev/null
echo "Point $APP and $PLAT at $(g compute addresses describe vtechuk-ip --global --format='value(address)'). The certificate starts working once both do."
