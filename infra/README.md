# Going live

Project: `vardren-tech-uk-518501`, region `europe-west2`.

None of this has been run against a real Google Cloud project yet. The first run through is the test of these steps, so do it before any real data goes in. It creates resources you pay for: the two-zone database is the largest cost.

## The short way

In Google Cloud Shell, signed in as an owner of the project:

```
git clone https://github.com/vardrentechukie/VTechUK && cd VTechUK
infra/go-live.sh vardren-tech-uk-518501                        # looks, changes nothing
SIZE=starter infra/go-live.sh vardren-tech-uk-518501 create    # or SIZE=full
```

To use a new project instead, with the same organisation and billing account as an existing one:

```
SIZE=starter infra/new-project.sh vardren-tech-uk-518501
```

`vardren-tech-uk-518501` already runs an older service, `vardren-web`, so the live system goes in its own project.

The rest of this section is the same work step by step.

## Step by step

1. **Create a project** with billing. In the console, switch on **Identity Platform** and note the web API key and auth domain.
2. **Run** `FIRST_PLATFORM_ADMIN=you@… PUBLIC_URL=https://… infra/setup.sh vardren-tech-uk-518501` as an owner. It is safe to run again. Evidence files are kept for 7 years and cannot be deleted sooner.
3. **Email**: verify your domain in Resend, then `infra/email.sh PROJECT_ID alerts@yourdomain`. It asks for the key without showing it and sends you a test. **Google sign-in**: `infra/google.sh PROJECT_ID CLIENT_ID`. Deploy after either.
4. **Deploy** with `gcloud builds submit --config cloudbuild.yaml --project vardren-tech-uk-518501 --substitutions=_PUBLIC_URL=…,…`. It runs the checks, applies migrations, and deploys both services. Then make yourself the first platform administrator:
   - `gcloud run jobs execute vtechuk-migrate --region europe-west2 --update-env-vars FIRST_PLATFORM_ADMIN=you@… --wait`
   - add the same email as a user in Identity Platform (outside any tenant) and use the password reset link it can send you, which also verifies the address.
5. **Schedule the jobs**: `infra/schedule.sh vardren-tech-uk-518501`. Until this is done, missed lone-worker check-ins are not raised.
6. **Your own addresses** (optional): `infra/domain.sh vardren-tech-uk-518501 app.… platform.…`, point both names at the address it prints, and once they open run `infra/go-live.sh` again.
7. **Create the first organisation** in the platform console. Its administrator is emailed an invitation. You can also set them a temporary password, which works for 24 hours.

## Before real people rely on it

- Set a monitoring alert on the `vtechuk-minute` job. If it stops, nobody is told about missed check-ins. The platform console shows when it last ran.
- Test on real phones: photo upload, alerts (iPhones need Vardren added to the home screen), and an hour with no signal.
- Set up an authenticator app as an administrator. Google's local emulator does not support that step, so it has not been tested.
- Restore a backup into a spare instance and time it.
- Get an independent security test, and complete a data protection impact assessment: the system holds location, medical and intelligence data.
- Theo: confirm Google's data terms, and that your chosen model processes in the UK, before setting `THEO_TERMS_CONFIRMED=1`. Test its answers with invented data first.
