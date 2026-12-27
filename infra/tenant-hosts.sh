#!/usr/bin/env bash
# Company addresses (harbour.vardren.co.uk) on the existing load balancer. Run in Cloud Shell, one step at a time.
# usage: infra/tenant-hosts.sh PROJECT_ID prepare|status|attach|rollback [ROOT]
#
#   prepare   Adds a wildcard certificate for *.ROOT. Nothing is attached, so no live traffic changes.
#             Prints one CNAME record to add where ROOT's DNS is kept (for vardren.co.uk: Phase8).
#   status    Shows whether Google has issued the certificate yet.
#   attach    Only once status says ACTIVE. Moves the HTTPS proxy onto a certificate map that serves the wildcard
#             certificate. The old certificate stays on the proxy, so rollback is one command.
#   rollback  Takes the certificate map off the proxy again. The old certificate is used straight away.
#
# After attach: add  *.ROOT  A  <load balancer address>  at the DNS host, and set TENANT_HOSTS=1 on the company service.
# Records that already exist (www, app, platform) keep working: a named record always beats the wildcard.
set -euo pipefail
P="${1:?project}"; STEP="${2:?step}"; ROOT="${3:-vardren.co.uk}"
g() { gcloud --project="$P" --quiet "$@"; }
cm() { g certificate-manager "$@"; }
gcloud auth print-access-token >/dev/null 2>&1 || { echo "Cloud Shell is not signed in. Press Authorise when Google asks, then run this again."; exit 1; }

case "$STEP" in
  prepare)
    g services enable certificatemanager.googleapis.com
    cm dns-authorizations describe vardren-root >/dev/null 2>&1 || cm dns-authorizations create vardren-root --domain="$ROOT"
    cm certificates describe vardren-wildcard >/dev/null 2>&1 || cm certificates create vardren-wildcard --domains="*.$ROOT,$ROOT" --dns-authorizations=vardren-root
    echo "Add this record where $ROOT's DNS is kept, then run: $0 $P status"
    cm dns-authorizations describe vardren-root --format="value(dnsResourceRecord.name,dnsResourceRecord.type,dnsResourceRecord.data)"
    ;;
  status)
    cm certificates describe vardren-wildcard --format="yaml(managed.state,managed.authorizationAttemptInfo,managed.provisioningIssue)"
    ;;
  attach)
    state=$(cm certificates describe vardren-wildcard --format="value(managed.state)")
    [ "$state" = "ACTIVE" ] || { echo "The certificate is $state, not ACTIVE. Attaching now would break app.$ROOT. Wait, then run status again."; exit 1; }
    cm maps describe vardren-map >/dev/null 2>&1 || cm maps create vardren-map
    # The wildcard covers app.ROOT and platform.ROOT too, because each is a single label under ROOT.
    cm maps entries describe default --map=vardren-map >/dev/null 2>&1 || cm maps entries create default --map=vardren-map --set-primary --certificates=vardren-wildcard
    g compute target-https-proxies update vtechuk-https --global --certificate-map=vardren-map
    echo "Attached. Check https://app.$ROOT and https://platform.$ROOT now. If either fails: $0 $P rollback"
    echo "Then add:  *.$ROOT  A  $(g compute addresses describe vtechuk-ip --global --format='value(address)')"
    ;;
  rollback)
    g compute target-https-proxies update vtechuk-https --global --clear-certificate-map
    echo "Back on the original certificate."
    ;;
  *) echo "Unknown step: $STEP (prepare, status, attach or rollback)"; exit 1 ;;
esac
