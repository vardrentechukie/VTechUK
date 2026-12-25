import type { Metadata } from "next";
import { typeDef } from "@/domain/record-input";
import { SearchBox } from "@/components/chrome";
import { IntelReason } from "@/components/intel-reason";
import { Live } from "@/components/live";
import { readFilter, RecordFeed, RecordFilters, type Query } from "@/components/record-feed";
import { RecordTable } from "@/components/record-table";
import { Empty, Head, Panel } from "@/components/ui";
import { signedIn } from "@/server/principal";
import { besides, listRecords } from "@/server/records";
export const metadata: Metadata = { title: "Records" };
export default async function Records({ searchParams }: { searchParams: Promise<Query> }) {
  const p = await signedIn(), q = await searchParams, f = readFilter(p, q), type = f.types?.length === 1 ? f.types[0] : undefined, table = q.view === "table";
  if (type === "intelligence" && p.can("intel.use") && !p.intelOpen) return <><Head title={typeDef(type).plural} actions={<a className="btn" href="/office/records/new?type=intelligence">New record</a>} /><div className="page"><IntelReason /></div></>;
  const limit = table ? 200 : 60, rows = await listRecords(p, { ...f, limit });
  const other = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (k === "view" || v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => [k, x] as [string, string])))); if (!table) other.set("view", "table");
  const title = type ? typeDef(type).plural : "Records";
  return <><Live topics={["records"]} /><Head title={f.text ? `${title} matching “${f.text}”` : title} actions={<><a className="btn quiet" href={`/office/records?${other}`}>{table ? "Show as a feed" : "Show as a table"}</a><a className="btn" href={`/office/records/new${type ? `?type=${type}` : ""}`}>New record</a></>}>{rows.length === limit ? `Showing the latest ${limit}. ${table ? "Narrow the search to see others." : "Narrow the search or show them as a table to see others."}` : `${rows.length} shown`}</Head>
    <div className={`page feed ${table ? "broad" : ""}`}><div className="stack"><div className="phoneonly"><SearchBox /></div>
      {!rows.length ? <Panel flush><Empty>No records match.</Empty></Panel> : table ? <Panel flush><RecordTable rows={rows} type={!type} /></Panel> : <RecordFeed rows={rows} beside={await besides(p, rows)} now={new Date()} />}</div>
      <aside className="stack" aria-label="Filters"><RecordFilters p={p} f={f} to="/office/records" view={table ? "table" : undefined} /></aside></div></>;
}
