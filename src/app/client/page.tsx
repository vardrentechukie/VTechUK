import type { Metadata } from "next";
import { brand } from "@/config/brand";
import { invoiceStates, stateOf } from "@/domain/invoice";
import { addDays, dateText, localParts } from "@/domain/time";
import { ClientGate, ClientOut } from "@/components/client-gate";
import { SiteReportView } from "@/components/site-report";
import { Empty, Head, Panel, pounds } from "@/components/ui";
import { clientHome } from "@/server/clients";
export const metadata: Metadata = { title: "Client account", referrer: "no-referrer" };
export const dynamic = "force-dynamic";
const good = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
export default async function ClientPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, today = localParts(new Date()).date, to = good(q.to) ?? today, asked = good(q.from) ?? addDays(to, -29), from = asked > to || asked < addDays(to, -366) ? addDays(to, -29) : asked, v = await clientHome({ site: q.site, from, to });
  /* eslint-disable @next/next/no-img-element */
  if (!v) return <main className="gate night"><div className="entry"><div className="sheet"><img className="mark" src={brand.assets.wordmark} alt={brand.name} width={136} /><ClientGate org={(q.org ?? "").slice(0, 50)} /><p className="help">Work for a security company? <a href="/login">Staff sign-in</a></p></div></div></main>;
  return <><header className="mast plainmast"><img className="mark" src={brand.assets.wordmarkReverse} alt={brand.name} width={122} height={26} /><div className="row"><span className="who">{v.c.name}</span><ClientOut /></div></header><main style={{ maxWidth: 980, margin: "0 auto" }}><Head title={v.c.client}>Looked after by {v.c.organisationName}.</Head><div className="page">
    {v.site ? <><form className="filters" method="get"><label className="sr" htmlFor="site">Site</label><select id="site" name="site" className="input" defaultValue={v.site.id}>{v.c.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><label htmlFor="from">From</label><input id="from" type="date" name="from" className="input" defaultValue={from} /><label htmlFor="to">to</label><input id="to" type="date" name="to" className="input" defaultValue={to} /><button className="btn">Show</button></form>
      <SiteReportView guest r={v.report!} /><p className="small muted">Incidents appear here once {v.c.organisationName} has reviewed them. For anything urgent, phone their control room{v.c.settings.controlPhone ? <> on <a href={`tel:${String(v.c.settings.controlPhone).replace(/[^+\d]/g, "")}`}>{String(v.c.settings.controlPhone)}</a></> : ""}. In an emergency, call 999.</p></> : <Panel><p>There are no sites to show at the moment. Please contact {v.c.organisationName}.</p></Panel>}
    {v.invoices && <Panel title="Invoices" flush>{v.invoices.length ? <div className="scroll"><table><thead><tr><th>Invoice</th><th>Work done</th><th>Due</th><th className="num">Total</th><th>State</th></tr></thead><tbody>{v.invoices.map((i) => { const [label, tone] = invoiceStates[stateOf(i, today)]; return <tr key={i.id}><td><a className="main" href={`/api/client/invoice/${i.id}`}>{i.credit_number ? `${i.credit_number}, credits ${i.number}` : i.number}</a></td><td>{dateText(i.period_from)} to {dateText(i.period_to)}</td><td>{dateText(i.due_on!)}</td><td className="num">{pounds(i.credit_number ? -i.total_pence : i.total_pence)}</td><td><span className={`state ${tone}`}>{label}</span></td></tr>; })}</tbody></table></div> : <Empty>No invoices yet.</Empty>}</Panel>}</div></main></>;
}
