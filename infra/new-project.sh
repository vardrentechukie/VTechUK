#!/usr/bin/env bash
# Makes a separate Google Cloud project for Vardren, then sets everything up in it. Run in Google Cloud Shell. Safe to run again.
# Takes the organisation and the billing account from a project you already own, and changes nothing in that project.
# usage: SIZE=starter infra/new-project.sh EXISTING_PROJECT_ID [NEW_PROJECT_ID]
set -euo pipefail
cd "$(dirname "$0")/.."
OLD="${1:?usage: SIZE=starter infra/new-project.sh EXISTING_PROJECT_ID [NEW_PROJECT_ID]}"; : "${SIZE:?set SIZE=starter or SIZE=full}"
NUMBER="$(gcloud projects describe "$OLD" --format='value(projectNumber)')"; NEW="${2:-vardren-live-${NUMBER:0:6}}"
[ "$NEW" != "$OLD" ] || { echo "The new project needs a different ID."; exit 1; }
if gcloud projects describe "$NEW" >/dev/null 2>&1; then echo "Using project $NEW, which is already there."; else
  read -r KIND PARENT < <(gcloud projects describe "$OLD" --format='value[separator=" "](parent.type,parent.id)') || true
  where=(); [ -z "${PARENT:-}" ] || where=("--$KIND=$PARENT")
  echo "Creating project $NEW"; gcloud projects create "$NEW" --name="Vardren Live" "${where[@]}" --quiet
fi
if [ "$(gcloud billing projects describe "$NEW" --format='value(billingEnabled)' 2>/dev/null || true)" != True ]; then
  ACCOUNT="$(gcloud billing projects describe "$OLD" --format='value(billingAccountName)')"
  echo "Linking it to the billing account that $OLD uses"
  gcloud billing projects link "$NEW" --billing-account="${ACCOUNT#billingAccounts/}" --quiet >/dev/null || {
    echo "Billing could not be linked. Do it at https://console.cloud.google.com/billing/linkedaccount?project=$NEW and run this again."; exit 1; }
fi
exec infra/go-live.sh "$NEW" create
