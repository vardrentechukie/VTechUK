import type { Metadata } from "next";
import { recordStatuses, type RecordStatus } from "@/domain/lifecycle";
import { recordTypeDefs, recordTypes, typeDef } from "@/domain/record-input";
import { IntelReason } from "@/components/intel-reason";
import { Live } from "@/components/live";
import { RecordTable } from "@/components/record-table";
import { Empty, Head, Panel } from "@/components/ui";
import { signedIn } from "@/server/principal";
import { isRecordType, listRecords } from "@/server/records";
export const metadata: Metadata = { title: "Records" };
const label: Record<string, string> = { draft: "Draft", pending: "Waiting for review", active: "Active", overdue: "Overdue", approved: "Approved", rejected: "Sent back", resolved: "Resolved", locked: "Locked", archived: "Archived" };
export default async function Records({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await signedIn(), q = await searchParams, type = isRecordType(q.type) ? q.type : undefined, status = recordStatuses.find((s) => s === q.status) as RecordStatus | undefined;
  if (type === "intelligence" && p.can("intel.use") && !p.intelOpen) return <><Head title={typeDef(type).plural} actions={<a className="btn" href="/office/records/new?type=intelligence">New record</a>} /><div className="page"><IntelReason /></div></>;
  const rows = await listRecords(p, { types: type && [type], statuses: status && [status], siteId: p.siteIds.find((s) => s === q.site), text: q.q?.trim() || undefined });
  const shown = recordTypes.filter((t) => { const s = (recordTypeDefs[t] as { sensitivity?: string }).sensitivity; return !s || (s === "medical" ? p.can("medical.read") : p.can("intel.use") && p.has("intelligence")); });
  return <><Live topics={["records"]} /><Head title={type ? typeDef(type).plural : "Records"} actions={<a className="btn" href={`/office/records/new${type ? `?type=${type}` : ""}`}>New record</a>}>{rows.length === 200 ? "Showing the latest 200. Narrow the search to see others." : `${rows.length} shown`}</Head>
    <div className="page"><form className="filters" method="get"><label className="sr" htmlFor="q">Search</label><input id="q" className="input" type="search" name="q" placeholder="Search words or reference" defaultValue={q.q} />
      <label className="sr" htmlFor="t">Type</label><select id="t" name="type" className="input" defaultValue={type ?? ""}><option value="">Every type</option>{shown.map((t) => <option key={t} value={t}>{recordTypeDefs[t].plural}</option>)}</select>
      <label className="sr" htmlFor="s">State</label><select id="s" name="status" className="input" defaultValue={status ?? ""}><option value="">Every state</option>{Object.entries(label).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <label className="sr" htmlFor="site">Site</label><select id="site" name="site" className="input" defaultValue={q.site ?? ""}><option value="">Every site</option>{p.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><button className="btn quiet">Show</button></form>
      <Panel flush>{rows.length ? <RecordTable rows={rows} type={!type} /> : <Empty>No records match.</Empty>}</Panel></div></>;
}
