# Rostering

How the rota works, what it replaced, and what it does not do yet. The rules are in `src/domain`, the actions in `src/server/roster.ts`, and the screens in `src/app/office/shifts` and `src/app/field/shifts`.

## Before

A shift was one row: a person, a site, a start and an end. A manager added them one at a time, or repeated one for a few weeks. There were no drafts, patterns, open shifts, swaps or coverage. An officer could not confirm a shift. Reassigning kept no history, and a warning was accepted by ticking a box with no reason given.

The rebuild was asked for against `VardrenTechUK` file names (`src/prototype/suite/...`). It was built here because this repository is the live system.

## Data

`sql/0004_rostering.sql` adds to `people` (team, employment dates) and `shifts` (role, kind, qualifications, instructions, version, publishing and change details), and allows a shift with nobody on it. New tables:

| Table | Holds |
| --- | --- |
| `roster_patterns`, `roster_pattern_days` | A cycle of up to 84 days |
| `shift_templates` | A saved shift: hours, role, site, how many officers |
| `standing_rosters`, `standing_roster_people` | A pattern that drafts itself 1 to 12 weeks ahead |
| `roster_runs` | One bulk change, with the id the browser made for it |
| `shift_assignments` | Everyone who has been given a shift, and their answer |
| `shift_exceptions` | Each warning accepted, with who and why. Rows cannot be changed or deleted |
| `open_shift_interest`, `shift_swap_requests` | Officers asking for open shifts, and swaps |
| `coverage_requirements` | How many officers a site needs, and when |

Every table has forced row security by organisation. Existing shifts are kept and marked as published.

There is no table of conflicts. They are worked out each time, because a stored one goes stale when a licence, leave or another shift changes.

## Rules

`judge()` in `src/domain/shift-eligibility.ts` is the only place a person is checked for a shift. Single shifts, bulk rotas, cover, swaps, publishing and the exceptions page all use it.

- **Stops the shift:** overlap or duplicate, approved leave, sickness, wrong site, not employed on that date, site restriction, missing or expired licence or qualification, right to work, permitted weekly hours, refused screening, and more than 48 hours a week on average once there is a full averaging period.
- **Needs a reason:** short rest, a long shift, no weekly rest day, outside stated availability, no induction, nothing on file, and more than 48 hours a week before the averaging period is full.

People checks and compliance checks apply only if the organisation has those modules on.

While the averaging period is filling up, the weekly average includes what is already planned ahead. Otherwise the first block of an ordinary 4 on, 4 off rota looks like overwork. Shifts on approved leave days are not counted.

## Dragging on a desktop

Compared with Timegate's own guide (Plan, Sites): one site and week at a time, fixed duty slots, open posts in red, duties dragged between slots, and every change validated. Vardren keeps those ideas and adds a tray.

- **By site:** each site has a line for every set of hours it runs. Dropping a shift on another line gives it those hours. The site's own row shows what is open or short.
- **The tray:** people when the rota is by site, sites when it is by person, and saved shifts (templates) in both.
- **Colours while dragging:** `roster.fits` marks what a person can work, or who can work a shift. The colour is only a guide: the move is checked again when it is saved.
- **Dropping one shift on another** offers a swap. `shift.exchange` moves both people in one step, so neither is checked against the shift they are giving up.
- **Ctrl or Alt** copies. Anything new is a draft. A published shift asks before it moves, because people are told at once. Only drafts can be undone.
- **Without a mouse:** press something in the tray, then a place on the rota. Escape puts it back. The tray is shown from 1181 pixels wide.

## Saving safely

- The preview saves nothing. Saving checks everything again on the server.
- One blocked shift stops the whole batch, so a rota is never half saved.
- Sending the same run twice returns the first result. The same id with different shifts is refused.
- Everyone on the rota is locked in the same order while it is checked, so two managers cannot double-book someone.
- Changing a shift needs its version. If someone else changed it first, the change is refused.
- Everything needs `workforce.manage` and access to the site. Officers can only act on their own shifts, and drafts are hidden from them.

## Limits

- Up to 2,000 shifts and one year in one run.
- The cost shown is basic pay. It leaves out night, weekend and overtime rates.
- The weekly average allows for approved leave but not for sickness.
- Leave booked later than the shift being checked is not taken off the weekly average until the period is full.
- A standing rota leaves a shift open if there is any problem, including a warning. A manager fills it.
- Phones show the rota a day at a time, and cannot change it without signal. Booking on without signal still works.
- The repository has no lint setup.

## Tests

- `npm test`: patterns, clock changes, coverage and every rule.
- `npm run test:e2e`: each role against the running application, including permissions, retries, audit and organisation separation.
- `tests/e2e/browser.mjs`: a manager builds and publishes a rota, and the officer confirms it on a phone. This one is run by hand.
