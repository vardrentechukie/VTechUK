import type { Metadata } from "next";
import { whenText } from "@/domain/time";
import { Empty, Head, Panel, State, bytes } from "@/components/ui";
import { listEvidence } from "@/server/evidence";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Evidence" };
export default async function Evidence() {
  const rows = await orNotFound(listEvidence(await signedIn()));
  return <><Head title="Evidence">Every file is fingerprinted on the device it came from. Add evidence from the record it belongs to.</Head><div className="page"><Panel flush>{rows.length ? <div className="scroll"><table><thead><tr><th>Exhibit</th><th>File</th><th>Record</th><th>From</th><th>Received</th><th className="num">Size</th><th>State</th></tr></thead><tbody>{rows.map((e) => <tr key={e.id}><td className="mono" style={{ whiteSpace: "nowrap" }}>{e.exhibit}</td><td><a className="main" href={`/office/evidence/${e.id}`}>{e.filename}</a></td><td><a className="mono" href={`/office/records/${e.record_id}`}>{e.reference}</a></td><td>{e.who}</td><td>{whenText(e.created_at)}</td><td className="num">{bytes(e.size_bytes)}</td><td><State is={e.status} /></td></tr>)}</tbody></table></div> : <Empty>No evidence yet.</Empty>}</Panel></div></>;
}
