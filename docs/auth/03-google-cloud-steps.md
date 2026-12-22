# Google Cloud steps for Identity Platform (dev first)

Nothing here has been run by the application team's tooling: the assistant has no Google Cloud credentials. Run against the **dev** project (`vardren-tech-uk-dev-518501`) first and only repeat on production when approved. Do not create service account key files.

1. Initialise Identity Platform and enable **multi-tenancy** (Console > Identity Platform > Settings > Multi-tenancy). Identity Platform itself is chargeable beyond its free tier.
2. Enable **TOTP MFA** at the project level, then per tenant at creation (`multiFactorConfig` state ENABLED with a TOTP provider config; Admin SDK >= 11.6). Phone/SMS MFA stays off.
3. Disable user sign-up and user deletion by API (not available in the console): `client.permissions.disabledUserSignup` on the project config, and the equivalent for each tenant. Verify by attempting a sign-up from the Web SDK against dev and confirming refusal. (Even if this is wrong, Vardren refuses any Google account without a `linked` row in `user_identities`.)
4. Authorised domains: dev hosts only on dev; vardren.co.uk only on production.
5. Grant the runtime service account `vardren-auth-runtime` only `roles/firebaseauth.admin` (or the narrower Identity Toolkit roles that cover tenant and user management) and Secret Manager access to its own secrets; use Workload Identity Federation for GitHub Actions, no keys.
6. Local development: `gcloud auth application-default login` against dev, or the Auth emulator (`FIREBASE_AUTH_EMULATOR_HOST`).
7. Confirm in the dev project that `createSessionCookie` works for a tenant ID token (not documented clearly on the multi-tenancy pages). If it does not, the fallback is verifying ID tokens per request with a short server-held session record.
