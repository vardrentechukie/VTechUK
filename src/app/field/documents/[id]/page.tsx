import { SignDocument } from "@/components/sign-document";
import { documentDetail } from "@/server/evidence";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function Doc({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { document: d } = await orNotFound(documentDetail(p, (await params).id));
  return <><h1>{d.title}</h1><a className="btn" href={`/api/files/document/${d.id}`}>Open the document</a>{d.needs_signature && d.status === "published" && (d.signed ? <p className="note good">You have signed version {d.current_version}.</p> : <section className="panel"><SignDocument id={d.id} name={p.name} /></section>)}</>;
}
