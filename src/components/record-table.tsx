import { typeDef } from "@/domain/record-input";
import { whenText } from "@/domain/time";
import type { RecordRow } from "@/server/records";
import { State } from "./ui";
export const RecordTable = ({ rows, type = true }: { rows: RecordRow[]; type?: boolean }) => <div className="scroll"><table><thead><tr><th>Record</th>{type && <th>Type</th>}<th>Site</th><th>Written by</th><th>When</th><th>State</th></tr></thead><tbody>
  {rows.map((r) => <tr key={r.id}><td><a className="main" href={`/office/records/${r.id}`}>{r.title}</a><div className="mono muted small">{r.reference}{r.priority !== "normal" && <strong style={{ color: "var(--critical-text)" }}> {r.priority === "critical" ? "Critical" : "Serious"}</strong>}</div></td>{type && <td>{typeDef(r.type).label}</td>}<td>{r.site_name ?? "None"}</td><td>{r.author_name}</td><td style={{ whiteSpace: "nowrap" }}>{whenText(r.occurred_at)}</td><td><State is={r.status} /></td></tr>)}</tbody></table></div>;
