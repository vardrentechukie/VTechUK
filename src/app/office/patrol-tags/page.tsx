import type { Metadata } from "next";
import { toString as qr } from "qrcode";
import { tagText } from "@/domain/patrol";
import { ActButton } from "@/components/form";
import { PrintButton, WriteTag } from "@/components/tags";
import { Empty, Head, Panel } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { checkpointTags } from "@/server/shifts";
import { assetTags } from "@/server/fm";
export const metadata: Metadata = { title: "Patrol tags" };
export default async function Tags({ searchParams }: { searchParams: Promise<{ print?: string }> }) {
  const p = await signedIn();
  if ((await searchParams).print === "assets" && p.has("fm")) {
    const assets = await orNotFound(assetTags(p)), codes = await Promise.all(assets.map((a) => qr(`VARDREN-ASSET:${a.tag}`, { type: "svg", margin: 1, errorCorrectionLevel: "M" })));
    return <><Head title="Asset labels" actions={<>{assets.length > 0 && <PrintButton />}<a className="btn soft" href="/office/patrol-tags">Patrol tags</a></>}>One label for each asset. Scanning it shows the tag, which finds the asset, its maintenance and its work orders.</Head>
      <div className="page">{assets.length ? <div className="tags">{assets.map((a, i) => <Panel key={a.id}><div className="stack" style={{ gap: 8, textAlign: "center" }}><h2 style={{ padding: 0 }}>{a.name}</h2><p className="muted">{[a.site, a.building, a.zone].filter(Boolean).join(", ")}</p><div className="qr" role="img" aria-label={`QR code for ${a.tag}`} dangerouslySetInnerHTML={{ __html: codes[i] }} /><p><strong className="mono">{a.tag}</strong></p></div></Panel>)}</div> : <Empty>No assets yet. Add them under Facilities.</Empty>}</div></>;
  }
  const rows = await orNotFound(checkpointTags(p)), bare = rows.filter((r) => !r.code).length;
  const codes = await Promise.all(rows.map((r) => (r.code ? qr(tagText(r.id, r.code), { type: "svg", margin: 1, errorCorrectionLevel: "M" }) : "")));
  return <><Head title="Patrol tags" actions={<>{bare > 0 && <ActButton target={{ action: "patrol.codes" }} input={{}} label={`Make codes for ${bare} without one`} tone="soft" confirm="Officers will have to scan or type the code at these checkpoints, so put the tags up first." />}{rows.some((r) => r.code) && <PrintButton />}{p.has("fm") && <a className="btn soft" href="?print=assets">Asset labels</a>}</>}>Fix each tag where the officer has to stand. Anyone with a photograph of a tag could use it from elsewhere, so change the code if you suspect that.</Head>
    <div className="page">{rows.length ? <div className="tags">{rows.map((r, i) => <Panel key={r.id}><div className="stack" style={{ gap: 10, textAlign: "center" }}><h2 style={{ padding: 0 }}>{r.name}</h2><p className="muted">{r.site}</p>{codes[i] ? <><div className="qr" role="img" aria-label={`QR code for ${r.name}`} dangerouslySetInnerHTML={{ __html: codes[i] }} /><p>Or type <strong className="mono">{r.code}</strong></p><WriteTag text={tagText(r.id, r.code)} /></> : <p>No code yet. Officers can record a visit from anywhere on site.</p>}</div></Panel>)}</div> : <Panel><Empty>Add checkpoints first.</Empty></Panel>}</div></>;
}
