# What a new customer needs

Added after looking at Vardren as a buyer would (25 December 2026). Rules are in `src/domain`, actions in `src/server`.

| Part | Where | Worth knowing |
| --- | --- | --- |
| Staff import | `staff-import.ts`, `server/import.ts` | Everyone or no one. People already here are left alone. Never administrators. Licences arrive as "To check" |
| Getting started, help | `server/import.ts`, `domain/help.ts` | Steps are worked out from real data, never ticked by hand |
| Licence checks | `licence-check.ts`, `server/licences.ts` | The SIA says it offers no automatic feed to anyone, so Vardren does not read its register. A person pastes the list from the SIA's free Licence Status Checker, or checks one at a time |
| Invoices | `invoice.ts`, `server/invoices.ts` | Approved hours at the contract rate. A shift is on one live invoice at most (unique index). Issued figures cannot change (trigger): credit the whole invoice and start again. Contracts belong to a client by name |
| Client logins | `server/clients.ts`, `/client` | Kept apart from staff: own tables, own cookie, no actions. A code by email each time, no password. A second person agrees each one. Ending the contract or the login shuts it at once |
| Deleting old records | `retention.ts`, `server/retention.ts` | Off until chosen, then a week's wait. The application has no delete right: three database functions do it, with their own limits. Never open, held or evidenced records. Evidence has its own seven years |
| Martyn's Law list | `register-kinds.ts` | A place to track preparation. It must never say or suggest that a site complies |
| Asking for an account | `/start`, `server/signup.ts` | Leaves a request. Only a person in the platform console can create a company |
| Billing | Platform console, `billing_url` | A link to Stripe or GoCardless, nowhere else. Vardren never sees a card |

## Before these open

- `/privacy`, `/terms`, `/data-processing` and `/start` answer "not found" until `src/config/legal.ts` is filled in. Do that only once the wording has been approved.
- `/start` also needs `SIGNUP_OPEN=1` when running `infra/go-live.sh`. The price is in `src/config/plans.ts`; left empty, the page says to ask.
- `CONTACT_EMAIL=...` when running `infra/go-live.sh` puts an address on the Help page and sends new requests to it.
- `SIZE=standby` adds a second copy of the database that takes over by itself, for about twice the database cost.

## Not done

- No direct connection to Xero: invoices are downloaded in its import format. A direct link needs a Xero developer account.
- No part credit notes, no invoice emails with the PDF attached, no recurring extras.
- Data about people is not removed from audit entries, pay lines or records that others wrote.
