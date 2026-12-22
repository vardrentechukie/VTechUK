import "server-only";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

/**
 * Identity Platform verification. On Cloud Run this uses Application Default Credentials (the service identity).
 * No service account key file is ever read or added to the repository.
 */
export function identityAuth() {
  if (getApps().length === 0) initializeApp({ projectId: process.env.GCP_PROJECT_ID });
  return getAuth();
}
