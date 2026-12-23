# Module blueprint: what is built and what is next

From the owner's module blueprint, 23 December 2026. All five batches are built.

## Where this differs from the blueprint, on purpose

| Blueprint | Built | Why |
| --- | --- | --- |
| Night limit and 11-hour rest apply to every guard | Warnings, and a company setting for posts that need a permanent presence | Regulation 21(b) of the Working Time Regulations lifts those limits for such posts. Equivalent rest is owed instead (regulation 24) |
| 48-hour average | Blocks without a signed opt-out once there is a full averaging period of history. Warns before that | A few weeks give a misleading average. Regular leave is allowed for, sickness is not yet |
| Must sign before book-on | Enforced online. A start made without signal is accepted and flagged | Refusing it later would lose the officer's hours |
| Hold the assistance button | Two deliberate taps | Works for people who cannot hold |

## Batch 1: alarm chain and shift checks (built)

Alarm sound, response log, time to answer, escalation delays, sending an officer, check-in reminders, battery and last checkpoint on calls for help. Average hours, weekly rest, right-to-work expiry and weekly limit, sickness, site restrictions, licence type and induction by site, find cover, sign before a shift, readiness page, screening decisions, review dates required on intelligence.

## Batch 2: proof that stands up (built)

- **Evidence:** exhibit numbers (initials and a number), working copies with a tool for covering faces, a ZIP bundle of originals, record text, custody record and SHA-256 list, and a nightly check of stored files. Each file comes round at least weekly at normal volumes (100 files or 1 GB a night for each organisation).
- **Records:** links between records, and a statement declaration in the form HSE prints for section 9 of the Criminal Justice Act 1967. A signed statement cannot be changed. A solicitor should still check the wording and whether a typed signature is enough for your use.
- **Sharing:** a link opens only with a six-digit code sent to the approved email address. Marked copies for PDF, PNG and JPEG. The approver sees the content first.
- **Intelligence:** 3x5x2 grading. Clearance alone is not enough: a reason opens it for 30 minutes, and searches are recorded. A second administrator agrees medical and intelligence clearance, so an organisation with one administrator cannot grant either.

## Batch 3: officers and people (built)

- **Patrol:** printed QR tags, NFC tags on Android Chrome, yes or no questions, and a site check raised by a No. A photograph of a static tag can be reused, so a visit is good evidence, not proof.
- **Officers:** briefing receipts, a quiet call for help, distance from the site at booking on. The phone works out the distance and sends only that.
- **People:** five-year screening history with gaps over 31 days, a list of what a leaver still has, shifts affected by a leave request, structured availability.

## Batch 4: money and clients (built)

- **Pay:** night, weekend and bank holiday rates. Only the higher one is paid when two apply, and none is added to overtime. Breaks are spread evenly. Minimum wage warnings use the adult rate, because dates of birth are not held. Holiday built up is shown at 12.07% for people with irregular hours. Holiday pay itself is not worked out.
- **Payroll export:** totals, or one line for each element. These are plain CSV files, not certified Xero or Sage formats. Map the columns once with your provider.
- **Clients:** charge rates and targets on contracts, a delivery page, regular reports that still need a second person each time, an assessor pack. It is a set of facts, not a statement of conformity with any standard.

## Batch 5: platform (built)

Announcement receipts, quiet hours from 21:00 to 07:00 (never for urgent alerts or people on shift), starting a record from a message, limits on people and sites, retrying failed messages for a week, and links from Theo's answers to the records it names. New organisations start with the "guard present at all times" setting on.

## To keep up to date by hand

`src/domain/minimum-wage.ts` each April. The April 2027 figures are in it as announced in the October 2026 Budget, and need confirming once the regulations are made. One-off bank holidays go in Settings.
