import { notFound } from "next/navigation";
import { brand } from "@/config/brand";
import type { LegalEntity } from "@/config/legal";
import { whoRuns, type LegalText } from "@/domain/legal";
import { published } from "@/server/vardren";
export function LegalWords({ t }: { t: LegalText }) { return <><h1>{t.title}</h1><p>{t.intro}</p>{t.sections.map((s) => <section key={s.h}><h2>{s.h}</h2>{s.p.map((p) => <p key={p}>{p}</p>)}</section>)}</>; }
/** Not there at all until who runs Vardren is filled in and the wording is approved. */
export async function LegalPage({ of }: { of: (c: LegalEntity) => LegalText }) {
  const c = await published();
  if (!c) notFound();
  return <main className="reading">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={brand.assets.wordmark} alt={brand.name} width={136} /><LegalWords t={of(c)} /><p className="row small"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/data-processing">Data processing</a><a href="/login">Sign in</a></p><p className="small muted">{whoRuns(c)}. {c.address.replace(/\s*\n\s*/g, ", ")}. <a href={`mailto:${c.support_email || c.privacy_email}`}>{c.support_email || c.privacy_email}</a></p></main>;
}
