import type { Metadata } from "next";
import { addDays, dateText, hoursText, localParts } from "@/domain/time";
import { Empty, Head, Panel, pounds } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { profitability } from "@/server/reports";
export const metadata: Metadata = { title: "Profit by contract" };
const percent = (n: number | null) => (n === null ? "" : `${n.toFixed(1)}%`);
export default async function ProfitPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await signedIn(), q = await searchParams, today = localParts(new Date()).date, good = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
  // Last calendar month unless asked otherwise.
  const monthStart = `${today.slice(0, 7)}-01`, lastStart = `${addDays(monthStart, -1).slice(0, 7)}-01`;
  const to = good(q.to) ?? addDays(monthStart, -1), asked = good(q.from) ?? lastStart, from = asked > to || asked < addDays(to, -366) ? lastStart : asked;
  const { rows, onCost, overlapping } = await orNotFound(profitability(p, from, to));
  const priced = rows.filter((r) => r.chargePence !== null), charge = priced.reduce((n, r) => n + r.chargePence!, 0), cost = priced.reduce((n, r) => n + r.costPence, 0), margin = charge - cost;
  const losing = priced.filter((r) => (r.marginPence ?? 0) < 0).length, unpriced = rows.reduce((n, r) => n + r.unpriced, 0);
  return <><Head title="Profit by contract">{dateText(from)} to {dateText(to)}. {priced.length ? `${pounds(margin)} margin on ${pounds(charge)} of hours delivered${charge ? ` (${percent(Math.round((margin / charge) * 1000) / 10)})` : ""}.${losing ? ` ${losing} ${losing === 1 ? "contract is" : "contracts are"} losing money.` : ""}` : ""}</Head><div className="page">
    <form className="filters" method="get"><label htmlFor="f">From</label><input id="f" className="input" type="date" name="from" defaultValue={from} /><label htmlFor="t">to</label><input id="t" className="input" type="date" name="to" defaultValue={to} /><button className="btn">Show</button></form>
    {priced.length > 0 && <div className="stats figs profit-figs"><div className="fig"><span className="fig-label">Charged</span><strong>{pounds(charge)}</strong><span className="fig-sub">Hours delivered at contract rates</span></div><div className="fig"><span className="fig-label">Officer cost</span><strong>{pounds(cost)}</strong><span className="fig-sub">{onCost ? `Pay plus ${onCost}% employer costs` : "Pay only"}</span></div><div className={`fig ${margin < 0 ? "bad" : ""}`}><span className="fig-label">Margin</span><strong>{pounds(margin)}</strong><span className="fig-sub">{charge ? percent(Math.round((margin / charge) * 1000) / 10) : ""}</span></div></div>}
    <Panel flush>{rows.length ? <div className="scroll"><table><thead><tr><th>Contract</th><th className="num">Hours</th><th className="num">Invoiced</th><th className="num">Charged</th><th className="num">Officer cost</th><th className="num">Margin</th></tr></thead><tbody>
      {rows.map((r) => <tr key={r.contractId}><td className="strong">{r.site}{r.costCentre ? <span className="label" style={{ marginLeft: 8, fontWeight: 500 }}>{r.costCentre}</span> : null}<div className="small muted" style={{ fontWeight: 400 }}>{r.client}</div></td>
        <td className="num">{hoursText(r.delivered)}{r.contracted > 0 && <div className={`small ${r.delivered < r.contracted ? "strong" : "muted"}`}>{r.delivered < r.contracted ? `${hoursText(r.contracted - r.delivered)} under ${hoursText(r.contracted)}` : `of ${hoursText(r.contracted)}`}</div>}</td>
        <td className="num">{hoursText(r.invoiced)}{r.delivered > r.invoiced && <div className="small strong">{hoursText(r.delivered - r.invoiced)} not invoiced</div>}</td>
        <td className="num">{r.chargePence === null ? <span className="small strong">No charge rate</span> : pounds(r.chargePence)}</td>
        <td className="num">{pounds(r.costPence)}{r.unpriced > 0 && <div className="small strong">{r.unpriced} {r.unpriced === 1 ? "shift" : "shifts"} with no pay rate</div>}</td>
        <td className={`num strong ${(r.marginPence ?? 0) < 0 ? "loss" : ""}`}>{r.marginPence === null ? "" : pounds(r.marginPence)}<div className="small muted" style={{ fontWeight: 400 }}>{percent(r.marginPercent)}</div></td></tr>)}
    </tbody></table></div> : <Empty>No contracts with hours in this period. Add contracts with a charge rate under Clients, Contracts, and finished shifts at those sites show here.</Empty>}</Panel>
    <p className="small muted">Hours are from finished shifts, without unpaid breaks, whether or not they are approved yet. Officer cost is worked out like the pay run: each person’s pay rate on the day, with overtime and night, weekend and bank holiday rates{onCost ? `, plus ${onCost}% for employer costs` : ". Employer National Insurance, pension and holiday pay are not included: set them under Settings to include them"}. Figures are before VAT.{unpriced > 0 && " Shifts with no pay rate count as costing nothing, so margins look higher than they are: add pay rates under Payroll."}{overlapping > 0 && ` ${overlapping} ${overlapping === 1 ? "shift was" : "shifts were"} left out because two contracts at the same site ran that day.`}</p>
  </div></>;
}
