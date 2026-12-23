#!/usr/bin/env bash
# One-time setup of a Vardren environment on Google Cloud. Run as a project owner, once per project (dev, staging, prod).
# Creates resources only if they are missing. Never creates service account key files.
set -euo pipefail

PROJECT="${1:?usage: setup-gcp.sh PROJECT_ID}"
REGION="${REGION:-europe-west2}"
SERVICE="vtechuk"
SQL_INSTANCE="vtechuk-db"
REPO="vtechuk"
DB_NAME="vtechuk"

gcloud config set project "$PROJECT" >/dev/null

echo "Enabling APIs"
gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com cloudscheduler.googleapis.com \
  identitytoolkit.googleapis.com cloudkms.googleapis.com storage.googleapis.com logging.googleapis.com \
  monitoring.googleapis.com servicenetworking.googleapis.com

echo "Artifact Registry"
gcloud artifacts repositories describe "$REPO" --location="$REGION" >/dev/null 2>&1 || \
  gcloud artifacts repositories create "$REPO" --repository-format=docker --location="$REGION"

echo "Service accounts (least privilege)"
for sa in vtechuk-web vtechuk-jobs vtechuk-deploy; do
  gcloud iam service-accounts describe "$sa@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 || \
    gcloud iam service-accounts create "$sa" --display-name="$sa"
done
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:vtechuk-web@$PROJECT.iam.gserviceaccount.com" --role=roles/cloudsql.client --condition=None >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:vtechuk-web@$PROJECT.iam.gserviceaccount.com" --role=roles/identitytoolkit.admin --condition=None >/dev/null
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:vtechuk-web@$PROJECT.iam.gserviceaccount.com" --role=roles/logging.logWriter --condition=None >/dev/null

echo "Cloud SQL (London, highly available, point-in-time recovery, private IP)"
# Private IP needs a VPC with Service Networking set up first. The default network is used here; adjust for your VPC.
gcloud sql instances describe "$SQL_INSTANCE" >/dev/null 2>&1 || \
  gcloud sql instances create "$SQL_INSTANCE" --database-version=POSTGRES_16 --edition=ENTERPRISE --region="$REGION" \
    --tier=db-custom-1-3840 --availability-type=REGIONAL --enable-point-in-time-recovery \
    --backup-start-time=02:00 --retained-backups-count=14 --network=default --no-assign-ip \
    --deletion-protection
gcloud sql databases describe "$DB_NAME" --instance="$SQL_INSTANCE" >/dev/null 2>&1 || \
  gcloud sql databases create "$DB_NAME" --instance="$SQL_INSTANCE"

echo "Application database user and secrets (password generated here, stored only in Secret Manager)"
if ! gcloud secrets describe vtechuk-db-password >/dev/null 2>&1; then
  openssl rand -base64 32 | tr -d '=+/' | head -c 40 | gcloud secrets create vtechuk-db-password --data-file=-
fi
DB_PASSWORD="$(gcloud secrets versions access latest --secret=vtechuk-db-password)"
gcloud sql users describe vardren_app --instance="$SQL_INSTANCE" >/dev/null 2>&1 || \
  gcloud sql users create vardren_app --instance="$SQL_INSTANCE" --password="$DB_PASSWORD"
if ! gcloud secrets describe vtechuk-database-url >/dev/null 2>&1; then
  printf 'postgres://vardren_app:%s@/%s?host=/cloudsql/%s:%s:%s' "$DB_PASSWORD" "$DB_NAME" "$PROJECT" "$REGION" "$SQL_INSTANCE" \
    | gcloud secrets create vtechuk-database-url --data-file=-
fi
if ! gcloud secrets describe vtechuk-cron-secret >/dev/null 2>&1; then
  openssl rand -hex 32 | gcloud secrets create vtechuk-cron-secret --data-file=-
fi
for secret in vtechuk-database-url vtechuk-cron-secret; do
  gcloud secrets add-iam-policy-binding "$secret" --member="serviceAccount:vtechuk-web@$PROJECT.iam.gserviceaccount.com" --role=roles/secretmanager.secretAccessor >/dev/null
done

echo "Evidence bucket (London, uniform access, versioning, retention)"
BUCKET="$PROJECT-vtechuk-evidence"
gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 || \
  gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update "gs://$BUCKET" --versioning --retention-period=7y >/dev/null

echo "Cloud Scheduler: overdue lone-worker sweep every five minutes (London time)"
echo "Run deploy first so the service URL exists, then run: infra/schedule-sweep.sh $PROJECT"
echo "Done. Next: run migrations (sql/0001_init.sql) as the owner, then the Cloud Build trigger."
