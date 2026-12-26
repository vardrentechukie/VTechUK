# Incidents

From an officer's first tap to a closed follow-up. What we took from other products, what we built, and what we left out.

## What others do

| Product | What we learned from it |
| --- | --- |
| TrackTik | Forms each company can change, escalation by itself, a supervisor approves before a client sees anything |
| Zinc Systems | Many types with their own questions, rules by type, severity and place, tasks with deadlines, PDF reports |
| Resolver | A queue with ageing, investigations, root cause and corrective actions, reports for the police |
| Auror | Links between people and vehicles across incidents, confirmed by a person, and clean files for the police |

## The report

- An officer picks one of twelve kinds, then one of the company's own types if there are any. A type brings guidance, a usual level of seriousness and up to 20 questions. The server checks that required questions are answered, and takes the name and kind from its own copy of the type.
- Choosing "Someone was hurt" asks who, what and what treatment. Choosing "Force used" asks what was used and why. Choosing "Person detained" asks why, when and who they were handed to.
- The phone's location is added only if the officer presses the button.
- The last step says what a reviewer would probably ask for. It is advice and never blocks sending.
- It all works with no signal, like every other report.

## Rules

A rule matches on kind, type, seriousness, site and what was involved, either at once or when nobody has reviewed the report in time. It can tell roles, tell named people, start a follow-up and add actions. Each rule runs once for each report (`incident_rule_runs`). Naming someone never lets them see a site they do not cover. A delayed rule ignores reports sent before the rule was last changed.

## Follow-up

- `incident_cases` holds one follow-up for each report: stage, owner, date, cause, outcome, lessons, police and HSE. Changes carry a version, so two people cannot overwrite each other.
- It cannot be closed while an action is open, without an outcome, or, when someone at work was hurt or a member of the public went to hospital, without a decision about the HSE. Vardren shows the usual RIDDOR dates and never decides for you.
- An action can go to anyone who covers the site. An officer sees the action, never the follow-up.
- `incident_log` can only be added to. The report itself keeps its own versions.
- "May be connected" compares registrations, names and descriptions with the last year of reports the reader may already see. Ordinary clothes are not enough. It never links by itself and never compares faces, and victims and witnesses are left out.

## Clients

A reviewer writes a summary after the report has been approved. The client sees the summary, the reference, the kind and the time, and the exact place only if the reviewer ticks it. A summary that contains a name from the report is refused. Emails say only that there is something to read. Sharing can be stopped at any time.

## Who can do what

| | Officer | Controller | Supervisor | Administrator |
| --- | --- | --- | --- | --- |
| Report | Yes | Yes | Yes | Yes |
| See the queue | No | Their sites | Their sites | All |
| Approve a report | No | No | Their sites, never their own | All, never their own |
| Follow up, share, download | No | No | Their sites | All |
| Types and rules | No | No | No | Yes |

## Left out on purpose

- A public page for anonymous reports. It needs its own protection against spam and abuse.
- Dictation and rewriting by AI. Officers can use their phone keyboard's microphone; a report used in court should be in their own words.
- A map of hotspots. Trends list the places it keeps happening and the days and hours.
- Sending a report straight to a police force. There is no single UK service for it.
