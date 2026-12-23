import type { Metadata } from "next";
import { toString as qr } from "qrcode";
import { tagText } from "@/domain/patrol";
import { ActButton } from "@/components/form";
import { PrintButton, WriteTag } from "@/components/tags";
import { Empty, Head, Panel } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { checkpointTags } from "@/server/shifts";
export const metadata: Metadata = { title: "Patrol tags" };
export default async function Tags() {
  const rows = await orNotFound(checkpointTags(await signedIn())), bare = rows.filter((r) => !r.code).length;
  const codes = await Promise.all(rows.map((r) => (r.code ? qr(tagText(r.id, r.code), { type: "svg", margin: 1, errorCorrectionLevel: "M" }) : "")));
  return <><Head title="Patrol tags" actions={<>{bare > 0 && <ActButton target={{ action: "patrol.codes" }} input={{}} label={`Make codes for ${bare} without one`} tone="soft" confirm="Officers will have to scan or type the code at these checkpoints, so put the tags up first." />}{rows.some((r) => r.code) && <PrintButton />}</>}>Fix each tag where the officer has to stand. Anyone with a photograph of a tag could use it from elsewhere, so change the code if you suspect that.</Head>
    <div className="page">{rows.length ? <div className="tags">{rows.map((r, i) => <Panel key={r.id}><div className="stack" style={{ gap: 10, textAlign: "center" }}><h2 style={{ padding: 0 }}>{r.name}</h2><p className="muted">{r.site}</p>{codes[i] ? <><div className="qr" role="img" aria-label={`QR code for ${r.name}`} dangerouslySetInnerHTML={{ __html: codes[i] }} /><p>Or type <strong className="mono">{r.code}</strong></p><WriteTag text={tagText(r.id, r.code)} /></> : <p>No code yet. Officers can record a visit from anywhere on site.</p>}</div></Panel>)}</div> : <Panel><Empty>Add checkpoints first.</Empty></Panel>}</div></>;
}
