# Sign-in

Vardren runs its own sign-in. It replaced Google Identity Platform on 25 December 2026. The code is in `src/server/identity.ts`, `src/server/secrets.ts`, `src/domain/totp.ts` and `src/domain/password.ts`, and the tables are in `sql/0007_own_sign_in.sql`.

No sign-in system is completely secure, and this one has not had an independent test. Get one before relying on it for high-risk clients.

## How it works

1. The organisation code, email and password are checked. "Sign in with Google" can stand in for the password, but nothing after it.
2. Everyone except officers then needs a code from an authenticator app. Officers can choose to use one.
3. The browser gets a random session cookie that scripts cannot read and that only this exact address can set.

Company accounts and Vardren staff accounts are in separate tables, used through separate database roles. The company service cannot read staff accounts.

## What protects what

| Thing | How it is kept |
| --- | --- |
| Passwords | scrypt (N 2^15, r 8, p 3) over an HMAC with `AUTH_KEY`, so a copy of the database alone is no use for guessing |
| Authenticator keys | AES-256-GCM, tied to the account they belong to |
| Recovery codes | HMAC only. Ten, each works once |
| Sessions, links, half-finished sign-ins | 256 random bits, stored as SHA-256 |

- **Guessing a password:** five wrong tries lock the account for 1 minute, then 2, 4, 8 and 16. Tries are counted before they are checked.
- **Guessing a code:** five tries for each sign-in, and ten in a row switch codes off for 15 minutes. The owner is emailed, because it means someone knows the password. A code works once.
- **Finding out who has an account:** wrong password, unknown person, unknown organisation and locked account all get the same answer after the same work.
- **Password rules:** at least 12 characters, not obvious, not mostly their own name. In the live system it is also checked against the public Have I Been Pwned list. Only the first five characters of a fingerprint are sent. If the list cannot be reached, the password is allowed.
- **Sessions:** eight hours at most, and two hours unused for everyone but officers. Changing a password, or having an authenticator app removed, ends them all. Leaving or suspension takes effect on the next request.
- **Links:** one hour for a forgotten password, seven days for an invitation. They work once, and choosing a password this way never skips the authenticator code.
- **Emails to the owner:** new password, authenticator added or removed, recovery code used, new recovery codes, repeated wrong codes.

## When someone is locked out

| Who | What to do |
| --- | --- |
| Forgot password | "Forgotten it?" on the sign-in page |
| Lost phone | A recovery code. Otherwise an administrator opens their page under People and removes the app |
| A company's only administrator lost both | The platform console, on the organisation's page. Check who you are speaking to. Every administrator there is told |
| Vardren staff lost both | Run the migration job once with `RESET_PLATFORM_MFA=their@email` |

## AUTH_KEY

`infra/setup.sh` makes it once and keeps it in Secret Manager as `vtechuk-auth-key`. If it is lost or changed, no password or authenticator works and everyone has to start again. Do not delete it.

## Limits

- Someone can keep an account locked by typing wrong passwords. It opens again by itself, and choosing a new password by email opens it straight away.
- Authenticator codes can be handed to a convincing fake site. Passkeys would stop that and are not built.
- Officers can use a password alone.
- An administrator can remove a colleague's authenticator app. It is audited and the colleague is emailed.

## Tests

`npm test` covers the published RFC 6238 examples and the password rules. `tests/e2e/auth.mjs` attacks a running server. `tests/e2e/browser.mjs` goes through every screen on a phone.
