import type { Metadata } from "next";
import { EliUpload } from "@/components/eli-upload";
import { ActButton, ActionForm } from "@/components/form";
import { Empty, Head, Panel, pounds } from "@/components/ui";
import { holidayBases, type HolidayBasis } from "@/domain/pay-calc";
import { dateText } from "@/domain/time";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { tupeView } from "@/server/tupe";
export const metadata: Metadata = { title: "TUPE transfers" };

const statusWords: Record<string, [string, string]> = { draft: ["Draft", "warn"], eli_verified: ["ELI received", "warn"], consultation: ["Consulting", "warn"], completed: ["Completed", "good"], cancelled: ["Cancelled", ""] };
const Step = ({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) => <Panel title={`${n}. ${title}`}><p className="small" style={{ marginBottom: 10 }}><span className={`state ${done ? "good" : ""}`}>{done ? "Done" : "To do"}</span></p>{children}</Panel>;

export default async function Tupe({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const p = await signedIn(), { id } = await searchParams, v = await orNotFound(tupeView(p, /^[0-9a-f-]{36}$/.test(id ?? "") ? id : undefined));
  const siteOpts = [{ value: "", label: "Choose later" }, ...v.sites.map((s) => ({ value: s.id, label: s.name }))];
  if (!v.t) return <><Head title="TUPE transfers">Bring a team across from another employer with their continuous service, holiday and protected pay, in four steps.</Head><div className="page"><div className="split"><div className="stack">
    <Panel title="Transfers" flush>{v.transfers.length ? <ul className="list">{v.transfers.map((t) => <li key={t.id}><span><a className="strong" href={`?id=${t.id}`}>{t.reference} {t.direction === "in" ? "from" : "to"} {t.counterparty_name}</a><span className="small muted" style={{ display: "block" }}>{dateText(t.day)}{t.site ? `, ${t.site}` : ""}, {t.people} {t.people === 1 ? "person" : "people"}</span></span><span className={`state ${statusWords[t.status][1]}`}>{statusWords[t.status][0]}</span></li>)}</ul> : <Empty>No transfers yet.</Empty>}</Panel></div>
    <div className="stack"><Panel title="Start a transfer"><ActionForm target={{ action: "tupe.save" }} submit="Start" go="/office/people/tupe?id={id}" fields={[{ name: "direction", label: "Direction", type: "select", required: true, options: [{ value: "in", label: "Coming to us" }, { value: "out", label: "Leaving us" }] }, { name: "counterpartyName", label: "The other employer", required: true }, { name: "transferDate", label: "Transfer date", type: "date", required: true }, { name: "targetSiteId", label: "Site they will cover", type: "select", options: siteOpts }]} /></Panel></div></div></div></>;

  const t = v.t, done = t.status === "completed", pending = v.staff.filter((e) => e.status === "pending"), c = v.check!;
  return <><Head title={`${t.reference}: ${t.direction === "in" ? "from" : "to"} ${t.counterparty_name}`} actions={<a className="btn soft" href="/office/people/tupe">All transfers</a>}>Transfer on {dateText(t.day)}. <span className={`state ${statusWords[t.status][1]}`}>{statusWords[t.status][0]}</span></Head><div className="page">
    <Step n={1} title="Transfer details and dates" done={Boolean(t.eli && t.consulted)}>
      {done ? <p>{t.counterparty_name}, {dateText(t.day)}. ELI received {t.eli ? dateText(t.eli) : "not recorded"}. Consultation from {t.consulted ? dateText(t.consulted) : "not recorded"}.</p>
        : <ActionForm two target={{ action: "tupe.save" }} extra={{ id: t.id, direction: t.direction }} submit="Save" fields={[{ name: "counterpartyName", label: "The other employer", required: true, value: t.counterparty_name }, { name: "transferDate", label: "Transfer date", type: "date", required: true, value: t.day }, { name: "targetSiteId", label: "Site they will cover", type: "select", value: t.target_site_id ?? "", options: siteOpts }, { name: "eliReceivedOn", label: "ELI received on", type: "date", value: t.eli ?? "", hint: "The outgoing employer must send it at least 28 days before the transfer." }, { name: "consultationStartedOn", label: "Consultation started on", type: "date", value: t.consulted ?? "" }, { name: "notes", label: "Notes", type: "long", value: t.notes }]} />}
    </Step>
    {t.direction === "in" && <>
      <Step n={2} title="Employee liability information" done={v.staff.length > 0}>
        {!done && <EliUpload transferId={t.id} />}
        {v.staff.length > 0 && <div className="scroll" style={{ marginTop: 12 }}><table><thead><tr><th>Name</th><th>Continuous service</th><th className="num">Protected rate</th><th>Holiday</th><th>SIA</th><th>BS 7858</th><th>State</th></tr></thead><tbody>{v.staff.map((e) => <tr key={e.id}><td className="strong">{e.full_name}<span className="small muted" style={{ display: "block", fontWeight: 400 }}>{e.email}{e.employee_no ? `, ${e.employee_no}` : ""}</span></td><td>{dateText(e.csd)}</td><td className="num">{pounds(e.protected_hourly_pence)}</td><td>{holidayBases[e.holiday_basis as HolidayBasis]}{e.holiday_balance_minutes ? `, ${Math.round(e.holiday_balance_minutes / 6) / 10} h carried` : ""}</td><td>{e.sia_licence_number ? `${e.sia_licence_number}${e.expiry ? `, to ${dateText(e.expiry)}` : ""}` : <span className="state warn">Missing</span>}</td><td>{e.bs7858_carried_over ? <span className="state good">Carried over</span> : <span className="state warn">To screen</span>}</td><td>{e.status === "imported" ? <a href={`/office/people/${e.person_id}`}>Added</a> : "Ready"}</td></tr>)}</tbody></table></div>}
      </Step>
      <Step n={3} title="Consultation and vetting checks" done={done || (Boolean(t.consulted) && !c.blockers.length)}>
        {c.warnings.length > 0 && <ul className="small" style={{ marginBottom: 8 }}>{c.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        {c.followUps.length ? <><p className="small">These become notes and tasks for the site's supervisors. They do not stop the transfer, but nobody works a licensable shift until the rota's checks pass.</p><ul className="small">{c.followUps.map((f, n) => <li key={n}>{f.email}: {f.what}</li>)}</ul></> : <p className="small muted">{done ? "Anything missing was added as notes and tasks for the people who transferred in." : pending.length ? "No vetting to follow up." : "Nothing to check yet."}</p>}
      </Step>
      <Step n={4} title="Complete the transfer" done={done}>
        {done ? <p>Completed. Everyone has been added with their continuous service date and protected pay.</p> : c.blockers.length ? <ul className="small wrong">{c.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          : <><p className="small" style={{ marginBottom: 10 }}>This adds {pending.length} {pending.length === 1 ? "person" : "people"} (or matches them by email), keeps their continuous service date and employee number, carries over their holiday, protects their pay rate and gives them the site. It needs someone who manages both people and payroll, and a recent sign-in.</p><ActButton target={{ action: "tupe.complete" }} input={{ id: t.id }} label="Complete transfer" tone="yellow" confirm={`Bring ${pending.length} ${pending.length === 1 ? "person" : "people"} across now? This cannot be undone.`} /></>}
      </Step>
    </>}
    {!done && t.status !== "cancelled" && <p><ActButton target={{ action: "tupe.cancel" }} input={{ id: t.id }} label="Cancel this transfer" tone="soft" confirm="Cancel this transfer? Nothing has been added yet." /></p>}
  </div></>;
}
