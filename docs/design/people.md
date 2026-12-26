# People

Rules are in `src/domain/people.ts`, actions in `src/server/people.ts`, screens in `src/app/office/people`. Built in December 2026 from two briefs that used Timegate+ as a benchmark for what a workforce system does, not for how it looks.

## What was confusing before

- Adding someone was one long form that asked for permissions before the job. It had no phone number, contract, manager or papers.
- A profile gave everything equal weight, and led with old shifts. Nothing said whether the person could work.
- The directory showed "Active" or "Left" and nothing about papers. On a phone the table ran off the screen.
- "Add a shift" and "Build a rota" were two doors to the same room. A problem was only shown after pressing save, as one sentence.
- The rota on a phone was a table seven days wide.

## Stages

Applicant, onboarding, active, suspended, left. `people.active` still means "can sign in and uses a seat", and a trigger keeps the two in step, so older code cannot make them disagree.

- Applicants have no account. Coming back after leaving always goes through onboarding, because papers run out.
- A last day in the future is recorded and the rota stops there. Access is ended by a person on the day, not by itself.
- Marking someone ready with papers missing needs a reason. The rota still refuses shifts they may not lawfully work.

## The checklist

`onboarding()` works it out from what is on file every time. Nothing can be ticked by hand. The directory, the profile and the last step of the form all use it.

## Saving

`person.create` saves the person, their papers, pay rate and invitation together or not at all, and the same id sent twice makes one person. Papers go through the same register actions as everywhere else. `people.version` refuses stale changes. The audit trail names the details that changed and never their values.

## Shifts, added at the same time

| Part | Where |
| --- | --- |
| Four ways to add shifts | `/office/shifts/build?make=one`, `dates`, `pattern`, `copy` |
| Checks shown while a shift is filled in | `shift.check`, `src/domain/conflict-help.ts` |
| One change to many shifts, all or nothing | `shift.bulk`, `roster_changes` |
| Locked rotas, by site, up to a day | `roster.lock`, `sites.rota_locked_to`. Cover still works. Only an administrator unlocks |
| Officers on, and cover short, by day | Foot of the rota |

## Limits

- No files are kept against a person. Right to work is a record that a check was done, by design.
- Once someone has joined, their email cannot be changed here, because it is how they sign in.
- Notes cannot be edited or deleted, except with a leaver's papers. The person can ask to see them.
- Labour cost is shown in the rota builder, to payroll users only. There is no labour cost dashboard.
- A repeating pattern is built for one site at a time.
