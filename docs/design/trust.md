# Security and privacy

What was tested on 26 December 2026, what was found, and how privacy works in Vardren. This was our own test. It is not an independent penetration test, and nothing here certifies compliance.

## How it was tested

- An attack sweep: every page, file address and action was tried with another company's real ids, as that other company's administrator and signed out. 4,364 addresses and 20,736 actions. Nothing leaked and nothing of the first company's changed.
- Role tests for every action, database tests of the separation itself, and a review of the code for injection, unsafe redirects, uploads, cookies, codes, logs and calls to other addresses.
- `npm audit`, and a search of the whole history of the repository for secrets.
- The live site was only looked at. No attacks were run on it.

## Found and fixed

| Found | Fixed |
| --- | --- |
| Someone signed in could register an alert address of their own, so our server would call it | Alerts go only to Google, Apple, Mozilla and Microsoft |
| A doctored sign-in link could send someone to another site after signing in | Only addresses on this site are followed |
| Client and sharing codes were six digits, with no daily limit | Eight digits, and at most 20 a day |
| Pages allowed any inline script | Each page's scripts carry a one-time code, and no others run |
| Error logs could repeat what someone typed, such as an email address | Only the kind of error and where it happened are kept |
| The cookie for shared links could be set by another vardren.co.uk address | It has the same protection as the others |
| A shared link did not check again that its file had passed its checks | It does now |
| Requests for an account and counts by internet address were never deleted | Cleared after 12 months and 2 days |

## Privacy

- Staff ask for their information from their phone. Requests from anyone else are added by hand. The date to answer is worked out, and administrators are reminded.
- A copy is made as spreadsheets, with a list of what to check before it is handed over.
- Finding a person looks through reports, registers, old versions, notes and messages, in what the administrator may read. The name looked for is never put in an address, a log or the audit trail.
- Removing details replaces them with [removed] in the entry, every earlier version and the follow-up. It is the one change to history that is possible, only an administrator can make it, a record on hold refuses it, and the history says that it happened.
- People who have left lose their contact details and sign-in at once, and their name from two years after their last day.
- Breaches count the 72 hours from when the company knew, and cannot be closed with a duty left.

## What is held, and why

| What | Whose decision | Where | How long |
| --- | --- | --- | --- |
| Reports, people, shifts, pay, messages | The customer's. Vardren is the processor | Google Cloud, London | Until the customer's chosen age, or the end of the contract |
| Photos and files | The customer's | Google Cloud, London | Seven years. A file can be put out of use sooner, not deleted |
| Emails | The customer's | Resend, United States | As Resend keeps them. Contents here are cleared once sent |
| Accounts, billing and support | Vardren's own | Google Cloud, London | Six years after the contract |
| Requests for an account | Vardren's own | Google Cloud, London | 12 months |
| Backups | Follows the above | Google Cloud, London | 30 days, so something removed is gone from backups a month later |

## Still open

- Evidence is locked in storage for seven years. A company with a good reason to delete a file sooner cannot, which is a risk under the UK GDPR. A shorter lock, or one each company chooses, is a decision for the owner.
- The code is public. No secrets are in it, but a private repository is better.
- An independent penetration test before the first large customer.
- A solicitor's check of the terms, notice and data processing pages. The ICO fee. A signed data processing agreement with Resend.
