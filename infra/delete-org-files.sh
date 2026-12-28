#!/usr/bin/env bash
# Removes a deleted organisation's files from storage. Run in Cloud Shell after deleting it in the platform console.
# usage: infra/delete-org-files.sh PROJECT_ID ORGANISATION_ID
# Every file is stored under a folder named after the organisation's id, so this removes that folder from the documents and intake buckets.
# Evidence is held by the bucket's retention lock and cannot be removed early; this only counts it.
set -euo pipefail
P="${1:?project}"; ORG="${2:?organisation id}"
[[ "$ORG" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || { echo "That is not an organisation id."; exit 1; }
gcloud auth print-access-token >/dev/null 2>&1 || { echo "Cloud Shell is not signed in. Press Authorise when Google asks, then run this again."; exit 1; }
for b in documents intake; do
  B="gs://$P-vtechuk-$b/$ORG/"
  n=$(gcloud storage ls -r "$B**" --project "$P" 2>/dev/null | grep -c . || true)
  if [ "$n" -gt 0 ]; then gcloud storage rm -r "$B" --project "$P" --quiet; echo "$b: removed $n file(s)."; else echo "$b: nothing to remove."; fi
done
e=$(gcloud storage ls -r "gs://$P-vtechuk-evidence/$ORG/**" --project "$P" 2>/dev/null | grep -c . || true)
echo "evidence: $e file(s) kept until the retention lock ends. They are no longer linked to anything in Vardren."
