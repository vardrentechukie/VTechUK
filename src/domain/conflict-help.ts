/** What each rota rule means and what to do about it. The rules themselves are in shift-eligibility.ts; this only explains them. */
type Help = { title: string; from: string; fix: string };
export const conflictHelp: Record<string, Help> = {
  inactive: { title: "Not working at the moment", from: "Their stage on their profile", fix: "Choose someone else, or change their stage first." },
  onboarding: { title: "Still being taken on", from: "Their stage on their profile", fix: "Finish their checklist and mark them as ready to work." },
  employment: { title: "Outside their employment dates", from: "First and last day on their profile", fix: "Move the shift inside those dates, or correct the dates." },
  site: { title: "Not one of their sites", from: "Sites they cover", fix: "Add the site to their profile, or choose someone who covers it." },
  duplicate: { title: "Same shift twice", from: "One person, one shift at a time", fix: "Leave this one out." },
  overlap: { title: "Overlaps another shift", from: "One person, one shift at a time", fix: "Change the times, or choose someone else." },
  rest: { title: "Not enough rest", from: "Working Time Regulations, 11 hours between shifts", fix: "Move the shift. If it has to go ahead, plan the same amount of rest soon after." },
  "shift-length": { title: "Long shift", from: "The longest shift in your settings", fix: "Shorten it, or split it between two people." },
  "weekly-rest": { title: "No full day off", from: "Working Time Regulations, 24 hours off a week, or 48 a fortnight", fix: "Take one shift out of the run." },
  "average-hours": { title: "More than 48 hours a week", from: "Working Time Regulations, 48 hours on average", fix: "Give some shifts to someone else, or record a signed opt-out on their profile." },
  leave: { title: "On approved leave", from: "Approved leave", fix: "Choose someone else, or cancel the leave with them first." },
  sick: { title: "Off sick", from: "Absence", fix: "Close the absence when they are back." },
  availability: { title: "Outside the times they gave", from: "Their availability", fix: "Ask them first." },
  restriction: { title: "Must not work at this site", from: "Restrictions", fix: "Choose someone else." },
  licence: { title: "Licence", from: "Licences and the site's licence rule", fix: "Check their licence and mark it as checked, or choose someone else." },
  qualification: { title: "Missing qualification", from: "What this shift needs", fix: "Add and check the certificate, or take the requirement off the shift." },
  "right-to-work": { title: "Right to work", from: "Right to work checks", fix: "Finish the check before they work." },
  "permitted-hours": { title: "Over their permitted hours", from: "The weekly limit on their right to work", fix: "Give the shift to someone else. This limit is set by law." },
  screening: { title: "Not cleared by vetting", from: "Screening", fix: "Choose someone else." },
  induction: { title: "No site induction", from: "The site's induction rule", fix: "Arrange an induction, or pair them with someone who knows the site." },
  "over-cover": { title: "More people than needed", from: "Cover needed at the site", fix: "Leave it out, unless you want the extra cover." },
  break: { title: "Break too long", from: "Date and time", fix: "Shorten the break." },
  unknown: { title: "Not found", from: "People", fix: "Choose someone else." },
  past: { title: "Already passed", from: "Date and time", fix: "Choose a later time." },
};
export const helpFor = (rule: string): Help => conflictHelp[rule] ?? { title: "Check this", from: "Rota rules", fix: "Choose someone else, or change the shift." };
