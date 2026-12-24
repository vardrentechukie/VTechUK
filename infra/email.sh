#!/usr/bin/env bash
# Email through Resend. Asks for your Resend key without showing it, proves it works by emailing you, then stores it in Secret Manager.
# usage: infra/email.sh PROJECT_ID SENDER   (SENDER is an address at a domain you have verified in Resend, for example alerts@vardren.co.uk)
set -euo pipefail
P="${1:?usage: email.sh PROJECT_ID SENDER}"; FROM="${2:?usage: email.sh PROJECT_ID SENDER}"; R="${REGION:-europe-west2}"
[[ "$FROM" =~ ^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$ ]] || { echo "The sender must be one plain email address."; exit 1; }
g() { gcloud --project="$P" --quiet "$@"; }
ME="${TEST_TO:-$(gcloud config get-value account 2>/dev/null)}"; [ -n "$ME" ] || { echo "Cloud Shell is not signed in. Press Authorise when Google asks, then run this again."; exit 1; }
read -rsp "Paste your Resend key and press Enter (nothing will show): " KEY; echo
KEY="${KEY//[[:space:]]/}"; [[ "$KEY" =~ ^re_[A-Za-z0-9_-]+$ ]] || { echo "That does not look like a Resend key. They start with re_. Nothing was saved."; exit 1; }
# The key goes to curl on its input, so it never appears in the list of running programs.
OUT="$(curl -sS -w '\n%{http_code}' https://api.resend.com/emails -H 'content-type: application/json' --config - \
  -d "{\"from\":\"Vardren <$FROM>\",\"to\":[\"$ME\"],\"subject\":\"Vardren email is working\",\"text\":\"This is the test from setting up Vardren email.\"}" <<<"header = \"Authorization: Bearer $KEY\"")"
[ "${OUT##*$'\n'}" = 200 ] || { echo "Resend refused the test email, so nothing was saved: ${OUT%$'\n'*}"; exit 1; }
put() { g secrets describe "$1" >/dev/null 2>&1 || g secrets create "$1" --replication-policy=user-managed --locations="$R" >/dev/null; g secrets versions add "$1" --data-file=- >/dev/null; }
printf '%s' "$KEY" | put vtechuk-resend-key; unset KEY
printf '%s' "$FROM" | put vtechuk-mail-from
echo "Saved. A test email from $FROM is on its way to $ME."
echo "Now deploy so Vardren picks it up: SIZE=starter infra/go-live.sh $P create"
