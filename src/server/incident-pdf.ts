import "server-only";
import { detailLines, kindName, whole } from "@/domain/incident";
import { caseStages, hseChoices, policeHow, policeStates } from "@/domain/incident-rules";
import { dateText, localParts, timeText } from "@/domain/time";
import { inTenant } from "./action";
import { HttpError } from "./errors";
import { copied, incidentFile } from "./incidents";
import { textPdf } from "./pdf";
import { need, type Principal } from "./principal";
import { loadRecord } from "./records";

/** Paper outlives the year it was printed in, so every date has one. */
const whenText = (d: Date) => `${dateText(localParts(d).date)}, ${timeText(d)}`;
/** One incident on paper. The police copy is the report as it was written, with nothing about how the company dealt with it afterwards. */
export async function incidentPdf(p: Principal, id: string, police: boolean): Promise<Response> {
  need(p, "record.review");
  const f = await incidentFile(p, id);
  if (!f) throw new HttpError(400, "That is not an incident");
  const { r, files, statements } = await inTenant(p, async ({ db }) => {
    const r = await loadRecord(db, p, id);
    if (police && !["approved", "locked", "archived"].includes(r.status)) throw new HttpError(409, "Approve the report before a copy goes to the police");
    const files = (await db.query("select exhibit, filename, sha256 from evidence where record_id = $1 and status = 'verified' order by created_at", [id])).rows as { exhibit: string; filename: string; sha256: string }[];
    const linked = (await db.query("select x.id from record_links l join records x on x.id = case when l.a = $1 then l.b else l.a end where (l.a = $1 or l.b = $1) and x.type = 'statement'", [id])).rows, statements = [];
    for (const s of linked) { const x = await loadRecord(db, p, s.id).catch(() => null); if (x && !["draft", "rejected"].includes(x.status)) statements.push(x); }
    await copied(db, p, r, police ? "Downloaded a copy for the police" : "Downloaded the whole file");
    return { r, files, statements };
  });
  const d = r.data.details ? whole(r.data.details) : null, k = f.k, ref = k?.police.reference || d?.policeRef;
  const sections: { heading?: string; lines: string[] }[] = [
    { lines: [r.title, `Reference: ${r.reference}`, `Happened: ${whenText(r.occurred_at)}`, `Site: ${r.site_name ?? "Not at a site"}`, `Reported by: ${r.author_name}, for ${p.organisationName}`, ...(ref ? [`Police reference: ${ref}`] : [])] },
    { heading: "What happened", lines: [r.body || "No description."] },
    ...(d ? [{ heading: "Details", lines: detailLines(d).filter((l) => !l.startsWith("Police reference")) }] : []),
    ...(files.length ? [{ heading: "Photos and files held", lines: [...files.map((x) => `${x.exhibit}  ${x.filename}`), "The originals can be supplied with their fingerprints and a record of who has handled them."] }] : []),
    ...statements.map((s) => ({ heading: `Statement by ${s.author_name}, ${s.reference}`, lines: [s.body] })),
  ];
  if (!police) sections.push(
    ...(k ? [{ heading: "Follow-up", lines: [`Stage: ${caseStages[k.stage][0]}`, `With: ${k.owner ?? "Nobody"}`, ...(k.cause ? [`Why it happened: ${k.cause}`] : []), ...(k.outcome ? [`How it ended: ${k.outcome}`] : []), ...(k.lessons ? [`What will change: ${k.lessons}`] : []), ...(k.police.state ? [`Police: ${policeStates[k.police.state]}${k.police.how ? `, ${policeHow[k.police.how].toLowerCase()}` : ""}${k.police.officer ? `, ${k.police.officer}` : ""}`] : []), ...(k.hse.choice ? [`HSE: ${hseChoices[k.hse.choice]}${k.hse.reference ? `, reference ${k.hse.reference}` : ""}${k.hse.why ? `. ${k.hse.why}` : ""}`] : [])] }] : []),
    ...(f.actions.length ? [{ heading: "Actions", lines: f.actions.map((a) => `${a.title}. ${a.person ?? "Nobody"}${a.due_on ? `, by ${dateText(a.due_on)}` : ""}. ${a.status === "open" ? "Still to do" : a.status === "done" ? "Done" : "Cancelled"}${a.note ? `. ${a.note}` : ""}`) }] : []),
    ...(f.history.length ? [{ heading: "Since it was reported", lines: [...f.history].reverse().map((h) => `${whenText(h.created_at)}  ${h.who ?? "Vardren"}: ${h.what}${h.note ? `. ${h.note}` : ""}`) }] : []));
  const bytes = await textPdf(police ? "Incident report for the police" : `Incident file: ${d ? kindName(d) : "incident"}`, sections, `${p.organisationName}   ${r.reference}   Made ${whenText(new Date())} by ${p.name}`);
  return new Response(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${r.reference}${police ? "-police" : "-file"}.pdf"`, "cache-control": "private, no-store" } });
}
